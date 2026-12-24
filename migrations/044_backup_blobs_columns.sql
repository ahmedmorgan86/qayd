-- The copy is sealed; the app role could still read it.
--
-- backup_blobs holds the sealed bytes of every backup of the whole installation. qayd_app held
-- SELECT on the table, so a compromised application connection could read every copy and carry it
-- away - and the key that opens them sits on the same server, which makes the seal worth much less
-- than it looks. What the app actually needs is the metadata: writing a copy needs INSERT, and
-- checking that a copy is really there needs the hash and the size. Nothing in the app reads a body
-- back: the one function that did (backup-remote get) has no caller.
--
-- So the bytes stop being selectable and the metadata stays. This is a column grant rather than a
-- second role on purpose: a new role needs a password to manage and a connection to use, and the
-- point here is one privilege, not one more moving part.
REVOKE SELECT ON backup_blobs FROM qayd_app;
GRANT SELECT (id, run_id, name, sha256, bytes, created_at) ON backup_blobs TO qayd_app;

-- The end state is asserted, because a REVOKE the role is not allowed to perform only warns and
-- exits successfully: the migration would be recorded as applied with the privilege still there.
DO $$
BEGIN
  IF has_column_privilege('qayd_app', 'public.backup_blobs', 'body', 'SELECT') THEN
    RAISE EXCEPTION 'REVOKE DID NOT TAKE: qayd_app can still select backup_blobs.body';
  END IF;
  IF NOT has_column_privilege('qayd_app', 'public.backup_blobs', 'sha256', 'SELECT') THEN
    RAISE EXCEPTION 'the metadata grant did not take: qayd_app cannot read backup_blobs.sha256, and the copy check needs it';
  END IF;
  IF NOT has_table_privilege('qayd_app', 'public.backup_blobs', 'INSERT') THEN
    RAISE EXCEPTION 'qayd_app cannot write a copy any more: the backup run would fail';
  END IF;
END $$;
