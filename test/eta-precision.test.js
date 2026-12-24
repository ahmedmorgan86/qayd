// The ETA checks its own arithmetic. Rule 11 on its calculations page is
// "itemData[*].totalSale = itemData[*].quantity * itemData[*].unitPrice", at up to five decimals. Our
// quantity carries three decimals and our price two, so the product is exact at five - and rounding it
// to the piastre before sending is what makes the document disagree with the authority's own sum.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-eta-precision-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const Eta = await import('../src/eta.js');
const M = await import('../src/money.js');
const { setTenant } = await import('../src/db.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

const companyId = Number((await allCompanyIds(db))[0]);
await setTenant(db, companyId);
const company = await db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' ORDER BY id LIMIT 1").get();
const tax = await db.prepare('SELECT * FROM tax_codes ORDER BY id LIMIT 1').get();

const build = async (lines) => {
  const id = await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: partner.id, issue_datetime: '2026-12-21', branch_id: null,
    lines,
  }, 'test');
  await L.issueDocument(db, companyId, id, 'test');
  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(id);
  const docLines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ? ORDER BY line_no').all(id);
  const payload = await Eta.buildDocumentPayload(db, companyId, doc, docLines, company, partner);
  return { doc, payload };
};

const dec = (n) => Math.round(Number(n) * 100000); // five decimals, as integers

test('a quantity with three decimals sends a salesTotal the authority will compute the same way', { timeout: 30000 }, async () => {
  // 1.005 at 1.00: the exact product is 1.005, and rounding it to the piastre first sends 1.01, which
  // is not what quantity × unitPrice gives. That is a document the ETA rejects on rule 11.
  const { payload } = await build([{
    item_id: null, description: 'وزن', quantity_milli: 1005, unit_price_cents: 100,
    tax_code_id: tax.id, account_code: ACCOUNTS.sales,
  }]);
  const line = payload.invoiceLines[0];
  assert.equal(line.quantity, 1.005, `quantity sent as ${line.quantity}`);
  assert.equal(line.unitValue.amountEGP, 1, `unit price sent as ${line.unitValue.amountEGP}`);
  assert.equal(dec(line.salesTotal), dec(line.quantity) * dec(line.unitValue.amountEGP) / 100000,
    `salesTotal ${line.salesTotal} is not quantity ${line.quantity} × unit price ${line.unitValue.amountEGP}`);
  assert.equal(line.salesTotal, 1.005, `salesTotal sent as ${line.salesTotal}`);
});

test('the document total is the sum of the exact line totals', { timeout: 30000 }, async () => {
  const { payload } = await build([
    { item_id: null, description: 'أ', quantity_milli: 1005, unit_price_cents: 100, tax_code_id: tax.id, account_code: ACCOUNTS.sales },
    { item_id: null, description: 'ب', quantity_milli: 2500, unit_price_cents: 333, tax_code_id: tax.id, account_code: ACCOUNTS.sales },
  ]);
  const lines = payload.invoiceLines;
  const exact = lines.reduce((s, l) => s + dec(l.salesTotal), 0);
  assert.equal(dec(payload.totalSalesAmount), exact,
    `totalSalesAmount ${payload.totalSalesAmount} is not the sum of the line totals ${exact / 100000}`);
});

test('the helper keeps five decimals and drops the trailing zeros', () => {
  assert.equal(M.etaProduct(1005, 1), 1.005);
  assert.equal(M.etaProduct(1000, 1.5), 1.5);
  assert.equal(M.etaProduct(2500, 3.33), 8.325);
  assert.equal(M.etaProduct(3, 0.01), 0.00003);
  assert.equal(M.etaProductSum([[1005, 1], [2500, 3.33]]), 9.33);
});
