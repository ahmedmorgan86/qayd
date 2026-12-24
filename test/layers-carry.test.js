// Stock on the shelf with no layer behind it is what every company that starts on Qayd with opening
// stock has, so carrying it into layers is an onboarding step, not a repair. These tests hold the
// step to what it promises: it shows exactly what it will write before it writes, it writes nothing
// without a confirmation, it refuses rather than tidies when the figures would not come out equal,
// it posts no entry and moves no balance, and it cannot be run twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-carry-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const Inv = await import('../src/inventory.js');
const F = await import('../src/fifo.js');
const SD = await import('../src/stock-drift.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة البداية', email: 'owner@carry.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const companyId = await companyIdOf(db, 'owner@carry.example');
const branch = (await Inv.ensureInventory(db, companyId))[0];
const today = new Date().toISOString().slice(0, 10);
assert.equal((await post('/items', { code: 'ST-1', name_ar: 'صنف البداية', name_en: 'Opening item', unit: 'EA',
  tax_code: 'VAT14', price: '50', cost: '20', track_stock: '1' })).status, 302);
const item = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'ST-1');

// Opening stock imported while the company costed by average: the account takes it, no layer is left.
await F.setCostMethod(db, companyId, 'average', 'test');
await Inv.recordMovement(db, companyId, { item_id: item.id, branch_id: branch.id, kind: 'in', quantity: '10',
  unit_cost_cents: 2000, moved_on: today, ref_type: 'opening' }, 'test');
await F.setCostMethod(db, companyId, 'fifo', 'test');

const layerCount = async () => Number((await db.prepare('SELECT COUNT(*) AS n FROM stock_layers').get()).n);
const layerValue = async () => await F.stockValue(db, companyId, { itemId: item.id, branchId: branch.id });
const account = async () => Number((await db.prepare(`SELECT COALESCE(SUM(debit_cents - credit_cents), 0) AS bal
                                                       FROM v_journal_lines WHERE account_code = ?`).get(ACCOUNTS.inventory)).bal);

test('the preview says exactly what it would write, and nothing has been written yet', async () => {
  const p = await F.carryPreview(db, companyId);
  assert.equal(p.method, 'fifo');
  assert.equal(p.lines.length, 1);
  assert.equal(p.lines[0].quantity_milli, 10000);
  assert.equal(p.lines[0].unit_cost_cents, 2000);
  assert.equal(p.lines[0].value_cents, 20000);
  assert.equal(p.total_cents, 20000);
  assert.equal(p.layers_cents, 0);
  assert.equal(p.account_cents, 20000);
  assert.equal(p.after_cents, 20000);
  assert.equal(p.reconciles, true);
  assert.equal(await layerCount(), 0, 'the preview wrote a layer');

  // And the screen shows the same figures, with the confirmation it asks for.
  const html = await (await get('/fifo')).text();
  assert.match(html, /ضمّ المخزون اللي على الرف للطبقات|Carry stock on hand into layers/);
  assert.match(html, /200\.00/);
  assert.match(html, /name="confirm"/, 'the screen offered no confirmation');
  assert.match(html, /action="\/fifo\/carry"/);
});

test('without a confirmation nothing is written', async () => {
  await assert.rejects(() => F.carryInto(db, companyId, {}, 'test'),
    (err) => err.code === 'carry_confirm');
  assert.equal(await layerCount(), 0);
  // The form posts an unchecked box as nothing at all, and the route refuses the same way.
  const res = await post('/fifo/carry', {});
  assert.match(flashOf(res), /تأكيد|confirmation/);
  assert.equal(await layerCount(), 0);
});

test('when the figures would not come out equal it refuses and writes nothing', async () => {
  // The item cost is not what the account holds: 25.00 against 20.00 per unit.
  await db.prepare('UPDATE items SET unit_cost_cents = 2500 WHERE id = ?').run(item.id);
  const p = await F.carryPreview(db, companyId);
  assert.equal(p.after_cents, 25000);
  assert.equal(p.account_cents, 20000);
  assert.equal(p.reconciles, false);

  await assert.rejects(() => F.carryInto(db, companyId, { confirm: true }, 'test'),
    (err) => err.code === 'carry_does_not_reconcile');
  assert.equal(await layerCount(), 0, 'a refused carry wrote a layer');

  const html = await (await get('/fifo')).text();
  assert.match(html, /راجع تكاليف الأصناف|item costs need looking at/);
  assert.ok(!/name="confirm"/.test(html), 'the screen offered the button for figures that do not reconcile');

  await db.prepare('UPDATE items SET unit_cost_cents = 2000 WHERE id = ?').run(item.id);
});

test('carrying writes the layers, posts nothing, and leaves the balance alone', async () => {
  const before = await account();
  const res = await post('/fifo/carry', { confirm: '1' });
  assert.match(flashOf(res), /طبقة|layers written/);

  assert.equal(await layerCount(), 1);
  assert.equal(await layerValue(), 20000);
  assert.equal(await account(), before, 'carrying stock into layers moved the balance');
  const entries = await db.prepare("SELECT COUNT(*) AS n FROM v_journal_entries").get();
  assert.equal(Number(entries.n), 1, 'the carry posted an entry of its own (only the receipt should exist)');

  // The subledger and the account now agree, so nothing warns the reader any more.
  const drift = await SD.stockDrift(db, companyId);
  assert.equal(drift.material, false);
  assert.ok(!/طبقات التكلفة مش مطابقة|Cost layers and the inventory account do not match/.test(await (await get('/')).text()));

  // Who ran it and what it wrote is on the record.
  const logged = await db.prepare("SELECT actor, details FROM audit_log WHERE action = 'carry_on_hand'").all();
  assert.equal(logged.length, 1);
  // The actor is the signed-in user's id, not their email: the log stores the id and the database
  // writes the name beside it (migrations/012), so a rename cannot rewrite who did this.
  const runner = await db.prepare('SELECT id FROM users WHERE email = ?').get('owner@carry.example');
  assert.equal(String(logged[0].actor), String(runner.id));
  const details = JSON.parse(String(logged[0].details));
  assert.equal(details.total_cents, 20000);
  assert.equal(details.lines.length, 1);
});

test('running it a second time writes nothing', async () => {
  const before = await layerCount();
  await assert.rejects(() => F.carryInto(db, companyId, { confirm: true }, 'test'),
    (err) => err.code === 'carry_nothing');
  assert.equal(await layerCount(), before);
  const html = await (await get('/fifo')).text();
  assert.match(html, /كل المخزون اللي على الرف وراه طبقة|already has a layer/);
});
