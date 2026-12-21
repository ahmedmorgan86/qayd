// Collecting against an invoice, over HTTP, the way a person does it.
//
// The engine could already record a payment - the till used it to collect a sale in full - but no
// route reached it, so an invoice issued on credit had no way to say the customer paid. Every
// statement, portal and aging figure stayed at the full total for ever. These tests open the
// invoice, collect part of it, refuse more than is owed, and check the entry that was posted.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-pay-http-${Date.now()}.db`);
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
const Perm = await import('../src/permissions.js');

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة التحصيل', email: 'owner@pay.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });
// The collect form always carries a token, so a test that posts a payment the way the form does gets
// one too. A test that wants the form-less request says token: '' and keeps it.
const pay = (id, fields) => post(`/documents/${id}/pay`, { token: randomUUID(), ...fields });

const companyId = (await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id;
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin)
  VALUES (?, 'customer', 'شركة العميل', 'Customer Co', '100000001') RETURNING id`).get(companyId)).id;

// An invoice of 10 units at 100.00 with 14% VAT: 1,000.00 net, 1,140.00 total.
async function invoice(qty = '10', price = '100') {
  const res = await post('/invoices', {
    partner_id: String(customer), issue_date: '2026-12-01',
    item_id: '', description: 'خدمة', qty, price, discount: '0', tax_code_id: String(tax.id),
  });
  const id = Number(String(res.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${id}/issue`, {});
  return id;
}
const paymentsOf = async (docId) => db.prepare('SELECT * FROM v_payments WHERE document_id = ? ORDER BY id').all(docId);

const first = await invoice();

test('an issued invoice offers to collect, and shows nothing paid yet', async () => {
  const html = await (await get(`/invoices/${first}`)).text();
  assert.match(html, /التحصيل/, 'the payment card is missing from the invoice');
  assert.ok(html.includes(`action="/documents/${first}/pay"`), 'the collect form does not post to the payment route');
  assert.match(html, /1,140\.00/, 'the total is not on the card');
  assert.ok(!html.includes('مدفوع بالكامل'), 'a fresh invoice cannot be paid in full');
});

test('collecting part of it posts the entry and shows the remainder', async () => {
  const res = await pay(first, { amount: '400.00', method: 'bank', paid_on: '2026-12-10', note: 'تحويل أول' });
  assert.equal(res.status, 302);
  assert.match(flashOf(res), /سُجّل تحصيل 400\.00/);
  const rows = await paymentsOf(first);
  assert.equal(rows.length, 1, 'the payment row was not written');
  assert.equal(Number(rows[0].amount_cents), 40000);
  assert.equal(rows[0].method, 'bank');
  // The money came into the bank and the receivable went down by the same amount: one entry, two
  // lines, balanced.
  const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ?').all(rows[0].journal_entry_id);
  const debit = lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const credit = lines.reduce((s, l) => s + Number(l.credit_cents), 0);
  assert.equal(debit, 40000);
  assert.equal(credit, 40000);
  assert.ok(lines.some((l) => l.account_code === '110201' && Number(l.debit_cents) === 40000), 'the bank was not debited');
  assert.ok(lines.some((l) => l.account_code === '110309' && Number(l.credit_cents) === 40000), 'receivables were not credited');

  const html = await (await get(`/invoices/${first}`)).text();
  assert.match(html, /400\.00/, 'the payment is not listed on the invoice');
  assert.match(html, /740\.00/, 'the remaining amount is not shown');
  assert.match(html, /تحويل أول/, 'the note was not kept');
});

test('more than is left is refused, and nothing is written', async () => {
  const before = (await paymentsOf(first)).length;
  const res = await pay(first, { amount: '740.01', method: 'cash', paid_on: '2026-12-11' });
  assert.equal(res.status, 302);
  assert.match(flashOf(res), /المتبقي 740\.00/, 'the refusal does not name what is left');
  assert.equal((res.headers.get('location') || '').split('?')[0], `/invoices/${first}`,
    'the refusal landed somewhere other than the invoice it was about');
  assert.equal((await paymentsOf(first)).length, before, 'a refused payment was still written');
});

