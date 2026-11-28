"""VERITAS backend. Run: uvicorn main:app --host 0.0.0.0 --port 8000. The dashboard reads /api/* endpoints and /ws. The FOOT/TOPDOWN CLI pair publishes JPEG frames through the broker; this API relays those frames to connected dashboard clients."""
import asyncio, hashlib, hmac, ipaddress, json, os, platform, re, socket, threading, time, uuid
from pathlib import Path
from contextlib import asynccontextmanager
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.request import Request as UrlRequest, urlopen

from dotenv import load_dotenv
from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles

from models import CameraIn, DetectionIn, ReviewIn, UnregisteredViolationIn, VehicleIn, ViolationIn, normalize_plate
from store import SQLiteStore, make_store
from event_hub import ContractError, EventHub
from jacob_database import initialize as initialize_jacob_database, list_records as list_jacob_records, set_approval as set_jacob_approval, upsert_detections as upsert_jacob_detections
from traffic_signal_store import initialize as initialize_traffic_signal_store, list_history as list_traffic_signal_history
import veritas_contracts as vc  # resolved by event_hub (adds ../../shared/contracts to sys.path)

load_dotenv()
load_dotenv(Path(__file__).resolve().parents[1] / "Camera Bridge" / ".env", override=False)
store = make_store()
# Unregistered violations are always retained in the local SQLite reports DB,
# even if another store mode is configured for the ordinary portal records.
sqlite_violation_reports = SQLiteStore()
hub = EventHub(store, engine_timeout=int(os.getenv("ENGINE_TIMEOUT_SECONDS", "30")))
INGEST_KEY = os.getenv("INGEST_KEY", "")
def _apps_script_url():
    configured = os.getenv("BACKEND_URL", "").strip()
    if configured:
        return configured
    # The admin site and its local camera relay must write to the same Sheet.
    # Use the site's existing URL as the default instead of silently disabling
    # violation delivery when API/.env has no BACKEND_URL entry.
    config_path = Path(__file__).resolve().parents[2] / "Website" / "public" / "legacy" / "assets" / "js" / "veritas-config.js"
    try:
        source = config_path.read_text(encoding="utf-8")
    except OSError:
        return ""
    match = re.search(r'window\.VERITAS_API_URL\s*=\s*["\'](https://script\.google\.com/macros/s/[^"\']+/exec)["\']', source)
    return match.group(1) if match else ""


APPS_SCRIPT_URL = _apps_script_url()
PUBLIC_API_URL = os.getenv("VERITAS_PUBLIC_API_URL", "http://127.0.0.1:8000").strip().rstrip("/")
ADMIN_TOKEN = os.getenv("ADMIN_TOKEN", "")
DEDUPE_SECONDS = int(os.getenv("DEDUPE_SECONDS", "30"))
# When true, the new AI read endpoints need the admin token (X-Admin-Token header, or ?token= for the live stream).
PROTECT_READS = os.getenv("PROTECT_AI_READS", "").lower() in ("1", "true", "yes")
CORS_ORIGINS = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "*").split(",") if origin.strip()]
CAMERA_TIMEOUT = 30  # seconds without a heartbeat -> "Disconnected"
# Live AI engine reports are independent of the FOOT/TOPDOWN camera frame relay.
# No state for this many seconds -> the dashboard shows the AI service as OFFLINE.
AI_STATE_TIMEOUT = float(os.getenv("AI_STATE_TIMEOUT_SECONDS", "6"))
TRAFFIC_CONTROLLER_URL = os.getenv("TRAFFIC_CONTROLLER_URL", "").strip().rstrip("/")
TRAFFIC_CONTROLLER_TIMEOUT = float(os.getenv("TRAFFIC_CONTROLLER_TIMEOUT_SECONDS", "2"))

_ws_clients = set()
_ws_loop = None
_ws_send_lock = None
_zmq_shutdown = threading.Event()
_frame_lock = threading.Lock()
_latest_camera_frames = {}
_apps_script_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="veritas-sheets-relay")
_apps_script_lock = threading.Lock()
_apps_script_pending = set()
_apps_script_delivered = set()
_apps_script_shutdown = threading.Event()
_apps_script_wake = threading.Event()
_apps_script_sync_thread = None
_apps_script_last_camera_heartbeat = {}
_jacob_violation_lock = threading.Lock()
_jacob_violation_ids = set()
_foot_track_by_topdown = {}
_relay_config_warning_shown = False

if not APPS_SCRIPT_URL:
    print("[SHEETS RELAY] Disabled: set BACKEND_URL in API/.env or configure the website Apps Script URL.", flush=True)
elif not INGEST_KEY:
    print("[SHEETS RELAY] Disabled: INGEST_KEY is missing from API/.env.", flush=True)
else:
    print("[SHEETS RELAY] Apps Script delivery is configured; pending violations will be sent to the website Sheet.", flush=True)


