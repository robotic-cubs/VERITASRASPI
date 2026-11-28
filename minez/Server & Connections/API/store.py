"""Local SQLite primary store with optional Google Sheets storage."""
import json, os, sqlite3, threading, time
from contextlib import contextmanager
from pathlib import Path

SCHEMA = {
    "Vehicles": ["leanbot_id", "plate_number", "robot_name", "vehicle_type", "status", "last_location", "last_detection"],
    "Detections": ["detection_id", "timestamp", "camera_id", "leanbot_label", "leanbot_confidence", "plate_number",
                   "plate_confidence", "plate_text_source", "track_id", "leanbot_box", "plate_box", "evidence_url"],
    "Violations": ["violation_id", "plate_number", "violation_type", "date", "time", "location", "camera_id",
                   "ai_confidence", "evidence_url", "review_status", "reviewer", "remarks", "source_event_id", "reviewed_at"],
    "Cameras": ["camera_id", "location", "stream_url", "last_seen"],
    "AuditLog": ["timestamp", "action", "record_id", "reviewer", "remarks"],
    # --- AI integration layer (added for the unified platform; additive, existing tabs are unchanged) ---
    "Events": ["event_id", "engine", "event_type", "camera_id", "timestamp", "status", "confidence", "zone_id",
               "track_id", "payload", "evidence_refs", "received_at"],
    "Engines": ["engine_key", "engine", "instance_id", "status", "version", "model", "fps", "camera_ids",
                "last_frame_at", "error", "details", "last_seen", "last_seen_epoch"],
}


class LocalStore:
    """Keeps everything in data.json. Good for testing without Google."""

    def __init__(self, path="data.json"):
        self.path, self.lock = path, threading.Lock()
        if not os.path.exists(path):
            self._save({t: [] for t in SCHEMA})

    def _load(self):
        with open(self.path, encoding="utf-8") as f:
            d = json.load(f)
        for t in SCHEMA:
            d.setdefault(t, [])
        return d

    def _save(self, d):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, indent=1)
        os.replace(tmp, self.path)

    def list(self, tab):
        with self.lock:
            return self._load()[tab]

    def append(self, tab, row):
        with self.lock:
            d = self._load()
            d[tab].append({k: row.get(k, "") for k in SCHEMA[tab]})
            self._save(d)

    def update(self, tab, key_field, key, updates):
        with self.lock:
            d = self._load()
            for r in d[tab]:
                if str(r.get(key_field)) == str(key):
                    r.update(updates)
                    self._save(d)
                    return r
        return None

    def delete(self, tab, key_field, key):
        with self.lock:
            d = self._load()
            keep = [r for r in d[tab] if str(r.get(key_field)) != str(key)]
            if len(keep) == len(d[tab]):
                return False
            d[tab] = keep
            self._save(d)
            return True


KEY_FIELDS = {
    "Vehicles": "leanbot_id", "Detections": "detection_id", "Violations": "violation_id",
    "Cameras": "camera_id", "Events": "event_id", "Engines": "engine_key",
}


