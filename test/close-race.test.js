// Two writers, one period. A close reads "is this period closed" and then posts the closing entry
// in a later transaction, so two closes at once both pass the check and both move the period's
// profit to retained earnings: the P&L ends empty twice over and the retained balance is doubled.
// The company row is the lock that serialises them.
//
// QAYD_SINGLE_CLIENT is not set: one connection serialises the writers and the race cannot happen.
// QAYD_SINGLE_CLIENT is not set: one connection serialises the writers and the race cannot
// happen. The suite sets it for every other file, so this one clears it.
delete process.env.QAYD_SINGLE_CLIENT;
import test from 'node:test';
import assert from 'node:assert/strict';

const db = await (async () => {
  const { openDb } = await import('../src/db.js');
  return await openDb(process.env.DATABASE_URL);
})();
const { withConnection, setTenant } = await import('../src/db.js');
const { seedIfEmpty } = await import('../src/seed.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');

test('two requests closing one period post one closing entry', { timeout: 120000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the race needs two writers on Postgres'); return; }
  const company = await withConnection(db, async () => {
    await seedIfEmpty(db);
    const id = Number((await db.prepare("SELECT id FROM companies WHERE rin = '100200300'").get()).id);
    await setTenant(db, id);
    await L.postEntry(db, id, {
      date: '2026-11-15', memo: 'مصروف إداري', source: 'manual',
      lines: [
        { account_code: '530601', debit_cents: 500_000, description: 'مصروف' },
        { account_code: ACCOUNTS.cash, credit_cents: 500_000, description: 'دفع' },
      ],
    }, 0);
    const before = Number((await db.prepare(`SELECT COALESCE(SUM(debit_cents - credit_cents), 0) AS n FROM journal_lines
                                                WHERE company_id = ? AND account_code = ?`).get(id, ACCOUNTS.retained)).n);
    return { id, before };
  });

  const answers = await Promise.allSettled([
    withConnection(db, () => L.closePeriod(db, company.id, '2026-11', 0, '2099-01-01')),
    withConnection(db, () => L.closePeriod(db, company.id, '2026-11', 0, '2099-01-01')),
  ]);

  const books = await withConnection(db, async () => {
    await setTenant(db, company.id);
    const closings = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE company_id = ? AND period = '2026-11' AND source = 'closing'").get(company.id)).n);
    const retained = Number((await db.prepare(`SELECT COALESCE(SUM(debit_cents - credit_cents), 0) AS n FROM journal_lines
                                                 WHERE company_id = ? AND account_code = ?`).get(company.id, ACCOUNTS.retained)).n);
    const periods = Number((await db.prepare("SELECT count(*) AS n FROM periods WHERE company_id = ? AND period = '2026-11' AND status = 'closed'").get(company.id)).n);
    return { closings, retained, periods };
  });
  const why = answers.map((a) => (a.status === 'fulfilled' ? 'ok' : String(a.reason && a.reason.message))).join(' | ');
  assert.equal(books.closings, 1, `one closing entry for the period (got ${books.closings}, answers ${why})`);
  assert.equal(books.retained - company.before, 500_000, `retained earnings took the loss once (moved ${books.retained - company.before}, answers ${why})`);
  assert.equal(books.periods, 1, 'the period is closed once');
});
