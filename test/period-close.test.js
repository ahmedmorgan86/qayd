// Closing a period: the P&L accounts of that period are emptied into retained earnings by one
// posted entry, the period is marked closed so nothing lands in it later, and reopening is a
// reversing entry rather than a deletion.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-close-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const companies = await db.prepare('SELECT id FROM companies ORDER BY id').all();
const A = companies[0].id;
await setTenant(db, A);

const expense = (await db.prepare("SELECT code FROM v_accounts WHERE type = 'expense' AND postable = 1 ORDER BY code LIMIT 1").all())[0].code;
const cash = (await db.prepare("SELECT code FROM v_accounts WHERE type = 'asset' AND postable = 1 ORDER BY code LIMIT 1").all())[0].code;
const PERIOD = '2027-03';
// The seeded books already carry retained earnings from earlier years, so every assertion here is
// about what this close moves, not about an absolute balance.
let retained0 = 0;

const post = (lines, date = `${PERIOD}-10`, source = 'manual') => L.postEntry(db, A, {
  date, memo: 'قيد اختبار الإقفال', source, lines,
}, 'owner');

// A month with 10,000 of sales, 4,000 of expense and the cash both ways: a 6,000 profit.
async function seedMonth() {
  await post([
    { account_code: cash, debit_cents: 1000000, credit_cents: 0, description: 'تحصيل' },
    { account_code: ACCOUNTS.sales, debit_cents: 0, credit_cents: 1000000, description: 'مبيعات' },
  ]);
  await post([
    { account_code: expense, debit_cents: 400000, credit_cents: 0, description: 'مصروف' },
    { account_code: cash, debit_cents: 0, credit_cents: 400000, description: 'دفع' },
  ]);
}

// What retained earnings carries across the whole book, which is what a reopen has to restore.
const retainedBalance = async () => {
  const row = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
      WHERE e.company_id = ? AND e.status = 'posted' AND l.account_code = ?`).get(A, ACCOUNTS.retained);
  return Number(row.net);
};

const netOf = async (code) => {
  const row = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
      WHERE e.period = ? AND l.account_code = ?`).get(PERIOD, code);
  return Number(row.net);
};
const plNet = async () => {
  const row = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id JOIN v_accounts a ON a.code = l.account_code
      WHERE e.period = ? AND a.type IN ('revenue','expense')`).get(PERIOD);
  return Number(row.net);
};
const closingEntries = async () => await db.prepare(`SELECT id, entry_no, entry_date FROM journal_entries
    WHERE company_id = ? AND period = ? AND source = 'closing' ORDER BY id`).all(A, PERIOD);

test('closing empties the period into retained earnings with one entry dated its last day', async () => {
  await seedMonth();
  retained0 = await retainedBalance();
  const before = await plNet();
  assert.equal(before, -600000, '4,000 expense against 10,000 revenue is a 6,000 profit');

  const result = await L.closePeriod(db, A, PERIOD, 'owner');
  assert.ok(result.entry, 'a closing entry was posted');
  const closingRow = await db.prepare('SELECT entry_date, source, status FROM journal_entries WHERE id = ?').get(result.entry.id);
  assert.equal(closingRow.entry_date, `${PERIOD}-31`, 'dated the last day of the period it closes');
  assert.equal(closingRow.source, 'closing');
  assert.equal(closingRow.status, 'posted');

  assert.equal(await plNet(), 0, 'every revenue and expense account is empty in the period');
  assert.equal(await retainedBalance(), retained0 - 600000, 'the 6,000 profit lands in retained earnings as a credit');

  const closed = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(A, PERIOD);
  assert.equal(closed.status, 'closed');
});

test('after the close the trial balance still balances', async () => {
  const row = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents), 0) AS d, COALESCE(SUM(l.credit_cents), 0) AS c
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
      WHERE e.company_id = ? AND e.status = 'posted'`).get(A);
  assert.equal(Number(row.d), Number(row.c), 'debits equal credits across the whole book');
});

test('nothing can be posted into a closed period', async () => {
  await assert.rejects(() => post([
    { account_code: expense, debit_cents: 1000, credit_cents: 0, description: 'متأخر' },
    { account_code: cash, debit_cents: 0, credit_cents: 1000, description: 'متأخر' },
  ]), (err) => err.code === 'period_closed', 'the ledger refuses the entry');
  assert.equal(await plNet(), 0, 'and nothing landed');
});

test('closing the same period twice is refused and posts nothing', async () => {
  const countBefore = (await closingEntries()).length;
  await assert.rejects(() => L.closePeriod(db, A, PERIOD, 'owner'), (err) => err.code === 'already_closed');
  assert.equal((await closingEntries()).length, countBefore, 'no second closing entry');
});

