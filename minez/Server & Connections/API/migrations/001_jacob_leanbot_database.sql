-- Jacob Web secondary database. This SQLite database is separate from the VERITAS
-- Vehicle Database (Apps Script/Google Sheet) and is never applied to Google Apps Script.
CREATE TABLE IF NOT EXISTS leanbots (
    id TEXT PRIMARY KEY,
    plate TEXT,
    last_zone TEXT,
    approval TEXT NOT NULL DEFAULT 'pending'
        CHECK (approval IN ('pending', 'approved', 'rejected')),
    last_seen TEXT,
    evidence_url TEXT,
    violations_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_leanbots_updated_at ON leanbots(updated_at DESC);

-- The supplied database may already contain this table without a CHECK constraint.
-- Triggers enforce the allowed review states for both new and existing databases.
CREATE TRIGGER IF NOT EXISTS validate_leanbot_approval_insert
BEFORE INSERT ON leanbots
WHEN NEW.approval NOT IN ('pending', 'approved', 'rejected')
BEGIN
    SELECT RAISE(ABORT, 'approval must be pending, approved, or rejected');
END;

CREATE TRIGGER IF NOT EXISTS validate_leanbot_approval_update
BEFORE UPDATE OF approval ON leanbots
WHEN NEW.approval NOT IN ('pending', 'approved', 'rejected')
BEGIN
    SELECT RAISE(ABORT, 'approval must be pending, approved, or rejected');
END;
