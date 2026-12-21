-- Migration 021 took UPDATE and DELETE away from the application role on journal_lines. The DELETE
-- half was wrong: deleting a whole company issues one DELETE against every tenant table,
-- journal_lines included (src/company.js), and the privilege is checked when the statement is
-- prepared - before any row is read. Without it an empty company could not be deleted at all, and the
-- screen answered "مقدرتش أحذف الشركة". The trigger qayd_line_immutable() refuses every row of every
-- role, so the grant opens the statement and the trigger keeps the books.
--
-- 021 itself is left byte for byte as it was applied. A migration is append-only: editing an applied
-- one stops every deploy with "021 changed after being applied", which is what happened on 22 Dec when
-- this correction was first written into 021 instead of into a new number.
--
-- On a fresh database the migrations run as the owner, so this file can put DELETE back itself. On a
-- database the service owns the connection for, the application role cannot grant anything - so the
-- owner runs the statement, and the check below is what proves it landed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN
    RETURN;
  END IF;

  -- Put DELETE back if it is missing. On a database the owner builds this works; on a database the
  -- application role connects for, it cannot grant and says so in the log. Either way the boot goes on:
  -- a manual privilege change in the database must never be able to stop a deploy.
  IF NOT has_table_privilege('qayd_app', 'public.journal_lines', 'DELETE') THEN
    BEGIN
      GRANT DELETE ON journal_lines TO qayd_app;
      RAISE NOTICE 'journal_lines: DELETE granted back to qayd_app';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE WARNING 'journal_lines does not grant DELETE to qayd_app and this role cannot grant it. '
        'Run as the table owner: GRANT DELETE ON journal_lines TO qayd_app;';
    END;
  END IF;

  -- And say plainly, without stopping anything, whether the UPDATE half of 021 is still in force.
  IF has_table_privilege('qayd_app', 'public.journal_lines', 'UPDATE') THEN
    RAISE WARNING 'journal_lines still grants UPDATE to qayd_app; it is append-only, so run as the '
      'table owner: REVOKE UPDATE ON journal_lines FROM qayd_app;';
  END IF;
END $$;