class SQLiteStore:
    """SQLite-backed local storage; each operation uses a short transaction."""

    def __init__(self, path=None):
        default_path = Path(__file__).resolve().parent / "veritas.sqlite3"
        self.path = str(Path(path or os.getenv("VERITAS_SQLITE_PATH", default_path)).expanduser())
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA busy_timeout=10000")
        db.execute("PRAGMA synchronous=NORMAL")
        return db

    @contextmanager
    def _session(self):
        db = self._connect()
        try:
            with db:
                yield db
        finally:
            db.close()

    def _initialize(self):
        with self._session() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("""CREATE TABLE IF NOT EXISTS veritas_records (
                row_id INTEGER PRIMARY KEY AUTOINCREMENT,
                table_name TEXT NOT NULL,
                key_field TEXT NOT NULL DEFAULT '',
                key_value TEXT NOT NULL DEFAULT '',
                lookup_kind TEXT NOT NULL DEFAULT '',
                lookup_key TEXT NOT NULL DEFAULT '',
                payload TEXT NOT NULL
            )""")
            columns = {row["name"] for row in db.execute("PRAGMA table_info(veritas_records)")}
            if "lookup_kind" not in columns:
                db.execute("ALTER TABLE veritas_records ADD COLUMN lookup_kind TEXT NOT NULL DEFAULT ''")
            if "lookup_key" not in columns:
                db.execute("ALTER TABLE veritas_records ADD COLUMN lookup_key TEXT NOT NULL DEFAULT ''")
            db.execute("CREATE INDEX IF NOT EXISTS idx_veritas_records_table ON veritas_records(table_name, row_id)")
            db.execute("CREATE INDEX IF NOT EXISTS idx_veritas_records_key ON veritas_records(table_name, key_field, key_value)")
            db.execute("CREATE INDEX IF NOT EXISTS idx_veritas_records_lookup ON veritas_records(table_name, lookup_kind, lookup_key)")
            db.execute("CREATE TABLE IF NOT EXISTS veritas_meta (meta_key TEXT PRIMARY KEY, meta_value TEXT NOT NULL)")
            db.execute("""CREATE TABLE IF NOT EXISTS apps_script_outbox (
                outbox_id INTEGER PRIMARY KEY AUTOINCREMENT,
                dedupe_key TEXT NOT NULL UNIQUE,
                payload TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                delivered_at TEXT NOT NULL DEFAULT '',
                attempts INTEGER NOT NULL DEFAULT 0,
                next_attempt_epoch REAL NOT NULL DEFAULT 0,
                last_error TEXT NOT NULL DEFAULT ''
            )""")
            db.execute("CREATE INDEX IF NOT EXISTS idx_apps_script_outbox_pending ON apps_script_outbox(delivered_at,next_attempt_epoch,outbox_id)")
            migrated = db.execute("SELECT 1 FROM veritas_meta WHERE meta_key='data_json_migrated'").fetchone()
            old_path = Path(__file__).resolve().parent / "data.json"
            if not migrated and old_path.is_file():
                with old_path.open(encoding="utf-8") as source:
                    old_data = json.load(source)
                for table, rows in old_data.items():
                    if table not in SCHEMA or not isinstance(rows, list):
                        continue
                    for row in rows:
                        if isinstance(row, dict):
                            self._insert(db, table, row)
            db.execute("INSERT OR REPLACE INTO veritas_meta(meta_key, meta_value) VALUES ('data_json_migrated', '1')")

    @staticmethod
    def _clean_row(table, row):
        return {key: row.get(key, "") for key in SCHEMA[table]}

    @classmethod
    def _insert(cls, db, table, row):
        cleaned = cls._clean_row(table, row)
        key_field = KEY_FIELDS.get(table, "")
        key_value = str(cleaned.get(key_field, "")) if key_field else ""
        lookup_kind = "camera_track" if table == "Detections" and cleaned.get("track_id") != "" else ""
        lookup_key = json.dumps([str(cleaned.get("camera_id", "")), str(cleaned.get("track_id", ""))]) if lookup_kind else ""
        db.execute(
            "INSERT INTO veritas_records(table_name,key_field,key_value,lookup_kind,lookup_key,payload) VALUES (?,?,?,?,?,?)",
            (table, key_field, key_value, lookup_kind, lookup_key, json.dumps(cleaned, ensure_ascii=False)),
        )

    def list(self, tab):
        if tab not in SCHEMA:
            raise KeyError(tab)
        with self._session() as db:
            rows = db.execute("SELECT payload FROM veritas_records WHERE table_name=? ORDER BY row_id", (tab,))
            return [json.loads(row["payload"]) for row in rows]

    def append(self, tab, row):
        if tab not in SCHEMA:
            raise KeyError(tab)
        with self._session() as db:
            self._insert(db, tab, row)

    def find_detection_by_track(self, camera_id, track_id):
        lookup_key = json.dumps([str(camera_id), str(track_id)])
        with self._session() as db:
            found = db.execute(
                "SELECT payload FROM veritas_records WHERE table_name='Detections' AND lookup_kind='camera_track' AND lookup_key=? ORDER BY row_id DESC LIMIT 1",
                (lookup_key,),
            ).fetchone()
            return json.loads(found["payload"]) if found else None

    def enqueue_apps_script(self, payload, dedupe_key):
        with self._session() as db:
            db.execute(
                "INSERT OR IGNORE INTO apps_script_outbox(dedupe_key,payload) VALUES (?,?)",
                (str(dedupe_key), json.dumps(payload, ensure_ascii=False, allow_nan=False)),
            )

    def pending_apps_script(self, limit=20):
        with self._session() as db:
            rows = db.execute(
                "SELECT outbox_id,dedupe_key,payload FROM apps_script_outbox "
                "WHERE delivered_at='' AND next_attempt_epoch<=? ORDER BY outbox_id LIMIT ?",
                (time.time(), max(1, min(int(limit), 100))),
            )
            return [{**dict(row), "payload": json.loads(row["payload"])} for row in rows]

    def mark_apps_script_delivered(self, outbox_id):
        with self._session() as db:
            db.execute(
                "UPDATE apps_script_outbox SET delivered_at=CURRENT_TIMESTAMP,last_error='' WHERE outbox_id=?",
                (int(outbox_id),),
            )

    def mark_apps_script_failed(self, outbox_id, error):
        with self._session() as db:
            row = db.execute("SELECT attempts FROM apps_script_outbox WHERE outbox_id=?", (int(outbox_id),)).fetchone()
            attempts = int(row["attempts"]) if row else 0
            next_attempt = time.time() + min(300, 5 * (2 ** min(attempts, 6)))
            db.execute(
                "UPDATE apps_script_outbox SET attempts=attempts+1,next_attempt_epoch=?,last_error=? WHERE outbox_id=?",
                (next_attempt, str(error)[:1000], int(outbox_id)),
            )

    def update(self, tab, key_field, key, updates):
        if tab not in SCHEMA:
            raise KeyError(tab)
        with self._session() as db:
            if key_field == KEY_FIELDS.get(tab):
                found = db.execute(
                    "SELECT row_id,payload FROM veritas_records WHERE table_name=? AND key_field=? AND key_value=? ORDER BY row_id LIMIT 1",
                    (tab, key_field, str(key)),
                ).fetchone()
            else:
                found = None
                for candidate in db.execute("SELECT row_id,payload FROM veritas_records WHERE table_name=? ORDER BY row_id", (tab,)):
                    payload = json.loads(candidate["payload"])
                    if str(payload.get(key_field)) == str(key):
                        found = candidate
                        break
            if not found:
                return None
            row = json.loads(found["payload"])
            row.update(updates)
            clean = self._clean_row(tab, row)
            primary = KEY_FIELDS.get(tab, "")
            lookup_kind = "camera_track" if tab == "Detections" and clean.get("track_id") != "" else ""
            lookup_key = json.dumps([str(clean.get("camera_id", "")), str(clean.get("track_id", ""))]) if lookup_kind else ""
            db.execute(
                "UPDATE veritas_records SET key_field=?,key_value=?,lookup_kind=?,lookup_key=?,payload=? WHERE row_id=?",
                (primary, str(clean.get(primary, "")) if primary else "", lookup_kind, lookup_key,
                 json.dumps(clean, ensure_ascii=False), found["row_id"]),
            )
            return clean

    def delete(self, tab, key_field, key):
        if tab not in SCHEMA:
            raise KeyError(tab)
        with self._session() as db:
            if key_field == KEY_FIELDS.get(tab):
                result = db.execute(
                    "DELETE FROM veritas_records WHERE table_name=? AND key_field=? AND key_value=?",
                    (tab, key_field, str(key)),
                )
                return result.rowcount > 0
            ids = []
            for candidate in db.execute("SELECT row_id,payload FROM veritas_records WHERE table_name=?", (tab,)):
                if str(json.loads(candidate["payload"]).get(key_field)) == str(key):
                    ids.append(candidate["row_id"])
            if ids:
                db.executemany("DELETE FROM veritas_records WHERE row_id=?", [(row_id,) for row_id in ids])
            return bool(ids)


