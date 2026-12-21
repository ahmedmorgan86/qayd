// Paying a supplier. The sales side could collect; the purchase side could not, because the engine
// refused anything that was not a sales invoice. A purchase invoice could be received and never
// paid, so the payables and the cash flow were missing every supplier payment.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-supplier-pay-${Date.now()}.db`);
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
const { agingReport } = await import('../src/aging.js');
const { cashFlow } = await import('../src/cashflow.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الموردين', email: 'owner@sup.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = (await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id;
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin)
  VALUES (?, 'supplier', 'مورد الورق', 'Paper Supplier', '200000002') RETURNING id`).get(companyId)).id;

// A purchase invoice of 1,000.00 net and 1,140.00 total.
const made = await post('/purchases', { partner_id: String(supplier), issue_date: '2026-12-01', item_id: '', description: 'ورق', qty: '10', price: '100', discount: '0', tax_code_id: String(tax.id) });
const purchaseId = Number(String(made.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
assert.ok(purchaseId, 'the purchase invoice was not created');
await post(`/documents/${purchaseId}/issue`, {});

test('the purchase document offers to pay the supplier', async () => {
  const html = await (await get(`/invoices/${purchaseId}`)).text();
  assert.match(html, /السداد للمورد/, 'the purchase page has no payment card');
  assert.ok(html.includes(`action="/documents/${purchaseId}/pay"`), 'the payment form does not post to the payment route');
});

test('paying a supplier takes the payable down and puts money out, balanced', async () => {
  const res = await post(`/documents/${purchaseId}/pay`, { amount: '500.00', method: 'bank', paid_on: '2026-12-10', note: 'تحويل للمورد', token: randomUUID() });
  assert.equal(res.status, 302);
  assert.match(flashOf(res), /سُجّل تحصيل 500\.00/);
  const pay = await db.prepare('SELECT * FROM v_payments WHERE document_id = ?').get(purchaseId);
  assert.ok(pay, 'no payment row was written');
  const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ?').all(pay.journal_entry_id);
  const debit = lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const credit = lines.reduce((s, l) => s + Number(l.credit_cents), 0);
  assert.equal(debit, credit, 'the supplier payment did not post a balanced entry');
  assert.equal(debit, 50000);
  assert.ok(lines.some((l) => l.account_code === ACCOUNTS.payable && Number(l.debit_cents) === 50000), 'the payable was not debited');
  assert.ok(lines.some((l) => l.account_code === ACCOUNTS.banks && Number(l.credit_cents) === 50000), 'the bank was not credited');
});

test('the payables aging drops by what was paid', async () => {
  const report = await agingReport(db, companyId, { asOf: '2026-12-31', side: 'payable' });
  const row = report.rows.find((r) => r.side === 'payable');
  assert.ok(row, 'the supplier is not in the payables report');
  assert.equal(row.total, 114000 - 50000, 'the supplier payment did not reduce the payable');
});

test('the cash flow shows it as operating money out', async () => {
  const report = await cashFlow(db, companyId, { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(report.totals.operating, -50000, 'the supplier payment is not an operating outflow');
  assert.ok(report.sections.operating.some((r) => r.code === ACCOUNTS.payable), 'the payable is not named in the operating section');
  assert.equal(report.check.agrees, true, 'the cash flow no longer agrees with the trial balance');
});

test('more than is left is refused, and nothing is written', async () => {
  const before = (await db.prepare('SELECT COUNT(*) AS n FROM v_payments WHERE document_id = ?').get(purchaseId)).n;
  const res = await post(`/documents/${purchaseId}/pay`, { amount: '640.01', method: 'cash', token: randomUUID() });
  assert.match(flashOf(res), /المتبقي 640\.00/);
  const after = (await db.prepare('SELECT COUNT(*) AS n FROM v_payments WHERE document_id = ?').get(purchaseId)).n;
  assert.equal(after, before, 'a refused supplier payment was still written');
});

test('another company cannot pay this supplier invoice', async () => {
  const other = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة تانية', email: 'owner@sup2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(other.status, 302);
  const otherId = (await db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة تانية'").get()).id;
  await assert.rejects(
    () => L.recordPayment(db, otherId, { document_id: purchaseId, amount_cents: 100, method: 'cash' }, 'test'),
    (err) => err.code === 'missing',
  );
});
