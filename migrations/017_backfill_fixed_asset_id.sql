-- Depreciation lines written before migration 015 carry no asset id, and the reader falls back to the
-- code at the end of the description for them. That fallback cannot tell a retired asset's line from a
-- live one with the same code, so the history is filled in once, under a rule that refuses to guess:
--
--   * the description must end with "— CODE" for an asset of the line's own company;
--   * exactly one asset may match, and it must have been in service on or before the entry's date
--     (acquired_on, not created_at: created_at is when the row was inserted, which for an existing
--     register is today, and would exclude every line this is meant to fill);
--   * anything else is left NULL and reported, because a wrong id is worse than a missing one: it
--     would move one asset's charges onto another, and nothing on a screen would show it.
--
-- A posted line cannot be changed by anyone - that is the fence the books rest on - so the fill needs
-- a named way through it, and it is as narrow as it can be: the trigger now allows exactly one change,
-- fixed_asset_id going from NULL to a value, and only while the backfill function has set its flag for
-- its own transaction. The function is not granted to the application role, so a compromised
-- connection still cannot touch a posted line.
--
-- The report is a function rather than a NOTICE so it can be read on a live installation without
-- running a migration: qayd_depreciation_backfill_report() lists the lines still ambiguous.

CREATE OR REPLACE FUNCTION qayd_line_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND current_setting('qayd.line_backfill', true) = 'on'
     AND OLD.fixed_asset_id IS NULL AND NEW.fixed_asset_id IS NOT NULL
     AND NEW.id = OLD.id AND NEW.company_id = OLD.company_id AND NEW.entry_id = OLD.entry_id
     AND NEW.line_no = OLD.line_no AND NEW.account_code = OLD.account_code
     AND NEW.debit_cents = OLD.debit_cents AND NEW.credit_cents = OLD.credit_cents
     AND NEW.description IS NOT DISTINCT FROM OLD.description
     AND NEW.cost_center IS NOT DISTINCT FROM OLD.cost_center
     AND NEW.partner_id IS NOT DISTINCT FROM OLD.partner_id
     AND NEW.tax_code_id IS NOT DISTINCT FROM OLD.tax_code_id THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE: posted journal lines cannot be changed or deleted';
END $$;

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
REVOKE ALL ON FUNCTION qayd_backfill_fixed_asset_id() FROM PUBLIC;

DO $$
DECLARE
  before_null integer;
  filled      integer;
  left_null   integer;
  ambiguous   integer;
BEGIN
  SELECT count(*) INTO before_null FROM journal_lines WHERE fixed_asset_id IS NULL;
  filled := qayd_backfill_fixed_asset_id();
  SELECT count(*) INTO left_null FROM journal_lines WHERE fixed_asset_id IS NULL;
  SELECT count(*) INTO ambiguous FROM qayd_depreciation_backfill_report();
  RAISE NOTICE 'backfill: % lines had no asset id; % were filled from a single unambiguous match; % are still NULL; % depreciation lines remain ambiguous and were left alone',
    before_null, filled, left_null, ambiguous;
END $$;
