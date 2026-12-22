-- A trial was stored as an end date only, so the console could say when a company's trial ends and
-- could not say when it began. The start is the day the company was made; for every company that
-- already holds an end, the start is that end minus the trial length the product shipped with
-- (14 days, TRIAL_DAYS). Nothing is overwritten: a company that already has a start keeps it.
--
-- Row level security is forced on company_settings, so the tenant is set per company before each
-- read and write - the same rule the backfill in 024 follows. Companies come from the companies
-- table, which has no policy, because a listing of company_settings with no tenant set is empty.
DO $$
DECLARE
  co integer;
  ends text;
BEGIN
  FOR co IN SELECT id FROM companies LOOP
    PERFORM set_config('qayd.company_id', co::text, true);
    SELECT value INTO ends FROM company_settings
      WHERE company_id = co AND key = 'trial_ends_at'
      ORDER BY value DESC LIMIT 1;
    IF ends ~ '^\d{4}-\d{2}-\d{2}$'
       AND NOT EXISTS (SELECT 1 FROM company_settings WHERE company_id = co AND key = 'trial_starts_at') THEN
      INSERT INTO company_settings (company_id, key, value)
      VALUES (co, 'trial_starts_at', to_char(ends::date - INTERVAL '14 days', 'YYYY-MM-DD'));
    END IF;
  END LOOP;
END $$;
