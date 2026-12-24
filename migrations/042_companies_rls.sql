-- ORDER MATTERS: this file must not be deployed before the commit that reads an API key's company
-- inside that company's tenant (PR #18, "api keys: read the key's company inside its own tenant").
-- Today companies carries no row level security on production, so that read finds its row. The
-- moment this file runs, it does not: every request made with a valid API key would answer 500
-- "no company seeded" instead of doing its work. Applying this before the fix is not a
-- degradation, it is an outage for API-key clients.
--
-- `companies` was the one tenant-shaped table with row level security off, so any connection could
-- read every company's name and tax number. The application connects as qayd_app (bypass = false),
-- so the policy below is what a compromised application connection would meet.
--
-- Two reads are wider than one company, and both are named rather than allowed by an empty setting:
--   qayd.platform = 'on'   the platform owner listing every company (and the backup, chart-mount and
--                          seed jobs, which are installation-wide by nature)
--   qayd.company_new = 'on' the one INSERT at signup, which has no company yet
-- Both are set transaction-locally by src/db.js setPlatformListing / setSignupWindow.
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON companies;
DROP POLICY IF EXISTS tenant_read ON companies;
DROP POLICY IF EXISTS tenant_write ON companies;

CREATE POLICY tenant_read ON companies FOR SELECT
  USING (
    id = nullif(current_setting('qayd.company_id', true), '')::bigint
    OR current_setting('qayd.platform', true) = 'on'
    -- The signup window is here as well as on the write: INSERT ... RETURNING reads the row back,
    -- and a row the SELECT policy cannot see fails the whole statement with "new row violates
    -- row-level security policy". The window is open for that one statement and closed after it.
    OR current_setting('qayd.company_new', true) = 'on'
    OR id IN (SELECT m.company_id FROM memberships m
               WHERE m.user_id = nullif(current_setting('qayd.user_id', true), '')::bigint)
  );

CREATE POLICY tenant_write ON companies FOR ALL
  USING (
    id = nullif(current_setting('qayd.company_id', true), '')::bigint
    OR current_setting('qayd.platform', true) = 'on'
  )
  WITH CHECK (
    id = nullif(current_setting('qayd.company_id', true), '')::bigint
    OR current_setting('qayd.platform', true) = 'on'
    OR current_setting('qayd.company_new', true) = 'on'
  );
