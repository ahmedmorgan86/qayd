-- The purge function from 013 took the company as an argument and set the tenant to it, which meant
-- any caller holding EXECUTE could purge any company's trail: the fence stopped a rewrite and left
-- a deletion open. It now reaches only the company the caller has already opened, and refuses with
-- the same named error the row policy uses. deleteCompany sets the tenant before it calls, so the
-- product path is unchanged.
CREATE OR REPLACE FUNCTION qayd_purge_company_audit(p_company bigint) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  -- The function does not choose the company: the caller has already opened one, and the purge
  -- reaches that one or nothing. Without this line the application role could pass any id and
  -- delete another company's trail, which is the whole thing the fence is for.
  IF nullif(current_setting('qayd.company_id', true), '')::bigint IS DISTINCT FROM p_company THEN
    RAISE EXCEPTION 'TENANT_VIOLATION: a company purge reaches the company that is open, not another one';
  END IF;
  PERFORM set_config('qayd.audit_purge', 'on', true);
  DELETE FROM audit_log WHERE company_id = p_company;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('qayd.audit_purge', 'off', true);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION qayd_purge_company_audit(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qayd_purge_company_audit(bigint) TO qayd_app;
