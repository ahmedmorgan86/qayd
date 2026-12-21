-- audit_log is the record that explains every other row: who changed what, and when. A log the
-- application role can rewrite is not evidence. As qayd_app on 21 Dec, inside a transaction that had
-- set the tenant (audit_log carries a row policy, so an unset tenant matches nothing), both
-- `UPDATE audit_log SET action = 'nothing' WHERE id = ...` and `DELETE FROM audit_log WHERE id = ...`
-- succeeded. A posted entry's trail could be made to say anything, or removed entirely, and the
-- /audit screen would still look complete.
--
-- Two fences, because they stop different things:
--   * the trigger stops every role, including the owner and a console session, with a named error;
--   * the revoke stops qayd_app before it reaches the table at all, so a compromised application
--     connection cannot even attempt the write.
-- Neither takes anything away from the product: the application only ever INSERTs audit rows and
-- SELECTs them (src/ledger.js, src/payroll.js, src/banks.js, src/fifo.js, src/import.js,
-- src/shift.js and the /audit route), never UPDATE or DELETE.
--
-- Like 006 and 007 this needs ownership of `audit_log`, so it lands with the owner action and cannot
-- be installed by the app role.
CREATE OR REPLACE FUNCTION qayd_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IMMUTABLE: an audit row cannot be deleted; the log is what makes the books explainable';
  END IF;
  RAISE EXCEPTION 'IMMUTABLE: an audit row cannot be changed; append a new row instead';
END $$;

DROP TRIGGER IF EXISTS immut_audit_log ON audit_log;
CREATE TRIGGER immut_audit_log BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION qayd_audit_immutable();

-- The grant in src/db/roles.pg.sql is what makes the revoke necessary here as well: an existing
-- database was granted UPDATE and DELETE on every table before this fence existed.
REVOKE UPDATE, DELETE ON audit_log FROM qayd_app;
