#!/usr/bin/env python3
"""Python entry point for the existing Raspberry Pi VERITAS launchers."""

import argparse
import shutil
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent
MODES = {
    "calibrate": "Calibrate on Raspberry Pi.sh",
    "services": "Start Camera Services.sh",
    "full": "Start VERITAS on Raspberry Pi.sh",
}


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Calibrate cameras, check camera services, or start VERITAS."
    )
    parser.add_argument(
        "mode", nargs="?", choices=MODES, default="full",
        help="calibrate cameras, check services, or start the full system (default: full)",
    )
    args = parser.parse_args()

    if sys.platform != "linux":
        print("Run this program in Raspberry Pi OS Terminal.", file=sys.stderr)
        return 2
    bash = shutil.which("bash")
    if not bash:
        print("Could not find bash. Open the Raspberry Pi OS Terminal and try again.", file=sys.stderr)
        return 2

    script = ROOT / MODES[args.mode]
    if not script.is_file():
        print(f"Missing launcher: {script}", file=sys.stderr)
        return 2

    print(f"[VERITAS] Starting {args.mode} mode from {ROOT}", flush=True)
    try:
        return subprocess.run([bash, str(script)], cwd=ROOT, check=False).returncode
    except KeyboardInterrupt:
        print("\n[VERITAS] Stopped by Ctrl+C.", flush=True)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
