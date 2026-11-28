#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
AI_DIR="$PROJECT_ROOT/AI & Camera System"
BRIDGE_DIR="$PROJECT_ROOT/Server & Connections/Camera Bridge"
REFERENCE="$AI_DIR/assets/calibration_reference.png"
VENV_ROOT="${VERITAS_VENV_ROOT:-$HOME/VERITAS-venvs/pi}"
PYTHON="$VENV_ROOT/bin/python"
CLI="$BRIDGE_DIR/veritascli.py"
FOOT_CAMERA="${VERITAS_FOOT_CAMERA:-0}"
TOPDOWN_CAMERA="${VERITAS_TOPDOWN_CAMERA:-1}"

fail() { printf '\n[VERITAS CALIBRATION] ERROR: %s\n' "$*" >&2; exit 1; }

printf '\n[VERITAS CALIBRATION] Checking project files, Pi display, and camera permissions...\n'

[[ -f "$CLI" ]] || fail "Run this script from the extracted VERITAS project folder; camera CLI not found: $CLI"
[[ -f "$REFERENCE" ]] || fail "Calibration reference image is missing: $REFERENCE"
command -v python3 >/dev/null || fail "Install Python 3 first: sudo apt install python3 python3-venv python3-pip"
python3 -c 'import venv' >/dev/null 2>&1 || fail "Install venv: sudo apt install python3-venv"

if [[ -r /proc/device-tree/model ]] && ! grep -qi 'raspberry pi' /proc/device-tree/model; then
  fail "This launcher is intended for a Raspberry Pi."
fi
if [[ -z "${DISPLAY:-}" && -z "${WAYLAND_DISPLAY:-}" ]]; then
  fail "Calibration opens camera windows. Run it from the Raspberry Pi desktop, not a headless terminal."
fi
if ! id -nG | tr ' ' '\n' | grep -qx video; then
  fail "Camera permission is missing. Run: sudo usermod -aG video,gpio \"$USER\" then reboot."
fi

if [[ ! -x "$PYTHON" ]]; then
  printf '[VERITAS CALIBRATION] Creating the Python environment at %s...\n' "$VENV_ROOT"
  mkdir -p "$VENV_ROOT"
  python3 -m venv --system-site-packages "$VENV_ROOT" || fail "Could not create the VERITAS Python environment."
fi

if ! "$PYTHON" -c 'import torch' >/dev/null 2>&1; then
  printf '[VERITAS CALIBRATION] Installing CPU PyTorch; this first-run step can take several minutes...\n'
  "$PYTHON" -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu \
    || fail "CPU PyTorch installation failed. Check the Pi's internet connection and supported OS image."
fi
if ! "$PYTHON" -c 'import cv2, numpy, ultralytics, pyautogui, zmq, dotenv' >/dev/null 2>&1; then
  printf '[VERITAS CALIBRATION] Installing camera dependencies...\n'
  "$PYTHON" -m pip install -r "$BRIDGE_DIR/requirements.txt" \
    || fail "Camera calibration dependencies failed to install."
fi

mkdir -p "$AI_DIR/warps2"
if command -v v4l2-ctl >/dev/null 2>&1; then
  printf '\nCamera devices detected by the Pi:\n'
  v4l2-ctl --list-devices || true
fi

calibrate_one() {
  local camera_type="$1" device="$2" outfile="$3"
  printf '\nStarting %s calibration on camera device %s.\n' "$camera_type" "$device"
  printf 'Click 4+ road landmarks in the camera view; press S. Click the same points on the reference; press S. Review and press S to save.\n'
  (cd "$AI_DIR" && "$PYTHON" "$CLI" calibrate \
    -cd "$device" \
    -o "./warps2/$outfile.npy" \
    -s "./assets/calibration_reference.png" \
    --camera_type "$camera_type")
}

printf '\nVERITAS camera calibration\n'
printf 'Calibration windows will open after you choose a camera.\n'
printf '  TOPDOWN camera: %s\n' "$TOPDOWN_CAMERA"
printf '  FOOT camera:    %s\n' "$FOOT_CAMERA"
printf '\n'
printf '1) TOPDOWN only\n2) FOOT only\n3) Calibrate both (TOPDOWN first)\n'
read -r -p 'Choose 1, 2, or 3: ' choice

case "$choice" in
  1) calibrate_one TOPDOWN "$TOPDOWN_CAMERA" topdown ;;
  2) calibrate_one FOOT "$FOOT_CAMERA" foot ;;
  3)
    calibrate_one TOPDOWN "$TOPDOWN_CAMERA" topdown
    calibrate_one FOOT "$FOOT_CAMERA" foot
    ;;
  *) fail "Choose 1, 2, or 3." ;;
esac

printf '\nCalibration complete. Files saved under %s/warps2/.\n' "$AI_DIR"
printf 'Run Start VERITAS on Raspberry Pi.sh to start the cameras and website.\n'
