// FIFO wired into the real stock movements: a receipt leaves a layer, an issue is posted at the cost
// of the layers it eats, the average path creates no layers at all, and stock that never had a layer
// is valued at the item's own cost instead of being refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fifo-stock-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const { setTenant } = await import('../src/db.js');
process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const F = await import('../src/fifo.js');
const I = await import('../src/inventory.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';
const company = (await allCompanyIds(db))[0];
// On Postgres the tenant is part of the connection's state, so a test that reads the tables
// directly has to say whose rows it means, exactly as a request does before it reads anything.
await setTenant(db, Number(company));
const branch = (await I.ensureInventory(db, company))[0];

const itemId = await L.createItem(db, company, { code: 'FS-1', name_ar: 'صنف الحركة', unit_cost_cents: 500 }, 'owner');
const layerCount = async () => Number((await db.prepare('SELECT COUNT(*) AS n FROM v_stock_layers').get()).n);
const cogsDebit = async (entryId) => Number((await db.prepare(
  'SELECT COALESCE(SUM(debit_cents),0) AS d FROM v_journal_lines WHERE entry_id = ? AND account_code = ?')
  .get(entryId, ACCOUNTS.cogs)).d);

test('the average method leaves no layers behind', async () => {
  const moved = await I.recordMovement(db, company, { item_id: itemId, branch_id: branch.id, kind: 'in',
    quantity: 10, unit_cost_cents: 500, moved_on: '2026-12-01', ref_type: 'opening' }, 'owner');
  assert.equal(moved.value_cents, 5000);
  assert.equal(await layerCount(), 0, 'average costing keeps no layers');
});

test('under fifo a receipt leaves a layer, and an issue is posted at the oldest layer cost', async () => {
  await F.setCostMethod(db, company, 'fifo', 'owner');
  const first = await I.recordMovement(db, company, { item_id: itemId, branch_id: branch.id, kind: 'in',
    quantity: 10, unit_cost_cents: 500, moved_on: '2026-12-02', ref_type: 'adjustment' }, 'owner');
  assert.equal(await layerCount(), 1, 'the receipt left a layer');
  await I.recordMovement(db, company, { item_id: itemId, branch_id: branch.id, kind: 'in',
    quantity: 10, unit_cost_cents: 700, moved_on: '2026-12-03', ref_type: 'adjustment' }, 'owner');
  assert.equal(await layerCount(), 2);

  const out = await I.recordMovement(db, company, { item_id: itemId, branch_id: branch.id, kind: 'out',
    quantity: 6, moved_on: '2026-12-04' }, 'owner');
  assert.equal(out.value_cents, 3000, 'six units at the oldest layer cost of 5.00');
  assert.equal(await cogsDebit(out.journal_entry_id), 3000);
  assert.equal(out.fifo.short_milli, 0);

  const open = await F.layers(db, company, { itemId, branchId: branch.id });
  assert.equal(Number(open[0].remaining_milli), 4000);
  assert.equal(Number(open[1].remaining_milli), 10000);
  assert.ok(first.id > 0);
});

test('an issue that spans the layers is posted at the sum of what each layer cost', async () => {
  const out = await I.recordMovement(db, company, { item_id: itemId, branch_id: branch.id, kind: 'out',
    quantity: 6, moved_on: '2026-12-05' }, 'owner');
  // 4 left at 5.00 plus 2 at 7.00
  assert.equal(out.value_cents, 4000 * 500 / 1000 + 2000 * 700 / 1000);
  assert.equal(await cogsDebit(out.journal_entry_id), out.value_cents);
});

test('stock that never had a layer is valued at the balance cost, and the shortfall is reported', async () => {
  const plain = await L.createItem(db, company, { code: 'FS-2', name_ar: 'صنف قديم', unit_cost_cents: 900 }, 'owner');
  await F.setCostMethod(db, company, 'average', 'owner');
  await I.recordMovement(db, company, { item_id: plain, branch_id: branch.id, kind: 'in',
    quantity: 5, unit_cost_cents: 900, moved_on: '2026-12-01', ref_type: 'opening' }, 'owner');
  await F.setCostMethod(db, company, 'fifo', 'owner');
  const out = await I.recordMovement(db, company, { item_id: plain, branch_id: branch.id, kind: 'out',
    quantity: 5, moved_on: '2026-12-06' }, 'owner');
  assert.equal(out.value_cents, 5 * 900, 'valued at the item cost it was carried at');
  assert.equal(out.fifo.short_milli, 5000, 'the whole issue had no layer behind it');
});
