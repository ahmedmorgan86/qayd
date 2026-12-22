-- Production definition of public.qayd_backfill_fixed_asset_id() as migration 017 installed it,
-- captured before migration 024 replaced it on 2026-12-22 02:33 EET. Rollback: run this statement.
CREATE OR REPLACE FUNCTION qayd_backfill_fixed_asset_id() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE filled integer := 0; co integer; step integer;
BEGIN
  PERFORM set_config('qayd.line_backfill', 'on', true);
  -- Row level security is forced on journal_lines, so it applies to this function's owner too: the
  -- tenant has to be set for each company the fill touches, or the update matches nothing and the run
  -- dies on TENANT_VIOLATION. Companies are taken from the lines themselves.
  FOR co IN SELECT DISTINCT l.company_id FROM journal_lines l
              JOIN journal_entries e ON e.id = l.entry_id AND e.company_id = l.company_id
             WHERE l.fixed_asset_id IS NULL AND e.source = 'depreciation'
  LOOP
  PERFORM set_config('qayd.company_id', co::text, true);
  WITH match AS (
    SELECT l.id AS line_id, min(a.id) AS asset_id
    FROM journal_lines l
    JOIN journal_entries e ON e.id = l.entry_id AND e.company_id = l.company_id
    JOIN fixed_assets a
      ON a.company_id = l.company_id
     AND substr(l.description, length(l.description) - length(a.code) - 1) = '— ' || a.code
     AND a.acquired_on <= e.entry_date
    WHERE l.fixed_asset_id IS NULL
      AND e.source = 'depreciation'
    GROUP BY l.id
    HAVING count(*) = 1
  )
  UPDATE journal_lines l
     SET fixed_asset_id = match.asset_id
    FROM match
   WHERE l.id = match.line_id
     AND l.fixed_asset_id IS NULL;
  GET DIAGNOSTICS step = ROW_COUNT;
  filled := filled + step;
  END LOOP;
  PERFORM set_config('qayd.line_backfill', 'off', true);
  RETURN filled;
END $$;
