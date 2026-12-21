-- A posted entry could still grow. UPDATE and DELETE on journal_lines were refused, INSERT was not,
-- and there was no check that the entry still balanced afterwards: the verifier added one line of
-- 500 to posted entry 1 and the trial balance read 17,791,700 debit against 17,791,200 credit. Two
-- balanced lines added together were accepted too, and then nothing raises a hand at all because the
-- entry still balances - 100,000 became 100,700.
--
-- The rule is now one transition and nothing else: an entry is written as a draft, its lines are
-- written, and it is closed by flipping the status to posted. After that the entry takes no new
-- lines, and its lines cannot be changed or deleted.
--
-- The status check has to admit the draft the entry is written as before it is closed.
ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_status_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_status_check
  CHECK (status IN ('draft','posted','reversed'));

-- Like 006-009 this needs ownership of the tables, so it lands with the owner action.
CREATE OR REPLACE FUNCTION qayd_entry_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.status = 'draft' AND NEW.status = 'posted'
     AND NEW.id = OLD.id AND NEW.company_id = OLD.company_id AND NEW.entry_no = OLD.entry_no
     AND NEW.year = OLD.year AND NEW.entry_date = OLD.entry_date AND NEW.period = OLD.period
     AND NEW.memo IS NOT DISTINCT FROM OLD.memo AND NEW.source IS NOT DISTINCT FROM OLD.source
     AND NEW.source_id IS NOT DISTINCT FROM OLD.source_id
     AND NEW.reversal_of IS NOT DISTINCT FROM OLD.reversal_of
     AND NEW.created_at = OLD.created_at AND NEW.posted_at = OLD.posted_at
     AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
     AND NEW.client_token IS NOT DISTINCT FROM OLD.client_token THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE: posted journal entries cannot be changed or deleted';
END $$;

CREATE OR REPLACE TRIGGER immut_entry_upd BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION qayd_entry_immutable();

CREATE OR REPLACE FUNCTION qayd_line_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE: posted journal lines cannot be changed or deleted';
END $$;

CREATE OR REPLACE TRIGGER immut_line_upd BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION qayd_line_immutable();

CREATE OR REPLACE FUNCTION qayd_line_no_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM journal_entries WHERE id = NEW.entry_id;
  IF st = 'posted' THEN
    RAISE EXCEPTION 'IMMUTABLE: a posted entry takes no new lines';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS immut_line_ins ON journal_lines;
CREATE TRIGGER immut_line_ins BEFORE INSERT ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION qayd_line_no_insert();
