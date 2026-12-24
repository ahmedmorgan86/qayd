// Money back to a customer, against the invoice it came from.
//
// A customer who pays and then returns goods is owed money, and there was no way to give it back
// inside the product: a payment's amount must be above zero, and a collection may not exceed what is
// left. The credit balance sat on the books with only a manual entry as a way out.
//
// The four cases the auditor asked for: a partial refund, one larger than the credit (refused), the
// rest of the credit, and a refund when nothing is owed (refused). The ledger is read after each one:
// what the customer owes is the total less what was paid plus what was refunded, less credit notes.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-refund-${process.pid}-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = `http://127.0.0.1:${mod.server.address().port}`;
const post = (p, fields) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});

const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

const company = Number((await allCompanyIds(db))[0]);
await setTenant(db, company);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(company);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل مسترد', 'Refund customer') RETURNING id`).get(company)).id;

const arBalance = async () => Number((await db.prepare(`SELECT COALESCE(SUM(l.debit_cents), 0) - COALESCE(SUM(l.credit_cents), 0) AS bal
  FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
  WHERE l.account_code = ? AND e.status = 'posted'`).get(ACCOUNTS.ar)).bal);

async function invoice(qty) {
  const res = await post('/invoices', { partner_id: String(customer), issue_date: '2026-12-10', item_id: '', description: 'بند', qty: String(qty), price: '100', discount: '0', tax_code_id: String(tax.id) });
  const found = String(res.headers.get('location') || '').match(/\/invoices\/(\d+)/);
  if (!found) throw new Error(`invoice did not land: ${res.status}`);
  const id = Number(found[1]);
  await post(`/documents/${id}/issue`, {});
  return id;
}

test('a refund pays back part of the credit, refuses more than it, and empties it', { timeout: 30000 }, async () => {
  const arBefore = await arBalance();
  const inv = await invoice(10); // 1,140.00
  await post(`/documents/${inv}/pay`, { amount: '1140.00', method: 'cash', paid_on: '2026-12-12', token: randomUUID() });
  const credit = await post('/invoices/credit', { partner_id: String(customer), reference_document_id: String(inv), issue_date: '2026-12-15', item_id: '', description: 'بند', qty: '4', price: '100', discount: '0', tax_code_id: String(tax.id) });
  const creditId = Number(String(credit.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${creditId}/issue`, {});
  // 1,140.00 collected, 456.00 credited back: the customer holds 456.00.

  // 1. A partial refund of 200.00.
  const part = await L.refundPayment(db, company, { document_id: inv, amount_cents: 20000, method: 'cash', paid_on: '2026-12-18' }, 'owner');
  assert.equal(part.amount_cents, 20000);
  assert.equal(part.credit_left, 25600, 'the credit left is not the credit less the refund');

  // 2. More than what is left is refused, and nothing is written.
  await assert.rejects(
    () => L.refundPayment(db, company, { document_id: inv, amount_cents: 30000, method: 'cash', paid_on: '2026-12-19' }, 'owner'),
    (error) => {
      assert.equal(error.code, 'refund_exceeds', `the refusal is not the credit one: ${error.code}`);
      assert.equal(error.status, 422);
      return true;
    },
  );
  await setTenant(db, company);
  const rows = await db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM v_refunds WHERE document_id = ?').get(inv);
  assert.equal(Number(rows.n), 20000, 'the refused refund was written anyway');

  // 3. The rest of the credit.
  const rest = await L.refundPayment(db, company, { document_id: inv, amount_cents: 25600, method: 'bank', paid_on: '2026-12-20' }, 'owner');
  assert.equal(rest.credit_left, 0, 'the credit is not empty after refunding all of it');

  // 4. With nothing owed back, a refund is refused.
  await assert.rejects(
    () => L.refundPayment(db, company, { document_id: inv, amount_cents: 100, method: 'cash' }, 'owner'),
    (error) => {
      assert.equal(error.code, 'nothing_to_refund', `the refusal is not the empty-credit one: ${error.code}`);
      return true;
    },
  );

  // The ledger: the invoice is settled, the credit notes and the refunds cancel out, and the
  // receivable is back where it started.
  const arAfter = await arBalance();
  assert.equal(arAfter, arBefore, `the receivable did not come back: ${arAfter} against ${arBefore}`);
});

test('the refund form on the invoice page posts to the route', { timeout: 30000 }, async () => {
  const inv = await invoice(10);
  await post(`/documents/${inv}/pay`, { amount: '1140.00', method: 'cash', paid_on: '2026-12-12', token: randomUUID() });
  const credit = await post('/invoices/credit', { partner_id: String(customer), reference_document_id: String(inv), issue_date: '2026-12-15', item_id: '', description: 'بند', qty: '1', price: '100', discount: '0', tax_code_id: String(tax.id) });
  const creditId = Number(String(credit.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${creditId}/issue`, {});
  const res = await post(`/documents/${inv}/refund`, { amount: '114.00', method: 'cash', paid_on: '2026-12-18' });
  assert.ok([302, 303].includes(res.status), `the refund route answered ${res.status}`);
  await setTenant(db, company);
  const row = await db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM v_refunds WHERE document_id = ?').get(inv);
  assert.equal(Number(row.n), 11400, 'the route did not record the refund');
});

test('the invoice page lists the refund and offers the form only while a credit is left', { timeout: 30000 }, async () => {
  const inv = await invoice(10);
  await post(`/documents/${inv}/pay`, { amount: '1140.00', method: 'cash', paid_on: '2026-12-12', token: randomUUID() });
  const credit = await post('/invoices/credit', { partner_id: String(customer), reference_document_id: String(inv), issue_date: '2026-12-15', item_id: '', description: 'بند', qty: '2', price: '100', discount: '0', tax_code_id: String(tax.id) });
  const creditId = Number(String(credit.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${creditId}/issue`, {});
  // 228.00 is owed back: the form is offered, and the page says so.
  const before = await (await fetch(`${base}/invoices/${inv}`, { redirect: 'manual' })).text();
  assert.match(before, /documents\/\d+\/refund/, 'the refund form is not on the page while a credit is owed');
  await post(`/documents/${inv}/refund`, { amount: '228.00', method: 'cash', paid_on: '2026-12-18' });
  const after = await (await fetch(`${base}/invoices/${inv}`, { redirect: 'manual' })).text();
  assert.match(after, /المبالغ المردودة|Refunded/, 'the page does not list the refund it recorded');
  assert.doesNotMatch(after, /documents\/\d+\/refund/, 'the refund form is still offered with no credit left');
});
