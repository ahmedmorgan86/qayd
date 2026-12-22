// Who owes what, and for how long. Read from the same three things every other screen reads: the
// issued documents, the payments recorded against them, and the credit notes that reduce them.
//
// The age is counted from the invoice date, not from a due date, because Qayd has no payment terms
// yet - and the screen says so in words rather than drawing a column that looks like a deadline.
import { setTenant } from './db.js';
import { LIVE_SQL } from './document-status.js';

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
      d.withheld_cents, d.fx_rate, d.currency,
      d.partner_id, p.name_ar, p.name_en, p.code, p.kind
    FROM v_documents d JOIN v_partners p ON p.id = d.partner_id
    WHERE d.status IN ${LIVE_SQL} AND d.doc_type IN ('invoice', 'purchase_invoice')
      AND substr(d.issue_datetime, 1, 10) <= ?
    ORDER BY d.issue_datetime, d.id`).all(day);
  const payments = await db.prepare(`SELECT document_id, SUM(amount_cents) AS paid
    FROM v_payments GROUP BY document_id`).all();
  // Money given back is money that is owed again: a refund puts the receivable back up, so it is
  // subtracted from what was collected before the open balance is worked out.
  const refunds = await db.prepare(`SELECT document_id, SUM(amount_cents) AS refunded
    FROM v_refunds GROUP BY document_id`).all();
  const creditNotes = await db.prepare(`SELECT reference_document_id AS doc, total_cents, fx_rate
    FROM v_documents WHERE status IN ${LIVE_SQL} AND doc_type = 'credit_note' AND reference_document_id IS NOT NULL`).all();
  const paidBy = new Map(payments.map((p) => [Number(p.document_id), Number(p.paid)]));
  const refundedBy = new Map(refunds.map((r) => [Number(r.document_id), Number(r.refunded)]));
  // A credit note is its own document with its own rate, so it is converted with that rate.
  const creditBy = new Map();
  for (const c of creditNotes) {
    const key = Number(c.doc);
    const egp = Math.round(Number(c.total_cents) * (Number(c.fx_rate) || 1));
    creditBy.set(key, (creditBy.get(key) || 0) + egp);
  }

  const parties = new Map();
  const totals = { b0: 0, b1: 0, b2: 0, b3: 0, all: 0 };
  // Money the party holds for us: a paid invoice that a credit note took below zero. It used to be
  // skipped with the settled ones, so the report's total was short by exactly the credit and the
  // difference showed up nowhere - measured on 22 Dec, 1,231,200 against a ledger of 1,185,600. The
  // credit is reported as its own figure, because it is a different thing to chase: nobody owes it.
  const credits = { receivable: 0, payable: 0, all: 0 };
  const bySide = { receivable: { b0: 0, b1: 0, b2: 0, b3: 0, all: 0 }, payable: { b0: 0, b1: 0, b2: 0, b3: 0, all: 0 } };
  for (const d of docs) {
    const docSide = SIDE_OF[d.doc_type];
    if (!docSide) continue;
    if (side !== 'all' && side !== docSide) continue;
    // Three figures have to become one, and they are not kept in the same currency.
    // Withholding (خصم وإضافة) is money the payer keeps back and sends to the authority on the
    // supplier's behalf: it is never owed to the supplier, so chasing it in the aging report is
    // chasing money that will not come. Payments and credit notes are stored in the document's own
    // currency, and this report is in EGP, so the document's rate is what puts them on one scale.
    // Before this, a 100.00 USD invoice at 50 read as 100.00 owed and a withheld 50.00 was chased.
    const fxRate = Number(d.fx_rate) || 1;
    const owedDoc = Number(d.total_cents) - Number(d.withheld_cents || 0)
      - (paidBy.get(Number(d.id)) || 0) + (refundedBy.get(Number(d.id)) || 0);
    const open = Math.round(owedDoc * fxRate) - (creditBy.get(Number(d.id)) || 0);
    if (open === 0) continue;
    const days = daysBetween(d.issue_datetime, day);
    const bucket = bucketOf(days);
    const key = `${docSide}:${d.partner_id}`;
    if (!parties.has(key)) {
      parties.set(key, {
        partner_id: Number(d.partner_id), side: docSide,
        name_ar: d.name_ar, name_en: d.name_en, code: d.code,
        b0: 0, b1: 0, b2: 0, b3: 0, total: 0, credit: 0, oldest_days: days, documents: 0,
      });
    }
    const row = parties.get(key);
    if (open < 0) {
      // A credit balance: the party is owed, not owing. It is counted on its own line so the sum of
      // the buckets stays "money to collect" and the credit stays visible next to it.
      row.credit += -open;
      row.documents += 1;
      if (days != null && (row.oldest_days == null || days > row.oldest_days)) row.oldest_days = days;
      credits[docSide] += -open;
      credits.all += -open;
      continue;
    }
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
    asOf: day, side, rows, totals, credits, bySide,
    buckets: BUCKETS,
    // The count is what a person chases, not the sum: forty small invoices is a different week's work
    // from one large one, and the total alone cannot tell them apart.
    documentCount: rows.reduce((n, r) => n + r.documents, 0),
  };
}
