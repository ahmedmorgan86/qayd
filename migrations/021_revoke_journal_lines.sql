-- The application role had UPDATE on journal_lines and never used it: a journal line is written once
-- (ledger.js inserts the lines of a draft) and from then on it is not changed. The one UPDATE that
-- exists is the fixed-asset backfill in 017, and that runs as the owner, which a revoke from qayd_app
-- does not touch.
--
-- DELETE stays granted, and that is not an oversight. Deleting a whole company issues one DELETE
-- against every tenant table, journal_lines included (company.js). The privilege is checked when the
-- statement is prepared, before any row is read, so without it an empty company could not be deleted
-- at all: "permission denied for table journal_lines". The trigger is what refuses an actual line -
-- qayd_line_immutable raises for UPDATE and DELETE on every row, for every role - so the grant opens
-- the statement and the trigger keeps the books.
--
-- Two fences, on purpose, and they stop different roles: the trigger refuses every role including the
-- owner, and this revoke stops the application before it reaches the table with an UPDATE.
REVOKE UPDATE ON journal_lines FROM qayd_app;

-- The statement above is not proof it did anything. A role that is not the grantor cannot take a
-- privilege back: Postgres answers a REVOKE it cannot perform with a WARNING ("no privileges could be
-- revoked") and a successful exit, so a migration that only revoked would be recorded as applied
-- while the privilege stayed exactly where it was - the same shape of failure as 018, where the log
-- said done and the old body was still in the database. Measured on 21 Dec, as qayd_app against a
-- table postgres owns: the revoke succeeded and information_schema still showed UPDATE.
--
-- So the end state is asserted. If the app role still holds UPDATE, this migration fails loudly and
-- the boot stops with the reason, which is the instruction to run it as the owner.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN
    RETURN;
  END IF;
  IF has_table_privilege('qayd_app', 'public.journal_lines', 'UPDATE') THEN
    RAISE EXCEPTION 'REVOKE DID NOT TAKE: qayd_app still holds UPDATE on journal_lines. '
      'A role cannot revoke a grant it did not make; run this migration as the table owner.';
  END IF;
END $$;
