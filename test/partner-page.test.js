// One party's record over HTTP: the page that was in the route list with nothing behind it.
//
// The customer link on an invoice answered 404 and the parties list had no link to a party at all,
// so a customer's account could only be read from the portal a stranger opens. This walks it the
// way a person does: the list, the link, the record, the tax identity, and the statement that has
// to agree with the invoice and the payment already recorded.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-partner-page-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الأطراف', email: 'owner@party.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@party.example');
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en)
  VALUES (?, 'customer', 'شركة النور', 'Al Nour Co') RETURNING id`).get(companyId)).id;
const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en)
  VALUES (?, 'supplier', 'مورد الورق', 'Paper Supplier') RETURNING id`).get(companyId)).id;

// One issued invoice of 1,000.00 net and 1,140.00 total, with 400.00 collected.
const made = await post('/invoices', { partner_id: String(customer), issue_date: '2026-12-01', item_id: '', description: 'خدمة', qty: '10', price: '100', discount: '0', tax_code_id: String(tax.id) });
const invoiceId = Number(String(made.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
await post(`/documents/${invoiceId}/issue`, {});
await post(`/documents/${invoiceId}/pay`, { amount: '400.00', method: 'cash', paid_on: '2026-12-05', token: randomUUID() });

test('the parties list links each party to its own record', async () => {
  // The list opens on the customers tab, so each party is looked for on its own tab.
  const customers = await (await get('/partners')).text();
  assert.ok(customers.includes(`href="/partners/${customer}"`), 'the customer has no link to their record');
  const suppliers = await (await get('/partners?kind=supplier')).text();
  assert.ok(suppliers.includes(`href="/partners/${supplier}"`), 'the supplier has no link to their record');
});

test('the record opens with the statement the invoice and the payment make', async () => {
  const res = await get(`/partners/${customer}`);
  assert.equal(res.status, 200, 'the party record is not a page');
  const html = await res.text();
  assert.match(html, /شركة النور/);
  assert.match(html, /1,140\.00/, 'the total billed is not on the record');
  assert.match(html, /400\.00/, 'what was paid is not on the record');
  assert.match(html, /740\.00/, 'what is still open is not on the record');
  assert.ok(html.includes(`/invoices/${invoiceId}`), 'the invoice row does not link to the invoice');
  assert.match(html, /البيانات الضريبية/, 'the tax identity form is missing');
});

test('the invoice page links to the customer record, and it answers', async () => {
  const invoice = await (await get(`/invoices/${invoiceId}`)).text();
  assert.ok(invoice.includes(`/partners/${customer}`), 'the invoice does not link to its customer');
  const res = await get(`/partners/${customer}`);
  assert.equal(res.status, 200);
});

test('a tax number saved on the record is kept and shows on the page', async () => {
  const saved = await post(`/partners/${customer}/fix`, { rin: '100000002', governate: 'القاهرة', region_city: 'مدينة نصر', street: 'عباس العقاد', building_number: '7' });
  assert.equal(saved.status, 302);
  assert.match(flashOf(saved), /حفظنا بيانات العميل/);
  assert.ok(flashOf(saved).includes(`/partners/${customer}`), 'the form returned somewhere else instead of the party');
  const html = await (await get(`/partners/${customer}`)).text();
  assert.match(html, /100000002/);
  assert.match(html, /عباس العقاد/);
});

test('a tax number that is not nine digits is refused and the old one stays', async () => {
  const refused = await post(`/partners/${customer}/fix`, { rin: '123' });
  assert.match(flashOf(refused), /9 أرقام/);
  const html = await (await get(`/partners/${customer}`)).text();
  assert.match(html, /100000002/, 'a refused save wiped the stored number');
});

test('a supplier record reads the purchase side, not a page of zeros', async () => {
  const purchase = await post('/purchases', { partner_id: String(supplier), issue_date: '2026-12-02', item_id: '', description: 'ورق', qty: '5', price: '200', discount: '0', tax_code_id: String(tax.id) });
  const purchaseId = Number(String(purchase.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${purchaseId}/issue`, {});
  const html = await (await get(`/partners/${supplier}`)).text();
  assert.match(html, /مورد الورق/);
  assert.match(html, /1,140\.00/, 'the purchase invoice is not on the supplier record');
  assert.ok(!html.includes('بوابة العميل'), 'a supplier was offered a customer portal');
});

test('another company cannot open this party by its number', async () => {
  const other = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة تانية', email: 'owner@party2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(other.status, 302);
  const otherCookie = cookieOf(other);
  const res = await fetch(base + `/partners/${customer}`, { headers: { cookie: otherCookie } });
  assert.equal(res.status, 404, 'a party of another company was readable');
  const html = await res.text();
  assert.ok(!html.includes('شركة النور'), 'the other company was shown the party name');
});

test('the statement prints on its own page with the same figures', async () => {
  const res = await get(`/partners/${customer}/print`);
  assert.equal(res.status, 200, 'the printable statement is not served');
  const html = await res.text();
  assert.match(html, /<!doctype html>/i, 'the statement is not a page of its own');
  assert.ok(!html.includes('class="nav"'), 'the printed statement carries the app navigation');
  assert.match(html, /شركة النور/, 'the party is not named on the statement');
  assert.match(html, /1,140\.00/, 'the billed total is missing');
  assert.match(html, /740\.00/, 'the open balance is missing');
  assert.match(html, /كشف حساب/);
  // A statement is sent to the customer, so nothing from another company may appear on it.
  assert.ok(!html.includes('شركة تانية'), 'another company is on the statement');
});

test('the party record offers the printable statement', async () => {
  const html = await (await get(`/partners/${customer}`)).text();
  assert.ok(html.includes(`/partners/${customer}/print`), 'the record has no link to the printed statement');
});

test('a statement for a party that does not exist answers 404', async () => {
  const res = await get('/partners/999999/print');
  assert.equal(res.status, 404);
});
