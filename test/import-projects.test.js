// Projects from a sheet: a code, a cost centre, a budget and its dates. What the project spent is
// never in the sheet - it comes from the posted entries against the cost centre.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-projects-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { writeXlsx } = await import('../src/xlsx.js');
const { ENTITIES, commitImport, previewImport, exportRows } = await import('../src/import.js');
const { setTenant } = await import('../src/db.js');
const PR = await import('../src/projects.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read the way the platform owner's list reads them: the seed asks
// for the same grant when it looks for an empty installation.
const [A, B] = await allCompanyIds(db);
await setTenant(db, A);
const centres = await db.prepare('SELECT code FROM v_cost_centers ORDER BY code').all();
const CC = centres[0].code;
const CC2 = centres[1] ? centres[1].code : centres[0].code;

function fileFor(rows) {
  const header = ENTITIES.projects.columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES.projects.columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const codes = async (companyId) => {
  await setTenant(db, companyId);
  return (await db.prepare('SELECT code FROM projects WHERE company_id = ? ORDER BY code').all(companyId)).map((r) => r.code);
};

test('a project comes in with its budget in pounds and its dates day-first', async () => {
  const before = await codes(A);
  const result = await commitImport(db, A, 'projects', fileFor([
    { code: 'PRJ-100', name_ar: 'تطوير الفرع الجديد', name_en: 'New branch fit-out', cost_center: CC, budget: '150,000', starts_on: '01/01/2026', ends_on: '31/12/2026' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.equal(result.summary.inserted, 1);
  const after = await codes(A);
  assert.ok(after.includes('PRJ-100'));
  assert.equal(after.length, before.length + 1);
  await setTenant(db, A);
  const row = await db.prepare("SELECT budget_cents, starts_on, ends_on, status FROM projects WHERE company_id = ? AND code = 'PRJ-100'").get(A);
  assert.equal(Number(row.budget_cents), 15000000, '150,000.00 pounds in piastres');
  assert.equal(row.starts_on, '2026-01-01');
  assert.equal(row.ends_on, '2026-12-31');
  assert.equal(row.status, 'active');
});

test('a cost centre that is not in the chart is refused on its own row', async () => {
  const result = await commitImport(db, A, 'projects', fileFor([
    { code: 'PRJ-200', name_ar: 'مشروع بمركز غلط', cost_center: 'CC-NOPE', budget: '5000' },
  ]));
  assert.equal(result.summary.errors, 1);
  assert.match(result.rows[0].errors[0].message, /مركز التكلفة/);
  assert.ok(!(await codes(A)).includes('PRJ-200'), 'nothing was written');
});

test('a date the calendar does not have, and an end before its start, are each marked', async () => {
  const result = await commitImport(db, A, 'projects', fileFor([
    { code: 'PRJ-300', name_ar: 'تاريخ غلط', cost_center: CC, budget: '1000', starts_on: '31/02/2026' },
    { code: 'PRJ-301', name_ar: 'نهاية قبل البداية', cost_center: CC, budget: '1000', starts_on: '01/06/2026', ends_on: '01/05/2026' },
  ]));
  assert.equal(result.summary.errors, 2);
  assert.equal(result.rows[0].errors[0].column, '');
  assert.match(result.rows[0].errors[0].message, /تاريخ البداية/);
  assert.match(result.rows[1].errors[0].message, /قبل تاريخ البداية/);
});

test('a second upload of the same code is skipped unless the caller asks to update', async () => {
  const sheet = fileFor([{ code: 'PRJ-100', name_ar: 'تطوير الفرع الجديد - معدل', cost_center: CC, budget: '180000' }]);
  const skipped = await commitImport(db, A, 'projects', sheet);
  assert.equal(skipped.summary.errors, 0);
  assert.equal(skipped.summary.skipped, 1);
  await setTenant(db, A);
  let row = await db.prepare("SELECT name_ar, budget_cents FROM projects WHERE company_id = ? AND code = 'PRJ-100'").get(A);
  assert.equal(Number(row.budget_cents), 15000000, 'the skip left the budget alone');

  const updated = await commitImport(db, A, 'projects', sheet, { mode: 'update' });
  assert.equal(updated.summary.errors, 0, JSON.stringify(updated.rows.map((r) => r.errors)));
  assert.equal(updated.summary.updated, 1);
  row = await db.prepare("SELECT name_ar, budget_cents FROM projects WHERE company_id = ? AND code = 'PRJ-100'").get(A);
  assert.equal(Number(row.budget_cents), 18000000);
  assert.equal(row.name_ar, 'تطوير الفرع الجديد - معدل');
});

test('a sheet does not move a project to another cost centre, and leaves a closed one alone', async () => {
  const moved = await commitImport(db, A, 'projects', fileFor([
    { code: 'PRJ-100', name_ar: 'تطوير الفرع الجديد', cost_center: CC2, budget: '180000' },
  ]), { mode: 'update' });
  assert.equal(moved.summary.errors, 1);
  assert.match(moved.rows[0].errors[0].message, /مركز التكلفة/);

  await PR.closeProject(db, A, 'PRJ-100', 'owner');
  const closed = await commitImport(db, A, 'projects', fileFor([
    { code: 'PRJ-100', name_ar: 'تطوير الفرع الجديد', cost_center: CC, budget: '200000' },
  ]), { mode: 'update' });
  assert.equal(closed.summary.errors, 1);
  assert.match(closed.rows[0].errors[0].message, /مقفول/);
});

test('a preview writes nothing at all', async () => {
  const before = await codes(A);
  const preview = await previewImport(db, A, 'projects', fileFor([
    { code: 'PRJ-400', name_ar: 'معاينة بس', cost_center: CC, budget: '2500', starts_on: '01/03/2026' },
  ]));
  assert.equal(preview.summary.errors, 0);
  assert.equal(preview.summary.inserted, 0, 'a preview never reports a write');
  assert.deepEqual(await codes(A), before);
});

test('another company sees none of these projects', async () => {
  const before = await codes(B);
  assert.ok(!before.includes('PRJ-100'));
  const result = await commitImport(db, B, 'projects', fileFor([
    { code: 'PRJ-100', name_ar: 'مشروع الشركة التانية', cost_center: (await (async () => { await setTenant(db, B); return (await db.prepare('SELECT code FROM v_cost_centers ORDER BY code').all())[0].code; })()), budget: '9000' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.ok((await codes(B)).includes('PRJ-100'), 'company B has its own project with that code');
});

test('what the page holds downloads as the same sheet it accepts', async () => {
  const rows = await exportRows(db, A, 'projects');
  assert.ok(rows.length > 1);
  const codeAt = rows[0].findIndex((h) => h.includes('كود المشروع'));
  const budgetAt = rows[0].findIndex((h) => h.includes('الميزانية'));
  const prj = rows.find((r) => r[codeAt] === 'PRJ-100');
  assert.ok(prj, 'the project is in the download');
  assert.equal(Number(prj[budgetAt]), 180000, 'the budget reads back in pounds');
});
