-- The database had nine columns and one table the schema file did not know about. None of them was
-- breaking a screen, which is exactly why they went unnoticed: the file had stopped being the whole
-- truth about the schema. They are part of the file now, and this migration brings a database that
-- was created before them up to the same shape.
ALTER TABLE accounts      ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE documents     ADD COLUMN IF NOT EXISTS branch_id INTEGER;
ALTER TABLE items         ADD COLUMN IF NOT EXISTS track_stock BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE items         ADD COLUMN IF NOT EXISTS unit_cost_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments      ADD COLUMN IF NOT EXISTS branch_id INTEGER;
ALTER TABLE sessions      ADD COLUMN IF NOT EXISTS ip TEXT;
ALTER TABLE sessions      ADD COLUMN IF NOT EXISTS user_agent TEXT;
ALTER TABLE sessions      ADD COLUMN IF NOT EXISTS last_seen_at TEXT;
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL,
  checksum   TEXT NOT NULL
);
