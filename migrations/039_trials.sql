-- The trial as a row of dates, instead of two settings that only ever held one of them.
--
-- A trial is a period: it began on a day and it ends on a day. Stored as `trial_ends_at` alone, the
-- start had to be worked back out of the length, and a screen could say "ends on 2 January" and
-- never "began on 19 December". The length itself stays in TRIAL_DAYS and nowhere else: nothing in
-- this file writes 14.
--
-- The backfill copies what every running trial already says. It does not recompute anything: a
-- company whose trial ends on 4 January still ends on 4 January after this runs, whatever day it
-- was created on.
CREATE TABLE IF NOT EXISTS trials (
  company_id INTEGER PRIMARY KEY,
  starts_at  TEXT NOT NULL,
  ends_at    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON trials TO qayd_app;

ALTER TABLE trials ENABLE ROW LEVEL SECURITY;
ALTER TABLE trials FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON trials;
CREATE POLICY tenant_isolation ON trials
  USING (company_id = nullif(current_setting('qayd.company_id', true), '')::bigint)
  WITH CHECK (company_id = nullif(current_setting('qayd.company_id', true), '')::bigint);

-- A company's trial is read by the company's own scope, and the view is what the rest of the app
-- reads a tenant table through.
CREATE OR REPLACE VIEW v_trials WITH (security_invoker = true) AS SELECT * FROM trials;
GRANT SELECT ON v_trials TO qayd_app;

-- Every company that already has a trial keeps exactly the dates it has. The start comes from the
-- setting written since 22 Dec, or from the day the company was made for the ones older than that;
-- the end is copied as it stands, in whatever shape it was written, because asIso reads both.
INSERT INTO trials (company_id, starts_at, ends_at, created_at)
SELECT s.company_id,
       COALESCE(NULLIF(st.value, ''), substr(c.created_at, 1, 10)),
       s.value,
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
FROM company_settings s
JOIN companies c ON c.id = s.company_id
LEFT JOIN company_settings st ON st.company_id = s.company_id AND st.key = 'trial_starts_at'
WHERE s.key = 'trial_ends_at' AND COALESCE(s.value, '') <> ''
ON CONFLICT (company_id) DO NOTHING;
