-- The document states, from three to seven.
--
-- draft, approved, issued, submitted, accepted, cancelled, returned.
--
-- The names are a choice, not the owner's wording: he was asked on 22 Dec and had not answered when
-- this went in. If he names them differently, they are added by a later migration - this one is
-- applied and is never edited.
--
-- Two of these are deliberately not each other, and the code that reads them says so
-- (src/document-status.js):
--   cancelled - the document will not happen. Nothing is posted for it, and it is not a reversal:
--               a posted entry is never edited or undone, it is reversed by a second entry.
--   returned  - the document happened and came back, in whole or in part. It stays live and keeps
--               its number; the money comes back through the refund and credit-note path.
--
-- approved is before issue: the document exists and nothing has been posted for it.
--
-- Every reader that means "a real document" used to write status = 'issued'. With four live states
-- that would have hidden submitted, accepted and returned documents from the VAT report, the portal,
-- the assistant and the credit-note fence. They read LIVE_SQL from src/document-status.js instead.

ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check
  CHECK (status IN ('draft','approved','issued','submitted','accepted','cancelled','returned'));
