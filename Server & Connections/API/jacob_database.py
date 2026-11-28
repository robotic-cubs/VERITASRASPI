"""SQLite storage for Jacob Web's independent Leanbot records and approvals."""
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

API_DIR = Path(__file__).resolve().parent
DB_PATH = API_DIR / "jacob_veritas.sqlite3"
MIGRATION_PATH = API_DIR / "migrations" / "001_jacob_leanbot_database.sql"


def connect():
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA busy_timeout=10000")
    return db


def initialize():
    with connect() as db:
        db.executescript(MIGRATION_PATH.read_text(encoding="utf-8"))


def upsert_detections(records):
    if not isinstance(records, list):
        return
    now = datetime.now(timezone.utc).isoformat()
    with connect() as db:
        for bot in records:
            if not isinstance(bot, dict) or bot.get("id") is None:
                continue
            capture = bot.get("license_plate_capture") or {}
            if not isinstance(capture, dict):
                capture = {}
            zone = bot.get("current_zone")
            if isinstance(zone, dict):
                zone = zone.get("name") or zone.get("type")
            # The supplied bridge's license_plate field is a Boolean flag, not OCR text.
            plate = bot.get("plate_text") or capture.get("plate_text")
            if not isinstance(plate, str):
                plate = None
            db.execute(
                """INSERT INTO leanbots
                   (id, plate, last_zone, last_seen, evidence_url, violations_json)
                   VALUES (?, ?, ?, ?, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET
                     plate=COALESCE(excluded.plate, leanbots.plate),
                     last_zone=excluded.last_zone,
                     last_seen=excluded.last_seen,
                     evidence_url=COALESCE(excluded.evidence_url, leanbots.evidence_url),
                     violations_json=excluded.violations_json,
                     updated_at=CURRENT_TIMESTAMP""",
                (str(bot["id"]), plate, zone, str(bot.get("last_seen") or now),
                 capture.get("image_url"), json.dumps(bot.get("violations") or [])),
            )


def list_records():
    with connect() as db:
        records = []
        for row in db.execute(
            """SELECT id AS leanbot_id, plate, last_zone, approval, last_seen,
                      evidence_url, violations_json, updated_at
               FROM leanbots ORDER BY updated_at DESC, id"""
        ):
            item = dict(row)
            try:
                item["violations"] = json.loads(item.pop("violations_json"))
            except (TypeError, json.JSONDecodeError):
                item["violations"] = []
            records.append(item)
        return records


def set_approval(leanbot_id, approval):
    if approval not in {"approved", "rejected", "pending"}:
        raise ValueError("approval must be approved, rejected, or pending")
    with connect() as db:
        result = db.execute(
            "UPDATE leanbots SET approval=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
            (approval, str(leanbot_id)),
        )
        return result.rowcount > 0
