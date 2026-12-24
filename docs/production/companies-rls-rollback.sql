-- Rollback for 042_companies_rls.sql, written before the policy was applied so that reverting is one
-- paste and not a decision made during an incident.
--
-- What it does: removes the two policies and turns row level security off on companies, which is the
-- state production is in today. Nothing else is touched - no rows are deleted, no grant is changed.
-- The application keeps working either way: with the policy on it sets the tenant, with it off the
-- setting is simply unused.
DROP POLICY IF EXISTS tenant_read ON companies;
DROP POLICY IF EXISTS tenant_write ON companies;
DROP POLICY IF EXISTS tenant_isolation ON companies;
ALTER TABLE companies NO FORCE ROW LEVEL SECURITY;
ALTER TABLE companies DISABLE ROW LEVEL SECURITY;

-- Verify afterwards, as the owner:
--   SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'companies';
--   SELECT polname FROM pg_policy WHERE polrelid = 'companies'::regclass;
-- Both should come back with no rows.
