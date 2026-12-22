-- The backfill was written in 017, before there were answers. 020 then added
-- depreciation_line_answers, where an accountant says "this charge belongs to that asset" without
-- touching the posted line. The backfill never learned about it: a line that had been answered kept a
-- NULL asset id, so the next run of the backfill filled the id in as well, and the reader - which sums
-- the lines that carry the id and the lines that were answered - counted the same charge twice.
-- Measured on 22 Dec: 100,000 where the books hold 50,000, and an accumulated figure that high
-- under-charges the asset for the rest of its life.
--
-- The function is replaced, not re-run: no line is touched here. A backfill is a decision about
-- posted rows, and this migration only makes sure that any future run leaves the answered ones alone.
-- The reader is fixed on its own (src/assets.js reads the id first and only the lines the id missed
-- through the answer), so a database where both happened still reads the right figure.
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
      -- An answered entry is the accountant's, not this function's. A charge is two lines and the
      -- answer names one of them, so the whole entry is left alone: filling the other half in would
      -- split one charge between the id and the answer, and the sum would be read from two places.
      AND NOT EXISTS (SELECT 1 FROM depreciation_line_answers x
                        JOIN journal_lines l2 ON l2.id = x.line_id
                       WHERE l2.entry_id = l.entry_id AND x.company_id = l.company_id)
    GROUP BY l.id
    HAVING count(*) = 1
  )
  UPDATE journal_lines l
     SET fixed_asset_id = match.asset_id
    FROM match
   WHERE l.id = match.line_id
     AND l.fixed_asset_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM depreciation_line_answers x
                       JOIN journal_lines l2 ON l2.id = x.line_id
                      WHERE l2.entry_id = l.entry_id AND x.company_id = l.company_id);
  GET DIAGNOSTICS step = ROW_COUNT;
  filled := filled + step;
  END LOOP;
  PERFORM set_config('qayd.line_backfill', 'off', true);
  RETURN filled;
END $$;
REVOKE ALL ON FUNCTION qayd_backfill_fixed_asset_id() FROM PUBLIC;
