// Banks and the monthly reconciliation: a bank account is a name for one asset account, the book
// balance is read from posted entries, and a difference nobody has explained is refused. The last
// point is the reason the screen exists, so it is tested from both sides.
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

const BK = await import('../src/banks.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const companies = await db.prepare('SELECT id FROM companies ORDER BY id').all();
const A = Number(companies[0].id);
const B = Number(companies[1].id);
await setTenant(db, A);

const BANK_ACCOUNT = '110201';
const period = '2026-11';
const monthEnd = '2026-11-30';

async function clear() {
  await setTenant(db, A);
  for (const t of ['bank_reconciliations', 'bank_accounts']) {
    await db.prepare(`DELETE FROM ${t} WHERE company_id = ?`).run(A);
  }
}

test('a bank account has to point at a real, postable asset account', async () => {
  await clear();
  await assert.rejects(() => BK.addBankAccount(db, A, { code: 'X', name_ar: 'بنك', account_code: '999999' }), /bank_account_missing/);
  await assert.rejects(() => BK.addBankAccount(db, A, { code: 'X', name_ar: 'بنك', account_code: ACCOUNTS.sales }), /bank_account_not_asset/);
  // 1102 is a header: it exists and it is an asset, but nothing can be posted to it.
  await assert.rejects(() => BK.addBankAccount(db, A, { code: 'X', name_ar: 'بنك', account_code: '1102' }), /bank_account_not_postable/);
  const made = await BK.addBankAccount(db, A, { code: 'CIB-1', name_ar: 'البنك التجاري', account_code: BANK_ACCOUNT });
  assert.ok(made.id > 0);
  await assert.rejects(() => BK.addBankAccount(db, A, { code: 'CIB-1', name_ar: 'تاني', account_code: BANK_ACCOUNT }), /bank_code_taken/);
});

test('the book balance comes from posted entries up to the month end, not from anything on screen', async () => {
  await setTenant(db, A);
  const entry = await L.postEntry(db, A, {
    date: '2026-11-10',
    memo: 'إيداع بنكي',
    lines: [
      { account_code: BANK_ACCOUNT, debit_cents: 500000, description: 'إيداع' },
      { account_code: ACCOUNTS.sales, credit_cents: 500000, description: 'إيداع' },
    ],
  }, 'test');
  assert.ok(entry.id > 0);
  const atMonthEnd = await BK.bookBalance(db, A, BANK_ACCOUNT, monthEnd);
  assert.equal(atMonthEnd, 500000, 'the book balance does not match the posted entry');
  // A day before the entry is dated, the balance is still nothing.
  assert.equal(await BK.bookBalance(db, A, BANK_ACCOUNT, '2026-11-09'), 0);
});

test('a difference with no written reason is refused, and the same figure with a reason is kept', async () => {
  const accounts = await BK.listBankAccounts(db, A);
  const bank = accounts.find((a) => a.code === 'CIB-1');
  assert.ok(bank, 'the bank account is missing');
  await assert.rejects(
    () => BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 495000 }),
    /bank_difference_unexplained/,
  );
  const signed = await BK.reconcile(db, A, {
    bank_account_id: bank.id, period, statement_cents: 495000, note: 'شيك تحت التحصيل 500.00',
  });
  assert.equal(signed.book_cents, 500000);
  assert.equal(signed.difference_cents, -5000);
  assert.equal(signed.note, 'شيك تحت التحصيل 500.00');
  const rows = await BK.listReconciliations(db, A, bank.id);
  assert.equal(rows.length, 1, 'the reconciliation was not stored');
  assert.equal(Number(rows[0].difference_cents), -5000);
});

test('a month that agrees needs no note, and signing the same month again updates it', async () => {
  const accounts = await BK.listBankAccounts(db, A);
  const bank = accounts.find((a) => a.code === 'CIB-1');
  const same = await BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 500000 });
  assert.equal(same.difference_cents, 0);
  assert.equal(same.note, null);
  const again = await BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 500000, note: 'مراجعة' });
  assert.equal(again.difference_cents, 0);
  const rows = await BK.listReconciliations(db, A, bank.id);
  assert.equal(rows.length, 1, 'a second sign-off of the same month created a second row');
});

test('a closed month cannot be reconciled, and another company sees none of it', async () => {
  const accounts = await BK.listBankAccounts(db, A);
  const bank = accounts.find((a) => a.code === 'CIB-1');
  await L.closePeriod(db, A, period, 'test');
  await assert.rejects(
    () => BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 500000 }),
    /period_closed|closed/i,
  );
  await L.reopenPeriod(db, A, period, 'test');
  await setTenant(db, B);
  assert.equal((await BK.listBankAccounts(db, B)).length, 0, 'a second company can see the first company\'s banks');
  assert.equal((await BK.listReconciliations(db, B, null)).length, 0);
});
