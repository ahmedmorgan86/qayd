// Projects: a budget and a cost centre, with the actual cost read from posted entries rather than
// typed in. A closed project refuses new work, and a project needs a real cost centre.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-projects-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const PR = await import('../src/projects.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';
const company = (await allCompanyIds(db))[0];

test('a project needs a code, a name, a real cost centre and a budget', async () => {
  await L.addCostCenter(db, company, { code: 'CC1', name_ar: 'مشروع النيل', name_en: 'Nile project' }, 'owner');
  await assert.rejects(() => PR.addProject(db, company, { code: '', name_ar: 'مشروع', cost_center: 'CC1', budget_cents: 1000 }), /project_code_required/);
  await assert.rejects(() => PR.addProject(db, company, { code: 'P1', name_ar: 'مشروع', cost_center: 'NOPE', budget_cents: 1000 }), /project_cost_center_missing/);
  await assert.rejects(() => PR.addProject(db, company, { code: 'P1', name_ar: 'مشروع', cost_center: 'CC1', budget_cents: -5 }), /project_budget_invalid/);
});

test('actual cost comes from the posted entries tagged with the project cost centre', async () => {
  const p = await PR.addProject(db, company, { code: 'P1', name_ar: 'مشروع النيل', cost_center: 'CC1', budget_cents: 1000000 }, 'owner');
  assert.ok(p.id > 0);
  await assert.rejects(() => PR.addProject(db, company, { code: 'P1', name_ar: 'تاني', cost_center: 'CC1', budget_cents: 5 }), /project_exists/);
  assert.equal(await PR.actualCost(db, company, 'P1'), 0);

  const entry = await L.postEntry(db, company, {
    date: '2026-12-19', memo: 'مواد للمشروع', source: 'manual',
    lines: [
      { account_code: ACCOUNTS.admin, debit_cents: 250000, cost_center: 'CC1' },
      { account_code: ACCOUNTS.cash, credit_cents: 250000 },
    ],
  }, 'owner');
  assert.ok(entry.id > 0);
  assert.equal(await PR.actualCost(db, company, 'P1'), 250000);

  const table = await PR.budgetVsActual(db, company);
  const row = table.find((r) => r.code === 'P1');
  assert.equal(row.budget_cents, 1000000);
  assert.equal(row.spent_cents, 250000);
  assert.equal(row.remaining_cents, 750000);
  assert.equal(row.over_budget, false);
});

test('a credit on an expense account reduces what the project has cost', async () => {
  await L.postEntry(db, company, {
    date: '2026-12-19', memo: 'رد مواد', source: 'manual',
    lines: [
      { account_code: ACCOUNTS.cash, debit_cents: 50000 },
      { account_code: ACCOUNTS.admin, credit_cents: 50000, cost_center: 'CC1' },
    ],
  }, 'owner');
  assert.equal(await PR.actualCost(db, company, 'P1'), 200000);
});

test('a closed project refuses new work and cannot be closed twice', async () => {
  // The project has spent 2,000.00 and billed nothing, so closing it needs a reason written down.
  await assert.rejects(() => PR.closeProject(db, company, 'P1', 'owner'), /project_unbilled_cost/);
  const closed = await PR.closeProject(db, company, 'P1', 'owner', { note: 'اتقفل على خسارة' });
  assert.equal(closed.spent_cents, 200000);
  assert.equal(closed.billed_cents, 0);
  assert.equal(closed.note, 'اتقفل على خسارة');
  await assert.rejects(() => PR.assertOpen(db, company, 'P1'), /project_closed/);
  await assert.rejects(() => PR.closeProject(db, company, 'P1', 'owner'), /project_already_closed/);
});

// ---- closing means something ----
// assertOpen existed and nothing called it, so a closed project kept collecting costs from every
// screen that can pick a cost centre. The check now lives in postEntry, which every posting passes.
test('a closed project refuses a posting, and the ledger is where it is refused', async () => {
  await assert.rejects(() => L.postEntry(db, company, {
    date: '2026-12-21', memo: 'مصروف بعد الإقفال',
    lines: [
      { account_code: ACCOUNTS.admin, debit_cents: 10000, cost_center: 'CC1' },
      { account_code: ACCOUNTS.cash, credit_cents: 10000 },
    ],
  }, 'owner'), (err) => err.code === 'project_closed');
  // The cost is exactly what it was before the attempt.
  assert.equal(await PR.actualCost(db, company, 'P1'), 200000);
  const entries = await db.prepare("SELECT COUNT(*) AS n FROM v_journal_entries WHERE memo = 'مصروف بعد الإقفال'").get();
  assert.equal(Number(entries.n), 0, 'a refused posting left an entry behind');
});

test('closing a project that billed as well as spent needs no note, and the figures are kept', async () => {
  await L.addCostCenter(db, company, { code: 'CC2', name_ar: 'مركز تاني', name_en: 'Second centre' }, 'owner');
  const added = await PR.addProject(db, company, { code: 'P2', name_ar: 'مشروع تاني', cost_center: 'CC2', budget_cents: 500000 }, 'owner');
  assert.ok(added.id > 0);
  await L.postEntry(db, company, {
    date: '2026-12-21', memo: 'تكلفة',
    lines: [
      { account_code: ACCOUNTS.admin, debit_cents: 100000, cost_center: 'CC2' },
      { account_code: ACCOUNTS.cash, credit_cents: 100000 },
    ],
  }, 'owner');
  await L.postEntry(db, company, {
    date: '2026-12-21', memo: 'إيراد',
    lines: [
      { account_code: ACCOUNTS.ar, debit_cents: 300000, cost_center: 'CC2' },
      { account_code: ACCOUNTS.sales, credit_cents: 300000, cost_center: 'CC2' },
    ],
  }, 'owner');
  const closed = await PR.closeProject(db, company, 'P2', 'owner');
  assert.equal(closed.spent_cents, 100000);
  assert.equal(closed.billed_cents, 300000);
  assert.equal(closed.note, null);
  const auditRow = await db.prepare("SELECT details FROM audit_log WHERE entity = 'project' AND action = 'close' ORDER BY id DESC LIMIT 1").get();
  assert.match(String(auditRow.details), /"spent_cents":100000/);
  assert.match(String(auditRow.details), /"billed_cents":300000/);
});
