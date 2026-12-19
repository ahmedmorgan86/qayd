// Manufacturing: a bill of materials, and a production order that takes the components out of stock
// and puts the finished item in at exactly what they cost. An order that cannot be filled leaves
// nothing half-posted, and an order cannot be completed twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-mfg-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const M = await import('../src/manufacturing.js');
const L = await import('../src/ledger.js');
const I = await import('../src/inventory.js');
const company = (await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id;
const branch = (await I.ensureInventory(db, company))[0];

const mkItem = async (code, name, cost) => L.createItem(db, company, { code, name_ar: name, unit_cost_cents: cost }, 'owner');

test('a bill of materials refuses an empty list, a self component, and a service', async () => {
  const frame = await mkItem('MFG-FRAME', 'هيكل', 1000);
  const glass = await mkItem('MFG-GLASS', 'زجاج', 500);
  await assert.rejects(() => M.setBom(db, company, frame, [], 'owner'), /bom_empty/);
  await assert.rejects(() => M.setBom(db, company, frame, [{ component_item_id: frame, quantity: 1 }], 'owner'), /bom_self/);
  await assert.rejects(() => M.setBom(db, company, frame, [{ component_item_id: glass, quantity: 0 }], 'owner'), /bom_qty/);
  const bom = await M.setBom(db, company, frame, [{ component_item_id: glass, quantity: 2 }], 'owner');
  assert.equal(bom.lines, 1);
  const rows = await M.getBom(db, company, frame);
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].quantity_milli), 2000);
});

test('an order needs a bill of materials and stock behind it', async () => {
  const frame = (await db.prepare("SELECT id FROM v_items WHERE code = 'MFG-FRAME'").get()).id;
  const glass = (await db.prepare("SELECT id FROM v_items WHERE code = 'MFG-GLASS'").get()).id;
  const empty = await mkItem('MFG-EMPTY', 'صنف بلا مكونات', 100);
  await assert.rejects(() => M.createOrder(db, company, { code: 'PO-0', item_id: empty, quantity: 1, branch_id: branch.id }, 'owner'), /order_no_bom/);

  const order = await M.createOrder(db, company, { code: 'PO-1', item_id: frame, quantity: 10, branch_id: branch.id, produced_on: '2026-12-19' }, 'owner');
  assert.ok(order.id > 0);
  await assert.rejects(() => M.createOrder(db, company, { code: 'PO-1', item_id: frame, quantity: 1, branch_id: branch.id }, 'owner'), /order_exists/);

  const req = await M.requirements(db, company, order.id);
  assert.equal(req.lines[0].needed_milli, 20000);
  assert.equal(req.lines[0].enough, false);
  // Nothing was posted by the failed completion.
  const before = await db.prepare('SELECT COUNT(*) AS n FROM v_stock_movements').get();
  await assert.rejects(() => M.completeOrder(db, company, order.id, 'owner'), /order_short/);
  const after = await db.prepare('SELECT COUNT(*) AS n FROM v_stock_movements').get();
  assert.equal(Number(after.n), Number(before.n), 'a short order posts nothing');
});

test('completing an order moves the components out and the finished item in at their cost', async () => {
  const frame = (await db.prepare("SELECT id FROM v_items WHERE code = 'MFG-FRAME'").get()).id;
  const glass = (await db.prepare("SELECT id FROM v_items WHERE code = 'MFG-GLASS'").get()).id;
  await I.recordMovement(db, company, { item_id: glass, branch_id: branch.id, kind: 'in', quantity: 40, moved_on: '2026-12-19', ref_type: 'opening' }, 'owner');
  const order = (await db.prepare("SELECT id FROM v_production_orders WHERE code = 'PO-1'").get()).id;

  const done = await M.completeOrder(db, company, order, 'owner');
  // Ten frames need twenty pieces of glass at 5.00 each: 100.00 in total, so 10.00 a frame.
  assert.equal(done.cost_cents, 10000);
  assert.equal(done.unit_cost_cents, 1000);

  const glassLeft = (await I.stockOnHand(db, company, { itemId: glass, branchId: branch.id }))
    .reduce((s, r) => s + Number(r.quantity_milli), 0);
  assert.equal(glassLeft, 20000, 'forty units in, twenty consumed');
  const frameOnHand = (await I.stockOnHand(db, company, { itemId: frame, branchId: branch.id }))
    .reduce((s, r) => s + Number(r.quantity_milli), 0);
  assert.equal(frameOnHand, 10000, 'ten finished items received');
  await assert.rejects(() => M.completeOrder(db, company, order, 'owner'), /order_done/);
});
