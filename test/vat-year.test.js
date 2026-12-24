// The VAT year over HTTP. The point of the report is that a month in it is the same month the
// single-period screen draws, and that the year is the sum of its months - so both are asserted,
// not assumed.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-vat-year-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const { vatYear } = await import('../src/vat-year.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الضريبة', email: 'owner@vatyear.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@vatyear.example');
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin)
  VALUES (?, 'customer', 'شركة العميل', 'Customer Co', '100000001') RETURNING id`).get(companyId)).id;
const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin)
  VALUES (?, 'supplier', 'المورد', 'Supplier', '200000002') RETURNING id`).get(companyId)).id;

async function doc(route, partnerId, date, qty, price) {
  const res = await post(route, { partner_id: String(partnerId), issue_date: date, item_id: '', description: 'بند', qty: String(qty), price: String(price), discount: '0', tax_code_id: String(tax.id) });
  const id = Number(String(res.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${id}/issue`, {});
  return id;
}

// March: a sale of 1,000.00 + 140.00 VAT, and a purchase of 400.00 + 56.00 VAT.
await doc('/invoices', customer, '2026-03-10', '10', '100');
await doc('/purchases', supplier, '2026-03-12', '4', '100');
// July: a sale of 500.00 + 70.00 VAT. April has nothing, on purpose.
await doc('/invoices', customer, '2026-07-05', '5', '100');

test('the year is the sum of its months', async () => {
  const report = await vatYear(db, companyId, '2026');
  const sumOut = report.months.reduce((s, m) => s + m.outputTax, 0);
  const sumIn = report.months.reduce((s, m) => s + m.inputTax, 0);
  assert.equal(report.totals.outputTax, sumOut);
  assert.equal(report.totals.inputTax, sumIn);
  assert.equal(report.totals.net, sumOut - sumIn);
  assert.equal(report.totals.outputTax, 14000 + 7000);
  assert.equal(report.totals.inputTax, 5600);
  assert.equal(report.totals.net, 21000 - 5600);
});

test('each month equals what the single-period screen says for it', async () => {
  const report = await vatYear(db, companyId, '2026');
  for (const m of report.months) {
    const single = await L.vatReport(db, companyId, m.period);
    assert.equal(m.outputTax, Number(single.outputTax), `${m.period}: output tax differs from the monthly report`);
    assert.equal(m.inputTax, Number(single.inputTax), `${m.period}: input tax differs from the monthly report`);
    assert.equal(m.net, Number(single.net), `${m.period}: net differs from the monthly report`);
  }
});

test('a month with nothing in it is a zero row, not a gap', async () => {
  const report = await vatYear(db, companyId, '2026');
  assert.equal(report.months.length, 12);
  const april = report.months.find((m) => m.period === '2026-04');
  assert.ok(april, 'April is missing from the year');
  assert.equal(april.outputTax, 0);
  assert.equal(april.inputTax, 0);
  assert.equal(april.documents, 0);
});

test('the screen shows twelve months, the totals and the link to each month', async () => {
  const res = await get('/reports/vat-year?year=2026');
  assert.equal(res.status, 200, 'the VAT year is not a page');
  const html = await res.text();
  assert.match(html, /ضريبة القيمة المضافة للسنة/);
  assert.ok(html.includes('href="/reports/vat?period=2026-03"'), 'a month does not lead to its own report');
  assert.match(html, /210\.00/, 'the year output tax is missing');
  assert.match(html, /56\.00/, 'the input tax is missing');
});

test('the printed copy carries the same year total on its own page', async () => {
  const res = await get('/reports/vat-year/print?year=2026');
  assert.equal(res.status, 200, 'the printable year is not served');
  const html = await res.text();
  assert.match(html, /<!doctype html>/i);
  assert.ok(!html.includes('class="nav"'), 'the printed page carries the app navigation');
  assert.match(html, /شركة الضريبة/);
  assert.match(html, /210\.00/);
  assert.match(html, /154\.00/, 'the net for the year is not on the printed page');
});

test('the year exports with the same twelve rows', async () => {
  const res = await get('/reports/vat-year/export?kind=vat-year&format=csv&year=2026');
  assert.equal(res.status, 200, 'the VAT year export is not served');
  const text = await res.text();
  assert.match(text, /2026-03/);
  assert.match(text, /210\.00/);
});

test('another company sees none of these documents', async () => {
  const other = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة تانية', email: 'owner@vatyear2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(other.status, 302);
  const otherCookie = cookieOf(other);
  const html = await (await fetch(base + '/reports/vat-year?year=2026', { headers: { cookie: otherCookie } })).text();
  assert.ok(!html.includes('210.00'), 'another company was shown this company\'s VAT');
});