test('reopening reverses the close instead of deleting it', async () => {
  const closing = (await closingEntries())[0];
  const result = await L.reopenPeriod(db, A, PERIOD, 'owner');
  assert.ok(result && result.reversal, 'a reversing entry was posted');
  // The reversal cannot be dated inside the closed period, so it lands on the first day of the
  // next one; what has to come back is the book's retained earnings, not this period's P&L.
  const reversalRow = await db.prepare('SELECT entry_date, period FROM journal_entries WHERE id = ?').get(result.reversal.id);
  assert.ok(reversalRow.entry_date > `${PERIOD}-31`, `the reversal is dated after the period: ${reversalRow.entry_date}`);
  assert.equal(await retainedBalance(), retained0, 'retained earnings is back to where it was before the close');
  const mirrored = await db.prepare(`SELECT (SELECT COALESCE(SUM(debit_cents),0) FROM v_journal_lines WHERE entry_id = ?) AS d,
      (SELECT COALESCE(SUM(credit_cents),0) FROM v_journal_lines WHERE entry_id = ?) AS c`).get(result.reversal.id, closing.id);
  assert.equal(Number(mirrored.d), Number(mirrored.c), 'the reversal is the close with the sides swapped');
  const still = await db.prepare('SELECT id FROM journal_entries WHERE id = ?').get(closing.id);
  assert.ok(still, 'the closing entry is still in the journal');
  const reversal = await db.prepare("SELECT reversal_of FROM journal_entries WHERE source = 'reopen' AND reversal_of = ?").get(closing.id);
  assert.ok(reversal, 'and it is tied to the entry it reverses');
  const reopened = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(A, PERIOD);
  assert.equal(reopened.status, 'open');
});

test('reopening twice says so instead of reversing twice', async () => {
  await assert.rejects(() => L.reopenPeriod(db, A, PERIOD, 'owner'), (err) => err.code === 'already_reopened');
});

test('closing again after a reopen posts nothing, and the profit is counted once', async () => {
  // The reversal lives in the next period (an entry cannot be posted into a closed one), so this
  // period's revenue and expense accounts are already empty when it is closed again. A second
  // closing entry here would move the same profit to retained earnings twice.
  const retainedBefore = await retainedBalance();
  const before = (await closingEntries()).length;
  const again = await L.closePeriod(db, A, PERIOD, 'owner');
  assert.equal(again.entry, null, 'nothing left to empty');
  assert.equal((await closingEntries()).length, before, 'no second closing entry in the journal');
  assert.equal(await plNet(), 0);
  assert.equal(await retainedBalance(), retainedBefore, 'and retained earnings did not move twice');

  // Closing the next period, where the reversal landed, is what carries the profit to retained
  // earnings once - the whole point of posting the reversal instead of deleting the close.
  const nextPeriod = '2027-04';
  await L.closePeriod(db, A, nextPeriod, 'owner');
  assert.equal(await retainedBalance(), retainedBefore - 600000, 'the profit reaches retained earnings exactly once');
  const book = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents), 0) AS d, COALESCE(SUM(l.credit_cents), 0) AS c
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
      WHERE e.company_id = ? AND e.status = 'posted'`).get(A);
  assert.equal(Number(book.d), Number(book.c), 'and the book still balances');
});

test('a period with a draft document is refused before anything is closed', async () => {
  const period = '2027-06';
  let partner = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  if (!partner) {
    const created = await L.createPartner(db, A, { kind: 'customer', name_ar: 'عميل اختبار الإقفال' }, 'owner');
    partner = { id: Number(created && created.id ? created.id : created) };
  }
  const tax = await db.prepare("SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1").get(A);
  await L.createDocument(db, A, {
    doc_type: 'invoice', partner_id: partner.id, issue_datetime: `${period}-05T10:00:00`,
    lines: [{ description: 'مسودة', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: tax.id }],
  }, 'owner');
  await assert.rejects(() => L.closePeriod(db, A, period, 'owner'), (err) => err.code === 'drafts_open');
  const row = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(A, period);
  assert.ok(!row, 'the period was not marked closed');
});

test('a period with nothing earned or spent closes without an entry, and reopens as a row', async () => {
  const period = '2027-05';
  const result = await L.closePeriod(db, A, period, 'owner');
  assert.equal(result.entry, null, 'no entry to post');
  const closed = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(A, period);
  assert.equal(closed.status, 'closed');
  const reopened = await L.reopenPeriod(db, A, period, 'owner');
  assert.equal(reopened && reopened.reversal, null, 'nothing to reverse');
  const open = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(A, period);
  assert.equal(open.status, 'open');
});
