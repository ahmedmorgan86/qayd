-- The application role had UPDATE and DELETE on journal_lines and never used either: a journal line
-- is written once (ledger.js inserts the lines of a draft) and from then on the table is append-only.
-- The one UPDATE that exists is the fixed-asset backfill in 017, and that runs as the owner, which a
-- revoke from qayd_app does not touch.
--
-- Two fences, on purpose, and they stop different roles: the trigger in schema.pg.sql refuses every
-- role including the owner, and this revoke stops the application before it reaches the table. A
-- table whose only protection is a trigger loses that protection the day somebody edits the trigger;
-- a grant that was never given cannot be forgotten in a WHERE clause.
--
-- journal_entries is deliberately NOT here. Posting is a real update: the entry is written as a
-- draft and closed by flipping status to 'posted' (ledger.js, the post path), so the app keeps
-- UPDATE on that table and the trigger holds the shape of that one transition.
REVOKE UPDATE, DELETE ON journal_lines FROM qayd_app;

-- The statement above is not proof it did anything. A role that is not the grantor cannot take a
-- privilege back: Postgres answers a REVOKE it cannot perform with a WARNING ("no privileges could be
-- revoked") and a successful exit, so a migration that only revoked would be recorded as applied
-- while the privilege stayed exactly where it was - the same shape of failure as 018, where the log
-- said done and the old body was still in the database. Measured on 21 Dec, as qayd_app against a
-- table postgres owns: the revoke succeeded and information_schema still showed UPDATE and DELETE.
--
-- So the end state is asserted. If the app role still holds either privilege, this migration fails
-- loudly and the boot stops with the reason, which is the instruction to run it as the owner.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN
    RETURN;
  END IF;
  IF has_table_privilege('qayd_app', 'public.journal_lines', 'UPDATE')
     OR has_table_privilege('qayd_app', 'public.journal_lines', 'DELETE') THEN
    RAISE EXCEPTION 'REVOKE DID NOT TAKE: qayd_app still holds UPDATE or DELETE on journal_lines. '
      'A role cannot revoke a grant it did not make; run this migration as the table owner.';
  END IF;
END $$;
