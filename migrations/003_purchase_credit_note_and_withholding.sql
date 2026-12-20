-- Two things a company buying on credit needs that the documents table could not hold: a supplier's
-- credit note (مرتجع مشتريات) as a document type of its own, and the withholding tax (خصم وإضافة)
-- as an amount on the document rather than a note in its text, so the monthly 41 report can read it.
--
-- Additive and reversible: no row is rewritten, no existing doc_type value changes, and the old
-- constraint is dropped and re-added with the same values plus one. The column defaults to zero, so
-- every existing document keeps meaning what it meant.
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_doc_type_check;
ALTER TABLE documents ADD CONSTRAINT documents_doc_type_check
  CHECK (doc_type IN ('invoice','credit_note','purchase_invoice','purchase_credit_note'));
ALTER TABLE documents ADD COLUMN IF NOT EXISTS withheld_cents INTEGER NOT NULL DEFAULT 0;
