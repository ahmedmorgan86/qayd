-- The audit fence broke the way out of a company. On Postgres, deleting a company failed with
-- "permission denied for table audit_log": 008 revoked the application role's DELETE on the log so
-- a compromised connection could not rewrite the trail, and the deletion path deletes every table a
-- company owns, the log among them. A security fix that removes a function is not a fix.
--
-- The fence stays. What changes is that the one legitimate deletion of an audit row now has a name:
--   * qayd_purge_company_audit(company) is SECURITY DEFINER, sets the tenant to the company it was
--     given, and turns the trigger aside for its own transaction only;
--   * the application role still cannot DELETE from audit_log - the revoke from 008 is untouched -
--     so the only route is the function, and the function only reaches one company.
CREATE OR REPLACE FUNCTION qayd_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- One exception, and it is not a hole in the fence: deleting a company on purpose has to take
    -- its log with it, or the trail outlives the books it explains. Only the named purge function
    -- below sets this flag, it sets it for its own transaction only, and the application role
    -- cannot reach the table to use it: its DELETE grant is revoked in roles.pg.sql.
    IF current_setting('qayd.audit_purge', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'IMMUTABLE: an audit row cannot be deleted; the log is what makes the books explainable';
  END IF;
  RAISE EXCEPTION 'IMMUTABLE: an audit row cannot be changed; append a new row instead';
END $$;

-- Deleting a company deletes everything it owns, audit rows included. That is the one legitimate
-- deletion of an audit row, so it has a name, an owner, and one argument: the company. The
-- function sets the tenant itself, so it can only ever reach the company it was given.
CREATE OR REPLACE FUNCTION qayd_purge_company_audit(p_company bigint) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('qayd.company_id', p_company::text, true);
  PERFORM set_config('qayd.audit_purge', 'on', true);
  DELETE FROM audit_log WHERE company_id = p_company;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('qayd.audit_purge', 'off', true);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION qayd_purge_company_audit(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qayd_purge_company_audit(bigint) TO qayd_app;
