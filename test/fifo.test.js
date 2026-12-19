// FIFO: a receipt leaves a layer, an issue eats the oldest layer first at that layer's cost, a layer
// keeps what is left of it, and an issue the layers cannot cover changes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fifo-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const { setTenant } = await import('../src/db.js');
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const F = await import('../src/fifo.js');
const L = await import('../src/ledger.js');
const I = await import('../src/inventory.js');
const company = (await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id;
// On Postgres the tenant is part of the connection's state, so a test that reads the tables
// directly has to say whose rows it means, exactly as a request does before it reads anything.
await setTenant(db, Number(company));
const branch = (await I.ensureInventory(db, company))[0];
const item = await L.createItem(db, company, { code: 'FIFO-1', name_ar: 'صنف فيفو', unit_cost_cents: 0 }, 'owner');

test('the costing method is a company setting and defaults to average', async () => {
  assert.equal(await F.costMethod(db, company), 'average');
  await assert.rejects(() => F.setCostMethod(db, company, 'lifo', 'owner'), /cost_method_invalid/);
  await F.setCostMethod(db, company, 'fifo', 'owner');
  assert.equal(await F.costMethod(db, company), 'fifo');
});

test('two receipts at different costs leave two layers in date order', async () => {
  await F.addLayer(db, company, { item_id: item, branch_id: branch.id, moved_on: '2026-12-01', quantity_milli: 10000, unit_cost_cents: 500 });
  await F.addLayer(db, company, { item_id: item, branch_id: branch.id, moved_on: '2026-12-10', quantity_milli: 10000, unit_cost_cents: 700 });
  const rows = await F.layers(db, company, { itemId: item, branchId: branch.id });
  assert.equal(rows.length, 2);
  assert.equal(Number(rows[0].unit_cost_cents), 500, 'the older receipt comes first');
  assert.equal(await F.stockValue(db, company, { itemId: item, branchId: branch.id }), 10000 * 500 / 1000 + 10000 * 700 / 1000);
});

test('an issue eats the oldest layer first and is costed at that layer', async () => {
  const first = await F.consume(db, company, { itemId: item, branchId: branch.id, quantity_milli: 6000 });
  assert.equal(first.cost_cents, 6000 * 500 / 1000); // 6 units at 5.00
  assert.equal(first.layers.length, 1);
  const rows = await F.layers(db, company, { itemId: item, branchId: branch.id });
  assert.equal(Number(rows[0].remaining_milli), 4000, 'the first layer keeps what is left');
});

test('an issue that spans two layers takes the rest of the first and the start of the second', async () => {
  const second = await F.consume(db, company, { itemId: item, branchId: branch.id, quantity_milli: 6000 });
  assert.equal(second.layers.length, 2);
  assert.equal(second.layers[0].quantity_milli, 4000);
  assert.equal(second.layers[0].unit_cost_cents, 500);
  assert.equal(second.layers[1].quantity_milli, 2000);
  assert.equal(second.layers[1].unit_cost_cents, 700);
  assert.equal(second.cost_cents, 4000 * 500 / 1000 + 2000 * 700 / 1000);
  const rows = await F.layers(db, company, { itemId: item, branchId: branch.id });
  assert.equal(rows.length, 1, 'the first layer is finished and no longer counted');
  assert.equal(Number(rows[0].remaining_milli), 8000);
});

test('an issue the layers cannot cover changes nothing', async () => {
  const before = await F.layers(db, company, { itemId: item, branchId: branch.id });
  await assert.rejects(() => F.consume(db, company, { itemId: item, branchId: branch.id, quantity_milli: 9000 }), /layer_short/);
  const after = await F.layers(db, company, { itemId: item, branchId: branch.id });
  assert.deepEqual(after.map((l) => Number(l.remaining_milli)), before.map((l) => Number(l.remaining_milli)));
  assert.equal(await F.stockValue(db, company, { itemId: item, branchId: branch.id }), 8000 * 700 / 1000);
});
