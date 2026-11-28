#!/usr/bin/env bash
set -Eeuo pipefail
export VERITAS_CAMERA_FPS="${VERITAS_CAMERA_FPS:-60}"
export VERITAS_STREAM_FPS="${VERITAS_STREAM_FPS:-8}"
export VERITAS_STREAM_WIDTH="${VERITAS_STREAM_WIDTH:-640}"
export VERITAS_STREAM_JPEG_QUALITY="${VERITAS_STREAM_JPEG_QUALITY:-50}"
# Let the desktop/browser and API stay responsive while CPU-bound inference runs.
# This changes scheduler priority only; model settings and detection thresholds stay intact.
export VERITAS_DETECTION_NICE="${VERITAS_DETECTION_NICE:-5}"

START_MODE="${1:-full}"
case "$START_MODE" in
  full) SERVICES_ONLY=0 ;;
  --services-only) SERVICES_ONLY=1 ;;
  *) printf 'Usage: bash "%s" [--services-only]\n' "${BASH_SOURCE[0]}" >&2; exit 2 ;;
esac

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$PROJECT_ROOT/Server & Connections/API"
BRIDGE_DIR="$PROJECT_ROOT/Server & Connections/Camera Bridge"
AI_DIR="$PROJECT_ROOT/AI & Camera System"
export VERITAS_SQLITE_PATH="${VERITAS_SQLITE_PATH:-$API_DIR/veritas.sqlite3}"
WEB_DIR="$PROJECT_ROOT/Website/Published Website"
MODEL="$AI_DIR/models/best.pt"
API_ENV="$API_DIR/.env"
SITE_CONFIG="$PROJECT_ROOT/Website/public/legacy/assets/js/veritas-config.js"
LOG_DIR="$PROJECT_ROOT/logs"
WEB_PORT="${VERITAS_WEB_PORT:-5173}"
PI_LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
export VERITAS_PUBLIC_API_URL="${VERITAS_PUBLIC_API_URL:-http://${PI_LAN_IP:-127.0.0.1}:8000}"
VENV_ROOT="${VERITAS_VENV_ROOT:-$HOME/VERITAS-venvs/pi}"
PYTHON="$VENV_ROOT/bin/python"
# This project's camera roles: PC camera = TOPDOWN, XJS camera = FOOT.
# Override via environment if v4l2-ctl shows different indexes on this Pi.
TOPDOWN_CAMERA="${VERITAS_TOPDOWN_CAMERA:-0}"
FOOT_CAMERA="${VERITAS_FOOT_CAMERA:-2}"
PIDS=()

fail() { printf '\n[VERITAS] ERROR: %s\n' "$*" >&2; exit 1; }
need_file() { [[ -f "$1" ]] || fail "Missing required file: $1"; }

printf '\n[VERITAS] Preparing %s startup from %s...\n' "$([[ "$SERVICES_ONLY" == "1" ]] && printf 'camera services' || printf 'full system')" "$PROJECT_ROOT"

