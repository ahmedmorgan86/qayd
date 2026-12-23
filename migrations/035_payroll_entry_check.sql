-- The index from 029 stops a second payroll entry for the same run. This is the other half of the
-- same rule: a payroll entry must name the run that caused it, so an entry with no run can never be
-- written and the index above can never be bypassed by leaving the link empty.
--
-- NOT VALID on purpose. Payroll entries written before 029 carry no source_id, so a validating
-- constraint would fail on books that are already there. NOT VALID applies to every new write and
-- leaves the existing rows alone; the backfill and the VALIDATE come later, as their own step.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_entry_has_run') THEN
    ALTER TABLE journal_entries ADD CONSTRAINT payroll_entry_has_run
      CHECK (source <> 'payroll' OR source_id IS NOT NULL) NOT VALID;
  END IF;
END $$;
