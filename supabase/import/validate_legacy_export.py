#!/usr/bin/env python3
"""Validate a local CSV export of VERITAS Sheets without displaying record values.

This tool is read-only. It does not connect to Supabase or alter the export.
Expected files are named after their Google Sheet tabs, e.g. Users.csv.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path


# Header names are taken from the current Apps Script schema. Optional fields
# are accepted; the key columns are required to preserve row identity.
SHEETS: dict[str, tuple[str, ...]] = {
    "Vehicles": ("leanbot_id", "plate_number"),
    "Detections": ("detection_id", "timestamp"),
    "Violations": ("violation_id", "plate_number", "violation_type"),
    "Cameras": ("camera_id",),
    "AuditLog": ("timestamp", "action"),
    "Users": ("user_id", "email"),
    "OwnerVehicles": ("link_id", "user_id"),
    "Payments": ("payment_id", "user_id", "amount"),
    "Disputes": ("dispute_id", "violation_id", "user_id"),
    "Fines": ("violation_type", "amount"),
    "ChatSessions": ("chat_id", "owner"),
    "ChatMessages": ("msg_id", "chat_id", "seq"),
}

KEYS: dict[str, str] = {
    "Vehicles": "leanbot_id",
    "Detections": "detection_id",
    "Violations": "violation_id",
    "Cameras": "camera_id",
    "Users": "user_id",
    "OwnerVehicles": "link_id",
    "Payments": "payment_id",
    "Disputes": "dispute_id",
    "ChatSessions": "chat_id",
    "ChatMessages": "msg_id",
}


def validate(directory: Path) -> dict[str, object]:
    report: dict[str, object] = {"directory": str(directory), "sheets": {}, "errors": []}
    sheets: dict[str, dict[str, object]] = report["sheets"]  # type: ignore[assignment]
    errors: list[str] = report["errors"]  # type: ignore[assignment]

    for sheet, required in SHEETS.items():
        path = directory / f"{sheet}.csv"
        if not path.is_file():
            errors.append(f"Missing file: {sheet}.csv")
            continue

        try:
            with path.open("r", encoding="utf-8-sig", newline="") as stream:
                reader = csv.DictReader(stream)
                headers = reader.fieldnames or []
                normalized_headers = {header.strip() for header in headers if header}
                missing = [name for name in required if name not in normalized_headers]
                if missing:
                    errors.append(f"{sheet}.csv missing required columns: {', '.join(missing)}")
                    sheets[sheet] = {"rows": 0, "missing_columns": missing}
                    continue

                row_count = 0
                blank_keys = 0
                seen: set[str] = set()
                duplicate_keys = 0
                key_column = KEYS.get(sheet)
                for row in reader:
                    row_count += 1
                    if key_column:
                        key = (row.get(key_column) or "").strip()
                        if not key:
                            blank_keys += 1
                        elif key in seen:
                            duplicate_keys += 1
                        else:
                            seen.add(key)

                if blank_keys:
                    errors.append(f"{sheet}.csv contains {blank_keys} blank {key_column} values")
                if duplicate_keys:
                    errors.append(f"{sheet}.csv contains {duplicate_keys} duplicate {key_column} values")
                sheets[sheet] = {
                    "rows": row_count,
                    "headers": len(headers),
                    "blank_keys": blank_keys,
                    "duplicate_keys": duplicate_keys,
                }
        except (OSError, UnicodeError, csv.Error) as exc:
            errors.append(f"Could not read {sheet}.csv ({type(exc).__name__})")

    report["ready_for_mapping_review"] = not errors
    report["note"] = "Local validation only; no record values are emitted and nothing is uploaded."
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export_directory", type=Path, help="Directory containing one CSV per sheet tab")
    args = parser.parse_args()
    report = validate(args.export_directory.expanduser().resolve())
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if report["ready_for_mapping_review"] else 1


if __name__ == "__main__":
    sys.exit(main())
