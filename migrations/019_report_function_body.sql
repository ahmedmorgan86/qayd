-- 018 was recorded as applied without being run: the application role cannot create functions, so the
-- runner asked "is this object there?", the old function was there, and it wrote the checksum and moved
-- on. The database kept the old body - the report still matched the code anywhere in the description
-- instead of at its end - and the log said "nothing to apply".
--
-- A new migration is the only way to run it: 018's row stays exactly as it is, and 019 is a version
-- that is genuinely pending, so the owner runs it and the body changes.
--
-- The runner no longer treats a CREATE OR REPLACE statement as satisfied by the name existing (see
-- alreadyPresent in src/migrations.js): that is what made this silent.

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