read_env_value() {
  local name="$1" line value
  [[ -f "$API_ENV" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" == "$name="* ]] || continue
    value="${line#*=}"
    value="${value%$'\r'}"
    value="${value#\"}"
    value="${value%\"}"
    printf '%s' "$value"
    return 0
  done < "$API_ENV"
  return 0
}

write_env_value() {
  local name="$1" value="$2"
  printf '%s\n%s\n' "$name" "$value" | python3 -c '
from pathlib import Path
import sys
p = Path(sys.argv[1])
name = sys.stdin.readline().rstrip("\n")
value = sys.stdin.readline().rstrip("\n")
lines = p.read_text(encoding="utf-8").splitlines() if p.exists() else []
out, replaced = [], False
for line in lines:
    if line.startswith(name + "="):
        if not replaced:
            out.append(name + "=" + value)
            replaced = True
    else:
        out.append(line)
if not replaced:
    out.append(name + "=" + value)
p.write_text("\n".join(out) + "\n", encoding="utf-8")
' "$API_ENV"
}

prepare_api_config() {
  mkdir -p "$API_DIR"
  touch "$API_ENV"
  chmod 600 "$API_ENV"

  local ingest_key backend_url
  ingest_key="${VERITAS_INGEST_KEY:-$(read_env_value INGEST_KEY)}"
  if [[ -z "$ingest_key" ]]; then
    read -r -s -p "Enter the INGEST_KEY set in Apps Script: " ingest_key
    printf '\n'
  fi
  if [[ -n "$ingest_key" ]]; then
    write_env_value INGEST_KEY "$ingest_key"
  else
    printf '[SHEETS RELAY] INGEST_KEY is empty; local SQLite recording will continue and Sheets sync will wait for configuration.\n'
  fi
  unset ingest_key

  backend_url="${BACKEND_URL:-$(read_env_value BACKEND_URL)}"
  if [[ -z "$backend_url" && -f "$SITE_CONFIG" ]]; then
    backend_url="$(grep -oE 'https://script\.google\.com/macros/s/[^" ]+/exec' "$SITE_CONFIG" | head -n 1 || true)"
  fi
  if [[ -n "$backend_url" ]]; then
    write_env_value BACKEND_URL "$backend_url"
  else
    printf '[SHEETS RELAY] BACKEND_URL was not found; local SQLite recording will continue.\n'
  fi
  chmod 600 "$API_ENV"
}

check_violation_relay() {
  local result
if ! result="$(python3 - "$API_ENV" <<'PY'
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

settings = {}
for raw in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines():
    line = raw.strip()
    if not line or line.startswith("#") or "=" not in line:
        continue
    key, value = line.split("=", 1)
    settings[key.strip()] = value.strip().strip("\"'")
url = settings.get("BACKEND_URL", "")
key = settings.get("INGEST_KEY", "")
if not url or not key:
    raise SystemExit("API/.env needs BACKEND_URL and INGEST_KEY.")
body = {
    "path": "ingest/capabilities",
    "key": key,
}
request = Request(url, data=json.dumps(body).encode("utf-8"),
                  headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST")
try:
    response = urlopen(request, timeout=12)
    payload = json.loads(response.read().decode("utf-8"))
except HTTPError as exc:
    try:
        payload = json.loads(exc.read().decode("utf-8"))
    except Exception:
        raise SystemExit(f"Apps Script returned HTTP {exc.code}.")
except (URLError, TimeoutError, json.JSONDecodeError) as exc:
    raise SystemExit(f"Could not reach Apps Script: {exc}")

if payload.get("ok") and "VEHICLE_COLLISION" in payload.get("accepted_violation_types", []):
    print("PASS: Apps Script receiver accepts Jacob collision violations.")
elif "Unknown path: ingest/capabilities" in str(payload.get("error", "")):
    raise SystemExit("Apps Script deployment is outdated. Paste the updated Code.gs and deploy a new version.")
elif payload.get("error") == "Bad API key.":
    raise SystemExit("INGEST_KEY does not match the Apps Script Script property.")
elif payload.get("error") == "INGEST_KEY is not set.":
    raise SystemExit("Set the INGEST_KEY Script property in Apps Script.")
else:
    raise SystemExit(f"Apps Script relay check failed or collision type is missing: {payload}")
PY
)"; then
    printf '[SHEETS RELAY] Preflight warning: %s\n' "$result" >&2
    return 1
  fi
  printf '[SHEETS RELAY] %s\n' "$result"
}

need_file "$API_DIR/requirements.txt"
need_file "$BRIDGE_DIR/requirements.txt"
need_file "$BRIDGE_DIR/veritascli.py"
need_file "$BRIDGE_DIR/veritasbroker.py"
need_file "$MODEL"
need_file "$AI_DIR/road_zones/test.json"
need_file "$AI_DIR/warps2/foot.npy"
need_file "$AI_DIR/warps2/topdown.npy"
need_file "$BRIDGE_DIR/utils.py"
need_file "$BRIDGE_DIR/Leanbot.py"
need_file "$BRIDGE_DIR/Zone.py"
need_file "$BRIDGE_DIR/Enums.py"
need_file "$BRIDGE_DIR/traffic_output.py"
need_file "$BRIDGE_DIR/traffic_checkers.json"
grep -qi 'raspberry pi' /proc/device-tree/model 2>/dev/null || fail "Run this launcher on the Raspberry Pi."
need_file "$SITE_CONFIG"
if [[ "$SERVICES_ONLY" == "0" ]]; then
  need_file "$WEB_DIR/admin.html"
fi
command -v python3 >/dev/null || fail "Install Python 3 first."
python3 -c 'import venv' >/dev/null 2>&1 || fail "Install venv: sudo apt install python3-venv"
python3 -c 'import gpiozero, lgpio' >/dev/null 2>&1 || fail "Install Pi packages: sudo apt update && sudo apt install -y unzip python3 python3-venv python3-pip python3-gpiozero python3-lgpio v4l-utils"
command -v v4l2-ctl >/dev/null || fail "Install camera tools: sudo apt install -y v4l-utils"
id -nG | tr ' ' '\n' | grep -qx video || fail "Add camera access with: sudo usermod -aG video,gpio \"\$USER\"; then reboot and run this script again."
id -nG | tr ' ' '\n' | grep -qx gpio || fail "Add GPIO access with: sudo usermod -aG video,gpio \"\$USER\"; then reboot and run this script again."
if [[ "$SERVICES_ONLY" == "0" ]]; then
  printf '[VERITAS] Checking Apps Script connection and ingest key...\n'
  prepare_api_config
  if ! check_violation_relay; then
    printf '[SHEETS RELAY] VERITAS will continue: camera data and signals save locally in SQLite; pending Sheet sync will retry in the background.\n' >&2
  fi
else
  printf '[VERITAS] Camera-services mode: skipping Apps Script network check.\n'
fi
printf '\nDetected cameras (match these to VERITAS_FOOT_CAMERA and VERITAS_TOPDOWN_CAMERA):\n'
v4l2-ctl --list-devices || true

if [[ ! -x "$PYTHON" ]]; then
  printf '[VERITAS] Creating Python environment at %s...\n' "$VENV_ROOT"
  mkdir -p "$VENV_ROOT"
  python3 -m venv --system-site-packages "$VENV_ROOT" || fail "Could not create the VERITAS Python environment."
fi
if [[ ! -x "$PYTHON" && -x "$VENV_ROOT/bin/python3" ]]; then
  PYTHON="$VENV_ROOT/bin/python3"
fi
[[ -x "$PYTHON" ]] || fail "The Python environment has no working interpreter. Install it with: sudo apt install -y python3-full python3-venv python3-pip; then recreate it with: python3 -m venv --system-site-packages \"$VENV_ROOT\""
printf '[VERITAS] Checking/installing Python dependencies. First startup can take several minutes...\n'
"$PYTHON" -m pip install -r "$API_DIR/requirements.txt" || fail "FastAPI dependencies failed to install."
if ! "$PYTHON" -c 'import torch, torchvision; torchvision.ops.nms(torch.tensor([[0., 0., 1., 1.]]), torch.tensor([1.]), 0.5)' >/dev/null 2>&1; then
  printf '[VERITAS] Repairing mismatched PyTorch/TorchVision CPU packages (2.14.1 / 0.29.1)...\n'
  "$PYTHON" -m pip install --force-reinstall --no-deps torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cpu \
    || fail "Could not install the matching PyTorch/TorchVision pair. Check Pi internet and free disk space."
fi
"$PYTHON" -m pip install -r "$BRIDGE_DIR/requirements.txt" || fail "Dual-camera AI dependencies failed to install."
"$PYTHON" -c 'import torch, torchvision; torchvision.ops.nms(torch.tensor([[0., 0., 1., 1.]]), torch.tensor([1.]), 0.5)' \
  || fail "TorchVision NMS is unavailable after installation. The camera AI requires this operator; check the Python package versions and installation output above."

mkdir -p "$LOG_DIR"
cleanup() {
  trap - INT TERM EXIT
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${PIDS[@]}"; do wait "$pid" 2>/dev/null || true; done
}
trap cleanup INT TERM EXIT

(cd "$API_DIR" && exec "$PYTHON" -m uvicorn main:app --host 0.0.0.0 --port 8000) >>"$LOG_DIR/pi-backend.log" 2>&1 &
PIDS+=("$!")
(cd "$BRIDGE_DIR" && exec env VERITAS_GPIO=1 VERITAS_GPIO_ACTIVE_HIGH="${VERITAS_GPIO_ACTIVE_HIGH:-1}" "$PYTHON" veritasbroker.py) >>"$LOG_DIR/pi-camera-broker.log" 2>&1 &
PIDS+=("$!")
(cd "$AI_DIR" && exec nice -n "$VERITAS_DETECTION_NICE" "$PYTHON" "$BRIDGE_DIR/veritascli.py" run -cd "$FOOT_CAMERA" -rs ./road_zones/test.json -wm ./warps2/foot.npy -m ./models/best.pt --camera_type FOOT) >>"$LOG_DIR/pi-camera-1-foot.log" 2>&1 &
PIDS+=("$!")
(cd "$AI_DIR" && exec nice -n "$VERITAS_DETECTION_NICE" "$PYTHON" "$BRIDGE_DIR/veritascli.py" run -cd "$TOPDOWN_CAMERA" -rs ./road_zones/test.json -wm ./warps2/topdown.npy -m ./models/best.pt --camera_type TOPDOWN) >>"$LOG_DIR/pi-camera-2-topdown.log" 2>&1 &
PIDS+=("$!")
if [[ "$SERVICES_ONLY" == "0" ]]; then
  (exec "$PYTHON" -m http.server "$WEB_PORT" --bind 0.0.0.0 --directory "$WEB_DIR") >>"$LOG_DIR/pi-website.log" 2>&1 &
  PIDS+=("$!")
fi

sleep 3
if [[ "$SERVICES_ONLY" == "0" ]]; then
  printf '\nVERITAS dual-camera system started.\n'
  printf '  Dashboard:          http://%s:%s/admin.html#live\n' "${PI_LAN_IP:-<PI-LAN-IP>}" "$WEB_PORT"
else
  printf '\nVERITAS camera services started.\n'
  printf '  FastAPI/WebSocket:  http://%s:8000\n' "${PI_LAN_IP:-127.0.0.1}"
  printf '  Website:            not started (services-only mode)\n'
fi
printf '  FastAPI/WebSocket:  http://127.0.0.1:8000\n'
printf '  Road signals:       FastAPI broker · 6 configured GPIO outputs\n'
  printf '  TOPDOWN:            PC camera (device %s)\n' "$TOPDOWN_CAMERA"
  printf '  FOOT:               XJS camera (device %s)\n' "$FOOT_CAMERA"
printf '  Model:              %s\n' "$MODEL"
printf '  Detection priority: nice %s (lower priority than the desktop/API)\n' "$VERITAS_DETECTION_NICE"
printf '  Logs:               %s/pi-*.log\n' "$LOG_DIR"
if [[ "$SERVICES_ONLY" == "0" ]]; then
  printf 'Press Ctrl+C to stop the full system.\n\n'
else
  printf 'Press Ctrl+C to stop the camera services.\n\n'
fi

while :; do
  for index in "${!PIDS[@]}"; do
    pid="${PIDS[$index]}"
    if ! kill -0 "$pid" 2>/dev/null; then
      printf '\n[VERITAS] A service exited. Recent logs follow.\n' >&2
      for log in "$LOG_DIR"/pi-*.log; do
        [[ -f "$log" ]] || continue
        printf '\n--- %s ---\n' "${log##*/}" >&2
        tail -n 35 "$log" >&2 || true
      done
      fail "A service exited. Fix the error above, then restart."
    fi
  done
  sleep 2
done
