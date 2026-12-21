-- The audit log records who acted as a user id. The /audit screen turned that id into a name at the
-- moment of reading, which means a person who changes their name silently rewrites every past row
-- they appear in: the log says "Sara" acted in October, when in October it was "Sara Hassan" and
-- the account has since been renamed, or handed over.
--
-- The label is stored once, when the row is written, and never derived again. There is no backfill:
-- a backfill would stamp today's name on an event from last month, which is the exact thing this
-- column exists to prevent. Old rows keep the id alone, and the screen shows the id when there is no
-- label.
--
-- The value is written by a trigger rather than by each caller, because a dozen modules write audit
-- rows and a rule each of them has to remember is a rule one of them will forget. An explicit
-- actor_label wins, so a caller that knows better is not overruled.
--
-- Like 006-011 this needs ownership of audit_log, so it lands with the owner action.
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS actor_label TEXT;

CREATE OR REPLACE FUNCTION qayd_audit_label() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.actor_label IS NULL AND NEW.actor ~ '^[0-9]+$' THEN
    SELECT COALESCE(NULLIF(btrim(u.name), ''), u.email) INTO NEW.actor_label
      FROM users u WHERE u.id = NEW.actor::bigint;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS audit_actor_label ON audit_log;
CREATE TRIGGER audit_actor_label BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION qayd_audit_label();
