-- A posted payment must not be editable or deletable, for the same reason a posted journal entry
-- must not: the books would keep an entry saying the money arrived while the payment row that
-- explains it is gone or changed. As qayd_app, `UPDATE payments SET amount_cents` and
-- `DELETE FROM payments` both succeeded on a posted payment on 21 Dec, leaving a document that read
-- paid 0.00 next to an entry that still credited 114,000 to the receivable.
--
-- A reversal is a reversing entry plus a status, never a delete: a club's books have to explain
-- themselves to an auditor, and a row that disappears explains nothing.
--
-- This needs ownership of `payments`, so it lands with the same owner action as 006 and cannot be
-- installed by the app role. Until it does, the application refuses these writes itself; the
-- trigger is the fence for everything that does not go through the application.
CREATE OR REPLACE FUNCTION qayd_payment_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE: a recorded payment cannot be changed or deleted; reverse it with an entry';
END $$;

DROP TRIGGER IF EXISTS immut_payment_upd ON payments;
CREATE TRIGGER immut_payment_upd BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION qayd_payment_immutable();
