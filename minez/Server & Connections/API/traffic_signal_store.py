"""SQLite persistence for live traffic signal state and change history."""

import os
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path


API_DIR = Path(__file__).resolve().parent


def database_path():
    return Path(os.getenv("VERITAS_SQLITE_PATH", API_DIR / "veritas.sqlite3")).expanduser()


def connect():
    path = database_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(str(path), timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA busy_timeout=10000")
    db.execute("PRAGMA synchronous=NORMAL")
    return db


def initialize():
    with closing(connect()) as db:
        with db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("""CREATE TABLE IF NOT EXISTS traffic_signal_states (
                checker_id TEXT PRIMARY KEY,
                state TEXT NOT NULL CHECK(state IN ('RED','GREEN')),
                label TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL
            )""")
            db.execute("""CREATE TABLE IF NOT EXISTS traffic_signal_events (
                event_id INTEGER PRIMARY KEY AUTOINCREMENT,
                checker_id TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                state TEXT NOT NULL CHECK(state IN ('RED','GREEN')),
                source TEXT NOT NULL DEFAULT 'broker',
                changed_at TEXT NOT NULL
            )""")
            db.execute("CREATE INDEX IF NOT EXISTS idx_traffic_signal_events_changed ON traffic_signal_events(changed_at DESC)")


def load_states():
    with closing(connect()) as db:
        return {row["checker_id"]: row["state"] for row in db.execute("SELECT checker_id,state FROM traffic_signal_states")}


def save_state(checker_id, state, label="", source="broker"):
    state = str(state).strip().upper()
    if state not in {"RED", "GREEN"}:
        raise ValueError("Traffic signal state must be RED or GREEN")
    changed_at = datetime.now(timezone.utc).isoformat()
    with closing(connect()) as db:
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""INSERT INTO traffic_signal_states(checker_id,state,label,updated_at)
                          VALUES(?,?,?,?) ON CONFLICT(checker_id) DO UPDATE SET
                          state=excluded.state,label=excluded.label,updated_at=excluded.updated_at""",
                       (str(checker_id), state, str(label), changed_at))
            db.execute("""INSERT INTO traffic_signal_events(checker_id,label,state,source,changed_at)
                          VALUES(?,?,?,?,?)""",
                       (str(checker_id), str(label), state, str(source), changed_at))


def list_history(limit=100):
    limit = max(1, min(int(limit), 1000))
    with closing(connect()) as db:
        return [dict(row) for row in db.execute(
            "SELECT checker_id,label,state,source,changed_at FROM traffic_signal_events ORDER BY event_id DESC LIMIT ?",
            (limit,),
        )]
