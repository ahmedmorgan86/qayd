// The manufacturing screen over HTTP: save a bill of materials, create an order, try to complete it
// with no stock behind it, then with stock, and read what the screen said each time.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-mfg-http-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const I = await import('../src/inventory.js');
const { setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة التصنيع', email: 'owner@mfg.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, f) => fetch(base + p, { ...form(f), headers: { ...form(f).headers, cookie } });

const company = Number(await companyIdOf(db, 'owner@mfg.example'));
await setTenant(db, company);
const branch = (await I.ensureInventory(db, company))[0];
const frame = await L.createItem(db, company, { code: 'MFR-1', name_ar: 'هيكل', unit_cost_cents: 1000, track_stock: true }, 'owner');
const glass = await L.createItem(db, company, { code: 'MGL-1', name_ar: 'زجاج', unit_cost_cents: 500, track_stock: true }, 'owner');
const frameId = Number(frame.id || frame);
const glassId = Number(glass.id || glass);

test('the screen opens and says there are no orders yet', async () => {
  const res = await get('/manufacturing');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /التصنيع/, 'the page title is missing');
  assert.match(html, /مفيش أوامر تشغيل بعد/, 'the empty state is missing');
});

test('a bill of materials is saved from the screen', async () => {
  const res = await post('/manufacturing/bom', { item_id: String(frameId), component_id: String(glassId), component_qty: '2' });
  assert.equal(res.status, 302);
  assert.match(flashOf(res), /تم حفظ 1 مكوّن/, 'the screen should say the bill was saved');
  const html = await (await get(`/manufacturing?item=${frameId}`)).text();
  assert.match(html, /MGL-1/, 'the component is listed under the finished item');
});

test('an order is created from the screen', async () => {
  const res = await post('/manufacturing', {
    code: 'PO-1', item_id: String(frameId), quantity: '2', branch_id: String(branch.id), produced_on: '2026-12-19',
  });
  assert.equal(res.status, 302);
  assert.match(flashOf(res), /تم إنشاء أمر التشغيل PO-1/, 'the screen should name the order it created');
});

test('completing with no stock is refused in words, and nothing is posted', async () => {
  const order = await db.prepare("SELECT id FROM production_orders WHERE code = 'PO-1'").get();
  const res = await post('/manufacturing/complete', { order_id: String(order.id) });
  assert.equal(res.status, 302);
  assert.match(flashOf(res), /مفيش رصيد كافي/, 'the refusal has to say the stock is short');
  const still = await db.prepare("SELECT status FROM production_orders WHERE id = ?").get(order.id);
  assert.equal(still.status, 'open', 'the order stays open');
});

test('with the stock behind it the order completes at what the components cost', async () => {
  await I.recordMovement(db, company, {
    item_id: glassId, branch_id: branch.id, kind: 'in', quantity: 10, moved_on: '2026-12-18',
    unit_cost_cents: 500, ref_type: 'opening',
  }, 'owner');
  const order = await db.prepare("SELECT id FROM production_orders WHERE code = 'PO-1'").get();
  const res = await post('/manufacturing/complete', { order_id: String(order.id) });
  assert.equal(res.status, 302);
  // Two units need four panes at 5.00 each: 20.00, so a unit costs 10.00.
  assert.match(flashOf(res), /تكلفة 20\.00 وتكلفة الوحدة 10\.00/, 'the cost of the run and of one unit are named');
  const done = await db.prepare("SELECT status, cost_cents FROM production_orders WHERE id = ?").get(order.id);
  assert.equal(done.status, 'done');
  assert.equal(Number(done.cost_cents), 2000);
});

test('an order links to what it needs, so that view is reachable without knowing the address', async () => {
  // A fresh order, because the one above is complete and a complete order has nothing to prepare.
  await post('/manufacturing', {
    code: 'PO-2', item_id: String(frameId), quantity: '1', branch_id: String(branch.id), produced_on: '2026-12-20',
  });
  const html = await (await get('/manufacturing')).text();
  const order = await db.prepare("SELECT id FROM production_orders WHERE code = 'PO-2'").get();
  assert.match(html, new RegExp(`href="/manufacturing\\?order=${order.id}"`), 'the order row links to its requirements');
  const needs = await get(`/manufacturing?order=${order.id}`);
  assert.equal(needs.status, 200);
  const body = await needs.text();
  assert.match(body, /احتياج الأمر PO-2/, 'and the page shows what the order needs');
});
