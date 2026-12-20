// Who owes what, and for how long. Read from the same three things every other screen reads: the
// issued documents, the payments recorded against them, and the credit notes that reduce them.
//
// The age is counted from the invoice date, not from a due date, because Qayd has no payment terms
// yet - and the screen says so in words rather than drawing a column that looks like a deadline.
import { setTenant } from './db.js';

const BUCKETS = [30, 60, 90];

// Whole days between two calendar days. Built from the parts, not from Date arithmetic on a local
// timestamp: a difference across a daylight-saving change is 23 or 25 hours, and rounding it is how
// an invoice lands in the wrong bucket on the first of the month.
export function daysBetween(fromIso, toIso) {
  const a = String(fromIso || '').slice(0, 10).split('-').map(Number);
  const b = String(toIso || '').slice(0, 10).split('-').map(Number);
  if (a.length !== 3 || b.length !== 3 || a.some(Number.isNaN) || b.some(Number.isNaN)) return null;
  const from = Date.UTC(a[0], a[1] - 1, a[2]);
  const to = Date.UTC(b[0], b[1] - 1, b[2]);
  return Math.round((to - from) / 86400000);
}

export function bucketOf(days) {
  if (days == null) return 'b0';
  if (days <= BUCKETS[0]) return 'b0';
  if (days <= BUCKETS[1]) return 'b1';
  if (days <= BUCKETS[2]) return 'b2';
  return 'b3';
}

const SIDE_OF = { invoice: 'receivable', purchase_invoice: 'payable' };

// side: 'receivable', 'payable' or 'all'. asOf: a calendar day, the last one included.
export async function agingReport(db, companyId, { asOf, side = 'all' } = {}) {
  await setTenant(db, companyId);
  const day = String(asOf || '').slice(0, 10);
  const docs = await db.prepare(`SELECT d.id, d.doc_type, d.doc_no, d.issue_datetime, d.total_cents,
      d.partner_id, p.name_ar, p.name_en, p.code, p.kind
    FROM v_documents d JOIN v_partners p ON p.id = d.partner_id
    WHERE d.status = 'issued' AND d.doc_type IN ('invoice', 'purchase_invoice')
      AND substr(d.issue_datetime, 1, 10) <= ?
    ORDER BY d.issue_datetime, d.id`).all(day);
  const payments = await db.prepare(`SELECT document_id, SUM(amount_cents) AS paid
    FROM v_payments GROUP BY document_id`).all();
  const credits = await db.prepare(`SELECT reference_document_id AS doc, SUM(total_cents) AS credited
    FROM v_documents WHERE status = 'issued' AND doc_type = 'credit_note' AND reference_document_id IS NOT NULL
    GROUP BY reference_document_id`).all();
  const paidBy = new Map(payments.map((p) => [Number(p.document_id), Number(p.paid)]));
  const creditBy = new Map(credits.map((c) => [Number(c.doc), Number(c.credited)]));

  const parties = new Map();
  const totals = { b0: 0, b1: 0, b2: 0, b3: 0, all: 0 };
  const bySide = { receivable: { b0: 0, b1: 0, b2: 0, b3: 0, all: 0 }, payable: { b0: 0, b1: 0, b2: 0, b3: 0, all: 0 } };
  for (const d of docs) {
    const docSide = SIDE_OF[d.doc_type];
    if (!docSide) continue;
    if (side !== 'all' && side !== docSide) continue;
    const open = Number(d.total_cents) - (paidBy.get(Number(d.id)) || 0) - (creditBy.get(Number(d.id)) || 0);
    if (open <= 0) continue;
    const days = daysBetween(d.issue_datetime, day);
    const bucket = bucketOf(days);
    const key = `${docSide}:${d.partner_id}`;
    if (!parties.has(key)) {
      parties.set(key, {
        partner_id: Number(d.partner_id), side: docSide,
        name_ar: d.name_ar, name_en: d.name_en, code: d.code,
        b0: 0, b1: 0, b2: 0, b3: 0, total: 0, oldest_days: days, documents: 0,
      });
    }
    const row = parties.get(key);
    row[bucket] += open;
    row.total += open;
    row.documents += 1;
    if (days != null && (row.oldest_days == null || days > row.oldest_days)) row.oldest_days = days;
    totals[bucket] += open;
    totals.all += open;
    bySide[docSide][bucket] += open;
    bySide[docSide].all += open;
  }
  const rows = [...parties.values()].sort((a, b) => b.total - a.total);
  return {
    asOf: day, side, rows, totals, bySide,
    buckets: BUCKETS,
    // The count is what a person chases, not the sum: forty small invoices is a different week's work
    // from one large one, and the total alone cannot tell them apart.
    documentCount: rows.reduce((n, r) => n + r.documents, 0),
  };
}
