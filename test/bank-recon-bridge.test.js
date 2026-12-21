// The reconciliation's arithmetic. A signed-off month used to need only a sentence for any
// difference, which made the note a place to write "bank charges" and move on. The bridge is now the
// proof: what the books hold, minus what the bank has not seen yet, plus what the statement still
// shows, is the statement balance. Anything left over refuses the sign-off and names the amount.
// Both directions of the sign are tested, because getting it backwards would refuse every correct
// reconciliation and accept none of the wrong ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-bank-bridge-${Date.now()}.db`);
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

const A = Number((await db.prepare('SELECT id FROM companies ORDER BY id').all())[0].id);
const BANK_ACCOUNT = '110201';
const period = '2026-05';

await setTenant(db, A);
for (const t of ['bank_reconciliations', 'bank_accounts']) {
  await db.prepare(`DELETE FROM ${t} WHERE company_id = ?`).run(A);
}
const made = await BK.addBankAccount(db, A, { code: 'BR-1', name_ar: 'بنك القاهرة', account_code: BANK_ACCOUNT });
const bank = (await db.prepare('SELECT * FROM v_bank_accounts WHERE id = ?').get(made.id));

// A deposit the bank has not credited yet: the books have the money and the statement does not.
await L.postEntry(db, A, {
  date: '2026-05-10', memo: 'إيداع شيك عميل',
  lines: [
    { account_code: BANK_ACCOUNT, debit_cents: 100000 },
    { account_code: ACCOUNTS.ar, credit_cents: 100000 },
  ],
}, 'test');
// A cheque written and not presented: the books have spent it and the statement still shows it.
await L.postEntry(db, A, {
  date: '2026-05-20', memo: 'شيك مورد',
  lines: [
    { account_code: ACCOUNTS.admin, debit_cents: 30000 },
    { account_code: BANK_ACCOUNT, credit_cents: 30000 },
  ],
}, 'test');

test('the bridge is the book balance minus what is in transit plus what has not cleared', async () => {
  const o = await BK.outstandingItems(db, A, bank.id, period);
  assert.equal(o.book, 70000, 'the book balance is not both movements');
  assert.equal(o.inTotal, 100000);
  assert.equal(o.outTotal, 30000);
  assert.equal(o.count, 2);
  // 700 + 300 of cheques the statement still shows - 1000 the bank has not credited = 0.
  assert.equal(o.expectedStatement, 0, 'the bridge points at the wrong statement balance');
});

test('a statement that matches the bridge signs off, and the difference is the outstanding items', async () => {
  const signed = await BK.reconcile(db, A, {
    bank_account_id: bank.id, period, statement_cents: 0, note: 'إيداع لسه ما اتحصّلش 1000 وشيك 300',
  });
  assert.equal(signed.book_cents, 70000);
  assert.equal(signed.statement_cents, 0);
  assert.equal(signed.difference_cents, -70000);
  assert.equal(signed.outstanding_in_cents, 100000);
  assert.equal(signed.outstanding_out_cents, 30000);
});

test('a figure the outstanding items do not explain is refused, and the leftover is named', async () => {
  // 50.00 more than the bridge accounts for: a bank charge the books have not got, or a movement
  // nobody ticked. Either way it is not signed off with a sentence.
  await assert.rejects(
    () => BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: -5000, note: 'مصاريف بنك' }),
    (err) => {
      assert.equal(err.code, 'bank_bridge_off');
      assert.match(err.en, /Left over -50\.00/);
      assert.match(err.ar, /الباقي -50\.00/);
      return true;
    },
  );
});

test('ticking a movement moves it out of the bridge', async () => {
  const line = (await BK.reconMovements(db, A, bank.id, period)).lines.find((l) => l.debit > 0);
  await BK.tickItem(db, A, { bank_account_id: bank.id, period, entry_id: line.entry_id, line_no: line.line_no, ticked: true }, 'test');
  const o = await BK.outstandingItems(db, A, bank.id, period);
  assert.equal(o.inTotal, 0, 'a ticked deposit is still counted as in transit');
  assert.equal(o.expectedStatement, 100000);
  await assert.rejects(
    () => BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 0, note: 'زي ما هو' }),
    (err) => err.code === 'bank_bridge_off',
  );
  const signed = await BK.reconcile(db, A, { bank_account_id: bank.id, period, statement_cents: 100000, note: 'الشيك لسه' });
  assert.equal(signed.difference_cents, 30000);
});

test('a tick dated after the month end does not clear the movement for that month', async () => {
  // The cheque is found on the June statement. At the end of May it was still outstanding, so May's
  // bridge must still count it; June's must not.
  const cheque = (await BK.reconMovements(db, A, bank.id, period)).lines.find((l) => l.credit > 0);
  await BK.tickItem(db, A, { bank_account_id: bank.id, period: '2026-06', entry_id: cheque.entry_id, line_no: cheque.line_no, ticked: true }, 'test');
  assert.equal((await BK.outstandingItems(db, A, bank.id, period)).outTotal, 30000,
    'a later month\'s tick erased the movement from an earlier month-end');
  assert.equal((await BK.outstandingItems(db, A, bank.id, '2026-06')).outTotal, 0,
    'the movement is still outstanding in the month it was ticked in');
});

test('a posting dated back into a signed-off month marks the reconciliation as moved', async () => {
  const before = (await BK.listReconciliations(db, A, bank.id))[0];
  assert.equal(before.stale, false);
  assert.equal(Number(before.book_now_cents), 70000);
  await L.postEntry(db, A, {
    date: '2026-05-15', memo: 'مصاريف بنك اتسجلت متأخر',
    lines: [
      { account_code: ACCOUNTS.admin, debit_cents: 20000 },
      { account_code: BANK_ACCOUNT, credit_cents: 20000 },
    ],
  }, 'test');
  const after = (await BK.listReconciliations(db, A, bank.id))[0];
  assert.equal(after.stale, true, 'the reconciliation did not notice the books moving under it');
  assert.equal(Number(after.book_cents), 70000, 'the signed-off figure was rewritten');
  assert.equal(Number(after.book_now_cents), 50000, 'the current book balance is not the ledger');
});
