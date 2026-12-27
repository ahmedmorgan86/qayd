// A count on a FIFO company has to move the layers with the entry, not only the entry. It did not:
// the shortage branch asked the layer engine for `item_id` where it reads `itemId`, the lookup found
// nothing, the shortage was valued at the item's own cost and no layer was consumed. The books wrote
// stock off while the layers kept holding it, so the stock subledger sat above the inventory account
// by exactly the shortage, and every later issue went on costing from units that were already gone.
//
// These tests hold the two figures together after a shortage and after a surplus, and make the wrong
// shape of lookup an error instead of an empty answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fifo-stocktake-${Date.now()}.db`);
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
const F = await import('../src/fifo.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة جرد الطبقات', email: 'owner@fifocount.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const companyId = await companyIdOf(db, 'owner@fifocount.example');
const branch = (await Inv.ensureInventory(db, companyId))[0];
const today = new Date().toISOString().slice(0, 10);

// The item's own cost is 10.00 and the layers cost 20.00 and 30.00 on purpose: a shortage valued at
// the sheet's cost and one valued at the layers' cost cannot be the same number.
assert.equal((await post('/items', { code: 'L-1', name_ar: 'صنف الطبقات', name_en: 'Layer item', unit: 'EA',
  tax_code: 'VAT14', price: '50', cost: '10', track_stock: '1' })).status, 302);
const item = await db.prepare('SELECT id, unit_cost_cents FROM items WHERE company_id = ? AND code = ?').get(companyId, 'L-1');
assert.equal(Number(item.unit_cost_cents), 1000, 'the item cost is what the sheet will freeze');
await F.setCostMethod(db, companyId, 'fifo', 'owner');

const onHand = async () => (await Inv.stockOnHand(db, companyId, { itemId: item.id, branchId: branch.id }))
  .reduce((s, r) => s + Number(r.quantity_milli), 0);
const layerValue = async () => await F.stockValue(db, companyId, { itemId: item.id, branchId: branch.id });
const account = async () => Number((await db.prepare(`SELECT COALESCE(SUM(debit_cents - credit_cents), 0) AS bal
                                                       FROM v_journal_lines WHERE account_code = ?`).get(ACCOUNTS.inventory)).bal);
const openCount = async (code) => {
  const res = await post('/stocktake', { code, branch_id: String(branch.id), counted_on: today });
  const id = Number((flashOf(res).match(/\/stocktake\/(\d+)/) || [])[1]);
  assert.ok(id > 0, `the sheet was not opened: ${flashOf(res)}`);
  return id;
};

await Inv.recordMovement(db, companyId, { item_id: item.id, branch_id: branch.id, kind: 'in', quantity: '10', unit_cost_cents: 2000, moved_on: today, ref_type: 'opening' }, 'test');
await Inv.recordMovement(db, companyId, { item_id: item.id, branch_id: branch.id, kind: 'in', quantity: '10', unit_cost_cents: 3000, moved_on: today, ref_type: 'opening' }, 'test');
const issue = await Inv.recordMovement(db, companyId, { item_id: item.id, branch_id: branch.id, kind: 'out', quantity: '5', moved_on: today }, 'test');
assert.equal(issue.value_cents, 10000, 'five units out of the 20.00 layer');
assert.equal(await layerValue(), 40000);
assert.equal(await account(), 40000, 'before the count the layers and the account already agree');

test('a shortage on a fifo company takes its value and its units out of the layers', async () => {
  const id = await openCount('LC-1');
  // The sheet says out loud which cost it carries, because it is not the item's own.
  const sheet = await (await get(`/stocktake/${id}`)).text();
  assert.match(sheet, /تكلفة الرصيد/, 'the sheet names the cost it carries');
  assert.match(sheet, /التقييم بفرق حركات المخزون/, 'and says where that cost comes from');
  const line = (await ST.countLines(db, companyId, id)).find((l) => Number(l.item_id) === Number(item.id));
  assert.equal(Number(line.book_milli), 15000);
  // The sheet carries the balance's own cost, the same figure a sale takes: fifteen units worth
  // 400.00 are 26.67 each. The item's stored cost (10.00) is written only by the purchase path and
  // is not what the shelf is worth, so the sheet no longer uses it.
  assert.equal(Number(line.unit_cost_cents), 2667, 'the sheet carries the balance cost, not the item cost');

  await post(`/stocktake/${id}/count`, { item_id: String(item.id), counted: '12' });
  const posted = await post(`/stocktake/${id}/post`, {});
  assert.match(flashOf(posted), /تم ترحيل فرق الجرد/);

  // Three units short, and the three that leave are the oldest layer's: 3 at 20.00, not 3 at the
  // sheet's 10.00.
  const row = await db.prepare('SELECT journal_entry_id FROM stock_counts WHERE id = ?').get(id);
  const movement = (await Inv.listMovements(db, companyId, { itemId: item.id, branchId: branch.id }))
    .find((m) => String(m.ref_type) === 'adjustment' && Number(m.ref_id) === id);
  assert.ok(movement, 'the count wrote no movement');
  assert.equal(Number(movement.value_cents), 6000, 'the shortage was not valued at the layers it ate');
  assert.equal(Number(movement.unit_cost_cents), 2000, 'the movement carries the layer cost per unit');
  assert.equal(Number(movement.journal_entry_id), Number(row.journal_entry_id), 'the movement and the entry are one thing');

  // The layers moved: 2 left of the 20.00 layer, all 10 of the 30.00 one.
  const open = await F.layers(db, companyId, { itemId: item.id, branchId: branch.id });
  assert.deepEqual(open.map((l) => `${Number(l.remaining_milli)}@${Number(l.unit_cost_cents)}`), ['2000@2000', '10000@3000']);

  // And the point of it: the subledger and the account say the same number.
  assert.equal(await onHand(), 12000);
  assert.equal(await layerValue(), 34000, 'the layers still hold what the books wrote off');
  assert.equal(await account(), 34000, 'the inventory account and the layers drifted apart');
});

test('a surplus adds a layer at the sheet cost, and the two figures stay equal', async () => {
  const id = await openCount('LC-2');
  await post(`/stocktake/${id}/count`, { item_id: String(item.id), counted: '16' });
  const posted = await post(`/stocktake/${id}/post`, {});
  assert.match(flashOf(posted), /تم ترحيل فرق الجرد/);

  assert.equal(await onHand(), 16000);
  const open = await F.layers(db, companyId, { itemId: item.id, branchId: branch.id });
  assert.deepEqual(open.map((l) => `${Number(l.remaining_milli)}@${Number(l.unit_cost_cents)}`), ['2000@2000', '10000@3000', '4000@2833']);
  assert.equal(await layerValue(), 45332, 'four units found at the sheet cost of 28.33, on top of 340.00');
  assert.equal(await account(), 45332, 'the surplus did not reach both sides the same way');
});

test('a layer lookup under the wrong names is an error, not an empty answer', async () => {
  // The sheet's own column names, which is how the shortage branch lost its layers.
  await assert.rejects(() => F.layers(db, companyId, { item_id: item.id, branch_id: branch.id }),
    (err) => err.code === 'layer_bad_key', 'a lookup with item_id/branch_id should be refused');
  await assert.rejects(() => F.takeFromLayers(db, companyId, { item_id: item.id, branch_id: branch.id, quantity_milli: 1000, allowShort: true }),
    (err) => err.code === 'layer_bad_key', 'the issue path should be refused too');
  // Half a question is a different question, so it is refused as well.
  await assert.rejects(() => F.stockValue(db, companyId, { itemId: item.id }),
    (err) => err.code === 'layer_bad_key', 'a value for one item without its branch should be refused');
});

test('the costing screen puts the layers beside the account and says they agree', async () => {
  const html = await (await get('/fifo')).text();
  assert.match(html, /تكلفة المخزون/);
  assert.match(html, /453\.32/, 'the layer value should be on the screen');
  assert.match(html, /الطبقات مطابقة للحساب/, 'the screen should say the two agree');
  assert.ok(!/NaN|undefined/.test(html), 'the screen printed undefined or NaN');
  // money() returns markup; a sentence that escapes it prints the tag at the reader.
  assert.ok(!/&lt;(span|b)\b/.test(html), 'the screen printed escaped markup instead of the figure');
});
