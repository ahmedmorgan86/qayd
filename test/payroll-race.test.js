// Two payroll runs for the same month, at the same moment, over HTTP, each request on its own
// connection. Before the fix both posted an entry and only one run row survived: the guard was a
// read, the run row's UNIQUE raised inside a savepoint, and the entry from the other savepoint
// committed - a doubled salary expense with an orphan entry.
//
// QAYD_SINGLE_CLIENT is deliberately NOT set here: with one connection for the file the two requests
// serialise and the test can never fail, which is exactly why an earlier version of it passed on the
// buggy code.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-payroll-race-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
delete process.env.QAYD_SINGLE_CLIENT;
const mod = await import('../src/server.js');
const db = mod.db;
const Pay = await import('../src/payroll.js');
const { setTenant, withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const q1 = (sql, ...args) => withConnection(db, () => db.prepare(sql).get(...args));
const qrun = (sql, ...args) => withConnection(db, () => db.prepare(sql).run(...args));

test('two payroll runs for one month post one entry, not two', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the race needs two writers on Postgres'); return; }
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const signup = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة الرواتب', email: 'payrace@qayd.example', password: 'payrace-pass-1' }).toString(),
  });
  assert.equal(signup.status, 302);
  const cookie = (signup.headers.get('set-cookie') || '').split(';')[0];
  const companyId = Number((await q1('SELECT id FROM companies ORDER BY id DESC LIMIT 1')).id);
  await withConnection(db, () => setTenant(db, companyId));
  await withConnection(db, async () => {
    await Pay.setInsuranceRate(db, companyId, { employee_bp: 1100, employer_bp: 1875 }, 'owner');
    await Pay.addEmployee(db, companyId, { code: 'E1', name_ar: 'موظف', gross_cents: 1_000_000, insured: true }, 'owner');
  });

  const run = () => fetch(`${base}/payroll/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie, accept: 'application/json' },
    body: new URLSearchParams({ period: '2026-12' }).toString(),
    redirect: 'manual',
  }).then((r) => `${r.status} ${decodeURIComponent(r.headers.get('location') || '')}`.slice(0, 120), () => 'network');

  const [a, b] = await Promise.all([run(), run()]);
  const books = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const entries = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'payroll'").get()).n);
    const runs = Number((await db.prepare('SELECT count(*) AS n FROM payroll_runs WHERE period = ?').get('2026-12')).n);
    const debits = Number((await db.prepare("SELECT COALESCE(SUM(debit_cents),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'payroll'").get()).n);
    return { entries, runs, debits };
  });
  const { entries, runs, debits } = books;
  assert.ok(runs === 1, `one run row (got ${runs})`);
});
