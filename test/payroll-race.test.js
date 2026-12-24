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
import { companyIdOf } from './support/tenant.js';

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
const ownerEmail = `warm-${Date.now()}@qayd.example`;
  const signup = await post('/signup', { name: 'أحمد', company: 'شركة السباق', email: ownerEmail, password: 'race-password-1' });
  assert.equal(signup.status, 302);
  const cookie = (signup.headers.get('set-cookie') || '').split(';')[0];
  const companyId = await withConnection(db, () => companyIdOf(db, ownerEmail));
  await post('/payroll/employee', { code: 'E1', name_ar: 'موظف', gross: '9000', insured: 'on' }, cookie);
  await post('/payroll/insurance', { employee: '11', employer: '18.75' }, cookie);
  const warm = await post('/payroll/run', { period: '2026-11' }, cookie);
  assert.equal(warm.status, 302, 'the first month has to post, or the second month measures nothing');

  // Two requests fired together is a hope, not a moment: whichever finishes first makes the second
  // find the work done, and a harness that only ever runs one round reports one entry whether or not
  // the guard exists. The same race is run on five months in a row, so a guard that is missing shows
  // up in at least one of them instead of depending on which request happened to win.
  const answers = [];
  for (const period of ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04']) {
    const pair = await Promise.all([
      post('/payroll/run', { period }, cookie),
      post('/payroll/run', { period }, cookie),
    ]);
    answers.push(...pair.map((r) => `${period}: ${decodeURIComponent(r.headers.get('location') || '')}`));
  }
  const months = 6; // the warm-up month and the five raced ones

  const books = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const entries = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'payroll'").get()).n);
    const lines = Number((await db.prepare("SELECT count(*) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'payroll'").get()).n);
    const debit = Number((await db.prepare("SELECT COALESCE(SUM(debit_cents),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'payroll'").get()).n);
    const runs = Number((await db.prepare('SELECT count(*) AS n FROM payroll_runs').get()).n);
    return { entries, lines, debit, runs };
  });
  // Two months of payroll: November and December, one entry each.
  assert.equal(books.entries, months, `one entry per month (got ${books.entries}, debit ${books.debit}, answers ${answers.join(' | ')})`);
  assert.equal(books.debit, months * 1_068_750, `the salary expense is ${months} months (debit ${books.debit})`);
  assert.equal(books.runs, months, `one run row per month (got ${books.runs})`);
});

// The second shape of the same race, and the one the deployed build actually lost: the run row
// already exists as 'draft' when both requests arrive. A claim that ends its transaction before the
// entry is posted releases the row lock early, so both requests read 'draft', both take the id and
// both post. The books then carry two salary expenses for one month while the run row says one.
test('a run that is still a draft cannot be posted twice by two requests', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the race needs two writers on Postgres'); return; }
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const post = (p, fields, cookie) => fetch(base + p, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields).toString(), redirect: 'manual',
  });
const ownerEmail2 = `draft-${Date.now()}@qayd.example`;
  const signup = await post('/signup', { name: 'أحمد', company: 'شركة المسودة', email: ownerEmail2, password: 'race-password-2' });
  assert.equal(signup.status, 302);
  const cookie = (signup.headers.get('set-cookie') || '').split(';')[0];
  const companyId = await withConnection(db, () => companyIdOf(db, ownerEmail2));
  await post('/payroll/employee', { code: 'E1', name_ar: 'موظف', gross: '9000', insured: 'on' }, cookie);
  await post('/payroll/insurance', { employee: '11', employer: '18.75' }, cookie);

  // A run row that is already there and still a draft: this is the state a second request finds when
  // the first one is halfway through, and it is the state the old claim treated as its own.
  const period = '2026-10';
  await withConnection(db, async () => {
    await setTenant(db, companyId);
    await db.prepare(`INSERT INTO payroll_runs (company_id, period, status, gross_cents, insurance_cents, tax_cents, net_cents, employer_insurance_cents, journal_entry_id, created_at)
                      VALUES (?, ?, 'draft', 0, 0, 0, 0, 0, NULL, ?)`).run(companyId, period, new Date().toISOString());
  });

  const pair = await Promise.all([
    post('/payroll/run', { period }, cookie),
    post('/payroll/run', { period }, cookie),
  ]);
  const answers = pair.map((r) => `${r.status} ${decodeURIComponent(r.headers.get('location') || '')}`);

  const books = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const entries = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'payroll'").get()).n);
    const debit = Number((await db.prepare("SELECT COALESCE(SUM(debit_cents),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'payroll'").get()).n);
    const runs = Number((await db.prepare('SELECT count(*) AS n FROM payroll_runs').get()).n);
    const status = (await db.prepare('SELECT status FROM payroll_runs WHERE period = ?').get(period)).status;
    const linked = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'payroll' AND source_id IS NOT NULL").get()).n);
    return { entries, debit, runs, status, linked };
  });
  assert.equal(books.entries, 1, `one entry for the month (got ${books.entries}, debit ${books.debit}, answers ${answers.join(' | ')})`);
  assert.equal(books.debit, 1_068_750, `one month of salary expense (debit ${books.debit}, answers ${answers.join(' | ')})`);
  assert.equal(books.runs, 1, `still one run row (got ${books.runs})`);
  assert.equal(books.status, 'posted', 'and the month is posted once the entry is in the books');
  assert.equal(books.linked, 1, 'the entry carries the run it belongs to, which is what the database index holds');
});
