// Two payroll runs for the same month, at the same moment, over HTTP. Before 21 Dec both answered
// success and only one run row survived: the guard was a read, the run row's UNIQUE raised inside a
// savepoint, and the entry from the other savepoint committed - a doubled salary expense with an
// orphan entry. Postgres only: on SQLite BEGIN IMMEDIATE serialises the writers, so the same test
// there would pass for the wrong reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-payroll-race-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const Pay = await import('../src/payroll.js');
const { setTenant } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const RATES = {
  verified: true,
  brackets: [{ up_to_cents: 4_000_000, rate_bp: 0 }, { up_to_cents: null, rate_bp: 1000 }],
  personal_exemption_cents: 2_000_000,
  insurance: { employee_rate_bp: 1100, min_base_cents: 0, max_base_cents: 1_000_000 },
};

test('two payroll runs for one month post one entry, not two', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the race needs two writers on Postgres'); return; }
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const signup = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة الرواتب', email: 'payrace@qayd.example', password: 'payrace-pass-1' }).toString(),
  });
  assert.equal(signup.status, 302);
  const cookie = (signup.headers.get('set-cookie') || '').split(';')[0];
  const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
  await setTenant(db, companyId);
  await Pay.setInsuranceRate(db, companyId, { employee_bp: 1100, employer_bp: 1875 }, 'owner');
  await Pay.addEmployee(db, companyId, { code: 'E1', name_ar: 'موظف', gross_cents: 1_000_000, insured: true }, 'owner');

  const run = () => fetch(`${base}/payroll/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie, accept: 'application/json' },
    body: new URLSearchParams({ period: '2026-12' }).toString(),
    redirect: 'manual',
  }).then(async (r) => ({ status: r.status, body: (await r.text()).slice(0, 120) }), (e) => ({ status: 0, body: String(e.message) }));

  const [a, b] = await Promise.all([run(), run()]);
  const entries = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'payroll'").get()).n);
  assert.ok(entries === 1, `one payroll entry, not two (got ${entries}; responses ${JSON.stringify([a, b])})`);
  const runs = Number((await db.prepare('SELECT count(*) AS n FROM payroll_runs WHERE period = ?').get('2026-12')).n);
  assert.ok(runs === 1, `one run row (got ${runs})`);
  const orphan = await db.prepare(`SELECT e.id FROM journal_entries e
      LEFT JOIN payroll_runs r ON r.journal_entry_id = e.id
     WHERE e.source = 'payroll' AND r.id IS NULL`).get();
  assert.ok(!orphan, `a payroll entry with no run row (entry ${orphan && orphan.id})`);
  const total = Number((await db.prepare("SELECT COALESCE(SUM(debit_cents),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'payroll'").get()).n);
  assert.ok(total < 2_000_000, `the salary expense is not doubled (debits ${total})`);
});
