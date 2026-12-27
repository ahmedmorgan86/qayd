// A company that costs its stock by fifo must get the layer cost on an invoice, not the item's
// average. Production proved the opposite: the /fifo screen said fifo while the ledger costed every
// sale from items.unit_cost_cents, because issueDocument wrote stock_movements itself and never
// touched the layer engine. These tests separate the two methods by a number that cannot be the same
// by accident: two receipts at 100.00 and 140.00, a sale of 15 -> 1,700.00 under fifo, 1,800.00
// under the weighted average.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fifo-inv-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

// Row level security: the statements below run outside a request, so the tenant has to be set on
// the connection by hand. SQLite has no policies and hides this; Postgres answers nothing.
const { setTenant } = await import('../src/db.js');
const Inv = await import('../src/inventory.js');
const F = await import('../src/fifo.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة الفاتورة', email: 'owner@fifoinv.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@fifoinv.example');
await setTenant(db, companyId);
await post('/items', { code: 'INV-F', name_ar: 'صنف الفاتورة', name_en: 'Invoice item', unit: 'EA', tax_code: 'VAT14', price: '300', cost: '0', track_stock: '1' });
const item = await db.prepare('SELECT id FROM items WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(companyId);
const branch = (await Inv.ensureInventory(db, companyId))[0];
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد', 'Supplier') RETURNING id`).get(companyId)).id;
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer') RETURNING id`).get(companyId)).id;

async function purchase(qty, price, date = '2026-12-10') {
  const res = await post('/purchases', { partner_id: String(supplier), issue_date: date, branch_id: String(branch.id),
    item_id: String(item.id), description: 'شراء', qty: String(qty), price: String(price), discount: '0', tax_code_id: String(tax.id) });
  const id = Number(String(res.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${id}/issue`, {});
  return id;
}
async function sale(qty, price, date = '2026-12-12') {
  const res = await post('/invoices', { partner_id: String(customer), issue_date: date, branch_id: String(branch.id),
    item_id: String(item.id), description: 'بيع', qty: String(qty), price: String(price), discount: '0', tax_code_id: String(tax.id) });
  const id = Number(String(res.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${id}/issue`, {});
  return id;
}
const cogsOf = async (docId) => {
  const row = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS v
                                  FROM journal_lines l JOIN documents d ON d.journal_entry_id = l.entry_id
                                 WHERE d.id = ? AND l.account_code = '510501'`).get(docId);
  return Number(row.v);
};

test('under fifo a sale is costed from the layers, not from the item average', async () => {
  await post('/fifo/method', { method: 'fifo' });
  await purchase(10, 100, '2026-12-01');
  await purchase(10, 140, '2026-12-05');
  const open = await F.layers(db, companyId, { itemId: item.id, branchId: branch.id });
  assert.equal(open.length, 2, 'the purchase invoices did not leave two layers');
  const saleId = await sale(15, 300, '2026-12-12');
  // 10 at 100.00 plus 5 at 140.00 is 1,700.00. The item's average after both receipts is 120.00,
  // which would have costed this sale at 1,800.00.
  assert.equal(await cogsOf(saleId), 170000, 'the sale was not costed from the layers');
  const left = await F.layers(db, companyId, { itemId: item.id, branchId: branch.id });
  const open2 = left.filter((l) => Number(l.remaining_milli) > 0);
  assert.equal(open2.length, 1, 'the older layer should be empty and the newer one partly used');
  assert.equal(Number(open2[0].remaining_milli), 5000);
  assert.equal(Number(open2[0].unit_cost_cents), 14000);
});

test('the same path under the average method costs the sale at the moving average', async () => {
  await post('/fifo/method', { method: 'average' });
  const saleId = await sale(4, 300, '2026-12-15');
  // The average is the balance's own: the two purchases put 2,400.00 of stock on the shelf, and the
  // fifo sale above took 1,700.00 of it away, so the five units left are carried at 140.00 each and
  // four of them cost 560.00. The purchases alone would say 120.00 a unit, but the shelf no longer
  // holds twenty units and the book no longer says 2,400.00 - costing the sale at 120.00 would leave
  // the account and the stock disagreeing. A sale under the average method takes the average it
  // finds, so a second sale leaves the average where it was.
  assert.equal(await cogsOf(saleId), 56000);
});

test('a return after the layer was partly consumed puts the goods back as a layer', async () => {
  await post('/fifo/method', { method: 'fifo' });
  // Stock on hand is down to one unit after the two earlier sales, so the return test starts with a
  // receipt of its own. That is also the honest shape of the case: the layer being partly consumed
  // is a real one, created by a purchase invoice.
  await purchase(10, 140, '2026-12-15');
  const saleId = await sale(5, 300, '2026-12-16');
  const cogs = await cogsOf(saleId);
  const before = (await F.layers(db, companyId, { itemId: item.id, branchId: branch.id }))
    .reduce((s, l) => s + Number(l.remaining_milli), 0);
  // The credit note is the return: the goods come back and the cost comes back with them.
  const res = await post('/invoices/credit', {
    partner_id: String(customer), reference_document_id: String(saleId),
    issue_date: '2026-12-17', item_id: String(item.id), description: 'مرتجع', qty: '2',
    price: '300', discount: '0', tax_code_id: String(tax.id), branch_id: String(branch.id),
  });
  const loc = decodeURIComponent(String(res.headers.get('location') || ''));
  const mm = loc.match(/\/invoices\/(\d+)/);
  const creditId = mm ? Number(mm[1]) : 0;
  assert.ok(creditId, 'the credit note was not created: ' + loc);
  await post(`/documents/${creditId}/issue`, {});
  const after = (await F.layers(db, companyId, { itemId: item.id, branchId: branch.id }))
    .reduce((s, l) => s + Number(l.remaining_milli), 0);
  assert.equal(after - before, 2000, 'the returned units did not come back into stock');
  // The sale took 5 units out of a layer that cost 140.00 each, so two returned units reverse
  // exactly 280.00 - the layer they came from, not the item's average.
  assert.equal(await cogsOf(creditId), -28000, 'the return did not reverse the layer cost');
  assert.equal(cogs, 70000, 'the sale of five from a 140.00 layer should cost 700.00');
});
