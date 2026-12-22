// An archived company is read-only, and that has to hold at the engine, not only at the door.
//
// The route refuses every non-GET on an archived company, which is a real fence for anyone using
// the screens. But a background job - a rent accrual, a recurring entry, an automatic payroll - calls
// the engine directly and never passes that door. Measured on 22 Dec: postEntry on an archived
// company was accepted. Nothing schedules those jobs today; the point of the fence is that it does
// not depend on that staying true.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-archived-${process.pid}-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const { setTenant } = await import('../src/db.js');
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
const C = await import('../src/company.js');

const company = Number((await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id);
await setTenant(db, company);

const entry = () => ({
  date: '2026-12-20',
  memo: 'قيد على شركة مؤرشفة',
  source: 'manual',
  lines: [
    { account_code: ACCOUNTS.bankCharges, debit_cents: 5000, credit_cents: 0, description: 'مصاريف بنك' },
    { account_code: ACCOUNTS.banks, debit_cents: 0, credit_cents: 5000, description: 'مصاريف بنك' },
  ],
});

test('the engine refuses a posted entry on an archived company, and accepts it again after restore', { timeout: 30000 }, async () => {
  await C.archiveCompany(db, company);
  await assert.rejects(
    () => L.postEntry(db, company, entry(), 'owner'),
    (error) => {
      assert.equal(error.code, 'archived', `the refusal is not the archived one: ${error.code}`);
      assert.equal(error.status, 409, 'an archived company answers 409');
      return true;
    },
  );
  // Nothing was written while it was closed: the refusal happens before the entry is made.
  await setTenant(db, company);
  const during = await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(company);
  const before = Number(during.n);

  await C.unarchiveCompany(db, company);
  const posted = await L.postEntry(db, company, entry(), 'owner');
  assert.ok(posted && posted.id, 'a restored company cannot post its entries');
  await setTenant(db, company);
  const after = await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(company);
  assert.equal(Number(after.n), before + 1, 'the entry was not written after the restore');
});
