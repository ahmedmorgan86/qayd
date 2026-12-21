-- A counter sale is submitted by a form, and a form is submitted twice more often than anyone
-- admits. The verifier measured it on b7f64c5: 2 clicks made 2 invoices and 2 payments (22,800),
-- and two concurrent clicks made 4 and 45,600. The price fix closed the tampering and left this.
--
-- The cart now carries a token, one per cart, made when the page opens. Two taps on pay send the
-- same token, so the unique index decides the second one and posSale reads back the invoice that
-- already exists. A manual entry has had its own token on journal_entries since 009; this is the
-- same shape for the till.
--
-- Like 006-010 this needs ownership of the table, so it lands with the owner action.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS client_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_documents_client_token ON documents (company_id, client_token);
-- The view froze its column list when it was created, so it is rebuilt to carry the new one.
CREATE OR REPLACE VIEW v_documents WITH (security_invoker = true) AS SELECT * FROM documents;
