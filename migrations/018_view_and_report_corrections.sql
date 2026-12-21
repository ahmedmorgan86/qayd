-- Two corrections that could not go into the migrations that were already applied.
--
-- 016 and 017 were run on the installation by the owner, and a migration is append-only: editing either
-- file after that makes the boot refuse to serve ("changed after being applied"), which is the guard
-- doing its job. So the corrections are a new migration.
--
-- 1. v_journal_lines is named explicitly, as well as in 016's loop. The loop builds names with
--    format(), and the migration runner decides whether a refused migration is already applied by
--    looking for the objects its text creates: a loop leaves nothing it can see.
-- 2. The report matches the end of the description, exactly as the backfill does. It used to match the
--    code anywhere in the text, so it could print a number the backfill would never act on - and the
--    report is what a person reads before deciding whether to run the backfill at all.

CREATE OR REPLACE VIEW v_journal_lines WITH (security_invoker = true) AS SELECT * FROM journal_lines;

CREATE OR REPLACE FUNCTION qayd_depreciation_backfill_report() RETURNS TABLE (
  line_id      bigint,
  company_id   integer,
  entry_date   text,
  code         text,
  candidates   integer
) LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.id,
         l.company_id,
         e.entry_date,
         split_part(l.description, '— ', 2),
         (SELECT count(*)::integer FROM fixed_assets a
           WHERE a.company_id = l.company_id
             AND substr(l.description, length(l.description) - length(a.code) - 1) = '— ' || a.code
             AND a.acquired_on <= e.entry_date)
  FROM journal_lines l
  JOIN journal_entries e ON e.id = l.entry_id AND e.company_id = l.company_id
  WHERE l.fixed_asset_id IS NULL
    AND e.source = 'depreciation'
    AND l.description LIKE '%— %'
    AND (SELECT count(*) FROM fixed_assets a
          WHERE a.company_id = l.company_id
            AND substr(l.description, length(l.description) - length(a.code) - 1) = '— ' || a.code
            AND a.acquired_on <= e.entry_date) <> 1
$$;
REVOKE ALL ON FUNCTION qayd_depreciation_backfill_report() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qayd_depreciation_backfill_report() TO qayd_app;
