// Bank accounts and the monthly reconciliation: the account must be a real asset account, the book
// balance comes from posted entries only, and a difference that nobody explained cannot be signed.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-banks-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const { setTenant } = await import('../src/db.js');
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const B = await import('../src/banks.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const company = (await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id;
// On Postgres the tenant is part of the connection's state, so a test that reads the tables
// directly has to say whose rows it means, exactly as a request does before it reads anything.
await setTenant(db, Number(company));

test('a bank account must point at a postable asset account in the chart', async () => {
  await assert.rejects(() => B.addBankAccount(db, company, { code: 'B0', name_ar: 'وهمي', account_code: '999999' }), /bank_account_missing/);
  await assert.rejects(() => B.addBankAccount(db, company, { code: 'B0', name_ar: 'وهمي', account_code: ACCOUNTS.vatOutput }), /bank_account_not_asset/);
  await assert.rejects(() => B.addBankAccount(db, company, { code: 'B0', name_ar: 'وهمي', account_code: '1103' }), /bank_account_not_postable/);
});

test('the book balance is what posted entries leave in the account, up to the end of the month', async () => {
  await B.addBankAccount(db, company, { code: 'B1', name_ar: 'بنك القاهرة', account_code: ACCOUNTS.banks }, 'owner');
  // The demo seed already has postings in the bank account, so everything here is measured against
  // the balance at the start of the month rather than against zero.
  const opening = await B.bookBalance(db, company, ACCOUNTS.banks, '2030-02-28');
  await L.postEntry(db, company, {
    date: '2030-03-05', memo: 'إيداع', source: 'manual',
    lines: [
      { account_code: ACCOUNTS.banks, debit_cents: 1_000_000 },
      { account_code: ACCOUNTS.capital, credit_cents: 1_000_000 },
    ],
  }, 'owner');
  await L.postEntry(db, company, {
    date: '2030-03-20', memo: 'سحب', source: 'manual',
    lines: [
      { account_code: ACCOUNTS.admin, debit_cents: 250_000 },
      { account_code: ACCOUNTS.banks, credit_cents: 250_000 },
    ],
  }, 'owner');
  const balance = await B.bookBalance(db, company, ACCOUNTS.banks, '2030-03-31');
  assert.equal(balance - opening, 750_000, '1,000,000 in, 250,000 out');
  const before = await B.bookBalance(db, company, ACCOUNTS.banks, '2030-03-10');
  assert.equal(before - opening, 1_000_000, 'the second entry has not happened yet at that date');
});

test('a month that agrees is signed off, and the row keeps both numbers', async () => {
  const acct = (await B.listBankAccounts(db, company)).find((a) => a.code === 'B1');
  const book = await B.bookBalance(db, company, ACCOUNTS.banks, '2030-03-31');
  const out = await B.reconcile(db, company, { bank_account_id: acct.id, period: '2030-03', statement_cents: book }, 'owner');
  assert.equal(out.book_cents, book);
  assert.equal(out.difference_cents, 0);
  const rows = await B.listReconciliations(db, company, acct.id);
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].difference_cents), 0);
  assert.equal(rows[0].done_by, 'owner');
});

test('a difference with no reason written down is refused, and nothing is stored', async () => {
  const acct = (await B.listBankAccounts(db, company)).find((a) => a.code === 'B1');
  await assert.rejects(
    () => B.reconcile(db, company, { bank_account_id: acct.id, period: '2030-04', statement_cents: 123_456 }, 'owner'),
    /bank_difference_unexplained/,
  );
  assert.equal((await B.listReconciliations(db, company, acct.id)).filter((r) => r.period === '2030-04').length, 0);
});

test('a difference that is explained is kept with the explanation and who signed it', async () => {
  const acct = (await B.listBankAccounts(db, company)).find((a) => a.code === 'B1');
  const book = await B.bookBalance(db, company, ACCOUNTS.banks, '2030-04-30');
  const out = await B.reconcile(db, company,
    { bank_account_id: acct.id, period: '2030-04', statement_cents: book - 50_000, note: 'شيك لم يُصرف بعد' }, 'accountant');
  assert.equal(out.difference_cents, -50_000, 'the bank is 500 short of the books');
  const row = (await B.listReconciliations(db, company, acct.id)).find((r) => r.period === '2030-04');
  assert.equal(row.note, 'شيك لم يُصرف بعد');
  assert.equal(row.done_by, 'accountant');
  const log = await db.prepare(`SELECT details FROM audit_log WHERE company_id = ? AND action = 'reconcile' ORDER BY id DESC LIMIT 1`).get(company);
  assert.match(log.details, /"difference_cents":-50000/);
});

test('a closed month cannot be reconciled', async () => {
  const acct = (await B.listBankAccounts(db, company)).find((a) => a.code === 'B1');
  await L.closePeriod(db, company, '2030-05', 'owner');
  await assert.rejects(
    () => B.reconcile(db, company, { bank_account_id: acct.id, period: '2030-05', statement_cents: 0 }, 'owner'),
    /period_closed/,
  );
});
