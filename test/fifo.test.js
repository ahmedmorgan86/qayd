// FIFO over HTTP and through the movement screen: two receipts at different costs, then an issue
// that must eat the older layer first and take that layer's cost. The screen is where the method is
// chosen, so the test drives the screen and then the real movement path.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fifo-${Date.now()}.db`);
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

const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة التكلفة', email: 'owner@fifo.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@fifo.example');
await setTenant(db, companyId);
await post('/items', { code: 'FIFO-1', name_ar: 'صنف التكلفة', name_en: 'Costed item', unit: 'EA', tax_code: 'VAT14', price: '50', cost: '10', track_stock: '1' });
const item = await db.prepare('SELECT id FROM items WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(companyId);
const branch = (await Inv.ensureInventory(db, companyId))[0];

test('the screen opens on the average method and can switch to FIFO', async () => {
  const res = await get('/fifo');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /المتوسط المرجّح/);
  const saved = await post('/fifo/method', { method: 'fifo' });
  assert.match(flashOf(saved), /الوارد أولًا يصرف أولًا/);
  assert.equal(await F.costMethod(db, companyId), 'fifo');
});

test('two receipts make two layers, and an issue eats the older one first', async () => {
  await Inv.recordMovement(db, companyId, {
    item_id: item.id, branch_id: branch.id, kind: 'in', ref_type: 'opening',
    quantity: '10', unit_cost_cents: 1000, moved_on: '2026-12-01',
  }, 'test');
  await Inv.recordMovement(db, companyId, {
    item_id: item.id, branch_id: branch.id, kind: 'in', ref_type: 'opening',
    quantity: '10', unit_cost_cents: 1400, moved_on: '2026-12-05',
  }, 'test');
  const open = await F.layers(db, companyId, { itemId: item.id, branchId: branch.id });
  assert.equal(open.length, 2, 'the two receipts did not make two layers');
  const out = await Inv.recordMovement(db, companyId, {
    item_id: item.id, branch_id: branch.id, kind: 'out', ref_type: 'adjustment',
    quantity: '12', unit_cost_cents: 1000, moved_on: '2026-12-10',
  }, 'test');
  // 10 units at 10.00 plus 2 at 14.00 is 128.00, not 12 at the item's 10.00.
  assert.equal(out.value_cents, 12800, 'the issue was not costed from the layers');
  const left = await F.layers(db, companyId, { itemId: item.id, branchId: branch.id });
  assert.equal(left.length, 1, 'the older layer should be gone');
  assert.equal(Number(left[0].remaining_milli), 8000);
  assert.equal(Number(left[0].unit_cost_cents), 1400);
});

test('the screen shows the open layer and the value it holds', async () => {
  const html = await (await get('/fifo')).text();
  assert.match(html, /FIFO-1/);
  assert.match(html, /14\.00/, 'the remaining layer cost is not on the screen');
  assert.match(html, /112\.00/, 'the layer value is not on the screen');
});
