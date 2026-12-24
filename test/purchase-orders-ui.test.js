// The purchasing module could create an order, receive it and link a bill, but nothing in the
// product called it. These screens are the way in: a list in the navigation, a form that creates an
// order, and the status buttons that move it. The test walks the product the way a person does -
// sign up, open the form, post it, read the list - and not the module directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-poui-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
const { withConnection, setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const form = (fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach((one) => body.append(k, one));
    else body.append(k, v);
  }
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body: body.toString(), redirect: 'manual' };
};

test('an order is created from the screen and appears in the list', { timeout: 120000 }, async () => {
  const signup = await fetch(`${base()}/signup`, form({ name: 'هدى', company: 'شركة الشراء', email: 'po@qayd.example', password: 'purchase-order-pass-1' }));
  assert.equal(signup.status, 302);
  const cookie = String(signup.headers.getSetCookie()[0] || '').split(';')[0];

  const company = await withConnection(db, async () => {
    const c = await withConnection(db, () => companyIdOf(db, 'po@qayd.example'));
    await setTenant(db, c);
    await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد الشراء', 'PO supplier')").run(c);
    return c;
  });
  const supplier = Number((await withConnection(db, async () => {
    await setTenant(db, company);
    return (await db.prepare("SELECT id FROM partners WHERE company_id = ? AND kind = 'supplier' LIMIT 1").get(company)).id;
  })));

  // The navigation carries the screen, or nobody finds it.
  const home = await (await fetch(`${base()}/`, { headers: { Cookie: cookie } })).text();
  assert.match(home, /href="\/purchase-orders"/, 'the sidebar links to the purchase orders');

  const formPage = await (await fetch(`${base()}/purchase-orders/new`, { headers: { Cookie: cookie } })).text();
  assert.match(formPage, /action="\/purchase-orders"/);

  const posted = await fetch(`${base()}/purchase-orders`, form({
    partner_id: String(supplier), order_date: '22/12/2026', notes: 'أمر إثبات',
    // The form posts one hidden item_id per row, which is how the shared line parser counts rows.
    item_id: ['', ''], description: ['كرتونة', 'شريط'], qty: ['10', '5'], price: ['50.00', '10.00'],
    tax_code_id: ['', ''],
  }, cookie));
  assert.equal(posted.status, 302);
  const where = posted.headers.get('location');
  assert.match(where, /^\/purchase-orders\?ok=/, 'the form answers with the list and a message');

  const list = await (await fetch(`${base()}/purchase-orders`, { headers: { Cookie: cookie } })).text();
  assert.match(list, /PO-2026-0001/, 'the order number is on the list');
  assert.match(list, /مورد الشراء/, 'with the supplier');
  assert.match(list, /0 \/ 15/, "and what has arrived out of what was ordered");
  assert.match(list, /مسودة/, 'a new order is a draft');

  // The status button moves it, and the move is refused when it is not in the table.
  const moved = await fetch(`${base()}/purchase-orders/1/status`, form({ status: 'ordered' }, cookie));
  assert.equal(moved.status, 302);
  const afterMove = await (await fetch(`${base()}/purchase-orders/1`, { headers: { Cookie: cookie } })).text();
  assert.match(afterMove, /مُرسل للمورد/, 'the order now says it was sent');
  const refused = await fetch(`${base()}/purchase-orders/1/status`, form({ status: 'draft' }, cookie));
  assert.match(refused.headers.get('location'), /err=/, 'ordered back to draft is refused with a message');
});
