// Every sum on an ETA document is checked by the authority against the figures on the same document:
// netSale = totalSale - discount, total = netSale + taxes - item discounts, totalAmount = the sum of
// the line totals, and the document totals are the sums of the lines. If two of those fields carry the
// same discount, the authority subtracts it twice and the document disagrees with the books it came
// from. These are the rules from https://sdk.invoicing.eta.gov.eg/main-calculations/ (read 21 Dec 2026),
// measured on a document with a discount and a tax.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-eta-sums-${Date.now()}.db`);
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

const id = await L.createDocument(db, companyId, {
  doc_type: 'invoice', partner_id: partner.id, issue_datetime: '2026-12-21', branch_id: null,
  lines: [
    // A discounted line with tax, and a plain one: one line can be right while the document is wrong.
    { item_id: null, description: 'بخصم', quantity_milli: 3000, unit_price_cents: 10000, discount_cents: 500,
      tax_code_id: taxed.id, account_code: ACCOUNTS.sales },
    { item_id: null, description: 'بدون', quantity_milli: 1000, unit_price_cents: 2000,
      tax_code_id: taxed.id, account_code: ACCOUNTS.sales },
  ],
}, 'test');
await L.issueDocument(db, companyId, id, 'test');
const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(id);
const docLines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ? ORDER BY line_no').all(id);
const payload = await Eta.buildDocumentPayload(db, companyId, doc, docLines, company, partner);

const cents = (n) => Math.round(Number(n) * 100);
const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);

test('a line total is its net plus its taxes, and its net is the sale less the discount', () => {
  for (const line of payload.invoiceLines) {
    const taxes = sum(line.taxableItems, (t) => cents(t.amount));
    assert.equal(cents(line.total), cents(line.netTotal) + taxes,
      `line ${line.description}: total ${line.total} is not netTotal ${line.netTotal} plus taxes ${taxes / 100}`);
    assert.equal(cents(line.netTotal), cents(line.salesTotal) - cents(line.discount.amount),
      `line ${line.description}: netTotal ${line.netTotal} is not salesTotal ${line.salesTotal} less discount ${line.discount.amount}`);
  }
});

test('the discount travels once: the same money is not in two fields the authority subtracts', () => {
  for (const line of payload.invoiceLines) {
    const inDiscount = cents(line.discount.amount);
    const inItems = cents(line.itemsDiscount);
    assert.ok(!(inDiscount > 0 && inItems > 0 && inDiscount === inItems),
      `line ${line.description} sends the same ${inDiscount / 100} as both a commercial discount and an item discount, so the authority subtracts it twice`);
  }
});

test('the document totals are the sums of the lines, not a second calculation', () => {
  const lines = payload.invoiceLines;
  assert.equal(cents(payload.totalSalesAmount), sum(lines, (l) => cents(l.salesTotal)), 'totalSalesAmount is not the sum of salesTotal');
  assert.equal(cents(payload.netAmount), sum(lines, (l) => cents(l.netTotal)), 'netAmount is not the sum of netTotal');
  assert.equal(cents(payload.totalAmount), sum(lines, (l) => cents(l.total)), 'totalAmount is not the sum of total');
  assert.equal(cents(payload.totalDiscountAmount), sum(lines, (l) => cents(l.discount.amount)), 'totalDiscountAmount is not the sum of the line discounts');
  assert.equal(cents(payload.totalItemsDiscountAmount), sum(lines, (l) => cents(l.itemsDiscount)), 'totalItemsDiscountAmount is not the sum of the item discounts');
});

test('the tax totals are the sums of the taxable items, by tax type', () => {
  const byType = new Map();
  for (const line of payload.invoiceLines) {
    for (const t of line.taxableItems) byType.set(t.taxType, (byType.get(t.taxType) || 0) + cents(t.amount));
  }
  for (const total of payload.taxTotals) {
    assert.equal(cents(total.amount), byType.get(total.taxType) || 0,
      `taxTotals ${total.taxType} is ${total.amount} and the lines sum to ${(byType.get(total.taxType) || 0) / 100}`);
  }
  assert.equal(payload.taxTotals.length, byType.size, 'a tax type on the lines has no total');
});

test('the document agrees with the books it came from', () => {
  assert.equal(cents(payload.totalAmount), Number(doc.total_cents), `the document says ${payload.totalAmount} and the books say ${Number(doc.total_cents) / 100}`);
  assert.equal(cents(payload.netAmount), Number(doc.net_cents), 'the document net and the books net disagree');
});
