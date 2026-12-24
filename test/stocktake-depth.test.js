// A stock count is only worth the sheet if posting it leaves the stock ledger saying what was
// counted. It did not: the entry was written and the movement was not, so the count said eight
// units while stock on hand still said fifteen, and the next count found a difference that was
// never there. These tests hold the sheet to the ledger in both directions, and hold a line nobody
// counted to silence rather than to zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-stocktake-depth-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const Inv = await import('../src/inventory.js');
const ST = await import('../src/stocktake.js');
import { companyIdOf } from './support/tenant.js';

const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة الجرد العميق', email: 'owner@stockdepth.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@stockdepth.example');
const branch = (await Inv.ensureInventory(db, companyId))[0];
const today = new Date().toISOString().slice(0, 10);
const period = today.slice(0, 7);

const addItem = async (code, name, cost) => {
  const res = await post('/items', { code, name_ar: name, name_en: name, unit: 'EA', tax_code: 'VAT14', price: String(Number(cost) * 1.5), cost: String(cost), track_stock: '1' });
  assert.equal(res.status, 302);
  return await db.prepare('SELECT id, unit_cost_cents FROM items WHERE company_id = ? AND code = ?').get(companyId, code);
};
const A = await addItem('IT-A', 'صنف أ', '20.00');
const B = await addItem('IT-B', 'صنف ب', '40.00');
await Inv.recordMovement(db, companyId, { item_id: A.id, branch_id: branch.id, kind: 'in', ref_type: 'opening', quantity: '10', unit_cost_cents: 2000, moved_on: today }, 'test');
await Inv.recordMovement(db, companyId, { item_id: B.id, branch_id: branch.id, kind: 'in', ref_type: 'opening', quantity: '5', unit_cost_cents: 4000, moved_on: today }, 'test');

const onHand = async (itemId) => (await Inv.stockOnHand(db, companyId, { itemId, branchId: branch.id }))
  .reduce((s, r) => s + Number(r.quantity_milli), 0);
const openCount = async (code) => {
  const res = await post('/stocktake', { code, branch_id: String(branch.id), counted_on: today });
  const id = Number((flashOf(res).match(/\/stocktake\/(\d+)/) || [])[1]);
  assert.ok(id > 0, `the sheet was not opened: ${flashOf(res)}`);
  return id;
};

test('the sheet freezes the book quantity, so stock moving afterwards does not move the sheet', async () => {
  const id = await openCount('SC-D1');
  const before = await ST.countLines(db, companyId, id);
  assert.equal(before.length, 2, 'both items with a balance should be on the sheet');
  const lineA = before.find((l) => Number(l.item_id) === Number(A.id));
  assert.equal(Number(lineA.book_milli), 10000, 'the book quantity is not on the sheet');
  // Stock arrives while the count is being done. The sheet must still say ten, or the difference
  // would be measured against a number that changed after the person counted.
  await Inv.recordMovement(db, companyId, { item_id: A.id, branch_id: branch.id, kind: 'in', ref_type: 'adjustment', quantity: '5', unit_cost_cents: 2000, moved_on: today }, 'test');
  assert.equal(await onHand(A.id), 15000);
  const after = await ST.countLines(db, companyId, id);
  assert.equal(Number(after.find((l) => Number(l.item_id) === Number(A.id)).book_milli), 10000,
    'the sheet followed the books instead of freezing them');
  // Put the stock back out so the rest of the file starts from ten again.
  await Inv.recordMovement(db, companyId, { item_id: A.id, branch_id: branch.id, kind: 'out', ref_type: 'adjustment', quantity: '5', unit_cost_cents: 2000, moved_on: today }, 'test');
  assert.equal(await onHand(A.id), 10000);
});