class SheetsStore:
    """Google Sheets. Needs a service-account JSON key and the sheet shared with that account's email.
    Reads are cached for a few seconds because Google limits requests per minute."""

    def __init__(self, sheet_id, creds_file, ttl=8):
        import gspread
        self.sh = gspread.service_account(filename=creds_file).open_by_key(sheet_id)
        self.ttl, self.cache, self.lock = ttl, {}, threading.Lock()
        existing = {w.title for w in self.sh.worksheets()}
        for tab, cols in SCHEMA.items():
            if tab not in existing:
                ws = self.sh.add_worksheet(title=tab, rows=1000, cols=len(cols))
                ws.append_row(cols)

    def _cell(self, v):
        return json.dumps(v) if isinstance(v, (list, dict)) else ("" if v is None else v)

    def list(self, tab):
        with self.lock:
            hit = self.cache.get(tab)
            if hit and time.time() - hit[0] < self.ttl:
                return hit[1]
            rows = self.sh.worksheet(tab).get_all_records(expected_headers=SCHEMA[tab])
            self.cache[tab] = (time.time(), rows)
            return rows

    def append(self, tab, row):
        with self.lock:
            self.sh.worksheet(tab).append_row([self._cell(row.get(k, "")) for k in SCHEMA[tab]],
                                              value_input_option="USER_ENTERED")
            self.cache.pop(tab, None)

    def update(self, tab, key_field, key, updates):
        with self.lock:
            ws, cols = self.sh.worksheet(tab), SCHEMA[tab]
            keys = ws.col_values(cols.index(key_field) + 1)
            if str(key) not in keys:
                return None
            r = keys.index(str(key)) + 1
            for f, v in updates.items():
                ws.update_cell(r, cols.index(f) + 1, self._cell(v))
            self.cache.pop(tab, None)
            return dict(zip(cols, ws.row_values(r)))

    def delete(self, tab, key_field, key):
        with self.lock:
            ws, cols = self.sh.worksheet(tab), SCHEMA[tab]
            keys = ws.col_values(cols.index(key_field) + 1)
            if str(key) not in keys[1:]:
                return False
            ws.delete_rows(keys.index(str(key)) + 1)
            self.cache.pop(tab, None)
            return True


def make_store():
    mode = os.getenv("STORAGE", "sqlite").lower()
    if mode == "sheets":
        return SheetsStore(os.environ["GOOGLE_SHEET_ID"], os.getenv("GOOGLE_CREDENTIALS_FILE", "service_account.json"))
    if mode in {"local", "json"}:
        return LocalStore()
    return SQLiteStore()
