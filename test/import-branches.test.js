// Branches from a sheet: a code and two names. The code is what every stock movement is filed
// under, so a sheet adds a branch or renames one, and never re-codes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-branches-${Date.now()}.db`);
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
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read the way the platform owner's list reads them: the seed asks
// for the same grant when it looks for an empty installation.
const [A, B] = await allCompanyIds(db);

function fileFor(rows) {
  const header = ENTITIES.branches.columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES.branches.columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const codes = async (companyId) => {
  await setTenant(db, companyId);
  return (await db.prepare('SELECT code FROM branches WHERE company_id = ? ORDER BY code').all(companyId)).map((r) => r.code);
};

test('a branch comes in with its code upper-cased and its two names', async () => {
  const before = await codes(A);
  const result = await commitImport(db, A, 'branches', fileFor([
    { code: 'alx', name_ar: 'فرع الإسكندرية', name_en: 'Alexandria' },
    { code: 'CAI-2', name_ar: 'فرع مدينة نصر', name_en: 'Nasr City' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.equal(result.summary.inserted, 2);
  const after = await codes(A);
  assert.ok(after.includes('ALX') && after.includes('CAI-2'), `got ${after.join(', ')}`);
  await setTenant(db, A);
  const row = await db.prepare("SELECT name_ar, name_en, is_default FROM branches WHERE company_id = ? AND code = 'ALX'").get(A);
  assert.equal(row.name_ar, 'فرع الإسكندرية');
  assert.equal(row.name_en, 'Alexandria');
  assert.ok(!row.is_default, 'an imported branch is not the default one');
});

test('a one-letter code and a branch with no name are each marked on their row', async () => {
  const result = await commitImport(db, A, 'branches', fileFor([
    { code: 'X', name_ar: 'فرع بحرف واحد' },
    { code: 'ASW', name_ar: '' },
  ]));
  assert.equal(result.summary.errors, 2);
  assert.match(result.rows[0].errors[0].message, /كود الفرع/);
  assert.equal(result.rows[1].errors[0].column, 'الاسم بالعربية');
  const list = await codes(A);
  assert.ok(!list.includes('X') && !list.includes('ASW'), 'nothing was written');
});

test('a code already in the books is skipped, and an update renames without re-coding', async () => {
  const skipped = await commitImport(db, A, 'branches', fileFor([
    { code: 'ALX', name_ar: 'اسم تاني', name_en: 'Another name' },
  ]));
  assert.equal(skipped.summary.skipped, 1);
  await setTenant(db, A);
  let row = await db.prepare("SELECT name_ar FROM branches WHERE company_id = ? AND code = 'ALX'").get(A);
  assert.equal(row.name_ar, 'فرع الإسكندرية', 'the skip left the name alone');

  const updated = await commitImport(db, A, 'branches', fileFor([
    { code: 'ALX', name_ar: 'فرع الإسكندرية الجديد', name_en: 'Alexandria new' },
  ]), { mode: 'update' });
  assert.equal(updated.summary.errors, 0, JSON.stringify(updated.rows.map((r) => r.errors)));
  assert.equal(updated.summary.updated, 1);
  row = await db.prepare("SELECT name_ar, name_en FROM branches WHERE company_id = ? AND code = 'ALX'").get(A);
  assert.equal(row.name_ar, 'فرع الإسكندرية الجديد');
  assert.equal(row.name_en, 'Alexandria new');
});

test('a preview writes nothing at all', async () => {
  const before = await codes(A);
  const preview = await previewImport(db, A, 'branches', fileFor([
    { code: 'TNT', name_ar: 'فرع تجريبي' },
  ]));
  assert.equal(preview.summary.errors, 0);
  assert.equal(preview.summary.inserted, 0);
  assert.deepEqual(await codes(A), before);
});

test('another company sees none of these branches and keeps its own', async () => {
  const before = await codes(B);
  assert.ok(!before.includes('ALX'));
  const result = await commitImport(db, B, 'branches', fileFor([
    { code: 'ALX', name_ar: 'فرع الشركة التانية' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.ok((await codes(B)).includes('ALX'));
});

test('what the page holds downloads as the same sheet it accepts', async () => {
  const rows = await exportRows(db, A, 'branches');
  assert.ok(rows.length > 1);
  const codeAt = rows[0].findIndex((h) => h.includes('كود الفرع'));
  const alx = rows.find((r) => r[codeAt] === 'ALX');
  assert.ok(alx, 'the branch is in the download');
  assert.equal(alx[codeAt + 1], 'فرع الإسكندرية الجديد', 'the name beside the code is the current one');
});
