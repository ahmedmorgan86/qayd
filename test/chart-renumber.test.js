// The workbook's numbering is the only numbering. A company that was already posting on Qayd's
// old codes is renumbered by name - the name keeps its postings - and the test proves the property
// that matters: same account, same balance, same meaning, and a trial balance that still balances.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-renum-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });

const { HANDS_CHART } = await import('../src/chart-hands.js');
const { ACCOUNTS, SYSTEM_ACCOUNTS } = await import('../src/accounts.js');
const L = await import('../src/ledger.js');
const { setTenant, ensureAccountingDefaults } = await import('../src/db.js');
const { mountHandsChart } = await import('../src/chart-mount.js');

const balancesByName = async (companyId) => {
  await setTenant(db, companyId);
  const rows = await db.prepare(`SELECT a.name_ar, COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS v
      FROM accounts a LEFT JOIN journal_lines l ON l.account_code = a.code AND l.company_id = a.company_id
      WHERE a.company_id = ? GROUP BY a.code, a.name_ar`).all(companyId);
  const out = new Map();
  for (const r of rows) out.set(String(r.name_ar), Number(r.v));
  return out;
};

test('a company that was posting keeps every balance on the same account name', async () => {
  const info = await db.prepare('INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('شركة قيود', 'Postings test', '', '6201', new Date().toISOString());
  const C = Number(info.lastInsertRowid);
  await ensureAccountingDefaults(db, C);
  await setTenant(db, C);
  await L.postEntry(db, C, {
    date: '2026-12-05', memo: 'قيد اختبار',
    lines: [
      { account_code: ACCOUNTS.cash, debit_cents: 500000, credit_cents: 0, description: 'نقدية' },
      { account_code: ACCOUNTS.capital, debit_cents: 0, credit_cents: 500000, description: 'رأس مال' },
    ],
  }, 'test');

  const before = await balancesByName(C);
  const linesBefore = (await db.prepare('SELECT count(*) AS n FROM journal_lines WHERE company_id = ?').get(C)).n;

  const out = await mountHandsChart(db, C);
  assert.equal(out.applied, true);
  const after = await balancesByName(C);
  for (const [name, value] of before) {
    if (!value) continue;
    assert.equal(after.get(name), value, `the balance of "${name}" did not move`);
  }
  const total = [...after.values()].reduce((s, v) => s + v, 0);
  assert.equal(total, 0, 'the trial balance still balances');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM journal_lines WHERE company_id = ?').get(C)).n, linesBefore, 'no line was added or removed');
});

test('the chart is the workbook\'s numbering, plus the product\'s own detail accounts', async () => {
  const C = (await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id;
  const codes = new Set((await db.prepare('SELECT code FROM accounts WHERE company_id = ?').all(C)).map((r) => String(r.code)));
  for (const r of HANDS_CHART) assert.ok(codes.has(String(r[0])), `missing the workbook account ${r[0]} ${r[1]}`);
  for (const a of SYSTEM_ACCOUNTS) assert.ok(codes.has(a.code), `missing the system account ${a.code} ${a.name_ar}`);
  assert.equal(codes.size, HANDS_CHART.length + SYSTEM_ACCOUNTS.length);
  // The old Qayd roots are not a second numbering sitting beside the workbook's.
  for (const stray of ['1000', '2000', '3000', '4000', '5000', '1500']) assert.ok(!codes.has(stray), `the old root ${stray} is still there`);
});

test('a company created while the server runs gets the whole chart at once', async () => {
  const info = await db.prepare('INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('شركة جديدة', 'New company', '', '6201', new Date().toISOString());
  const id = Number(info.lastInsertRowid);
  await ensureAccountingDefaults(db, id);
  const n = (await db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id = ?').get(id)).n;
  assert.equal(n, HANDS_CHART.length + SYSTEM_ACCOUNTS.length);
});

test('the accounts the product posts to are detail accounts, and the workbook headers are not', async () => {
  await setTenant(db, 1);
  for (const [key, code] of Object.entries(ACCOUNTS)) {
    const acc = await db.prepare('SELECT code, postable FROM accounts WHERE company_id = 1 AND code = ?').get(code);
    assert.ok(acc, `ACCOUNTS.${key} points at ${code}, which does not exist`);
    assert.equal(Number(acc.postable), 1, `ACCOUNTS.${key} points at ${code}, which is a header and cannot be posted to`);
  }
});
