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
process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const BK = await import('../src/banks.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read through the same grant the seed itself asks for.
const [A, B] = await allCompanyIds(db);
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

test('a difference has to be the movements the bank has not seen, and a note alone no longer signs it off', async () => {
  const accounts = await BK.listBankAccounts(db, A);
  const bank = accounts.find((a) => a.code === 'CIB-1');
  assert.ok(bank, 'the bank account is missing');
  // The deposit is on the statement, so it is ticked. The payment is a cheque the bank has not
  // seen yet: the books have spent the money and the statement still shows it.
  const deposit = (await BK.reconMovements(db, A, bank.id, period)).lines.find((l) => l.debit > 0);
  await BK.tickItem(db, A, { bank_account_id: bank.id, period, entry_id: deposit.entry_id, line_no: deposit.line_no, ticked: true }, 'test');
  await L.postEntry(db, A, {
    date: '2026-11-20', memo: 'شيك إيجار',
    lines: [
      { account_code: ACCOUNTS.admin, debit_cents: 50000 },
      { account_code: BANK_ACCOUNT, credit_cents: 50000 },
    ],
  }, 'test');
  const out = await BK.outstandingItems(db, A, bank.id, period);
  assert.equal(out.book, 450000);
  assert.equal(out.outTotal, 50000);
  assert.equal(out.expectedStatement, 500000, 'the bridge does not come back to the statement balance');

  // The books and the statement differ by the cheque, and the cheque is the reason: refused until
  // it is written down.
  await assert.rejects(
    () => BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 500000 }),
    /bank_difference_unexplained/,
  );
  // A sentence used to sign off any figure. It does not any more: 460000 is 400.00 the outstanding
  // movements do not explain, and the refusal says how much is left over.
  await assert.rejects(
    () => BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 460000, note: 'فرق بسيط' }),
    (err) => err.code === 'bank_bridge_off' && /400\.00/.test(err.en || err.message),
  );
  const signed = await BK.reconcile(db, A, {
    bank_account_id: bank.id, period, statement_cents: 500000, note: 'شيك 500.00 لسه ما اتحصّلش',
  });
  assert.equal(signed.book_cents, 450000);
  assert.equal(signed.difference_cents, 50000);
  assert.equal(signed.outstanding_out_cents, 50000);
  assert.equal(signed.note, 'شيك 500.00 لسه ما اتحصّلش');
  const rows = await BK.listReconciliations(db, A, bank.id);
  assert.equal(rows.length, 1, 'the reconciliation was not stored');
  assert.equal(Number(rows[0].difference_cents), 50000);
  assert.equal(rows[0].stale, false, 'a month that has not moved is flagged as changed');
});

test('a month that agrees needs no note, and signing the same month again updates it', async () => {
  const accounts = await BK.listBankAccounts(db, A);
  const bank = accounts.find((a) => a.code === 'CIB-1');
  // The cheque turns up on the statement, so it is ticked and nothing is outstanding any more.
  const cheque = (await BK.reconMovements(db, A, bank.id, period)).lines.find((l) => l.credit > 0);
  await BK.tickItem(db, A, { bank_account_id: bank.id, period, entry_id: cheque.entry_id, line_no: cheque.line_no, ticked: true }, 'test');
  const same = await BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 450000 });
  assert.equal(same.difference_cents, 0);
  assert.equal(same.note, null);
  const again = await BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 450000, note: 'مراجعة' });
  assert.equal(again.difference_cents, 0);
  const rows = await BK.listReconciliations(db, A, bank.id);
  assert.equal(rows.length, 1, 'a second sign-off of the same month created a second row');
});

test('a closed month cannot be reconciled, and another company sees none of it', async () => {
  const accounts = await BK.listBankAccounts(db, A);
  const bank = accounts.find((a) => a.code === 'CIB-1');
  await L.closePeriod(db, A, period, 'test', '2099-01-01');
  await assert.rejects(
    () => BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 450000 }),
    /period_closed|closed/i,
  );
  await L.reopenPeriod(db, A, period, 'test');
  await setTenant(db, B);
  assert.equal((await BK.listBankAccounts(db, B)).length, 0, 'a second company can see the first company\'s banks');
  assert.equal((await BK.listReconciliations(db, B, null)).length, 0);
});

test('the transfer list is cash and banks, and nothing else in the assets', async () => {
  const list = await BK.transferAccounts(db, A);
  const codes = list.map((a) => String(a.code));
  assert.ok(codes.length > 0, 'the transfer list is empty');
  const notCash = codes.filter((c) => !/^110[12]/.test(c));
  assert.deepEqual(notCash, [], `the transfer list carries accounts that are not money: ${notCash.join(', ')}`);
});

test('a transfer into an asset that is not cash is refused, even though it is postable', async () => {
  await assert.rejects(
    BK.recordTransfer(db, A, { from_account: BANK_ACCOUNT, to_account: '110309', amount_cents: 1000, date: monthEnd }, 'test'),
    (err) => /transfer_not_cash|transfer_not_asset/.test(String(err.code)),
  );
});

test('the reconciliation picker offers cash and banks, not accrued revenue', async () => {
  const port = mod.server.address().port;
  const html = await (await fetch(`http://127.0.0.1:${port}/banks`)).text();
  assert.ok(html.includes('110201'), 'the picker does not offer the bank');
  // 111001 (work executed, not invoiced) and 111101 (retentions) are postable assets with no
  // statement behind them: the picker used to offer them, so a bank statement could be reconciled
  // against money that is not money.
  for (const code of ['111001', '111101']) {
    assert.ok(!html.includes(code), `the reconciliation picker offers ${code}, which is not money`);
  }
});
