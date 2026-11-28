import argparse
import os
import time as time_module
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from ultralytics import YOLO
import cv2 as cv
import numpy as np
from math import floor
from collections import defaultdict
import math 
import pyautogui 
import json
import zmq

from utils import *

try:
    import plate_ocr
except Exception:
    plate_ocr = None

from Leanbot import Leanbot
from Zone import Zone
from Enums import ZoneType, TrafficState, ViolationType

def _camera_ingest_key():
    key = os.environ.get("VERITAS_INGEST_KEY", "").strip()
    if key:
        return key
    env_path = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "API", ".env"))
    try:
        with open(env_path, "r", encoding="utf-8") as env_file:
            for line in env_file:
                if line.startswith("INGEST_KEY="):
                    return line.partition("=")[2].strip().strip("\"'")
    except OSError:
        pass
    return ""


_INGEST_KEY = _camera_ingest_key()
_AI_API_BASE = os.environ.get("VERITAS_AI_API_URL", "http://127.0.0.1:8000").rstrip("/")
_CAMERA_RUN_ID = uuid.uuid4().hex
_AI_STATE_LAST_WARNING = 0.0
_API_WRITE_POOL = ThreadPoolExecutor(max_workers=1, thread_name_prefix="veritas-api-write")
_OCR_POOL = ThreadPoolExecutor(max_workers=1, thread_name_prefix="veritas-plate-ocr")
_CAPTURE_DIR = Path(__file__).resolve().parents[1] / "API" / "captures"
_CAPTURE_DIR.mkdir(parents=True, exist_ok=True)


