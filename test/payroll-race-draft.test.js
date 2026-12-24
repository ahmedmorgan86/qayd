// A month that already has a draft run: two requests both read "not posted", both post an entry, and
// the second only overwrites the run row - no UNIQUE fires. A row lock on the run, held from a second
// connection while both requests are in flight, is the control that forces the overlap.
//
// Written the same way as test/payroll-race.test.js: the tenant is set inside withConnection and every
// direct read goes through it, so a failure here is the assertion and not "query outside
// withConnection()". QAYD_SINGLE_CLIENT is deliberately not set.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-payroll-draft-${Date.now()}.db`);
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

test('two runs against an existing draft post one entry', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the overlap needs two connections on Postgres'); return; }
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const signup = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة مسودة', email: 'paydraft@qayd.example', password: 'paydraft-pass-1' }).toString(),
  });
  assert.equal(signup.status, 302);
  const cookie = (signup.headers.get('set-cookie') || '').split(';')[0];
  const companyId = await withConnection(db, () => companyIdOf(db, 'paydraft@qayd.example'));
  await withConnection(db, async () => {
    await setTenant(db, companyId);
    await Pay.setInsuranceRate(db, companyId, { employee_bp: 1100, employer_bp: 1875 }, 'owner');
    await Pay.addEmployee(db, companyId, { code: 'E1', name_ar: 'موظف', gross_cents: 1_000_000, insured: true }, 'owner');
    await db.prepare(`INSERT INTO payroll_runs (company_id, period, status, gross_cents, insurance_cents, tax_cents, net_cents, employer_insurance_cents, journal_entry_id, created_at)
                      VALUES (?, '2026-12', 'draft', 0, 0, 0, 0, 0, NULL, ?)`).run(companyId, new Date().toISOString());
  });

  const holder = await db.pool.connect();
  const run = () => fetch(`${base}/payroll/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie, accept: 'application/json' },
    body: new URLSearchParams({ period: '2026-12' }).toString(), redirect: 'manual',
  }).then((r) => `${r.status} ${decodeURIComponent(r.headers.get('location') || '')}`.slice(0, 100), () => 'network');
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT set_config($1, $2, true)', ['qayd.company_id', String(companyId)]);
    const held = await holder.query('SELECT id FROM payroll_runs WHERE company_id = $1 AND period = $2 FOR UPDATE', [companyId, '2026-12']);
    assert.equal(held.rowCount, 1, 'the control holds nothing, so this test measures nothing');
    const both = Promise.all([run(), run()]);
    await new Promise((r) => setTimeout(r, 600));
    await holder.query('COMMIT');
    await both;
  } finally {
    try { await holder.query('ROLLBACK'); } catch { /* committed */ }
    holder.release();
  }

  const books = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const entries = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'payroll'").get()).n);
    const debits = Number((await db.prepare("SELECT COALESCE(SUM(debit_cents),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'payroll'").get()).n);
    return { entries, debits };
  });
  assert.ok(books.entries === 1, `one payroll entry for one month (got ${books.entries}, debits ${books.debits})`);
});
