-- A line may not land on a header account.
--
-- The chart was retidied mid-December and the postings moved from the parent accounts to the
-- children under them, but nothing in the database refused a line on the parent. The live books
-- carry posted entries on 1101 beside 110101, 1103 beside 110309, 1105 beside 110509, 2101 beside
-- 210112, 51 beside 510501 and on 53, because a caller that still named the old code was obeyed.
-- The service layer refuses such a line (postEntry asks v_accounts for postable first), but the
-- service is one caller: a script, a backfill or a route that writes the table directly goes round
-- it, and the report then shows a balance in two places for the same money.
--
-- What this refuses is the new line only. The rows already written are left exactly where they are:
-- posted entries are never edited in place, so those balances are corrected by reversing entries
-- (P0 item 7), and a migration that rewrote them would be the bulk edit we are told not to make.
CREATE OR REPLACE FUNCTION qayd_line_parent_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok integer;
BEGIN
  SELECT postable INTO ok FROM accounts
   WHERE company_id = NEW.company_id AND code = NEW.account_code;
  IF ok IS NOT NULL AND ok = 0 THEN
    RAISE EXCEPTION 'PARENT: account % is a header account and takes no postings', NEW.account_code;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS parent_account_ins ON journal_lines;
CREATE TRIGGER parent_account_ins BEFORE INSERT ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION qayd_line_parent_account();
