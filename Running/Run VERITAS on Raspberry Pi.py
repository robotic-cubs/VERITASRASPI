#!/usr/bin/env python3
"""Run a VERITAS Raspberry Pi startup stage from the project directory."""
from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROJECT_ROOT = ROOT.parent
STAGES = {
    "calibrate": "Calibrate on Raspberry Pi.sh",
    "services": "Start Camera Services.sh",
    "full": "Start VERITAS on Raspberry Pi.sh",
}


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run a VERITAS Raspberry Pi startup stage."
    )
    parser.add_argument(
        "stage",
        nargs="?",
        choices=tuple(STAGES),
        default="full",
        help="calibrate cameras, check camera services, or start the full system",
    )
    args = parser.parse_args()

    bash = shutil.which("bash")
    if bash is None:
        print("ERROR: bash is required. Run this on Raspberry Pi OS.", file=sys.stderr)
        return 2

    script = ROOT / STAGES[args.stage]
    if not script.is_file():
        print(f"ERROR: required launcher not found: {script}", file=sys.stderr)
        return 2

    print(f"\n[VERITAS] Starting stage: {args.stage}", flush=True)
    try:
        result = subprocess.run([bash, str(script)], cwd=PROJECT_ROOT, check=False)
    except KeyboardInterrupt:
        return 130
    if result.returncode != 0:
        print(
            f"\n[VERITAS] {args.stage} stopped with exit code {result.returncode}.",
            file=sys.stderr,
        )
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
