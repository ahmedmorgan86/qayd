-- v_documents was created as `SELECT *` over documents, and a view in Postgres keeps the column
-- list it was born with: adding withheld_cents to the table did not reach the view, and every
-- screen that reads a document through it failed with 'column d.withheld_cents does not exist'.
-- The view is recreated from the same statement the schema file carries, so the two cannot drift
-- apart again; the column is appended at the end, which is what CREATE OR REPLACE allows.
CREATE OR REPLACE VIEW v_documents WITH (security_invoker = true) AS SELECT * FROM documents;
