// What happened to every document on its way to the authority, on one screen.
//
// The document page shows one document's attempts. A company needs the other view: how many
// documents are sitting unsent, how many are waiting on credentials and exactly which piece is
// missing, and which ones the authority refused. The reason is read from the last recorded attempt,
// not guessed: an attempt that answered "pending_credentials" stored the missing pieces, and an
// attempt that failed stored the authority's own message.
import { setTenant } from './db.js';
import { LIVE_SQL } from './document-status.js';

export const ETA_STATES = ['not_submitted', 'pending_credentials', 'submitted', 'valid', 'invalid', 'rejected', 'cancelled', 'error'];

export async function etaReport(db, companyId, { from, to, state = null } = {}) {
  await setTenant(db, companyId);
  const start = String(from).slice(0, 10);
  const end = String(to).slice(0, 10);
  const docs = await db.prepare(`SELECT d.id, d.doc_no, d.doc_type, d.issue_datetime, d.total_cents, d.eta_state,
      d.eta_uuid, d.eta_submitted_at, p.name_ar, p.name_en
    FROM v_documents d JOIN v_partners p ON p.id = d.partner_id
    WHERE d.status IN ${LIVE_SQL} AND d.doc_type IN ('invoice', 'credit_note')
      AND substr(d.issue_datetime, 1, 10) BETWEEN ? AND ?
    ORDER BY d.issue_datetime DESC, d.id DESC`).all(start, end);

  // The last attempt of each document, in one pass: the reason a document sits where it sits.
  const attempts = await db.prepare(`SELECT document_id, attempt, state, response_json, error, created_at
    FROM v_eta_submissions ORDER BY document_id, attempt DESC`).all();
  const lastByDoc = new Map();
  for (const a of attempts) {
    const key = Number(a.document_id);
    if (!lastByDoc.has(key)) lastByDoc.set(key, a);
  }

  const counts = {};
  for (const s of ETA_STATES) counts[s] = 0;
  const rows = [];
  for (const d of docs) {
    const stateOf = String(d.eta_state || 'not_submitted');
    if (counts[stateOf] === undefined) counts[stateOf] = 0;
    counts[stateOf] += 1;
    if (state && state !== stateOf) continue;
    const last = lastByDoc.get(Number(d.id)) || null;
    rows.push({
      id: Number(d.id), doc_no: d.doc_no, doc_type: d.doc_type,
      issue_datetime: String(d.issue_datetime).slice(0, 10), total_cents: Number(d.total_cents),
      name_ar: d.name_ar, name_en: d.name_en, state: stateOf, eta_uuid: d.eta_uuid,
      last_attempt: last ? { attempt: Number(last.attempt), state: last.state, at: last.created_at } : null,
      // What the last attempt said, in its own words: the missing credentials it named, or the
      // authority's message. Nothing here is invented - a document with no attempt has no reason.
      reason: reasonOf(last),
    });
  }
  return { from: start, to: end, state, counts, rows, total: docs.length };
}

function reasonOf(last) {
  if (!last) return null;
  if (last.error) return { kind: 'error', text: String(last.error).slice(0, 300) };
  if (!last.response_json) return null;
  let json = null;
  try { json = JSON.parse(last.response_json); } catch { return null; }
  if (json && Array.isArray(json.missing) && json.missing.length) {
    return { kind: 'missing', items: json.missing.map((m) => ({ key: m.key, ar: m.ar, en: m.en })) };
  }
  return null;
}