test('a collection with no token is refused, and nothing is written', async () => {
  // The form always carries a token, so a request without one is a script or an old client. Letting
  // it through is a payment nothing protects from a repeat: the verifier posted amount and method
  // alone and the money was recorded.
  const before = (await paymentsOf(first)).length;
  const res = await post(`/documents/${first}/pay`, { amount: '100.00', method: 'cash', paid_on: '2026-12-11', token: '' });
  assert.equal(res.status, 400, `a payment with no token answered ${res.status}`);
  assert.equal((await paymentsOf(first)).length, before, 'a payment with no token was still written');
});

test('an amount that is not a number is refused under the field', async () => {
  const res = await pay(first, { amount: 'abc', method: 'cash' });
  assert.equal(res.status, 302);
  assert.match(flashOf(res), /مبلغًا صحيحًا/);
  assert.equal((await paymentsOf(first)).length, 1);
});

test('a credit note lowers what can be collected, so the invoice cannot be paid twice over', async () => {
  // Two units returned out of ten: 200.00 net and 28.00 VAT, so 228.00 off the invoice.
  const res = await post('/invoices/credit', {
    partner_id: String(customer), reference_document_id: String(first), issue_date: '2026-12-12',
    item_id: '', description: 'خدمة', qty: '2', price: '100', discount: '0', tax_code_id: String(tax.id),
  });
  const creditId = Number(String(res.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${creditId}/issue`, {});

  // 1,140.00 total - 400.00 paid - 228.00 credited = 512.00 left.
  const tooMuch = await pay(first, { amount: '740.00', method: 'cash' });
  assert.match(flashOf(tooMuch), /المتبقي 512\.00/, 'the credit note was not taken off the amount owed');

  const rest = await pay(first, { amount: '512.00', method: 'cash', paid_on: '2026-12-13' });
  assert.match(flashOf(rest), /سُجّل تحصيل 512\.00/);
  const html = await (await get(`/invoices/${first}`)).text();
  assert.match(html, /مدفوع بالكامل/, 'a settled invoice should say so');
  assert.ok(!html.includes(`action="/documents/${first}/pay"`), 'a settled invoice still offers to collect');
});

test('a settled invoice refuses one more pound at the engine', async () => {
  await assert.rejects(
    () => L.recordPayment(db, companyId, { document_id: first, amount_cents: 100, method: 'cash' }, 'test'),
    (err) => err.code === 'overpaid',
  );
});

test('read-only access cannot record a payment, and the route knows which area it is', () => {
  const viewer = Perm.defaultPerms('viewer');
  assert.equal(Perm.check(viewer, '/documents/1/pay', 'POST').allowed, false,
    'a viewer could post a payment');
  assert.equal(Perm.check(viewer, '/documents/1/issue', 'POST').allowed, false,
    'a viewer could issue a document');
  const accountant = Perm.defaultPerms('accountant');
  assert.equal(Perm.check(accountant, '/documents/1/pay', 'POST').allowed, true);
  assert.equal(Perm.areaFor('/documents/1/pay'), 'invoices');
});

test('another company cannot pay this invoice, even with its number', async () => {
  const other = await fetch(base + '/signup', form({
    name: 'سارة', company: 'شركة أخرى', email: 'owner@other.example', password: 'a-long-password', plan: 'growth',
  }));
  assert.equal(other.status, 302);
  const otherId = (await db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة أخرى'").get()).id;
  assert.notEqual(otherId, companyId);
  // The signup above ran as the other company and left its tenant on the connection, where row
  // level security hides this company's payments. Read them as the company that owns them.
  await setTenant(db, companyId);
  const before = (await paymentsOf(first)).length;
  assert.equal(before, 2, 'the two payments recorded above are not readable');
  await assert.rejects(
    () => L.recordPayment(db, otherId, { document_id: first, amount_cents: 100, method: 'cash' }, 'test'),
    (err) => err.code === 'missing',
    'the other company could pay a document it does not own',
  );
  await setTenant(db, companyId);
  assert.equal((await paymentsOf(first)).length, before, 'a refused cross-company payment left a row');
});
