-- An orphan depreciation line: a posted charge with no asset on it. The backfill in 017 fills only what
-- it can prove, so a line whose description ends in a code that matches no asset, or matches two, stays
-- NULL for good. The report function qayd_depreciation_backfill_report() lists them, but a report is not
-- a screen: an accountant reading the depreciation figure has no way to learn that a line was left out
-- of it, and a figure that quietly leaves something out is worse than a figure that is wrong.
--
-- Two answers per line, and both are recorded here rather than on the line: a posted journal line is
-- immutable, and the trigger refuses an UPDATE that would set fixed_asset_id on one ("IMMUTABLE: posted
-- journal line cannot be changed"). That rule is not one to weaken for the convenience of a screen.
--   kind = 'link'    the charge belongs to asset_id, whatever its description says;
--   kind = 'exclude' the charge belongs to no asset of this company, and reason says why.
-- The accumulated figure reads the links, and the screen stops asking about a line that has an answer.
CREATE TABLE IF NOT EXISTS depreciation_line_answers (
  company_id  INTEGER NOT NULL,
  line_id     BIGINT  NOT NULL,
  kind        TEXT    NOT NULL,
  asset_id    BIGINT,
  reason      TEXT,
  answered_by TEXT    NOT NULL,
  answered_at TEXT    NOT NULL,
  PRIMARY KEY (company_id, line_id)
);

-- The same tenant fence every other table in this database carries.
ALTER TABLE depreciation_line_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE depreciation_line_answers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON depreciation_line_answers;
CREATE POLICY tenant_isolation ON depreciation_line_answers
  USING (company_id = nullif(current_setting('qayd.company_id', true), '')::bigint)
  WITH CHECK (company_id = nullif(current_setting('qayd.company_id', true), '')::bigint);
DROP TRIGGER IF EXISTS tenant_guard ON depreciation_line_answers;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON depreciation_line_answers
  FOR EACH ROW EXECUTE FUNCTION qayd_tenant_guard();

GRANT SELECT, INSERT, UPDATE, DELETE ON depreciation_line_answers TO qayd_app;
