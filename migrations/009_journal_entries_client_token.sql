-- A manual journal entry carries the token of the form that submitted it, so a double click, a
-- reload of the POST or a phone retrying a slow request is one entry and not two. As the app on
-- 21 Dec: two clicks posted two entries, and two concurrent clicks posted four. Nothing on screen
-- said so; the books just doubled.
--
-- The unique index is what decides a concurrent pair: both inserts run, one wins, the other reads
-- back what the winner wrote. A NULL token (a posting path that is not a form, such as an invoice
-- or payroll) is not restricted: both engines allow many NULLs under a unique index.
--
-- Like 006, 007 and 008 this needs ownership of `journal_entries`, so it lands with the owner
-- action.
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS client_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_entries_client_token ON journal_entries (company_id, client_token);

-- The view was made with SELECT *, so it froze its column list when it was created. Without this it
-- keeps answering the old shape and a read that names client_token fails on it. The schema check
-- compares every view with its table, so a stale view is a red boot, not a warning.
CREATE OR REPLACE VIEW v_journal_entries WITH (security_invoker = true) AS SELECT * FROM journal_entries;
