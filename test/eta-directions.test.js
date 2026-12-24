// The same sums, in both directions: an invoice and the credit note that cancels it. A credit note is
// the document the authority treats as a correction, so a discount subtracted twice there is a
// correction that does not cancel what it says it cancels. Every document this product sends has to
// carry the same total as the books it came from, to the piastre.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-eta-directions-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const Eta = await import('../src/eta.js');
const { setTenant } = await import('../src/db.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

const companyId = Number((await allCompanyIds(db))[0]);
await setTenant(db, companyId);
const company = await db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' ORDER BY id LIMIT 1").get();
const taxes = await db.prepare('SELECT * FROM tax_codes ORDER BY id').all();
const taxed = taxes.find((t) => Number(t.rate_bp) > 0) || taxes[0];

const cents = (n) => Math.round(Number(n) * 100);
const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);

const invoiceId = await L.createDocument(db, companyId, {
  doc_type: 'invoice', partner_id: partner.id, issue_datetime: '2026-12-20', branch_id: null,
  lines: [
    { item_id: null, description: 'بخصم', quantity_milli: 3000, unit_price_cents: 10000, discount_cents: 500,
      tax_code_id: taxed.id, account_code: ACCOUNTS.sales },
    { item_id: null, description: 'بدون', quantity_milli: 1000, unit_price_cents: 2000,
      tax_code_id: taxed.id, account_code: ACCOUNTS.sales },
  ],
}, 'test');
await L.issueDocument(db, companyId, invoiceId, 'test');
const invoice = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(invoiceId);

// The credit note that cancels the invoice line by line, discount and all.
const creditId = await L.createDocument(db, companyId, {
  doc_type: 'credit_note', partner_id: partner.id, reference_document_id: invoiceId,
  issue_datetime: '2026-12-21', branch_id: null,
  lines: [
    { item_id: null, description: 'بخصم', quantity_milli: 3000, unit_price_cents: 10000, discount_cents: 500,
      tax_code_id: taxed.id, account_code: ACCOUNTS.sales },
    { item_id: null, description: 'بدون', quantity_milli: 1000, unit_price_cents: 2000,
      tax_code_id: taxed.id, account_code: ACCOUNTS.sales },
  ],
}, 'test');
await L.issueDocument(db, companyId, creditId, 'test');
const credit = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(creditId);

const payloadOf = async (doc) => {
  const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ? ORDER BY line_no').all(doc.id);
  return Eta.buildDocumentPayload(db, companyId, doc, lines, company, partner);
};

for (const [name, doc, type] of [['invoice', invoice, 'i'], ['credit note', credit, 'c']]) {
  test(`the ${name} the authority validates is the ${name} in the books`, { timeout: 30000 }, async () => {
    const payload = await payloadOf(doc);
    assert.equal(payload.documentType, type, `a ${name} went out as documentType ${payload.documentType}`);
    // The authority's own arithmetic, written out: what it computes must be what we computed.
    const authorityTotal = payload.invoiceLines.reduce((s, l) => s
      + cents(l.salesTotal) - cents(l.discount.amount) + sum(l.taxableItems, (t) => cents(t.amount)) - cents(l.itemsDiscount), 0);
    assert.equal(authorityTotal, Number(doc.total_cents),
      `${name}: the authority's sum ${authorityTotal / 100} is not the book's total ${Number(doc.total_cents) / 100}`);
    assert.equal(cents(payload.totalAmount), Number(doc.total_cents),
      `${name}: totalAmount ${payload.totalAmount} is not the book's total ${Number(doc.total_cents) / 100}`);
    assert.equal(cents(payload.netAmount), Number(doc.net_cents), `${name}: netAmount is not the book's net`);
    assert.equal(cents(payload.totalSalesAmount), sum(payload.invoiceLines, (l) => cents(l.salesTotal)), `${name}: totalSalesAmount is not the sum of the lines`);
    assert.equal(cents(payload.totalDiscountAmount), sum(payload.invoiceLines, (l) => cents(l.discount.amount)), `${name}: totalDiscountAmount is not the sum of the line discounts`);
    assert.equal(cents(payload.totalItemsDiscountAmount), 0, `${name}: an item discount was sent that nobody entered`);
  });

  test(`the ${name} carries a discount in one field only`, { timeout: 30000 }, async () => {
    const payload = await payloadOf(doc);
    for (const line of payload.invoiceLines) {
      assert.ok(!(cents(line.discount.amount) > 0 && cents(line.itemsDiscount) > 0),
        `${name}: line ${line.description} carries a discount in two fields`);
    }
  });
}

test('the credit note cancels the invoice to the piastre', { timeout: 30000 }, async () => {
  const a = await payloadOf(invoice);
  const b = await payloadOf(credit);
  assert.equal(cents(b.totalAmount), cents(a.totalAmount), 'the credit note does not carry the invoice total');
  assert.equal(cents(b.netAmount), cents(a.netAmount), 'the credit note does not carry the invoice net');
});

test('a purchase invoice is not ours to declare, and is refused before anything is sent', { timeout: 30000 }, async () => {
  const supplier = await db.prepare("SELECT * FROM v_partners WHERE kind = 'supplier' ORDER BY id LIMIT 1").get();
  const purchaseId = await L.createDocument(db, companyId, {
    doc_type: 'purchase_invoice', partner_id: supplier.id, issue_datetime: '2026-12-21', branch_id: null,
    lines: [{ item_id: null, description: 'شراء', quantity_milli: 1000, unit_price_cents: 5000,
      tax_code_id: taxed.id, account_code: ACCOUNTS.cogs }],
  }, 'test');
  await L.issueDocument(db, companyId, purchaseId, 'test');
  const before = Number((await db.prepare('SELECT COUNT(*) AS n FROM eta_submissions WHERE document_id = ?').get(purchaseId)).n);
  await assert.rejects(() => Eta.submitDocument(db, companyId, purchaseId),
    (err) => err.code === 'not_a_sales_document', 'a supplier invoice was accepted for submission to the authority');
  const after = Number((await db.prepare('SELECT COUNT(*) AS n FROM eta_submissions WHERE document_id = ?').get(purchaseId)).n);
  assert.equal(after, before, 'the refusal still wrote a submission attempt');
});
