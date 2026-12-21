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
