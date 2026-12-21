// The payroll doubling, in the shape it was measured by the verifier: two concurrent POST /payroll/run
// for one month, on Postgres, with the payroll accounts already there.
//
// The warm-up month is not a trick. ensurePayrollAccounts creates the payroll accounts when a company
// has none, so on a brand-new company both requests race on creating the same accounts, one loses the
// unique on the code and dies before it reaches any entry: a clean-company harness measures account
// creation and reports one entry whatever the run-row code does. From the second month onward - the
// normal state of a company that pays salaries - the run row is the only guard left, and on 7b4ee40
// it produced 2 entries, 15 lines and 2,137,500 of salary expense for one month. With the claim and
// the row lock it produces 1 entry, 10 lines and 1,068,750.
//
// QAYD_SINGLE_CLIENT is not set: one connection serialises the writers and the race cannot happen.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-payroll-warm-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
delete process.env.QAYD_SINGLE_CLIENT;
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('a second month of payroll posts one entry, not two', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the race needs two writers on Postgres'); return; }
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const post = (p, fields, cookie) => fetch(base + p, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields).toString(), redirect: 'manual',
  });
  const signup = await post('/signup', { name: 'أحمد', company: 'شركة السباق', email: `warm-${Date.now()}@qayd.example`, password: 'race-password-1' });
  assert.equal(signup.status, 302);
  const cookie = (signup.headers.get('set-cookie') || '').split(';')[0];
  const companyId = Number((await withConnection(db, () => db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get())).id);
  await post('/payroll/employee', { code: 'E1', name_ar: 'موظف', gross: '9000', insured: 'on' }, cookie);
  await post('/payroll/insurance', { employee: '11', employer: '18.75' }, cookie);
  const warm = await post('/payroll/run', { period: '2026-11' }, cookie);
  assert.equal(warm.status, 302, 'the first month has to post, or the second month measures nothing');

  const [a, b] = await Promise.all([
    post('/payroll/run', { period: '2026-12' }, cookie),
    post('/payroll/run', { period: '2026-12' }, cookie),
  ]);
  const answers = [a, b].map((r) => decodeURIComponent(r.headers.get('location') || ''));

  const books = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const entries = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'payroll'").get()).n);
    const lines = Number((await db.prepare("SELECT count(*) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'payroll'").get()).n);
    const debit = Number((await db.prepare("SELECT COALESCE(SUM(debit_cents),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'payroll'").get()).n);
    const runs = Number((await db.prepare('SELECT count(*) AS n FROM payroll_runs').get()).n);
    return { entries, lines, debit, runs };
  });
  // Two months of payroll: November and December, one entry each.
  assert.ok(books.entries === 2, `one entry per month, not two for December (got ${books.entries}, debit ${books.debit}, answers ${answers.join(' | ')})`);
  assert.ok(books.debit === 2 * 1_068_750, `the salary expense is two months, not three (debit ${books.debit})`);
  assert.ok(books.runs === 2, `one run row per month (got ${books.runs})`);
});
