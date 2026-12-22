-- One payroll entry per run, decided by the database.
--
-- A run wrote its entry in a transaction that came after the one that claimed the month, so two
-- concurrent runs could both read the run row as 'draft' (the status only changes at the end) and
-- both post: two salary expenses for one month, one run row, both requests answered success. The
-- code now claims and posts inside one transaction; this index is the half that holds when a path
-- nobody thought of gets there anyway, because a second entry for the same run cannot exist.
--
-- Partial on purpose. Only payroll links an entry to the row that caused it, and every payroll entry
-- written before this migration has no source_id, so those rows sit outside the index and the
-- migration cannot fail on books that are already there.
CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_one_entry_per_run
  ON journal_entries (company_id, source_id)
  WHERE source = 'payroll' AND source_id IS NOT NULL;