test('posting a shortage moves the stock ledger with the entry, and the two agree afterwards', async () => {
  const id = await openCount('SC-D2');
  await post(`/stocktake/${id}/count`, { item_id: String(A.id), counted: '8' });
  // The second item is left blank on purpose: silence is not zero.
  const summary = await ST.countSummary(db, companyId, id);
  assert.equal(summary.counted, 1, 'a line nobody counted was counted');
  assert.equal(summary.differences, 1);
  assert.equal(summary.value_cents, -4000, 'two units at 20.00 is 40.00 out');

  const posted = await post(`/stocktake/${id}/post`, {});
  assert.match(flashOf(posted), /تم ترحيل فرق الجرد/);
  const row = await db.prepare('SELECT journal_entry_id FROM stock_counts WHERE id = ?').get(id);
  const entryLines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ?').all(row.journal_entry_id);
  const inventoryCredit = entryLines.filter((l) => String(l.account_code) === '110509')
    .reduce((s, l) => s + Number(l.credit_cents) - Number(l.debit_cents), 0);
  assert.equal(inventoryCredit, 4000, 'the entry did not take 40.00 out of inventory');

  // The point of the whole sheet: what was counted is what the stock ledger says.
  assert.equal(await onHand(A.id), 8000, 'posting the count did not move the stock ledger');
  assert.equal(await onHand(B.id), 5000, 'the item nobody counted was moved anyway');
  const movement = (await Inv.listMovements(db, companyId, { itemId: A.id, branchId: branch.id }))
    .find((m) => String(m.ref_type) === 'adjustment' && Number(m.ref_id) === id);
  assert.ok(movement, 'the count wrote no movement');
  assert.equal(Number(movement.quantity_milli), 2000);
  assert.equal(String(movement.kind), 'out');
  assert.equal(Number(movement.journal_entry_id), Number(row.journal_entry_id),
    'the movement does not point at the count entry, so the two can be read apart');
  // No second entry was posted for the movement: one count is one entry.
  const entries = await db.prepare("SELECT COUNT(*) AS n FROM v_journal_entries WHERE source = 'stock_count'").get();
  assert.equal(Number(entries.n), 1, 'posting the count wrote more than one entry');
});

test('a surplus and a shortage on one sheet net into one entry, and both move the ledger', async () => {
  const id = await openCount('SC-D3');
  await post(`/stocktake/${id}/count`, { item_id: String(A.id), counted: '9' });   // +1 at 20.00
  await post(`/stocktake/${id}/count`, { item_id: String(B.id), counted: '4' });   // -1 at 40.00
  const summary = await ST.countSummary(db, companyId, id);
  assert.equal(summary.differences, 2);
  assert.equal(summary.value_cents, -2000, 'one up at 20 and one down at 40 nets to 20.00 out');

  const posted = await post(`/stocktake/${id}/post`, {});
  assert.match(flashOf(posted), /تم ترحيل فرق الجرد/);
  assert.equal(await onHand(A.id), 9000, 'the surplus did not reach the stock ledger');
  assert.equal(await onHand(B.id), 4000, 'the shortage did not reach the stock ledger');
  const row = await db.prepare('SELECT journal_entry_id FROM stock_counts WHERE id = ?').get(id);
  const entryLines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ?').all(row.journal_entry_id);
  assert.equal(entryLines.length, 2, 'a count posts two lines: inventory and the difference account');
  const inventory = entryLines.find((l) => String(l.account_code) === '110509');
  assert.equal(Number(inventory.credit_cents) - Number(inventory.debit_cents), 2000,
    'the net shortage of 20.00 did not come out of inventory');
});

test('the entry lands in the month of the count, not the month it was posted in', async () => {
  const id = await openCount('SC-D4');
  await post(`/stocktake/${id}/count`, { item_id: String(A.id), counted: '7' });
  // Dated back to the first of the month being closed now: the entry belongs to that day's period.
  await db.prepare('UPDATE stock_counts SET counted_on = ? WHERE id = ?').run(`${period}-01`, id);
  const posted = await post(`/stocktake/${id}/post`, {});
  assert.match(flashOf(posted), /تم ترحيل فرق الجرد/);
  const row = await db.prepare('SELECT journal_entry_id FROM stock_counts WHERE id = ?').get(id);
  const entry = await db.prepare('SELECT entry_date FROM v_journal_entries WHERE id = ?').get(row.journal_entry_id);
  assert.equal(String(entry.entry_date).slice(0, 10), `${period}-01`);
});

test('the screen says what is still uncounted and what the sheet is worth', async () => {
  const id = await openCount('SC-D5');
  await post(`/stocktake/${id}/count`, { item_id: String(A.id), counted: '6' });
  const html = await (await get(`/stocktake/${id}`)).text();
  assert.match(html, /SC-D5/);
  // A line nobody counted is drawn as a blank, not as a zero difference.
  assert.match(html, /—/, 'an uncounted line should be blank on the sheet');
  assert.ok(!/undefined|NaN/.test(html), 'the sheet printed undefined or NaN');
});
