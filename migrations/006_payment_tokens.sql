-- The replay guard lives in its own table because the app's role does not own `payments` and cannot
-- ALTER it: production answered every payment with 500 'column "token" of relation "payments" does
-- not exist', and the migration that tried to add the column failed with 'must be owner of table
-- payments'. A role can create and own a new table, so the guard is created here instead of as a
-- column, and it exists before the health check runs.
--
-- One row per payment attempt. The primary key is the guard: a double submit carries the same
-- (company_id, token) and the second insert fails before a second payment row exists. The row is
-- written in the same transaction as the payment, so neither can exist without the other.
CREATE TABLE IF NOT EXISTS payment_tokens (
  company_id INTEGER NOT NULL,
  token      TEXT NOT NULL,
  payment_id BIGINT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, token)
);
CREATE INDEX IF NOT EXISTS ix_payment_tokens_payment ON payment_tokens (payment_id);

-- The same tenant fence every other table in this database carries.
ALTER TABLE payment_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON payment_tokens;
CREATE POLICY tenant_isolation ON payment_tokens
  USING (company_id = nullif(current_setting('qayd.company_id', true), '')::bigint)
  WITH CHECK (company_id = nullif(current_setting('qayd.company_id', true), '')::bigint);
DROP TRIGGER IF EXISTS tenant_guard ON payment_tokens;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON payment_tokens
  FOR EACH ROW EXECUTE FUNCTION qayd_tenant_guard();
