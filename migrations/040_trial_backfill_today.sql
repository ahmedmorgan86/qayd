-- Three companies were made before a trial was ever recorded: no row in trials, and neither of the
-- two settings the product used to keep. Nothing about them is wrong - they simply predate the
-- feature - and backfilling them from the day they were created would put them on a trial that
-- ended a week ago, turning them read-only overnight for a decision nobody made.
--
-- So they get a trial that starts today, in the office's calendar, and runs the same length as
-- every other trial. A company that already has a trial, in a row or in either setting, is left
-- exactly as it is: this file only fills a hole, it never overwrites a date.
--
-- The 14 below is the one place in SQL that has to name the length, because a migration file cannot
-- import plans.js. test/trial-backfill.test.js reads this file and fails if TRIAL_DAYS stops being
-- the number written here, so the two cannot drift apart in silence.
DO $$
DECLARE
  co integer;
  starts_on text := to_char((now() AT TIME ZONE 'Africa/Cairo')::date, 'YYYY-MM-DD');
  ends_on text := to_char((now() AT TIME ZONE 'Africa/Cairo')::date + INTERVAL '14 days', 'YYYY-MM-DD');
BEGIN
  FOR co IN SELECT id FROM companies LOOP
    PERFORM set_config('qayd.company_id', co::text, true);
    IF NOT EXISTS (SELECT 1 FROM trials WHERE company_id = co)
       AND NOT EXISTS (SELECT 1 FROM company_settings WHERE company_id = co
                        AND key IN ('trial_ends_at', 'trial_starts_at')) THEN
      INSERT INTO trials (company_id, starts_at, ends_at, created_at)
      VALUES (co, starts_on, ends_on, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
      -- The two settings the older path reads, so a screen that still asks them answers the same
      -- dates as the row. A company with a row never needs them again.
      INSERT INTO company_settings (company_id, key, value)
      VALUES (co, 'trial_starts_at', starts_on), (co, 'trial_ends_at', ends_on)
      ON CONFLICT (company_id, key) DO NOTHING;
    END IF;
  END LOOP;
END $$;
