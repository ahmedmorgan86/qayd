-- The application role. The service must never connect as the owner or a superuser:
-- a superuser bypasses row level security, which makes the tenant isolation decoration.
-- Run this as the owner, after schema.pg.sql.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN
    CREATE ROLE qayd_app LOGIN;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO qayd_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qayd_app;
GRANT SELECT, USAGE ON ALL SEQUENCES IN SCHEMA public TO qayd_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qayd_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, USAGE ON SEQUENCES TO qayd_app;

-- audit_log is append-only: the application writes audit rows and reads them, and never updates or
-- deletes one (see migrations/008_audit_log_immutable.sql). The blanket grant above hands out
-- UPDATE and DELETE like every other table, so it is taken back here for this one. The trigger in
-- schema.pg.sql is the fence that also holds against the owner; this is the fence that stops the
-- application role before it reaches the table.
REVOKE UPDATE, DELETE ON audit_log FROM qayd_app;

-- journal_lines is written once and never changed: the application inserts the lines of a draft and
-- nothing else (the only UPDATE in the codebase is the fixed-asset backfill in migration 017, which
-- runs as the owner). The blanket grant above hands out UPDATE anyway, so it is taken back here, for
-- the same reason as audit_log: the trigger in schema.pg.sql is the fence that also holds against the
-- owner, and this is the fence that stops the application role first.
--
-- DELETE stays. Deleting a whole company issues one DELETE against every tenant table, journal_lines
-- included, and the privilege is checked when the statement is prepared - so revoking it stopped an
-- empty company from being deleted at all ("permission denied for table journal_lines", caught by
-- test/company-delete.test.js). The trigger refuses every actual row, which is the promise that
-- matters. journal_entries keeps UPDATE too: posting flips status from 'draft' to 'posted'.
REVOKE UPDATE ON journal_lines FROM qayd_app;


-- The sealed copies of every backup of the installation live in one table, and the blanket grant
-- above hands the app role SELECT on it - which it has no use for. Writing a copy needs INSERT, and
-- checking that a copy is there needs the hash and the size; nothing in the app reads a body back
-- (backup-remote's get has no caller). So the bytes stop being selectable and the metadata stays.
-- migration 044 does the same on a database that already exists.
REVOKE SELECT ON backup_blobs FROM qayd_app;
GRANT SELECT (id, run_id, name, sha256, bytes, created_at) ON backup_blobs TO qayd_app;
