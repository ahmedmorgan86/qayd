// A document in a foreign currency used to post its foreign figure as if it were EGP: a 1,000.00
// USD invoice put 1,000.00 into the receivable and told the authority the same. That is a silent
// wrong number in the books, which is worse than a missing feature. These tests hold the document,
// the payment and the ETA payload to the rate on their own dates.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fx-doc-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const FX = await import('../src/fx.js');
const ETA = await import('../src/eta.js');
import { companyIdOf } from './support/tenant.js';

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة التصدير', email: 'owner@fxdoc.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie')).split(';')[0];
const companyId = await companyIdOf(db, 'owner@fxdoc.example');
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id, rate_bp FROM tax_codes WHERE company_id = ? AND rate_bp > 0 ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل تصدير', 'Export customer') RETURNING id`).get(companyId)).id;
const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد خارجي', 'Foreign supplier') RETURNING id`).get(companyId)).id;

await FX.addCurrency(db, companyId, { code: 'USD', name_ar: 'دولار أمريكي', name_en: 'US dollar' });
await FX.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-01', rate_to_egp: 48.5 });

const invoice = async (extra = {}) => {
  const docId = await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: customer, issue_datetime: '2026-12-10T10:00:00Z',
    lines: [{ description: 'خدمة تصدير', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
    ...extra,
  }, 'test');
  await L.issueDocument(db, companyId, docId, 'test');
  return await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(docId);
};
const linesOf = async (entryId) => db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ? ORDER BY line_no').all(entryId);
const sumOn = (lines, code, side) => lines.filter((l) => String(l.account_code) === code)
  .reduce((s, l) => s + Number(l[side]), 0);

test('a USD invoice posts the EGP value at its own date, not the foreign figure', async () => {
  const doc = await invoice({ currency: 'USD', fx_rate: 48.5 });
  assert.equal(Number(doc.total_cents), 114000, 'the document itself is in dollars: 1,000.00 + 14%');
  const lines = await linesOf(doc.journal_entry_id);
  // 1,140.00 USD at 48.50 is 55,290.00 EGP. Before this change the receivable carried 1,140.00.
  assert.equal(sumOn(lines, '110309', 'debit_cents'), 5529000, 'the receivable is the foreign figure');
  const debit = lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const credit = lines.reduce((s, l) => s + Number(l.credit_cents), 0);
  assert.equal(debit, credit, 'the entry does not balance after conversion');
  assert.equal(Number(doc.fx_rate), 48.5, 'the document does not keep the rate the books were converted at');
});

test('the VAT and the revenue are the EGP value of what the document says', async () => {
  const doc = await invoice({ currency: 'USD', fx_rate: 48.5 });
  const lines = await linesOf(doc.journal_entry_id);
  // 1,000.00 USD of revenue is 48,500.00 EGP and 140.00 USD of VAT is 6,790.00 EGP.
  assert.equal(sumOn(lines, '210501', 'credit_cents'), 679000, 'output VAT is not the converted figure');
  assert.equal(lines.filter((l) => String(l.account_code) === '410108').reduce((s, l) => s + Number(l.credit_cents), 0), 4850000);
});

test('an EGP document is untouched by the conversion', async () => {
  const doc = await invoice({});
  const lines = await linesOf(doc.journal_entry_id);
  assert.equal(Number(doc.fx_rate), 1);
  assert.equal(sumOn(lines, '110309', 'debit_cents'), 114000, 'an EGP invoice changed value');
});

test('a foreign document with no rate on record is refused, not posted at one for one', async () => {
  await FX.addCurrency(db, companyId, { code: 'EUR', name_ar: 'يورو', name_en: 'Euro' });
  const docId = await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: customer, currency: 'EUR', fx_rate: 1, issue_datetime: '2026-12-10T10:00:00Z',
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 50000, tax_code_id: tax.id }],
  }, 'test');
  await assert.rejects(() => L.issueDocument(db, companyId, docId, 'test'), (err) => err.code === 'fx_rate_missing');
  const after = await db.prepare('SELECT status FROM v_documents WHERE id = ?').get(docId);
  assert.equal(after.status, 'draft', 'a refused document was left issued');
});

test('a payment against a USD invoice converts at the payment date, and the difference stays in the receivable', async () => {
  const doc = await invoice({ currency: 'USD', fx_rate: 48.5 });
  // Paid ten days later, when the dollar is 49.00: 1,140.00 USD is 55,860.00 EGP.
  await FX.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-20', rate_to_egp: 49 });
  const pay = await L.recordPayment(db, companyId, { document_id: doc.id, amount_cents: 114000, method: 'bank', paid_on: '2026-12-20' }, 'test');
  const lines = await linesOf(pay.journal_entry_id);
  assert.equal(lines.filter((l) => String(l.account_code) === '110309').reduce((s, l) => s + Number(l.credit_cents), 0), 5586000,
    'the payment posted its foreign figure as EGP');
  // What the customer owed was 55,290.00 and what came in was 55,860.00: the 570.00 difference is the
  // realised exchange gain, and until a company holds a foreign balance it stays visible here.
  const paidDoc = await db.prepare('SELECT total_cents FROM v_documents WHERE id = ?').get(doc.id);
  assert.equal(Number(paidDoc.total_cents), 114000, 'the document was rewritten by the payment');
});

test('a USD purchase brings stock in at its EGP cost', async () => {
  const Inv = await import('../src/inventory.js');
  const branch = (await Inv.ensureInventory(db, companyId))[0];
  const item = (await db.prepare(`INSERT INTO items (company_id, code, name_ar, name_en, unit, track_stock, unit_cost_cents, tax_code_id)
    VALUES (?, 'IT-USD', 'صنف مستورد', 'Imported item', 'EA', TRUE, 0, ?) RETURNING id`).get(companyId, tax.id)).id;
  const docId = await L.createDocument(db, companyId, {
    doc_type: 'purchase_invoice', partner_id: supplier, currency: 'USD', fx_rate: 48.5,
    issue_datetime: '2026-12-12T10:00:00Z', branch_id: branch.id,
    lines: [{ item_id: item, description: 'بضاعة', quantity_milli: 1000, unit_price_cents: 2000, tax_code_id: tax.id }],
  }, 'test');
  await L.issueDocument(db, companyId, docId, 'test');
  const movement = await db.prepare('SELECT unit_cost_cents, value_cents FROM stock_movements WHERE item_id = ? ORDER BY id DESC LIMIT 1').get(item);
  // 20.00 USD a unit at 48.50 is 970.00 EGP, not 20.00.
  assert.equal(Number(movement.unit_cost_cents), 97000, 'stock came in at the foreign cost');
});

test('the ETA payload sends the EGP value, and still says which currency was sold in', async () => {
  const doc = await invoice({ currency: 'USD', fx_rate: 48.5 });
  const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ?').all(doc.id);
  const company = await db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE id = ?').get(customer);
  const payload = await ETA.buildDocumentPayload(db, companyId, doc, lines, company, partner);
  const line = payload.invoiceLines[0];
  assert.equal(line.unitValue.currencySold, 'USD', 'the payload stopped saying what was sold in');
  assert.equal(Number(line.unitValue.amountEGP), 48500, 'amountEGP is the foreign unit price, not its EGP value');
  assert.equal(Number(payload.totalAmount), 55290, 'the invoice total sent to the authority is the foreign figure');
  assert.equal(Number(payload.totalSalesAmount), 48500);
});