def _save_plate_evidence(frame, box, camera_id, track_id):
    """Save the real plate crop from the current best.pt frame for FastAPI to serve."""
    if frame is None or not box:
        return ""
    height, width = frame.shape[:2]
    x1, y1, x2, y2 = map(int, box)
    pad_x, pad_y = max(8, (x2 - x1) // 3), max(6, (y2 - y1) // 2)
    x1, y1 = max(0, x1 - pad_x), max(0, y1 - pad_y)
    x2, y2 = min(width, x2 + pad_x), min(height, y2 + pad_y)
    crop = frame[y1:y2, x1:x2]
    if crop.size == 0:
        return ""
    safe_camera = "".join(ch for ch in str(camera_id) if ch.isalnum() or ch in "-_")[:32] or "camera"
    filename = f"{safe_camera}_plate_{track_id}_{uuid.uuid4().hex[:10]}.jpg"
    path = _CAPTURE_DIR / filename
    ok, encoded = cv.imencode(".jpg", crop, [cv.IMWRITE_JPEG_QUALITY, 94])
    if not ok:
        return ""
    path.write_bytes(encoded.tobytes())
    return f"/captures/{filename}"


def _send_detection_record(payload):
    """Persist one real tracked vehicle through the same FastAPI store as the dashboard API."""
    if not _INGEST_KEY:
        return
    request = Request(
        _AI_API_BASE + "/api/ingest/detection",
        data=json.dumps(payload, allow_nan=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-API-Key": _INGEST_KEY},
        method="POST",
    )
    try:
        with urlopen(request, timeout=1.5) as response:
            response.read()
    except Exception as exc:
        print(f"[database] Could not save camera detection: {exc}", flush=True)


def _send_live_ai_state(payload):
    global _AI_STATE_LAST_WARNING
    if not _INGEST_KEY:
        if time_module.monotonic() - _AI_STATE_LAST_WARNING >= 30:
            print("[AI] Dashboard status is not configured: INGEST_KEY is missing from the API .env.", flush=True)
            _AI_STATE_LAST_WARNING = time_module.monotonic()
        return
    request = Request(
        _AI_API_BASE + "/api/ingest/ai-state",
        data=json.dumps(payload, allow_nan=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Api-Key": _INGEST_KEY},
        method="POST",
    )
    try:
        with urlopen(request, timeout=0.4) as response:
            response.read()
    except Exception as exc:
        now = time_module.monotonic()
        if now - _AI_STATE_LAST_WARNING >= 10:
            print(f"[AI] Could not update dashboard live status: {exc}", flush=True)
            _AI_STATE_LAST_WARNING = now

parser = argparse.ArgumentParser(
    prog="veritas",
    description="Veritas CLI tool."
)

parser.add_argument("mode")
parser.add_argument("-o", "--outfile")
parser.add_argument("-od", "--outdir")
parser.add_argument("-wm", "--warp_matrix_path")
parser.add_argument("-e", "--epochs")
parser.add_argument("-t", "--time", default=30)
parser.add_argument("-cd", "--capture_device", default=0)
parser.add_argument("-i", "--interval", default=5)
parser.add_argument("-m", "--model")
parser.add_argument("-s", "--source")
parser.add_argument("-rs", "--road_sections_path")
parser.add_argument("--camera_type")

args = parser.parse_args()

if args.mode == "gather":
    print("READY:GATHER", flush=True)
    capture_device = int(args.capture_device)
    outdir = args.outdir
    interval = int(args.interval)
    run_time = int(args.time)

    cap = cv.VideoCapture(capture_device)
    fps = cap.get(cv.CAP_PROP_FPS)
    step = 1
    time_elapsed = 0

    while True:
        ret, frame = cap.read()

        if not ret: break

        cp = np.copy(frame)
        drawn = cv.putText(cp, f"Elapsed Time: {floor(time_elapsed)}s\nStep: {step}\n", (30, 30), cv.FONT_HERSHEY_SIMPLEX, 0.75, (0, 255 , 0), 2)
        if interval != 0:
            if time_elapsed % interval == 0:
                drawn = save_img(outdir, cap, drawn, frame)

        key = cv.waitKey(20) 

        if key & 0xFF == ord('d') or time_elapsed > run_time:
            break
        elif key == 32:
            if interval == 0:
                drawn = save_img(outdir, cap, drawn, frame)
                    
        cv.imshow("Gather Mode", drawn)
        

        step +=1
        time_elapsed = step/fps

    cap.release()
    cv.destroyAllWindows()
elif args.mode == "train":
    model = YOLO(args.model)


    results = model.train()

elif args.mode == "run":
    print(f"READY:RUN:{args.camera_type}", flush=True)

    UPDATE_INTERVAL = 15
    CONFIDENCE_THRESHOLD = 0.4

    # IMPORTANT: Change this to the exact class name in your YOLO model.
    LICENSE_PLATE_CLASS = "Plate"

    camera_type = args.camera_type.upper()

    CAMERA_CONFIG = {
        "TOPDOWN": {
            "allowed_classes": None,
            "zones": True,
            "pedestrians": True,
        },
        "FOOT": {
            "allowed_classes": {"Leanbot", LICENSE_PLATE_CLASS},
            "zones": False,
            "pedestrians": False,
        }
    }

    config = CAMERA_CONFIG[camera_type]

    capture_device = int(args.capture_device)
    outdir = args.outdir
    interval = int(args.interval)
    time = int(args.time)
    model_path = args.model
    source = args.source
    warp_matrix_path = args.warp_matrix_path
    road_sections = args.road_sections_path

    # The homography is tied to the pixel coordinates used when it was made.
    # Keep its capture size beside the matrix so the live camera uses the same
    # sensor mode and the transform does not drift when OpenCV picks a default.
    calibration_size = None
    calibration_fps = None
    if warp_matrix_path:
        calibration_info_path = os.path.splitext(warp_matrix_path)[0] + ".json"
        if os.path.isfile(calibration_info_path):
            with open(calibration_info_path, "r", encoding="utf-8") as calibration_file:
                calibration_info = json.load(calibration_file)
            size = calibration_info.get("capture_size")
            if isinstance(size, list) and len(size) == 2 and all(isinstance(v, int) and v > 0 for v in size):
                calibration_size = (size[0], size[1])
            fps = calibration_info.get("capture_fps")
            if isinstance(fps, (int, float)) and fps > 0:
                calibration_fps = float(fps)

    # Camera
    capture_backend = cv.CAP_DSHOW if os.name == "nt" else cv.CAP_ANY
    cap = cv.VideoCapture(capture_device, capture_backend)
    if os.name == "nt" and not cap.isOpened():
        cap.release()
        cap = cv.VideoCapture(capture_device, cv.CAP_ANY)
    if not cap.isOpened():
        raise RuntimeError(f"{camera_type} could not open camera device {capture_device}.")
    cap.set(cv.CAP_PROP_BUFFERSIZE, 1)
    # MJPEG lets USB cameras deliver higher resolutions/FPS without saturating USB bandwidth.
    cap.set(cv.CAP_PROP_FOURCC, cv.VideoWriter_fourcc(*"MJPG"))
    try:
        # Older .npy files do not include size metadata. Calibration historically
        # used the camera's default mode, so keep that mode for those files.
        requested_width = calibration_size[0] if calibration_size else max(0, int(os.environ.get("VERITAS_CAMERA_WIDTH", "0")))
        requested_height = calibration_size[1] if calibration_size else max(0, int(os.environ.get("VERITAS_CAMERA_HEIGHT", "0")))
    except ValueError:
        requested_width, requested_height = 0, 0
    if requested_width and requested_height:
        cap.set(cv.CAP_PROP_FRAME_WIDTH, requested_width)
        cap.set(cv.CAP_PROP_FRAME_HEIGHT, requested_height)
    target_camera_fps = (calibration_fps or 0.0) if calibration_size else 0.0
    fps_requested = cap.set(cv.CAP_PROP_FPS, target_camera_fps) if target_camera_fps > 0 else False
    camera_fps = cap.get(cv.CAP_PROP_FPS)
    if camera_fps <= 0:
        camera_fps = 0.0
    capture_width = int(cap.get(cv.CAP_PROP_FRAME_WIDTH) or requested_width or 0)
    capture_height = int(cap.get(cv.CAP_PROP_FRAME_HEIGHT) or requested_height or 0)
    reported_fps = f"{camera_fps:.1f} FPS" if camera_fps > 0 else "not reported by driver"
    print(
        f"[{camera_type}] Requested {capture_width}x{capture_height} at {target_camera_fps:g} FPS; "
        f"camera reports {reported_fps} ({'accepted' if fps_requested else 'not confirmed by driver'}).",
        flush=True,
    )

    time_elapsed = 0
    step = 0

    # TOPDOWN canonical local tracking state.
    # FOOT maintains only camera-local tracking observations.
    leanbots = defaultdict(lambda: Leanbot(0, 0))

    # Server Communication
    context = zmq.Context()

    socket = context.socket(zmq.DEALER)
    socket.setsockopt(zmq.IDENTITY, camera_type.encode())
    socket.connect("tcp://127.0.0.1:5555")

    video_socket = context.socket(zmq.DEALER)
    video_socket.setsockopt(
        zmq.IDENTITY,
        f"VIDEO_{camera_type}".encode()
    )
    video_socket.connect("tcp://127.0.0.1:5555")

    # Process Zones
    zones = (
        Zone.load_zones(road_sections)
        if config["zones"]
        else []
    )

    # Model
    model = YOLO(model=model_path)
    try:
        import torch as torch_runtime
        cpu_count = os.cpu_count() or 2
        default_threads = max(1, min(4, cpu_count // 2))
        torch_threads = max(1, int(os.environ.get("VERITAS_TORCH_THREADS", str(default_threads))))
        torch_runtime.set_num_threads(torch_threads)
        try:
            torch_runtime.set_num_interop_threads(1)
        except RuntimeError:
            pass
        use_cuda = torch_runtime.cuda.is_available()
        if use_cuda:
            torch_runtime.backends.cudnn.benchmark = True
    except (ImportError, ValueError, RuntimeError):
        torch_runtime = None
        use_cuda = False
        torch_threads = 1
    try:
        inference_imgsz = max(320, int(os.environ.get("VERITAS_YOLO_IMGSZ", "640")))
    except ValueError:
        inference_imgsz = 640
    print(
        f"[{camera_type}] YOLO inference: imgsz={inference_imgsz}, "
        f"device={'CUDA FP16' if use_cuda else f'CPU ({torch_threads} threads)'}.",
        flush=True,
    )
    print(
        f"[{camera_type}] Preview: {os.environ.get('VERITAS_STREAM_FPS', '8')} FPS, "
        f"max width {os.environ.get('VERITAS_STREAM_WIDTH', '640')} px, "
        f"JPEG quality {os.environ.get('VERITAS_STREAM_JPEG_QUALITY', '50')}.",
        flush=True,
    )
    model_names = model.names.values() if isinstance(model.names, dict) else model.names
    model_classes = [str(name) for name in model_names]

    if warp_matrix_path is not None:
        warp_matrix = np.float32(
            np.load(warp_matrix_path)
        )
    else:
        warp_matrix = None

    print(f"[{camera_type}] Camera initialized")
    run_started_at = time_module.monotonic()
    fps_window_started_at = run_started_at
    fps_window_count = 0
    pipeline_fps = 0.0
    last_ai_state_at = 0.0
    track_records = {}

    try:
        while True:

            ret, frame = cap.read()

            if not ret:
                break

            if calibration_size and (frame.shape[1], frame.shape[0]) != calibration_size:
                actual_size = f"{frame.shape[1]}x{frame.shape[0]}"
                expected_size = f"{calibration_size[0]}x{calibration_size[1]}"
                raise RuntimeError(
                    f"{camera_type} calibration expects {expected_size}, but the camera is delivering "
                    f"{actual_size}. The camera driver did not accept the calibrated resolution; "
                    "check the camera mode or recalibrate at the available resolution."
                )

            time_elapsed = time_module.monotonic() - run_started_at
            pedestrians = 0

            # FOOT observations for this frame
            foot_leanbots = {}
            license_plates = {}


            
            # ==========================================
            # CAMERA INPUT
            # ==========================================

            if camera_type == "FOOT":
                detection_frame = frame.copy()

            else:
                if warp_matrix is None:
                    detection_frame = frame.copy()
                else:
                    detection_frame = cv.warpPerspective(
                        frame,
                        warp_matrix,
                        (640, 640)
                    )

            top_down = detection_frame.copy()

            # Per-frame observations
            foot_leanbots = {}
            license_plates = {}
            plate_images = []

            # TOPDOWN ground positions for broker association
            topdown_positions = {}
            topdown_bboxes = {}
            ai_detections = []

            inference_started_at = time_module.perf_counter()
            results = model.track(
                detection_frame,
                verbose=False,
                stream=False,
                persist=True,
                tracker="bytetrack.yaml",
                imgsz=inference_imgsz,
                device=0 if use_cuda else "cpu",
                half=use_cuda,
            )


            for result in results:

                if result.boxes is None:
                    continue

                # Keep detections visible even when the tracker has not
                # assigned an ID to them yet.
                ids = (
                    result.boxes.id.cpu().tolist()
                    if result.boxes.id is not None
                    else [None] * len(result.boxes)
                )
                class_names = result.names

                for box, track_id in zip(result.boxes, ids):

                    conf = float(box.conf[0])

                    if conf <= CONFIDENCE_THRESHOLD:
                        continue

                    x1, y1, x2, y2 = map(
                        int,
                        box.xyxy[0]
                    )

                    # Clip coordinates to the image currently being shown.
                    frame_height, frame_width = top_down.shape[:2]
                    x1 = max(0, min(x1, frame_width - 1))
                    x2 = max(0, min(x2, frame_width - 1))
                    y1 = max(0, min(y1, frame_height - 1))
                    y2 = max(0, min(y2, frame_height - 1))

                    centroid = (
                        x1 + ((x2 - x1) // 2),
                        y1 + ((y2 - y1) // 2)
                    )

                    cls = int(box.cls[0])
                    class_name = class_names[cls]

                    category = {
                        "leanbot": "leanbot",
                        "pedestrian": "pedestrian",
                        "plate": "plate",
                    }.get(str(class_name).strip().lower())
                    if category:
                        ai_detections.append({
                            "category": category,
                            "label": str(class_name),
                            "confidence": conf,
                            "box": [x1, y1, x2, y2],
                            "track_id": int(track_id) if track_id is not None else None,
                        })

                    # Camera-specific class filtering
                    if (
                        config["allowed_classes"] is not None
                        and class_name not in config["allowed_classes"]
                    ):
                        continue

                    colour = get_color(cls)

                    # ==========================================
                    # LEANBOT DETECTION
                    # ==========================================

                    if class_name == "Leanbot" and track_id is not None:

                        if camera_type == "TOPDOWN":
                            cur_leanbot = leanbots[track_id]

                            if len(cur_leanbot.violations) >= 1:
                                colour = (0, 0, 255)

                            # Use bottom-center for cross-camera association.
                            ground_x = (x1 + x2) / 2.0
                            ground_y = float(y2)

                            topdown_positions[str(track_id)] = [
                                ground_x,
                                ground_y
                            ]
                            topdown_bboxes[str(track_id)] = [
                                float(x1), float(y1), float(x2), float(y2)
                            ]

                        else:

                            foot_id = str(track_id)

                            # FOOT ground reference point
                            foot_x = (x1 + x2) / 2.0
                            foot_y = float(y2)

                            if warp_matrix is not None:

                                foot_point = np.array(
                                    [[[foot_x, foot_y]]],
                                    dtype=np.float32
                                )

                                transformed = cv.perspectiveTransform(
                                    foot_point,
                                    warp_matrix
                                )

                                tx, ty = transformed[0][0]

                                if np.isfinite(tx) and np.isfinite(ty):

                                    foot_leanbots[foot_id] = {
                                        "coordinates": [
                                            float(tx),
                                            float(ty)
                                        ],
                                        "bbox": [x1, y1, x2, y2],
                                        "confidence": conf
                                    }
                                    
                    # ==========================================
                    # LICENSE PLATE DETECTION
                    # ==========================================


                    elif (
                        class_name == LICENSE_PLATE_CLASS
                        and track_id is not None
                    ):

                        if camera_type == "FOOT":

                            px1 = max(0, x1)
                            py1 = max(0, y1)

                            px2 = min(frame.shape[1], x2)
                            py2 = min(frame.shape[0], y2)

                            plate_crop = frame[py1:py2, px1:px2]

                            if plate_crop.size > 0:

                                success, encoded = cv.imencode(
                                    ".jpg",
                                    plate_crop,
                                    [cv.IMWRITE_JPEG_QUALITY, 90]
                                )

                                if success:

                                    image_index = len(plate_images)

                                    plate_images.append(
                                        encoded.tobytes()
                                    )

                                    license_plates[str(track_id)] = {
                                        "bbox": [x1, y1, x2, y2],
                                        "confidence": conf,
                                        "image_index": image_index
                                    }


                    # ==========================================
                    # TOPDOWN PEDESTRIAN DETECTION
                    # ==========================================

                    if (
                        config["pedestrians"]
                        and class_name == "Pedestrian"
                    ):

                        pedestrian_lane = [
                            zone for zone in zones
                            if zone.name == "pedestrian_lane"
                        ]

                        for pedestrian_zone in pedestrian_lane:

                            if pedestrian_zone.point_overlaps(centroid):
                                pedestrians += 1
                                print(
                                    "pedestrian in pedestrian lane!"
                                )

                    # ==========================================
                    # TOPDOWN LEANBOT PROCESSING
                    # ==========================================

                    if (
                        camera_type == "TOPDOWN"
                        and class_name == "Leanbot"
                        and track_id is not None
                    ):

                        cur_leanbot = leanbots[track_id]

                        x, y = centroid

                        # Send current TOPDOWN position to broker
                        topdown_positions[str(track_id)] = [
                            float(x),
                            float(y)
                        ]

                        if len(cur_leanbot.violations) >= 1:
                            colour = (0, 0, 255)

                        # Update Space-Time
                        if step % UPDATE_INTERVAL == 0:

                            cur_leanbot.update_last(
                                x,
                                y,
                                time_elapsed
                            )

                        # Velocity
                        speed, _ = cur_leanbot.get_velocity_vector()

                        angle = cur_leanbot.get_avg_angle_in_radians()

                        # Movement path
                        points = cur_leanbot.get_polylines(
                            centroid
                        )

                        cv.polylines(
                            top_down,
                            [points],
                            isClosed=False,
                            color=colour,
                            thickness=2
                        )

                        if angle is not None:

                            top_down = draw_direction(
                                top_down,
                                angle,
                                x,
                                y
                            )

                            cv.putText(
                                top_down,
                                f"Angle: {angle:0.2f}",
                                (x1, max(y - 35, 70)),
                                cv.FONT_HERSHEY_SIMPLEX,
                                0.6,
                                colour,
                                2
                            )

                        cv.putText(
                            top_down,
                            f"Speed: {speed:0.2f}cm/s",
                            (x1, max(y1 - 25, 50)),
                            cv.FONT_HERSHEY_SIMPLEX,
                            0.6,
                            colour,
                            2
                        )

                        # Zone processing
                        cur_leanbot.check_current_zone(
                            zones,
                            centroid,
                            time_elapsed
                        )

                        if cur_leanbot.current_zone is not None:

                            if (
                                cur_leanbot.current_zone.type
                                == ZoneType.PEDESTRIAN_LANE
                                and pedestrians >= 1
                            ):

                                cur_leanbot.add_violation(
                                    ViolationType.FAILURE_TO_YIELD.name
                                )

                    # Draw every retained detection on the same image being
                    # displayed and streamed: raw FOOT or warped TOPDOWN.
                    cv.rectangle(
                        top_down,
                        (x1, y1),
                        (x2, y2),
                        colour,
                        2
                    )

                    label = f"{class_name} {conf:.2f}"
                    if track_id is not None:
                        label += f" ID:{int(track_id)}"

                    (label_width, label_height), baseline = cv.getTextSize(
                        label,
                        cv.FONT_HERSHEY_SIMPLEX,
                        0.5,
                        1
                    )
                    label_top = max(0, y1 - label_height - baseline - 4)
                    cv.rectangle(
                        top_down,
                        (x1, label_top),
                        (min(frame_width - 1, x1 + label_width + 4), y1),
                        colour,
                        cv.FILLED
                    )
                    cv.putText(
                        top_down,
                        label,
                        (x1 + 2, max(label_height, y1 - baseline - 2)),
                        cv.FONT_HERSHEY_SIMPLEX,
                        0.5,
                        (255, 255, 255),
                        1,
                        cv.LINE_AA
                    )

            # Save only tracked vehicles (never pedestrians). Plate images are
            # cropped from the actual detection frame; OCR is optional and runs
            # off the camera thread so it cannot reduce the preview frame rate.
            vehicle_dets = [d for d in ai_detections if d["category"] == "leanbot" and d["track_id"] is not None]
            plate_dets = [d for d in ai_detections if d["category"] == "plate"] if camera_type == "FOOT" else []
            for vehicle in vehicle_dets:
                track_id = int(vehicle["track_id"])
                state = track_records.setdefault(track_id, {"evidence_url": "", "plate_box": None, "ocr_future": None, "plate_number": "", "plate_confidence": None, "sent_evidence": None, "sent_plate": None})
                vehicle_box = vehicle["box"]
                plate = next((p for p in plate_dets
                              if vehicle_box[0] <= (p["box"][0] + p["box"][2]) / 2 <= vehicle_box[2]
                              and vehicle_box[1] <= (p["box"][1] + p["box"][3]) / 2 <= vehicle_box[3]), None)
                if plate and not state["evidence_url"]:
                    state["plate_box"] = plate["box"]
                    state["evidence_url"] = _save_plate_evidence(detection_frame, plate["box"], camera_type, track_id)
                    if state["evidence_url"] and plate_ocr is not None:
                        px1, py1, px2, py2 = map(int, plate["box"])
                        plate_crop = detection_frame[max(0, py1):min(detection_frame.shape[0], py2), max(0, px1):min(detection_frame.shape[1], px2)].copy()
                        state["ocr_future"] = _OCR_POOL.submit(plate_ocr.read_plate, plate_crop)
                future = state.get("ocr_future")
                if future is not None and future.done():
                    try:
                        result = future.result()
                        if result:
                            state["plate_number"], state["plate_confidence"] = result
                    except Exception as exc:
                        print(f"[OCR] Plate recognition unavailable: {exc}", flush=True)
                    state["ocr_future"] = None
                if state["sent_evidence"] != state["evidence_url"] or state["sent_plate"] != state["plate_number"]:
                    payload = {
                        "camera_id": camera_type,
                        "leanbot_label": vehicle["label"],
                        "leanbot_confidence": vehicle["confidence"],
                        "plate_number": state["plate_number"],
                        "plate_text_source": "ocr" if state["plate_number"] else "none",
                        "plate_confidence": state["plate_confidence"],
                        "leanbot_box": vehicle_box,
                        "plate_box": state["plate_box"],
                        "evidence_url": state["evidence_url"],
                        "track_id": track_id,
                        "run_id": _CAMERA_RUN_ID,
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    }
                    _API_WRITE_POOL.submit(_send_detection_record, payload)
                    state["sent_evidence"] = state["evidence_url"]
                    state["sent_plate"] = state["plate_number"]

            inference_ms = (time_module.perf_counter() - inference_started_at) * 1000
            now_monotonic = time_module.monotonic()
            fps_window_count += 1
            fps_window_elapsed = now_monotonic - fps_window_started_at
            if fps_window_elapsed >= 1.0:
                pipeline_fps = fps_window_count / fps_window_elapsed
                fps_window_count = 0
                fps_window_started_at = now_monotonic
            elif pipeline_fps <= 0:
                pipeline_fps = fps_window_count / max(fps_window_elapsed, 0.001)

            if now_monotonic - last_ai_state_at >= 0.5:
                frame_height, frame_width = detection_frame.shape[:2]
                _send_live_ai_state({
                    "camera_id": camera_type,
                    "model": os.path.basename(model_path),
                    "model_loaded": True,
                    "camera_connected": True,
                    "inference_running": True,
                    "stopping": False,
                    "fps": round(pipeline_fps, 2),
                    "camera_fps": round(camera_fps, 2) if camera_fps > 0 else None,
                    "inference_ms": round(inference_ms, 2),
                    "frame_size": [frame_width, frame_height],
                    "classes": model_classes,
                    "detections": ai_detections,
                })
                last_ai_state_at = now_monotonic

            # ==========================================
            # DRAW ZONES (TOPDOWN ONLY)
            # ==========================================

            if config["zones"]:

                for zone in zones:

                    p1 = zone.p1
                    p2 = zone.p2

                    x1, y1 = p1
                    x2, y2 = p2

                    angle = zone.zone_direction

                    x, y = (
                        x1 + ((x2 - x1) // 2),
                        y1 + ((y2 - y1) // 2)
                    )

                    color = zone.color

                    top_down = draw_center_text(
                        top_down,
                        p1,
                        p2,
                        zone.name,
                        cv.FONT_HERSHEY_SIMPLEX,
                        0.5,
                        1,
                        color
                    )

                    if angle is not None:

                        angle = math.radians(angle)

                        top_down = draw_direction(
                            top_down,
                            angle,
                            x,
                            y,
                            50,
                            color,
                            3
                        )

                    cv.rectangle(
                        top_down,
                        p1,
                        p2,
                        color,
                        2
                    )

            # ==========================================
            # DISPLAY
            # ==========================================

            cv.imshow(
                f"{camera_type} View",
                top_down
            )

            # ==========================================
            # SERVER COMMUNICATION
            # ==========================================

            if camera_type == "TOPDOWN":

                leanbot_dict = {
                    key: leanbot.to_dict()
                    for key, leanbot in dict(leanbots).items()
                }

                socket.send_json({
                    "leanbots": leanbot_dict,
                    "positions": topdown_positions,
                    "bboxes": topdown_bboxes
                })

                updated_leanbot_dict = socket.recv_json()

                for key, data in updated_leanbot_dict.items():

                    leanbot_id = float(key)

                    if leanbot_id in leanbots:
                        leanbots[leanbot_id] = Leanbot.from_dict(data)

            # ==========================================
            # FOOT COMMUNICATION
            # ==========================================

            elif camera_type == "FOOT":

                payload = {
                    "camera_type": "FOOT",
                    "frame": step,
                    "timestamp": time_elapsed,
                    "leanbots": foot_leanbots,
                    "license_plates": license_plates
                }

                message = [
                    json.dumps(payload).encode("utf-8")
                ]

                message.extend(plate_images)

                socket.send_multipart(message)

                response = socket.recv_json()

                if response.get("status") != "received":
                    print("[FOOT] Broker acknowledgment failed")

            # ==========================================
            # PUBLISH VIDEO
            # ==========================================

            publish_frame(
                video_socket,
                top_down,
                f"VIDEO_{camera_type}".encode(),
                1
            )

            # ==========================================
            # EXIT
            # ==========================================

            if cv.waitKey(1) & 0xFF == ord('d'):
                break

            step += 1

    finally:

        _send_live_ai_state({
            "camera_id": camera_type,
            "model": os.path.basename(model_path),
            "model_loaded": True,
            "camera_connected": bool(cap.isOpened()),
            "inference_running": False,
            "stopping": True,
            "fps": round(pipeline_fps, 2),
            "camera_fps": round(camera_fps, 2) if camera_fps > 0 else None,
            "inference_ms": 0,
            "frame_size": [],
            "classes": model_classes,
            "detections": [],
        })

        cap.release()
        cv.destroyAllWindows()

        socket.close()
        video_socket.close()
        context.term()

elif args.mode == "calibrate":
    capture_device = int(args.capture_device)
    reference_path = args.source or "./assets/calibration_reference.png"
    camera_name = str(args.camera_type or "TOPDOWN").upper()
    default_name = "foot.npy" if camera_name == "FOOT" else "topdown.npy"
    outfile = args.outfile or os.path.join(args.outdir or "./warps2", default_name)
    if not os.path.splitext(outfile)[1]:
        outfile += ".npy"

    reference = cv.imread(reference_path)
    if reference is None:
        raise FileNotFoundError(f"Calibration reference image not found: {reference_path}")
    # Zone coordinates in road_zones/test.json are authored on this exact 640 x 640 plane.
    reference = cv.resize(reference, (640, 640), interpolation=cv.INTER_AREA)

    calibration_backend = cv.CAP_DSHOW if os.name == "nt" else cv.CAP_ANY
    cap = cv.VideoCapture(capture_device, calibration_backend)
    if os.name == "nt" and not cap.isOpened():
        cap.release()
        cap = cv.VideoCapture(capture_device, cv.CAP_ANY)
    if not cap.isOpened():
        raise RuntimeError(f"Could not open camera device {capture_device}.")
    cap.set(cv.CAP_PROP_BUFFERSIZE, 1)
    cap.set(cv.CAP_PROP_FOURCC, cv.VideoWriter_fourcc(*"MJPG"))

    camera_points = []
    latest_frame = [None]
    calibrated_size = [None]
    calibrated_fps = 0.0
    view_w, view_h = 960, 540
    camera_view = [0, 0, 0, 0]

    def add_camera_point(event, x, y, flags, params):
        frame = latest_frame[0]
        if event == cv.EVENT_LBUTTONDOWN and frame is not None:
            x0, y0, display_w, display_h = camera_view
            x, y = x - x0, y - y0
            if x < 0 or y < 0 or x >= display_w or y >= display_h:
                return
            camera_points.append([
                int(x * frame.shape[1] / display_w),
                int(y * frame.shape[0] / display_h),
            ])

    camera_window = f"{camera_name} calibration - click road landmarks"
    cv.namedWindow(camera_window, cv.WINDOW_AUTOSIZE)
    cv.setMouseCallback(camera_window, add_camera_point)
    print(f"{camera_name} calibration: click 4 or more road landmarks in the camera view.")
    print("Use the same landmarks in the reference image, in the same order.")
    print("Keys: S = accept points (4 minimum), U = undo, R = reset, Q = cancel.")

    while True:
        ok, frame = cap.read()
        if not ok:
            cap.release()
            cv.destroyAllWindows()
            raise RuntimeError(f"Camera device {capture_device} stopped returning frames.")
        latest_frame[0] = frame
        calibrated_size[0] = [int(frame.shape[1]), int(frame.shape[0])]
        ratio = min(view_w / frame.shape[1], view_h / frame.shape[0])
        size = (max(1, int(frame.shape[1] * ratio)), max(1, int(frame.shape[0] * ratio)))
        display = np.zeros((view_h, view_w, 3), dtype=np.uint8)
        x0, y0 = (view_w - size[0]) // 2, (view_h - size[1]) // 2
        display[y0:y0 + size[1], x0:x0 + size[0]] = cv.resize(frame, size, interpolation=cv.INTER_AREA)
        camera_view[:] = [x0, y0, size[0], size[1]]
        for i, (x, y) in enumerate(camera_points):
            px, py = x0 + int(x * size[0] / frame.shape[1]), y0 + int(y * size[1] / frame.shape[0])
            cv.circle(display, (px, py), 6, (0, 255, 255), -1)
            cv.putText(display, str(i + 1), (px + 7, py - 7), cv.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 3)
            cv.putText(display, str(i + 1), (px + 7, py - 7), cv.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 1)
        cv.putText(display, f"Click landmarks: {len(camera_points)} | S accept, U undo, R reset, Q cancel", (12, 28), cv.FONT_HERSHEY_SIMPLEX, 0.58, (0, 0, 0), 3)
        cv.putText(display, f"Click landmarks: {len(camera_points)} | S accept, U undo, R reset, Q cancel", (12, 28), cv.FONT_HERSHEY_SIMPLEX, 0.58, (255, 255, 255), 1)
        cv.imshow(camera_window, display)
        key = cv.waitKey(20) & 0xFF
        if key in (ord('q'), 27):
            cap.release()
            cv.destroyAllWindows()
            print("Calibration cancelled; no file was changed.")
            raise SystemExit(1)
        if key == ord('u') and camera_points:
            camera_points.pop()
        if key == ord('r'):
            camera_points.clear()
        if key == ord('s') and len(camera_points) >= 4:
            break

    cap.release()
    cv.destroyWindow(camera_window)

    reference_points = []
    def add_reference_point(event, x, y, flags, params):
        if event == cv.EVENT_LBUTTONDOWN:
            if 0 <= x < 640 and 0 <= y < 640:
                reference_points.append([x, y])

    reference_window = f"{camera_name} calibration - match the same landmarks"
    cv.namedWindow(reference_window, cv.WINDOW_AUTOSIZE)
    cv.setMouseCallback(reference_window, add_reference_point)
    print("Now click those same landmarks on the reference intersection image, in the same order.")
    while True:
        display = reference.copy()
        for i, (x, y) in enumerate(reference_points):
            cv.circle(display, (x, y), 6, (0, 255, 255), -1)
            cv.putText(display, str(i + 1), (x + 7, y - 7), cv.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 3)
            cv.putText(display, str(i + 1), (x + 7, y - 7), cv.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 1)
        cv.putText(display, f"Matching points: {len(reference_points)}/{len(camera_points)} | S accept, U undo, R reset, Q cancel", (12, 28), cv.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 3)
        cv.putText(display, f"Matching points: {len(reference_points)}/{len(camera_points)} | S accept, U undo, R reset, Q cancel", (12, 28), cv.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
        cv.imshow(reference_window, display)
        key = cv.waitKey(20) & 0xFF
        if key in (ord('q'), 27):
            cv.destroyAllWindows()
            print("Calibration cancelled; no file was changed.")
            raise SystemExit(1)
        if key == ord('u') and reference_points:
            reference_points.pop()
        if key == ord('r'):
            reference_points.clear()
        if key == ord('s') and len(reference_points) == len(camera_points):
            break
    cv.destroyWindow(reference_window)

    warp_matrix, inliers = cv.findHomography(np.float32(camera_points), np.float32(reference_points), 0)
    if warp_matrix is None or not np.isfinite(warp_matrix).all():
        cv.destroyAllWindows()
        raise RuntimeError("The selected points could not form a camera calibration. Spread the points out and try again.")

    preview_cap = cv.VideoCapture(capture_device, calibration_backend)
    if os.name == "nt" and not preview_cap.isOpened():
        preview_cap.release()
        preview_cap = cv.VideoCapture(capture_device, cv.CAP_ANY)
    preview_cap.set(cv.CAP_PROP_BUFFERSIZE, 1)
    preview_cap.set(cv.CAP_PROP_FOURCC, cv.VideoWriter_fourcc(*"MJPG"))
    ok, preview_frame = preview_cap.read()
    calibrated_fps = float(preview_cap.get(cv.CAP_PROP_FPS) or 0)
    preview_cap.release()
    if not ok:
        cv.destroyAllWindows()
        raise RuntimeError("Could not capture a final preview frame.")
    calibrated_size[0] = [int(preview_frame.shape[1]), int(preview_frame.shape[0])]
    warped = cv.warpPerspective(preview_frame, warp_matrix, (640, 640))
    preview = cv.addWeighted(reference, 0.35, warped, 0.65, 0)
    cv.putText(preview, "S save calibration | Q cancel", (12, 28), cv.FONT_HERSHEY_SIMPLEX, 0.65, (0, 0, 0), 3)
    cv.putText(preview, "S save calibration | Q cancel", (12, 28), cv.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 255), 1)
    cv.imshow(f"{camera_name} calibration preview", preview)
    print("Review the warped preview. Press S to save or Q to cancel.")
    key = cv.waitKey(0) & 0xFF
    cv.destroyAllWindows()
    if key not in (ord('s'), ord('S')):
        print("Calibration cancelled; no file was changed.")
        raise SystemExit(1)

    os.makedirs(os.path.dirname(os.path.abspath(outfile)), exist_ok=True)
    np.save(outfile, np.float32(warp_matrix))
    calibration_info_path = os.path.splitext(outfile)[0] + ".json"
    with open(calibration_info_path, "w", encoding="utf-8") as calibration_file:
        json.dump({"capture_size": calibrated_size[0], "capture_fps": calibrated_fps,
                   "output_size": [640, 640]}, calibration_file, indent=2)
    print(f"Saved {camera_name} calibration to {os.path.abspath(outfile)}")
    print(f"Saved calibrated capture size {calibrated_size[0][0]}x{calibrated_size[0][1]} to {os.path.abspath(calibration_info_path)}")

elif args.mode == "divide": 
    filename = pyautogui.prompt("Filename") 
    filename = "output.json" if filename is None else filename+".json"
    outdir = args.outdir
    outfile = os.path.join(outdir, filename)
    source = args.source

    recs = []

    current_point = None
    mouse_pos = None

    def prompt_zone_direction():
        while True:
            zone_direction = pyautogui.prompt("Zone Direction in Degrees")
            if zone_direction is None: return None

            try:
                l = int(zone_direction)
            except:
                continue

            return l

    def handle_point(event, x, y, flags, params):
        global current_point
        global mouse_pos

        if event == cv.EVENT_LBUTTONDOWN:
            if current_point is None:
                current_point = (x, y)
            else:
                rectangle_pts = (current_point, (x, y))

                zone_direction = None
                zone_name = pyautogui.prompt("Name of created zone:")  
                if zone_name is None or zone_name in [z.name for z in recs]:
                    current_point = None  
                    return
                zone_name = zone_name.strip()

                zone_type = pyautogui.confirm(
                    "Select a Zone type: ", 
                    buttons=[zone.name for zone in ZoneType]
                ) 
                if zone_type is None: 
                    current_point = None
                    return

                zone_type = ZoneType[zone_type]
                if zone_type == ZoneType.LEFT_LANE or zone_type == ZoneType.RIGHT_LANE: 
                    zone_direction = prompt_zone_direction()
                    if zone_direction is None: # Returns None as a result of cancellation
                        current_point = None
                        return


                print(f"Zone Name: {zone_name}")
                print(f"Zone Type: {zone_type}")

                if zone_direction is not None:
                    print(f"Zone Direction: {zone_direction}")

                zone = Zone(rectangle_pts[0], rectangle_pts[1], zone_name, zone_type, zone_direction)

                recs.append(zone)
                current_point = None
             
        if event == cv.EVENT_MOUSEMOVE:
            if current_point is not None: 
                mouse_pos = (x, y)
            else:
                mouse_pos = None

    while True:
        top_down = cv.imread("./assets/topdown.png")      
        top_down = cv.resize(top_down, (640, 640))     

        for zone in recs:
            p1 = zone.p1
            p2 = zone.p2
            color = zone.color
        
            top_down  = draw_center_text(top_down, p1, p2, zone.name, cv.FONT_HERSHEY_COMPLEX, 0.5, 1, zone.color)

        if current_point is not None and mouse_pos is not None:
            clr_seed = mouse_pos[0]
            cv.rectangle(top_down, current_point, mouse_pos, get_color(clr_seed), thickness=2)

        cv.imshow("Road Sections", top_down)
        cv.setMouseCallback("Road Sections", handle_point)

        if cv.waitKey(20) & 0xFF == ord('d'):
            break

    recs = [zone.to_dict() for zone in recs]

    if not os.path.exists(outdir):
        os.makedirs(outdir)

    with open(outfile, "w") as file:
        json.dump(recs, file, indent=4)
else:
    print("Invalid mode value (try: gather, train, run, calibrate).")
