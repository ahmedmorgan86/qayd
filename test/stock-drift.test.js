// The layers and the inventory account are two ways of stating one number, and a company can end up
// with them apart - most often because stock arrived before the company costed by fifo, so it has no
// layer and its issues are valued at the item's price instead of a layer's cost. The costing screen
// said so, but only to somebody who opened it. These tests hold the sentence to the threshold, and
// hold it to the two screens a person actually opens: the dashboard and the stock page.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-stock-drift-${Date.now()}.db`);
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
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الطبقات', email: 'owner@drift.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@drift.example');
const branch = (await Inv.ensureInventory(db, companyId))[0];
const today = new Date().toISOString().slice(0, 10);
assert.equal((await post('/items', { code: 'D-1', name_ar: 'صنف', name_en: 'Item', unit: 'EA', tax_code: 'VAT14',
  price: '50', cost: '20', track_stock: '1' })).status, 302);
const item = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'D-1');

const NOTE = /طبقات التكلفة مش مطابقة لحساب المخزون|Cost layers and the inventory account do not match/;

test('the threshold is one percent of the account, and it is not met at exactly one percent', () => {
  const at = (drift, account, method = 'fifo') => SD.driftIsMaterial({ method, drift_cents: drift, account_cents: account });
  assert.equal(at(900, 100000), false, '0.9% is rounding');
  assert.equal(at(1000, 100000), false, 'exactly 1% is not above it');
  assert.equal(at(1100, 100000), true, '1.1% is worth a reader');
  assert.equal(at(-1100, 100000), true, 'the sign does not decide it');
  assert.equal(at(0, 0), false, 'nothing on either side says nothing');
  assert.equal(at(-500, 0), true, 'layers with no account behind them is never rounding');
  assert.equal(at(50000, 100000, 'average'), false, 'a company on average keeps no layers, so this is the method, not a gap');
});

test('a company whose layers equal the account is not told anything', async () => {
  await F.setCostMethod(db, companyId, 'fifo', 'test');
  await Inv.recordMovement(db, companyId, { item_id: item.id, branch_id: branch.id, kind: 'in', quantity: '10', unit_cost_cents: 2000, moved_on: today, ref_type: 'opening' }, 'test');
  const drift = await SD.stockDrift(db, companyId);
  assert.equal(drift.layers_cents, 20000);
  assert.equal(drift.account_cents, 20000);
  assert.equal(drift.material, false);
  for (const page of ['/', '/inventory']) {
    const html = await (await get(page)).text();
    assert.ok(!NOTE.test(html), `${page} carried a warning while the two figures agreed`);
  }
});

test('stock that arrived with no layer is stated on the dashboard and on the stock page', async () => {
  // Ten more units arrive while the company costs by average: they debit the account and leave no
  // layer behind. Back on fifo, the layers hold half of what the account does.
  await F.setCostMethod(db, companyId, 'average', 'test');
  await Inv.recordMovement(db, companyId, { item_id: item.id, branch_id: branch.id, kind: 'in', quantity: '10', unit_cost_cents: 2000, moved_on: today, ref_type: 'adjustment' }, 'test');
  await F.setCostMethod(db, companyId, 'fifo', 'test');
  const drift = await SD.stockDrift(db, companyId);
  assert.equal(drift.layers_cents, 20000);
  assert.equal(drift.account_cents, 40000);
  assert.equal(drift.material, true);

  for (const page of ['/', '/inventory']) {
    const html = await (await get(page)).text();
    assert.ok(NOTE.test(html), `${page} did not say the two figures disagree`);
    // Both figures, not just the fact, and the way to the screen that explains them.
    assert.match(html, /200\.00/, `${page} did not print what the layers hold`);
    assert.match(html, /400\.00/, `${page} did not print what the account holds`);
    assert.match(html, /href="\/fifo"/, `${page} did not point at the costing screen`);
    // The account is right and the layers are incomplete. A sentence that leaves the reader thinking
    // the books are wrong sends them hunting for an error nobody made.
    assert.match(html, /الحساب صح والطبقات ناقصة|The account is right and the layers are incomplete/,
      `${page} did not say which of the two figures is the one to trust`);
    assert.ok(!/&lt;(span|b)\b/.test(html), `${page} printed escaped markup instead of a figure`);
  }

  // The screen a person opens on purpose says the same words as the two that warn them by accident.
  const fifo = await (await get('/fifo')).text();
  assert.match(fifo, /الحساب صح والطبقات ناقصة|The account is right and the layers are incomplete/,
    'the costing screen explained the gap without saying which figure is the one to trust');
  assert.match(fifo, /200\.00/);
  assert.match(fifo, /400\.00/);
  assert.ok(!/&lt;(span|b)\b/.test(fifo), 'the costing screen printed escaped markup instead of a figure');
});