def _post_apps_script(payload):
    """Relay camera records into the Apps Script/Sheets system the website actually reads."""
    if not APPS_SCRIPT_URL:
        raise RuntimeError("BACKEND_URL is not configured for the Apps Script relay")
    if not INGEST_KEY:
        raise RuntimeError("INGEST_KEY is not configured for the Apps Script relay")
    body = {**payload, "key": INGEST_KEY}
    request = UrlRequest(APPS_SCRIPT_URL, data=json.dumps(body, allow_nan=False).encode("utf-8"),
                         headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST")
    with urlopen(request, timeout=12) as response:
        result = json.loads(response.read().decode("utf-8"))
    if isinstance(result, dict) and result.get("error"):
        raise RuntimeError(str(result.get("error")))
    return result


def _queue_apps_script(payload, dedupe_key):
    """Retry transient relay failures without slowing camera capture or the ZMQ listener."""
    global _relay_config_warning_shown
    if hasattr(store, "enqueue_apps_script"):
        try:
            store.enqueue_apps_script(payload, dedupe_key)
        except Exception as exc:  # noqa: BLE001
            print(f"[SHEETS RELAY] Could not queue {payload.get('path', 'camera record')} locally: {exc}", flush=True)
            return
        if (not APPS_SCRIPT_URL or not INGEST_KEY) and not _relay_config_warning_shown:
            missing = "BACKEND_URL" if not APPS_SCRIPT_URL else "INGEST_KEY"
            print(f"[SHEETS RELAY] {missing} is not configured; records are queued in SQLite until it is set.", flush=True)
            _relay_config_warning_shown = True
        _apps_script_wake.set()
        return
    if not APPS_SCRIPT_URL or not INGEST_KEY:
        if not _relay_config_warning_shown:
            missing = "BACKEND_URL" if not APPS_SCRIPT_URL else "INGEST_KEY"
            print(f"[SHEETS RELAY] Cannot deliver {payload.get('path', 'camera record')} to the website: {missing} is not configured.", flush=True)
            _relay_config_warning_shown = True
        return
    with _apps_script_lock:
        if dedupe_key in _apps_script_pending or dedupe_key in _apps_script_delivered:
            return
        _apps_script_pending.add(dedupe_key)

    def send_with_retry():
        last_error = None
        for delay in (0, 1, 3):
            if delay:
                time.sleep(delay)
            try:
                return _post_apps_script(payload)
            except Exception as exc:  # noqa: BLE001
                last_error = exc
        raise RuntimeError(str(last_error or "Apps Script relay failed"))

    future = _apps_script_pool.submit(send_with_retry)

    def finished(result):
        try:
            result.result()
        except Exception as exc:  # noqa: BLE001
            print(f"[SHEETS RELAY] Could not save {payload.get('path', 'camera record')}: {exc}")
        else:
            with _apps_script_lock:
                _apps_script_delivered.add(dedupe_key)
        finally:
            with _apps_script_lock:
                _apps_script_pending.discard(dedupe_key)

    future.add_done_callback(finished)


def _apps_script_outbox_worker():
    """Send the durable SQLite outbox to Apps Script without blocking local writes."""
    while not _apps_script_shutdown.is_set():
        if not APPS_SCRIPT_URL or not INGEST_KEY:
            _apps_script_wake.wait(10)
            _apps_script_wake.clear()
            continue
        try:
            pending = store.pending_apps_script(20)
        except Exception as exc:  # noqa: BLE001
            print(f"[SHEETS RELAY] Could not read the SQLite outbox: {exc}", flush=True)
            _apps_script_shutdown.wait(5)
            continue
        if not pending:
            _apps_script_wake.wait(2)
            _apps_script_wake.clear()
            continue
        for item in pending:
            if _apps_script_shutdown.is_set():
                break
            try:
                _post_apps_script(item["payload"])
                store.mark_apps_script_delivered(item["outbox_id"])
            except Exception as exc:  # noqa: BLE001
                try:
                    store.mark_apps_script_failed(item["outbox_id"], exc)
                except Exception as queue_error:  # noqa: BLE001
                    print(f"[SHEETS RELAY] Could not record retry state: {queue_error}", flush=True)
                print(f"[SHEETS RELAY] Could not sync {item['payload'].get('path', 'record')}; it remains queued in SQLite: {exc}", flush=True)
                break


def _camera_public_evidence(path):
    value = str(path or "").strip()
    if not value:
        return ""
    if value.startswith("https://") or value.startswith("http://"):
        return value
    if not value.startswith("/captures/"):
        return ""
    return PUBLIC_API_URL + value


def _persist_jacob_violation_candidate(event):
    """Turn Jacob's actual broker violation transition into a pending VERITAS record."""
    if not isinstance(event, dict):
        return
    source_id = str(event.get("source_event_id") or "")
    if not source_id.startswith("JAC-"):
        return
    violation_type = str(event.get("violation_type") or "").strip().upper()
    timestamp = str(event.get("timestamp") or now_iso())
    try:
        datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except ValueError:
        timestamp = now_iso()

    foot_track_id = str(event.get("foot_track_id") or _foot_track_by_topdown.get(str(event.get("track_id") or "")) or "")
    detection = next((row for row in reversed(store.list("Detections"))
                     if str(row.get("camera_id", "")).upper() == "FOOT"
                     and foot_track_id
                     and str(row.get("track_id")) == foot_track_id), None)
    plate = normalize_plate(str(detection.get("plate_number") or "")) if detection else ""
    evidence = _camera_public_evidence((detection or {}).get("evidence_url") or event.get("evidence_url"))
    try:
        occurred = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except ValueError:
        occurred = datetime.now(timezone.utc)
    date_value = occurred.strftime("%Y-%m-%d")
    time_value = occurred.strftime("%H:%M:%S")
    row = next((item for item in store.list("Violations") if str(item.get("source_event_id") or "") == source_id), None)
    if row:
        if str(row.get("review_status") or "Pending") != "Pending":
            return
        updates = {}
        if plate and not row.get("plate_number"):
            updates["plate_number"] = plate
        if evidence and not row.get("evidence_url"):
            updates["evidence_url"] = evidence
        if updates:
            store.update("Violations", "source_event_id", source_id, updates)
            row.update(updates)
    else:
        digest = hashlib.sha256(source_id.encode("utf-8")).hexdigest()[:8].upper()
        row = {"violation_id": "JAC-" + digest, "plate_number": plate, "violation_type": violation_type,
               "date": date_value, "time": time_value, "location": str(event.get("location") or "main_intersection"),
               "camera_id": str(event.get("camera_id") or "TOPDOWN"), "ai_confidence": "",
               "evidence_url": evidence, "review_status": "Pending", "reviewer": "", "remarks": "",
               "source_event_id": source_id, "reviewed_at": ""}
        store.append("Violations", row)
        with _jacob_violation_lock:
            _jacob_violation_ids.add(source_id)

    relay = {**row, "path": "ingest/violation", "source_event_id": source_id,
             "violation_type": violation_type, "timestamp": timestamp, "plate_number": plate,
             "evidence_url": evidence, "camera_id": str(event.get("camera_id") or "TOPDOWN")}
    # The Apps Script candidate operation is idempotent on source_event_id and can safely enrich pending rows.
    relay_key = "violation:" + source_id + ":" + plate + ":" + evidence
    _queue_apps_script(relay, relay_key)


async def _ws_broadcast_json(message):
    async with _ws_send_lock:
        stale = []
        for client in tuple(_ws_clients):
            try:
                await asyncio.wait_for(client.send_json(message), timeout=1)
            except Exception:
                stale.append(client)
        for client in stale:
            _ws_clients.discard(client)


async def _ws_broadcast_frame(camera_id, frame):
    async with _ws_send_lock:
        stale = []
        for client in tuple(_ws_clients):
            try:
                await asyncio.wait_for(client.send_json({"type": "frame", "camera_id": camera_id}), timeout=1)
                await asyncio.wait_for(client.send_bytes(frame), timeout=1)
            except Exception:
                stale.append(client)
        for client in stale:
            _ws_clients.discard(client)


def _zmq_listener(loop):
    """Relay real camera frames and broker JSON messages from the local camera pair."""
    try:
        import zmq
    except ImportError:
        print("[WS] pyzmq is missing; WebSocket relay is unavailable.")
        return
    context = zmq.Context()
    subscriber = context.socket(zmq.SUB)
    subscriber.setsockopt(zmq.SUBSCRIBE, b"")
    subscriber.connect(os.getenv("VERITAS_ZMQ_URL", "tcp://127.0.0.1:5556"))
    try:
        while not _zmq_shutdown.is_set():
            if not subscriber.poll(500):
                continue
            parts = subscriber.recv_multipart()
            if len(parts) == 1:
                try:
                    message = json.loads(parts[0].decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    continue
                if message.get("type") == "state_snapshot" and message.get("source") == "TOPDOWN":
                    try:
                        upsert_jacob_detections(message.get("leanbots", []))
                    except Exception as exc:
                        print("[JACOB DB] Could not persist Leanbot snapshot:", exc)
                    for event in message.get("violation_events", []):
                        try:
                            _persist_jacob_violation_candidate(event)
                        except Exception as exc:  # noqa: BLE001
                            print("[VIOLATION RELAY] Could not persist Jacob candidate:", exc)
                elif message.get("type") == "foot_snapshot":
                    # Cross-camera association identifies which FOOT OCR record belongs to a TOPDOWN track.
                    for topdown_id, match in (message.get("matches") or {}).items():
                        foot_id = str((match or {}).get("foot_track_id") or "")
                        if topdown_id and foot_id:
                            with _jacob_violation_lock:
                                _foot_track_by_topdown[str(topdown_id)] = foot_id
                if _ws_clients:
                    asyncio.run_coroutine_threadsafe(_ws_broadcast_json(message), loop)
            elif len(parts) == 3 and parts[0] == b"frame":
                camera_id, frame = parts[1].decode("utf-8", "replace"), parts[2]
                with _frame_lock:
                    _latest_camera_frames[camera_id.upper()] = (time.monotonic(), frame)
                if _ws_clients:
                    asyncio.run_coroutine_threadsafe(_ws_broadcast_frame(camera_id, frame), loop)
    except Exception as exc:
        if not _zmq_shutdown.is_set():
            print(f"[WS] ZeroMQ listener stopped: {exc}")
    finally:
        subscriber.close(linger=0)
        context.term()


@asynccontextmanager
async def lifespan(app):
    global _ws_loop, _ws_send_lock, _apps_script_sync_thread
    _ws_loop = asyncio.get_running_loop()
    _ws_send_lock = asyncio.Lock()
    initialize_jacob_database()
    initialize_traffic_signal_store()
    _apps_script_shutdown.clear()
    if hasattr(store, "pending_apps_script"):
        _apps_script_sync_thread = threading.Thread(
            target=_apps_script_outbox_worker, daemon=True, name="veritas-sheets-outbox"
        )
        _apps_script_sync_thread.start()
    _zmq_shutdown.clear()
    listener = threading.Thread(target=_zmq_listener, args=(_ws_loop,), daemon=True, name="veritas-zmq-ws")
    listener.start()
    yield
    _zmq_shutdown.set()
    listener.join(timeout=2)
    _apps_script_shutdown.set()
    _apps_script_wake.set()
    if _apps_script_sync_thread:
        _apps_script_sync_thread.join(timeout=2)
        _apps_script_sync_thread = None
    _ws_loop = None


app = FastAPI(title="VERITAS API", lifespan=lifespan)
EVIDENCE_DIR = Path(__file__).resolve().parent / "captures"
EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/captures", StaticFiles(directory=EVIDENCE_DIR), name="captures")
# "*" lets admin.html work when opened by double-click. Tighten this when you host it.
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["*"], allow_headers=["*"])


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    if PROTECT_READS:
        token = ws.query_params.get("token", "")
        if not ADMIN_TOKEN or not hmac.compare_digest(token, ADMIN_TOKEN):
            await ws.close(code=1008, reason="Administrator token required")
            return
    await ws.accept()
    _ws_clients.add(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        _ws_clients.discard(ws)

_seen: dict = {}
_seen_lock = threading.Lock()
_traffic_lock = threading.Lock()
_traffic_events = deque(maxlen=20)
_traffic_last_observed = None


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def raspberry_pi_host():
    """Report the actual host; only label a Raspberry Pi when the OS identifies one."""
    model = ""
    for path in ("/proc/device-tree/model", "/sys/firmware/devicetree/base/model"):
        try:
            with open(path, "rb") as device_model:
                model = device_model.read().replace(b"\x00", b"").decode("utf-8", "replace").strip()
            if model:
                break
        except OSError:
            pass
    if not model and os.path.isfile("/proc/cpuinfo"):
        try:
            with open("/proc/cpuinfo", encoding="utf-8", errors="replace") as cpuinfo:
                for line in cpuinfo:
                    if line.lower().startswith(("model name", "hardware", "model")):
                        model = line.split(":", 1)[-1].strip()
                        if "raspberry pi" in model.lower():
                            break
        except OSError:
            pass
    is_pi = "raspberry pi" in model.lower()
    is_pi5 = is_pi and "raspberry pi 5" in model.lower()
    return {"is_raspberry_pi": is_pi, "is_raspberry_pi_5": is_pi5, "model": model or platform.platform(),
            "system": platform.system(), "machine": platform.machine(), "hostname": socket.gethostname(),
            "status": "ONLINE" if is_pi5 else "OTHER RASPBERRY PI" if is_pi else "OTHER HOST"}


def require_ingest(x_api_key: str = Header(default="")):
    if not INGEST_KEY:
        raise HTTPException(503, "INGEST_KEY is not set on the server.")
    if not hmac.compare_digest(x_api_key, INGEST_KEY):
        raise HTTPException(401, "Bad API key.")


def require_admin(x_admin_token: str = Header(default="")):
    # If ADMIN_TOKEN is empty we allow it, which is only OK while bound to 127.0.0.1.
    if ADMIN_TOKEN and not hmac.compare_digest(x_admin_token, ADMIN_TOKEN):
        raise HTTPException(401, "Admin token required.")


def require_detection_delete_admin(x_admin_token: str = Header(default="")):
    """Accept the API's configured admin token or verify the driver's portal admin session with Apps Script."""
    if ADMIN_TOKEN and hmac.compare_digest(x_admin_token, ADMIN_TOKEN):
        return
    if APPS_SCRIPT_URL and x_admin_token:
        try:
            payload = json.dumps({"path": "portal/admin/me", "token": x_admin_token}).encode("utf-8")
            request = UrlRequest(APPS_SCRIPT_URL, data=payload, headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST")
            with urlopen(request, timeout=6) as response:
                result = json.loads(response.read().decode("utf-8"))
            if isinstance(result, dict) and result.get("role") in {"admin", "super_admin"}:
                return
        except Exception:
            pass
    if not ADMIN_TOKEN and not APPS_SCRIPT_URL:
        return  # local development without configured credentials, consistent with require_admin
    raise HTTPException(401, "Administrator portal session required.")


def read_guard(x_admin_token: str = Header(default=""), token: str = Query(default="")):
    """Optional protection for the AI read endpoints (PROTECT_AI_READS=true). EventSource cannot set headers, hence ?token=."""
    if PROTECT_READS:
        given = x_admin_token or token
        if not ADMIN_TOKEN or not hmac.compare_digest(given, ADMIN_TOKEN):
            raise HTTPException(401, "Admin token required.")


# ---------------- read endpoints (used by the dashboard) ----------------
@app.get("/api/health")
def health():
    return {"ok": True, "storage": os.getenv("STORAGE", "sqlite")}


def _require_local_dashboard(request: Request):
    """Keep Jacob's local dashboard controls bound to the machine hosting VERITAS."""
    host = request.client.host if request.client else ""
    try:
        if not ipaddress.ip_address(host).is_loopback:
            raise HTTPException(403, "Local dashboard access only")
    except ValueError as exc:
        raise HTTPException(403, "Local dashboard access only") from exc


def _broker_traffic_command(command: dict):
    try:
        import zmq
        context = zmq.Context.instance()
        control = context.socket(zmq.REQ)
        control.setsockopt(zmq.LINGER, 0)
        control.setsockopt(zmq.SNDTIMEO, 2000)
        control.setsockopt(zmq.RCVTIMEO, 2000)
        try:
            control.connect(os.getenv("VERITAS_BROKER_CONTROL_URL", "tcp://127.0.0.1:5557"))
            control.send_json(command)
            return control.recv_json()
        finally:
            control.close(linger=0)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503, f"Traffic broker is unavailable: {exc}") from exc


@app.get("/api/traffic/road-states", dependencies=[Depends(require_detection_delete_admin)])
def jacob_traffic_states():
    return _broker_traffic_command({"command": "get_traffic_states"})


@app.get("/api/traffic/road-states/history", dependencies=[Depends(require_detection_delete_admin)])
def traffic_signal_history(limit: int = Query(100, ge=1, le=1000)):
    return {"records": list_traffic_signal_history(limit)}


@app.post("/api/traffic-state", dependencies=[Depends(require_detection_delete_admin)])
def jacob_set_traffic_state(payload: dict = Body(...)):
    checker_id = payload.get("checker_id")
    state = str(payload.get("state", "")).upper()
    if not isinstance(checker_id, str) or state not in {"RED", "GREEN"}:
        raise HTTPException(422, "Expected checker_id and state (RED or GREEN)")
    result = _broker_traffic_command({"command": "set_traffic_state", "checker_id": checker_id, "state": state})
    if not result.get("ok"):
        raise HTTPException(400, result.get("error", "State update failed"))
    return result


@app.get("/api/database/leanbots")
def jacob_leanbot_records(request: Request):
    _require_local_dashboard(request)
    return {"records": list_jacob_records()}


@app.post("/api/database/leanbots/{leanbot_id}/approval")
def jacob_update_leanbot_approval(request: Request, leanbot_id: str, payload: dict = Body(...)):
    _require_local_dashboard(request)
    approval = payload.get("approval")
    if approval not in {"approved", "rejected", "pending"}:
        raise HTTPException(422, "Approval must be approved, rejected, or pending")
    if not set_jacob_approval(leanbot_id, approval):
        raise HTTPException(404, "Leanbot record not found")
    return {"ok": True, "leanbot_id": leanbot_id, "approval": approval}


def _traffic_controller_request(path: str, payload: dict | None = None):
    """Proxy only known controller routes; the Raspberry Pi owns GPIO and phase timing."""
    if not TRAFFIC_CONTROLLER_URL:
        raise HTTPException(503, "TRAFFIC_CONTROLLER_URL is not configured.")
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    request = UrlRequest(
        TRAFFIC_CONTROLLER_URL + path,
        data=body,
        headers={"Content-Type": "application/json"} if body is not None else {},
        method="POST" if body is not None else "GET",
    )
    try:
        with urlopen(request, timeout=TRAFFIC_CONTROLLER_TIMEOUT) as response:
            result = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        try:
            detail = json.loads(exc.read().decode("utf-8")).get("error", "Controller rejected the request.")
        except Exception:
            detail = "Controller rejected the request."
        raise HTTPException(502, f"Traffic controller HTTP {exc.code}: {detail}")
    except (URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        raise HTTPException(503, f"Traffic controller is unreachable: {exc}")
    if not isinstance(result, dict):
        raise HTTPException(502, "Traffic controller returned an invalid status response.")
    return result


@app.get("/api/traffic/status", dependencies=[Depends(read_guard)])
def traffic_status():
    """Return actual status from the Raspberry Pi controller, or explicit offline/unconfigured state."""
    global _traffic_last_observed
    if not TRAFFIC_CONTROLLER_URL:
        return {"configured": False, "connected": False, "controller_status": "NOT CONFIGURED",
                "error": "Set TRAFFIC_CONTROLLER_URL to the Raspberry Pi controller address.",
                "signal": "UNKNOWN", "phase": "", "mode": "UNKNOWN", "remaining_seconds": None,
                "message": "No controller data received.", "pedestrian_status": "NOT REPORTED",
                "hardware_status": "Not reported", "events": list(reversed(_traffic_events))}
    try:
        observed = _traffic_controller_request("/api/status")
        mode = str(observed.get("mode", "")).upper()
        signal = str(observed.get("signal", "")).upper()
        phase = str(observed.get("phase", ""))
        if mode not in {"AUTO", "MANUAL"} or signal not in {"RED", "YELLOW", "GREEN"}:
            raise HTTPException(502, "Controller status did not contain a valid mode and signal.")
        remaining = observed.get("remaining")
        remaining = max(0, int(remaining)) if remaining is not None and mode == "AUTO" else None
        message = str(observed.get("message", ""))
        fingerprint = (mode, signal, phase, message)
        with _traffic_lock:
            if fingerprint != _traffic_last_observed:
                _traffic_events.append({"timestamp": now_iso(), "mode": mode, "signal": signal,
                                        "phase": phase, "message": message})
                _traffic_last_observed = fingerprint
            events = list(reversed(_traffic_events))
        return {"configured": True, "connected": True, "controller_status": "CONNECTED",
                "mode": mode, "signal": signal, "phase": phase, "remaining_seconds": remaining,
                "message": message, "pedestrian_status": "NOT REPORTED",
                "hardware_status": "Controller API responding; the supplied module does not expose electrical output readback.",
                "events": events, "observed_at": now_iso()}
    except HTTPException as exc:
        return {"configured": True, "connected": False, "controller_status": "OFFLINE",
                "error": exc.detail, "signal": "UNKNOWN", "phase": "", "mode": "UNKNOWN",
                "remaining_seconds": None, "message": "Controller status unavailable.",
                "pedestrian_status": "NOT REPORTED", "hardware_status": "Not reachable",
                "events": list(reversed(_traffic_events))}


def _traffic_controller_action(path: str, payload: dict | None = None):
    return _traffic_controller_request(path, payload or {})


@app.post("/api/traffic/mode", dependencies=[Depends(require_admin)])
def traffic_mode(payload: dict = Body(...)):
    return _traffic_controller_action("/api/mode", payload)


@app.post("/api/traffic/signal", dependencies=[Depends(require_admin)])
def traffic_signal(payload: dict = Body(...)):
    return _traffic_controller_action("/api/signal", payload)


@app.post("/api/traffic/extra-stop", dependencies=[Depends(require_admin)])
def traffic_extra_stop():
    return _traffic_controller_action("/api/extra-stop")


@app.post("/api/traffic/emergency-stop", dependencies=[Depends(require_admin)])
def traffic_emergency_stop():
    return _traffic_controller_action("/api/emergency-stop")


@app.get("/api/vehicles")
def vehicles():
    return store.list("Vehicles")


@app.get("/api/detections")
def detections():
    return sorted(store.list("Detections"), key=lambda r: str(r.get("timestamp")), reverse=True)[:500]


@app.delete("/api/detections/{detection_id}", dependencies=[Depends(require_detection_delete_admin)])
def delete_detection(detection_id: str):
    rec = next((r for r in store.list("Detections") if str(r.get("detection_id")) == detection_id), None)
    if not rec:
        raise HTTPException(404, "Detection not found.")
    if normalize_plate(rec.get("plate_number")):
        raise HTTPException(409, "Only detections without a readable plate can be deleted here.")
    store.delete("Detections", "detection_id", detection_id)
    store.append("AuditLog", {"timestamp": now_iso(), "action": "Detection deleted", "record_id": detection_id,
                              "reviewer": "admin", "remarks": "Unread detection removed from activity."})
    return {"ok": True, "detection_id": detection_id}


@app.get("/api/violations/unregistered", dependencies=[Depends(require_detection_delete_admin)])
def unregistered_violations():
    return sorted((row for row in sqlite_violation_reports.list("Violations") if str(row.get("review_status", "")).lower() == "unregistered"),
                  key=lambda row: f"{row.get('date')} {row.get('time')}", reverse=True)


@app.post("/api/violations/unregistered", dependencies=[Depends(require_detection_delete_admin)])
def save_unregistered_violation(v: UnregisteredViolationIn):
    plate = normalize_plate(v.plate_number)
    if len(plate.replace(" ", "")) < 4:
        raise HTTPException(422, "Enter the exact vehicle plate number.")
    row = {**v.model_dump(), "plate_number": plate, "review_status": "Unregistered",
           "reviewed_at": now_iso(), "remarks": v.remarks or "No verified portal vehicle matched; retained in local SQLite reports."}
    existing = next((item for item in sqlite_violation_reports.list("Violations") if str(item.get("violation_id")) == v.violation_id), None)
    if existing:
        if str(existing.get("review_status", "")).lower() not in {"pending", "unregistered"}:
            raise HTTPException(409, f"This violation is already {existing.get('review_status')}.")
        sqlite_violation_reports.update("Violations", "violation_id", v.violation_id, row)
    else:
        sqlite_violation_reports.append("Violations", row)
    if not existing or str(existing.get("review_status", "")).lower() != "unregistered":
        sqlite_violation_reports.append("AuditLog", {"timestamp": now_iso(), "action": "Unregistered violation saved locally",
                                                       "record_id": v.violation_id, "reviewer": v.reviewer,
                                                       "remarks": f"Plate {plate}; {row['remarks']}"})
    return row


@app.get("/api/violations")
def violations():
    return sorted(store.list("Violations"), key=lambda r: f"{r.get('date')} {r.get('time')}", reverse=True)


@app.get("/api/cameras")
def cameras():
    out = []
    for c in store.list("Cameras"):
        try:
            age = time.time() - datetime.fromisoformat(str(c["last_seen"])).timestamp()
        except Exception:
            age = 1e9
        out.append({**c, "status": "Connected" if age < CAMERA_TIMEOUT else "Disconnected"})
    return out


@app.get("/api/cameras/{camera_id}/health")
def camera_stream_health(camera_id: str):
    """Report whether the broker has recently relayed a real JPEG from this camera."""
    key = camera_id.strip().upper()
    if key not in {"FOOT", "TOPDOWN"}:
        raise HTTPException(404, "Unknown camera. Use FOOT or TOPDOWN.")
    with _frame_lock:
        frame = _latest_camera_frames.get(key)
    age = round(time.monotonic() - frame[0], 2) if frame else None
    return {"camera_id": key, "online": age is not None and age <= 8, "last_frame_age_seconds": age}


@app.get("/api/cameras/{camera_id}/stream")
def camera_stream(camera_id: str):
    """Serve the latest live broker JPEGs as MJPEG for the legacy and React dashboards."""
    key = camera_id.strip().upper()
    if key not in {"FOOT", "TOPDOWN"}:
        raise HTTPException(404, "Unknown camera. Use FOOT or TOPDOWN.")

    def frames():
        last_frame_time = 0.0
        while True:
            with _frame_lock:
                entry = _latest_camera_frames.get(key)
            if entry and entry[0] > last_frame_time:
                last_frame_time, jpeg = entry
                yield b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(jpeg)).encode("ascii") + b"\r\n\r\n" + jpeg + b"\r\n"
            else:
                time.sleep(1 / 120)

    return StreamingResponse(frames(), media_type="multipart/x-mixed-replace; boundary=frame", headers={"Cache-Control": "no-store, no-cache, must-revalidate", "X-Accel-Buffering": "no"})


# ---------------- admin actions ----------------
@app.post("/api/vehicles", dependencies=[Depends(require_admin)])
def register_vehicle(v: VehicleIn):
    plate = normalize_plate(v.plate_number)
    if any(normalize_plate(str(r["plate_number"])) == plate for r in store.list("Vehicles")):
        raise HTTPException(409, "That plate is already registered.")
    row = {**v.model_dump(), "plate_number": plate, "last_location": "", "last_detection": ""}
    store.append("Vehicles", row)
    return row


@app.delete("/api/vehicles/{leanbot_id}", dependencies=[Depends(require_admin)])
def unregister_vehicle(leanbot_id: str):
    # Only removes the registration. Past detections and violations stay on record.
    if not store.delete("Vehicles", "leanbot_id", leanbot_id):
        raise HTTPException(404, "Vehicle not found.")
    store.append("AuditLog", {"timestamp": now_iso(), "action": "Unregistered", "record_id": leanbot_id,
                              "reviewer": "Admin", "remarks": ""})
    return {"ok": True}


@app.post("/api/violations", dependencies=[Depends(require_admin)])
def create_violation(v: ViolationIn):
    n = now_iso()
    row = {"violation_id": "VIO-" + uuid.uuid4().hex[:8].upper(), **v.model_dump(),
           "plate_number": normalize_plate(v.plate_number), "date": n[:10], "time": n[11:19],
           "review_status": "Pending", "reviewer": "", "remarks": "", "source_event_id": "", "reviewed_at": ""}
    store.append("Violations", row)
    return row


def _review(vid: str, status: str, r: ReviewIn):
    rec = next((x for x in store.list("Violations") if x["violation_id"] == vid), None)
    if not rec:
        raise HTTPException(404, "Violation not found.")
    if rec["review_status"] != "Pending":
        raise HTTPException(409, f"Already {rec['review_status']}.")
    if status == "Rejected" and not r.remarks.strip():
        raise HTTPException(422, "A remark is required to reject.")
    upd = {"review_status": status, "reviewer": r.reviewer, "remarks": r.remarks, "reviewed_at": now_iso()}
    store.update("Violations", "violation_id", vid, upd)
    store.append("AuditLog", {"timestamp": now_iso(), "action": status, "record_id": vid,
                              "reviewer": r.reviewer, "remarks": r.remarks})
    return {**rec, **upd}


@app.post("/api/violations/{vid}/approve", dependencies=[Depends(require_admin)])
def approve(vid: str, r: ReviewIn):
    return _review(vid, "Confirmed", r)


@app.post("/api/violations/{vid}/reject", dependencies=[Depends(require_admin)])
def reject(vid: str, r: ReviewIn):
    return _review(vid, "Rejected", r)


# ---------------- ingest endpoints (used by the AI bridge) ----------------
@app.post("/api/ingest/camera", dependencies=[Depends(require_ingest)])
def camera_heartbeat(c: CameraIn):
    row = {**c.model_dump(), "last_seen": now_iso()}
    if not store.update("Cameras", "camera_id", c.camera_id, {k: v for k, v in row.items() if v != "" or k == "last_seen"}):
        store.append("Cameras", row)
    # The bridge runs the Leanbot model, so its camera heartbeat is the only Leanbot liveness signal available today.
    try:
        hub.heartbeat({"engine": "leanbot", "instance_id": ("bridge:" + c.camera_id)[:64], "status": "ok",
                       "camera_ids": [c.camera_id], "details": {"source": "bridge camera heartbeat"}})
    except Exception as e:  # noqa: BLE001  (never break the existing camera endpoint)
        print("VERITAS: could not record Leanbot engine heartbeat:", e)
    _queue_apps_script({"path": "ingest/camera", "camera_id": c.camera_id, "location": c.location,
                        "stream_url": c.stream_url}, f"camera:{c.camera_id}:{int(time.time() // 25)}")
    return {"ok": True}


@app.post("/api/ingest/detection", dependencies=[Depends(require_ingest)])
def ingest_detection(d: DetectionIn):
    # Repeated updates for a live track enrich its original record with a real
    # plate crop/OCR result without creating one activity row per video frame.
    if d.track_id is not None:
        k, t = (d.camera_id, d.track_id), time.time()
        with _seen_lock:
            if t - _seen.get(k, 0) < DEDUPE_SECONDS:
                find_track = getattr(store, "find_detection_by_track", None)
                if find_track:
                    existing = find_track(d.camera_id, d.track_id)
                else:
                    existing = next((r for r in reversed(store.list("Detections"))
                                     if str(r.get("camera_id")) == str(d.camera_id)
                                     and str(r.get("track_id")) == str(d.track_id)), None)
                if existing:
                    plate = normalize_plate(d.plate_number)
                    updates = {}
                    if plate and not existing.get("plate_number"):
                        updates.update(plate_number=plate, plate_text_source=d.plate_text_source,
                                       plate_confidence=round(d.plate_confidence, 3) if d.plate_confidence is not None else "")
                    if d.evidence_url and not existing.get("evidence_url"):
                        updates["evidence_url"] = d.evidence_url
                    if d.plate_box:
                        updates["plate_box"] = d.plate_box
                    if updates:
                        store.update("Detections", "detection_id", existing["detection_id"], updates)
                    payload = d.model_dump(exclude_none=True)
                    payload["path"] = "ingest/detection"
                    _queue_apps_script(payload, f"detection:{d.camera_id}:{d.run_id}:{d.track_id}:{d.evidence_url}:{normalize_plate(d.plate_number)}")
                    return {"status": "updated" if updates else "duplicate",
                            "detection_id": existing["detection_id"]}
                payload = d.model_dump(exclude_none=True)
                payload["path"] = "ingest/detection"
                _queue_apps_script(payload, f"detection:{d.camera_id}:{d.run_id}:{d.track_id}:{d.evidence_url}:{normalize_plate(d.plate_number)}")
                return {"status": "duplicate"}
            _seen[k] = t
    ts = d.timestamp or now_iso()
    plate = normalize_plate(d.plate_number)
    row = {"detection_id": "DET-" + uuid.uuid4().hex[:8].upper(), "timestamp": ts, "camera_id": d.camera_id,
           "leanbot_label": d.leanbot_label, "leanbot_confidence": round(d.leanbot_confidence, 3),
           "plate_number": plate, "evidence_url": d.evidence_url,
           "plate_confidence": "" if d.plate_confidence is None else round(d.plate_confidence, 3),
           "plate_text_source": d.plate_text_source, "track_id": d.track_id if d.track_id is not None else "",
           "leanbot_box": d.leanbot_box or "", "plate_box": d.plate_box or ""}
    store.append("Detections", row)
    if plate:
        veh = next((v for v in store.list("Vehicles") if normalize_plate(str(v["plate_number"])) == plate), None)
        if veh:
            loc = next((c["location"] for c in store.list("Cameras") if c["camera_id"] == d.camera_id), "")
            store.update("Vehicles", "leanbot_id", veh["leanbot_id"], {"last_detection": ts, "last_location": loc})
    # Mirror into the combined event feed. A failure here must never lose the detection that is already saved.
    try:
        hub.ingest_event(vc.from_leanbot_detection(row))
    except Exception as e:  # noqa: BLE001
        print("VERITAS: could not mirror detection into the event feed:", e)
    payload = d.model_dump(exclude_none=True)
    payload["path"] = "ingest/detection"
    _queue_apps_script(payload, f"detection:{d.camera_id}:{d.run_id}:{d.track_id}:{d.evidence_url}:{plate}")
    return {"status": "saved", "detection_id": row["detection_id"]}


# ---------------- unified AI pipeline: live state (one model -> Leanbot + Pedestrian) ----------------
AI_CATEGORIES = ("leanbot", "pedestrian", "plate")
_live: dict = {}                      # camera_id -> {"state": cleaned message, "recv": epoch seconds}
_live_lock = threading.Lock()
_hb_sent: dict = {}                   # engine -> epoch of the last heartbeat derived from a live state


def _num(v, lo=None, hi=None):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    if (lo is not None and v < lo) or (hi is not None and v > hi):
        return None
    return float(v)


def _clean_ai_state(raw: dict):
    """Validate one live-state message from the unified pipeline. Returns (clean, errors)."""
    errs = []
    cam = str(raw.get("camera_id") or "").strip()
    if not cam or len(cam) > 64:
        errs.append("camera_id is required (max 64 characters)")
    classes = raw.get("classes", [])
    if not isinstance(classes, list) or not all(isinstance(c, str) for c in classes):
        errs.append("classes must be a list of class names")
        classes = []
    dets_in = raw.get("detections", [])
    if not isinstance(dets_in, list) or len(dets_in) > 300:
        errs.append("detections must be a list (max 300)")
        dets_in = []
    dets = []
    for i, d in enumerate(dets_in):
        if not isinstance(d, dict):
            errs.append(f"detections[{i}] must be an object")
            continue
        cat, conf, box = str(d.get("category", "")).lower(), _num(d.get("confidence"), 0, 1), d.get("box")
        if cat not in AI_CATEGORIES:
            errs.append(f"detections[{i}].category must be one of {list(AI_CATEGORIES)}")
            continue
        if conf is None:
            errs.append(f"detections[{i}].confidence must be a number between 0 and 1")
            continue
        if not (isinstance(box, list) and len(box) == 4 and all(_num(v) is not None for v in box)):
            errs.append(f"detections[{i}].box must be [x1, y1, x2, y2]")
            continue
        tid = d.get("track_id")
        tid = tid if isinstance(tid, int) and not isinstance(tid, bool) else None
        evidence_url = str(d.get("evidence_url") or "")
        if not evidence_url.startswith("/captures/") or Path(evidence_url).name != evidence_url.removeprefix("/captures/"):
            evidence_url = ""
        dets.append({"category": cat, "label": str(d.get("label") or cat)[:60], "confidence": round(conf, 4),
                     "box": [round(float(v), 1) for v in box], "track_id": tid, "evidence_url": evidence_url})
    clean = {
        "camera_id": cam, "model": str(raw.get("model") or "")[:120], "model_loaded": bool(raw.get("model_loaded")),
        "camera_connected": bool(raw.get("camera_connected")), "inference_running": bool(raw.get("inference_running")),
        "stopping": bool(raw.get("stopping")), "fps": _num(raw.get("fps"), 0), "camera_fps": _num(raw.get("camera_fps"), 0), "inference_ms": _num(raw.get("inference_ms"), 0),
        "frame_size": [int(v) for v in (raw.get("frame_size") or [])[:2] if _num(v) is not None],
        "classes": classes[:50], "detections": dets, "timestamp": vc.utc_now_iso(),
    }
    return clean, errs


def _engine_heartbeats(st: dict):
    """The unified pipeline is ONE process, so both engine cards are fed from the same state message (at most every 5 s each)."""
    now = time.time()
    names = {c.lower() for c in st["classes"]}
    camera_id = str(st.get("camera_id") or "").upper()
    for engine, cls in (("leanbot", "leanbot"), ("pedestrian", "pedestrian")):
        if engine == "pedestrian" and camera_id != "TOPDOWN":
            continue
        if now - _hb_sent.get(engine, 0) < 5 and not st["stopping"]:
            continue
        _hb_sent[engine] = now
        if st["stopping"]:
            status, err = "stopped", ""
        elif not st["camera_connected"]:
            status, err = "degraded", "camera is not giving pictures"
        elif not st["inference_running"]:
            status, err = "degraded", "inference is not running"
        elif cls not in names:
            status, err = "degraded", f"the model has no {cls.capitalize()} class"
        else:
            status, err = "ok", ""
        try:
            hub.heartbeat({"engine": engine, "instance_id": ("unified:" + st["camera_id"])[:64], "status": status,
                           "version": "unified-ai/1", "model": st["model"], "fps": st["fps"], "camera_ids": [st["camera_id"]],
                           "last_frame_at": st["timestamp"] if st["camera_connected"] else "", "error": err,
                           "details": {"source": "unified AI pipeline", "classes": st["classes"]}})
        except Exception as e:  # noqa: BLE001  (a heartbeat problem must never reject the live state)
            print("VERITAS: could not record engine heartbeat:", e)


@app.post("/api/ingest/ai-state", dependencies=[Depends(require_ingest)])
def ingest_ai_state(payload: dict = Body(...)):
    """Live state of the unified AI pipeline: model/camera/inference status + the detections of the newest frame."""
    clean, errs = _clean_ai_state(payload)
    if errs:
        raise HTTPException(422, {"message": "AI state does not follow the expected format.", "errors": errs})
    with _live_lock:
        _live[clean["camera_id"]] = {"state": clean, "recv": 0.0 if clean["stopping"] else time.time()}   # a clean shutdown = offline at once
    _engine_heartbeats(clean)
    if clean["camera_connected"] and not clean["stopping"]:
        cam = clean["camera_id"].upper()
        now = time.time()
        with _apps_script_lock:
            last_sent = _apps_script_last_camera_heartbeat.get(cam, 0)
            if now - last_sent >= 25:
                _apps_script_last_camera_heartbeat[cam] = now
                send_heartbeat = True
            else:
                send_heartbeat = False
        if send_heartbeat:
            heartbeat = {"path": "ingest/camera", "camera_id": cam,
                         "location": "Camera 1 · FOOT" if cam == "FOOT" else "Camera 2 · TOPDOWN",
                         "stream_url": f"{PUBLIC_API_URL}/api/cameras/{cam}/stream"}
            _queue_apps_script(heartbeat, f"camera:{cam}:{int(now // 25)}")
    return {"ok": True}


@app.get("/api/ai/state", dependencies=[Depends(read_guard)])
def ai_state():
    """What the unified pipeline sees RIGHT NOW. Nothing is simulated: an AI that stopped is reported offline and shows no detections."""
    now = time.time()
    with _live_lock:
        items = list(_live.values())
    cams, dets = [], {"leanbot": [], "pedestrian": [], "plate": []}
    for it in sorted(items, key=lambda x: x["recv"], reverse=True):
        st, age = it["state"], now - it["recv"]
        on = age <= AI_STATE_TIMEOUT and not st["stopping"]
        cams.append({"camera_id": st["camera_id"], "online": on, "age_seconds": None if it["recv"] == 0 else round(age, 1),
                     "camera_connected": on and st["camera_connected"], "inference_running": on and st["inference_running"],
                     "fps": st["fps"], "camera_fps": st["camera_fps"], "inference_ms": st["inference_ms"], "frame_size": st["frame_size"], "timestamp": st["timestamp"]})
        if on and st["inference_running"]:
            for d in st["detections"]:
                camera_id = str(st["camera_id"]).upper()
                if d["category"] == "pedestrian" and camera_id != "TOPDOWN":
                    continue
                dets[d["category"]].append({**d, "camera_id": camera_id, "timestamp": st["timestamp"],
                    **({"foot_track_id": _foot_track_by_topdown.get(str(d.get("track_id") or ""), "")} if camera_id == "TOPDOWN" else {})})
    live = [c for c in cams if c["online"]]
    newest = max(items, key=lambda x: x["recv"])["state"] if items else None
    ref = next((it["state"] for it in sorted(items, key=lambda x: x["recv"], reverse=True) if it["recv"] and now - it["recv"] <= AI_STATE_TIMEOUT), newest)
    classes = [c.lower() for c in (ref["classes"] if ref else [])]
    topdown_ref = next((it["state"] for it in items if str(it["state"].get("camera_id") or "").upper() == "TOPDOWN"), None)
    topdown_classes = [c.lower() for c in (topdown_ref["classes"] if topdown_ref else [])]
    topdown_camera = next((c for c in cams if str(c["camera_id"]).upper() == "TOPDOWN"), None)
    return {
        "online": bool(live), "never_connected": not items, "server_time": vc.utc_now_iso(),
        "model": ref["model"] if ref else "", "model_loaded": bool(live and ref and ref["model_loaded"]),
        "camera_connected": any(c["camera_connected"] for c in live), "inference_running": any(c["inference_running"] for c in live),
        "fps": live[0]["fps"] if live else None, "camera_fps": live[0]["camera_fps"] if live else None, "inference_ms": live[0]["inference_ms"] if live else None,
        "classes": ref["classes"] if ref else [], "cameras": cams,
        "leanbot": {"supported": "leanbot" in classes, "count": len(dets["leanbot"]), "detections": dets["leanbot"]},
        "pedestrian": {"supported": "pedestrian" in topdown_classes, "camera_id": "TOPDOWN",
                       "model": topdown_ref["model"] if topdown_ref else "",
                       "camera_online": bool(topdown_camera and topdown_camera["online"]),
                       "camera_connected": bool(topdown_camera and topdown_camera["camera_connected"]),
                       "inference_running": bool(topdown_camera and topdown_camera["inference_running"]),
                       "count": len(dets["pedestrian"]), "detections": dets["pedestrian"]},
        "plate": {"supported": "plate" in classes, "count": len(dets["plate"])},
    }


# ---------------- AI integration layer (engines -> FastAPI -> dashboard) ----------------
def _contract(fn, payload):
    try:
        return fn(payload)
    except ContractError as e:
        raise HTTPException(422, {"message": "Message does not follow the VERITAS contract.", "errors": e.errors})


@app.post("/api/ingest/event", dependencies=[Depends(require_ingest)])
def ingest_event(payload: dict = Body(...)):
    """Canonical veritas-event/1 from ANY engine (Leanbot or Pedestrian). Engines cannot set CONFIRMED/REJECTED."""
    if str(payload.get("engine") or "").lower() == "pedestrian" and str(payload.get("camera_id") or "").upper() != "TOPDOWN":
        raise HTTPException(422, "Pedestrian AI events must come from the TOPDOWN camera.")
    return _contract(hub.ingest_event, payload)


@app.post("/api/ingest/heartbeat", dependencies=[Depends(require_ingest)])
def ingest_heartbeat(payload: dict = Body(...)):
    """veritas-heartbeat/1: engine liveness and health (status, model, fps, cameras, last error)."""
    return _contract(hub.heartbeat, payload)


@app.get("/api/engines", dependencies=[Depends(read_guard)])
def engines():
    """Health of both engines. 'never_connected' means no heartbeat was ever received; 'offline' means they stopped."""
    return hub.all_engine_status()


@app.get("/api/events", dependencies=[Depends(read_guard)])
def events(engine: str = "", camera_id: str = "", status: str = "", since: str = "", limit: int = 100):
    """Combined, newest-first event feed of both engines, from stored records."""
    if engine and engine not in vc.ENGINES:
        raise HTTPException(422, f"engine must be one of {list(vc.ENGINES)}")
    try:
        rows = hub.list_events(engine or None, camera_id or None, status or None, since or None, limit)
        return [row for row in rows if row.get("engine") != "pedestrian" or str(row.get("camera_id") or "").upper() == "TOPDOWN"]
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.get("/api/system/health", dependencies=[Depends(read_guard)])
def system_health():
    """One call for the monitoring page: storage, engines, cameras, event counts."""
    topdown_pedestrian_events = sum(1 for row in store.list("Events")
                                    if row.get("engine") == "pedestrian" and str(row.get("camera_id") or "").upper() == "TOPDOWN")
    return {"ok": True, "storage": os.getenv("STORAGE", "sqlite"), "engines": hub.all_engine_status(),
            "cameras": cameras(), "event_counts": hub.counts(), "live_messages_dropped": hub.dropped_live,
            "pedestrian_topdown_events": topdown_pedestrian_events,
            "host": raspberry_pi_host(), "server_time": vc.utc_now_iso()}


@app.get("/api/stream", dependencies=[Depends(read_guard)])
def stream():
    """Server-Sent Events: live 'event' and 'engine' messages. A ': keepalive' comment is sent every 15 s."""
    import json as _json
    import queue as _queue

    q = hub.subscribe()

    def gen():
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    m = q.get(timeout=15)
                    yield f"event: {m['type']}\ndata: {_json.dumps(m, default=str)}\n\n"
                except _queue.Empty:
                    yield ": keepalive\n\n"
        finally:
            hub.unsubscribe(q)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
