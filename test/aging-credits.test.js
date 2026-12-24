// A customer who overpaid, or who returned goods after paying, is owed money. The aging report used
// to drop that row entirely - it skipped anything with an open balance of zero or less - so the
// report's total was short by exactly the credit and nothing on the screen said why: measured on
// 22 Dec, 1,231,200 against a ledger of 1,185,600, a difference of 45,600 that appeared nowhere.
//
// The credit is now its own figure, and this holds the reconciliation that matters: what the report
// says is outstanding, less the credits it reports, is the receivable account in the ledger, to the
// piaster. The scenario is the one the auditor used: invoice 114,000, paid in full, then a credit
// note for 40% (45,600).
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-aging-credits-${process.pid}-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
// The seed stays on: on Postgres it is the only thing that makes a company, and on SQLite it runs
// whatever this says. The test reads a baseline and compares deltas, so the demo books are harmless -
// a reconciliation that only holds on an empty company would prove nothing about a real one.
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
const get = (p) => fetch(base + p, { redirect: 'manual' });

const { setTenant } = await import('../src/db.js');
const { agingReport } = await import('../src/aging.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

const companyId = Number((await allCompanyIds(db))[0]);
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل راجع', 'Returning customer') RETURNING id`).get(companyId)).id;

async function invoice(date, qty) {
  const res = await post('/invoices', { partner_id: String(customer), issue_date: date, item_id: '', description: 'بند', qty: String(qty), price: '100', discount: '0', tax_code_id: String(tax.id) });
  const landed = String(res.headers.get('location') || '');
  const found = landed.match(/\/invoices\/(\d+)/);
  if (!found) throw new Error(`invoice for ${date} did not land: HTTP ${res.status} to ${landed || '(no location)'}`);
  const id = Number(found[1]);
  await post(`/documents/${id}/issue`, {});
  return id;
}

// The auditor's scenario: 1,140.00 invoiced, 1,140.00 collected, then 40% returned by credit note.
// It is built inside the test, after a baseline is read, because the demo database on SQLite is
// seeded with its own books and a report that only reconciles on an empty company proves nothing.
const arBalance = async () => Number((await db.prepare(`SELECT COALESCE(SUM(l.debit_cents), 0) - COALESCE(SUM(l.credit_cents), 0) AS bal
  FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
  WHERE l.account_code = ? AND e.status = 'posted'`).get(ACCOUNTS.ar)).bal);

test('a credit balance is reported, and the report reconciles to the receivable account', async () => {
  const before = await agingReport(db, companyId, { asOf: '2026-12-31', side: 'receivable' });
  const arBefore = await arBalance();

  const inv = await invoice('2026-12-10', 10); // 1,000.00 + 14% = 1,140.00
  const paidRes = await post(`/documents/${inv}/pay`, { amount: '1140.00', method: 'cash', paid_on: '2026-12-12', token: randomUUID() });
  assert.ok([302, 303].includes(paidRes.status), `the payment did not land: ${paidRes.status}`);
  const credit = await post('/invoices/credit', { partner_id: String(customer), reference_document_id: String(inv), issue_date: '2026-12-15', item_id: '', description: 'بند', qty: '4', price: '100', discount: '0', tax_code_id: String(tax.id) });
  const creditId = Number(String(credit.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${creditId}/issue`, {});

  const after = await agingReport(db, companyId, { asOf: '2026-12-31', side: 'receivable' });
  const arAfter = await arBalance();

  const row = after.rows.find((r) => Number(r.partner_id) === Number(customer));
  assert.ok(row, 'the party holding a credit is not in the report at all');
  assert.equal(row.credit, 45600, `the party row does not carry the credit: ${row.credit}`);
  assert.equal(after.credits.receivable - before.credits.receivable, 45600,
    'the credit is not in the report total');
  // The reconciliation: what the report says is outstanding, less the credits it reports, moves by
  // exactly what the receivable account moved by. The old report skipped the credit, so the two
  // drifted apart by 45,600 and nothing on any screen showed it.
  assert.equal((after.totals.all - after.credits.receivable) - (before.totals.all - before.credits.receivable),
    arAfter - arBefore, `the report and the ledger disagree: report ${after.totals.all - after.credits.receivable}, ledger ${arAfter}`);
});

test('the screen shows the credit instead of hiding it', async () => {
  const res = await get('/reports/aging?as-of=31/12/2026&side=receivable');
  assert.equal(res.status, 200, 'the aging screen is not a page');
  const html = await res.text();
  assert.match(html, /456\.00|45,600|45600/, 'the credit figure is not on the screen');
  assert.match(html, /دائن|credit/i, 'the screen does not say the money is owed by us');
});
