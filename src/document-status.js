// The states a document can be in, and the one question every report asks: is this document live?
//
// The schema used to allow three states - draft, issued, cancelled - and every reader that meant
// "a real document" wrote status = 'issued'. Quotes, sales orders and delivery notes are the same
// document with different states, so the list grows to seven; widening the CHECK alone would have
// made a submitted or accepted invoice disappear from the VAT report, the portal, the assistant and
// the credit-note fence at once, with nothing failing. So the question is asked in one place.
//
// Two of these are not each other:
//   - cancelled is a document that will not happen. It posts nothing, and it is not a reversal: a
//     posted entry is never edited or undone, it is reversed by a second entry that says so.
//   - returned is a document that happened and then came back, in whole or in part. The document
//     stays live and keeps its number; the money comes back through the refund and credit-note path
//     (migrations/025_refunds.sql), which does not change this status to cancelled.
// approved is before issue: the document exists and nothing has been posted for it yet.
export const DOCUMENT_STATES = ['draft', 'approved', 'issued', 'submitted', 'accepted', 'cancelled', 'returned'];

// A document that counts: it happened, whatever the authority has said about it since.
export const LIVE_STATES = ['issued', 'submitted', 'accepted', 'returned'];

// The same list as SQL, for the queries that filter on it. Written once so a reader cannot drift.
export const LIVE_SQL = "('issued','submitted','accepted','returned')";

export const isLiveDocument = (status) => LIVE_STATES.includes(String(status || ''));
