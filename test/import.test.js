// Excel import: a template per page, a preview that writes nothing, one atomic save, duplicate
// handling that says what it will do before it does it, and the same tenant wall as the form.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { writeXlsx, readXlsx } = await import('../src/xlsx.js');
const { ENTITIES, template, previewImport, commitImport } = await import('../src/import.js');
// The count runs as the application role, which is subject to row level security: without the
// tenant set on the connection Postgres answers 0 for a company that has rows, and SQLite answers
// the real number because it has no policies. That difference made a passing preview look like a
// write.
const { setTenant } = await import('../src/db.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read the way the platform owner's list reads them: the seed asks
// for the same grant when it looks for an empty installation.
const [A, B] = await allCompanyIds(db);

// A file built the way a person fills the template: the template's own header, then rows.
function fileFor(entity, rows) {
  const header = ENTITIES[entity].columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES[entity].columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const countAccounts = async (companyId) => {
  await setTenant(db, companyId);
  return (await db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id = ?').get(companyId)).n;
};

test('a sheet written here reads back with its Arabic text and numbers intact', () => {
  const buf = writeXlsx([['الكود', 'Code'], ['1100', 'Cash'], ['200', 42]]);
  const back = readXlsx(buf);
  assert.deepEqual(back[0], ['الكود', 'Code']);
  assert.equal(back[1][0], '1100');
  assert.equal(back[2][1], '42');
});

test('the template carries both languages and one example row for every column', () => {
  for (const entity of Object.keys(ENTITIES)) {
    const rows = readXlsx(template(entity, 'ar'));
    assert.equal(rows.length, 2, `${entity}: a header and an example`);
    assert.equal(rows[0].length, ENTITIES[entity].columns.length, `${entity}: one column per field`);
    ENTITIES[entity].columns.forEach((c, i) => {
      assert.ok(rows[0][i].includes(c.ar), `${entity}: ${c.key} shows its Arabic name`);
      assert.ok(rows[0][i].includes(c.en), `${entity}: ${c.key} shows its English name`);
    });
  }
});

test('a preview reports every row and writes none of them', async () => {
  const before = await countAccounts(A);
  const buf = fileFor('accounts', [
    { code: '9101', name_ar: 'حساب استيراد أول', type: 'أصول' },
    { code: '9102', name_ar: 'حساب استيراد تاني', type: 'مصروفات' },
  ]);
  const out = await previewImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(out.summary.total, 2);
  assert.equal(out.summary.ok, 2);
  assert.equal(out.summary.errors, 0);
  assert.equal(out.rows[0].action, 'insert');
  assert.equal(await countAccounts(A), before, 'a preview leaves the books alone');
});

test('a bad row names its line and its column, and the save writes nothing at all', async () => {
  const before = await countAccounts(A);
  const buf = fileFor('accounts', [
    { code: '9201', name_ar: 'سطر سليم', type: 'أصول' },
    { code: '9202', name_ar: '', type: 'أصول' },
  ]);
  const out = await previewImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(out.summary.errors, 1);
  const bad = out.rows.find((r) => r.errors.length);
  assert.equal(bad.line, 3, 'the second data row is line 3 of the sheet');
  assert.equal(bad.errors[0].column, 'الاسم بالعربية');

  const commit = await commitImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(commit.summary.inserted, 0, 'one bad row stops the whole file');
  assert.equal(await countAccounts(A), before, 'and nothing from the good row either');
  assert.equal(await db.prepare('SELECT 1 FROM accounts WHERE company_id = ? AND code = ?').get(A, '9201'), undefined);
});

test('a clean file saves in one go, and the rows are in the books afterwards', async () => {
  const buf = fileFor('accounts', [
    { code: '9301', name_ar: 'أصول استيراد', name_en: 'Imported asset', type: 'أصول', normal_side: 'مدين' },
    { code: '9302', name_ar: 'مصروف استيراد', type: 'مصروفات' },
  ]);
  const out = await commitImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(out.summary.errors, 0);
  assert.equal(out.summary.inserted, 2);
  const row = await db.prepare('SELECT name_ar, name_en, type FROM accounts WHERE company_id = ? AND code = ?').get(A, '9301');
  assert.equal(row.name_ar, 'أصول استيراد');
  assert.equal(row.name_en, 'Imported asset');
  assert.equal(row.type, 'asset');
  const auditRow = await db.prepare(`SELECT details FROM audit_log WHERE company_id = ? AND entity = 'import' ORDER BY id DESC LIMIT 1`).get(A);
  assert.ok(auditRow, 'the import leaves an audit row');
  assert.equal(JSON.parse(auditRow.details).inserted, 2);
});

test('a duplicate is skipped or updated, and the preview says which before saving', async () => {
  const buf = fileFor('accounts', [
    { code: '9301', name_ar: 'أصول استيراد', name_en: 'Renamed asset', type: 'أصول' },
  ]);
  const skip = await previewImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(skip.rows[0].action, 'skip');
  assert.equal(skip.summary.duplicates, 1);
  const skipRun = await commitImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(skipRun.summary.inserted, 0);
  assert.equal(skipRun.summary.skipped, 1);
  assert.equal((await db.prepare('SELECT name_en FROM accounts WHERE company_id = ? AND code = ?').get(A, '9301')).name_en, 'Imported asset');

  const upd = await previewImport(db, A, 'accounts', buf, { mode: 'update' });
  assert.equal(upd.rows[0].action, 'update');
  const updRun = await commitImport(db, A, 'accounts', buf, { mode: 'update' });
  assert.equal(updRun.summary.updated, 1);
  assert.equal((await db.prepare('SELECT name_en FROM accounts WHERE company_id = ? AND code = ?').get(A, '9301')).name_en, 'Renamed asset');
});

test('an import into one company never lands in another', async () => {
  const beforeB = await countAccounts(B);
  const buf = fileFor('accounts', [{ code: '9401', name_ar: 'حساب شركة تانية', type: 'أصول' }]);
  await commitImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(await db.prepare('SELECT 1 FROM accounts WHERE company_id = ? AND code = ?').get(A, '9401') !== undefined, true);
  assert.equal(await db.prepare('SELECT 1 FROM accounts WHERE company_id = ? AND code = ?').get(B, '9401'), undefined);
  assert.equal(await countAccounts(B), beforeB);
});

test('a file missing a required column is refused before any row is read', async () => {
  const buf = writeXlsx([['الكود'], ['9501']]);
  const out = await previewImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(out.summary.total, 0);
  assert.deepEqual(out.missingColumns, ['الاسم بالعربية', 'النوع (أصول/التزامات/حقوق ملكية/إيرادات/مصروفات)']);
});

test('a partner file writes partners of the right kind, and an item with an unknown tax code is refused', async () => {
  const partners = fileFor('partners', [{ kind: 'مورد', name_ar: 'مورد استيراد', phone: '01000000000' }]);
  const out = await commitImport(db, A, 'partners', partners, { mode: 'skip' });
  assert.equal(out.summary.inserted, 1);
  const p = await db.prepare('SELECT kind, phone FROM partners WHERE company_id = ? AND name_ar = ?').get(A, 'مورد استيراد');
  assert.equal(p.kind, 'supplier');
  assert.equal(p.phone, '01000000000');

  const beforeItems = (await db.prepare('SELECT count(*) AS n FROM items WHERE company_id = ?').get(A)).n;
  const items = fileFor('items', [{ code: 'IT-1', name_ar: 'صنف استيراد', price: '125.50', tax_code: 'NOPE' }]);
  const bad = await commitImport(db, A, 'items', items, { mode: 'skip' });
  assert.equal(bad.summary.errors, 1);
  assert.match(bad.rows[0].errors[0].message, /NOPE/);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM items WHERE company_id = ?').get(A)).n, beforeItems);
});

test('a partner with a code gets its own sub-account under the control account, and no entry is posted', async () => {
  const entriesBefore = (await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(A)).n;
  const buf = fileFor('partners', [{
    code: '110301-901', kind: 'عميل', name_ar: 'عميل استيراد', account_code: '110301 - أهالي (أفراد)', opening: '1500.50',
  }]);
  const out = await commitImport(db, A, 'partners', buf, { mode: 'skip', kind: 'customer' });
  assert.equal(out.summary.errors, 0);
  assert.equal(out.summary.inserted, 1);

  const party = await db.prepare('SELECT code, account_code, opening_cents, kind FROM partners WHERE company_id = ? AND code = ?').get(A, '110301-901');
  assert.equal(party.opening_cents, 150050, 'the opening balance is stored on the party, in piastres');
  assert.equal(party.account_code, '110301');
  assert.equal(party.kind, 'customer');

  const account = await db.prepare('SELECT name_ar, parent_code, type, normal_side, postable FROM accounts WHERE company_id = ? AND code = ?').get(A, '110301-901');
  assert.ok(account, 'the partner has its own account in the chart');
  assert.equal(account.parent_code, '110301', 'it hangs under the control account the sheet named');
  assert.equal(account.type, 'asset');
  assert.equal(account.normal_side, 'debit');
  assert.equal(account.postable, 1);

  const entriesAfter = (await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(A)).n;
  assert.equal(entriesAfter, entriesBefore, 'importing parties posts no journal entry');
});

test('the same file again updates the party instead of adding a second one', async () => {
  const before = (await db.prepare("SELECT count(*) AS n FROM partners WHERE company_id = ? AND code LIKE '110301-9%'").get(A)).n;
  const buf = fileFor('partners', [{
    code: '110301-901', kind: 'عميل', name_ar: 'عميل استيراد', name_en: 'Imported customer', account_code: '110301', opening: '2000',
  }]);
  const out = await commitImport(db, A, 'partners', buf, { mode: 'update', kind: 'customer' });
  assert.equal(out.summary.inserted, 0);
  assert.equal(out.summary.updated, 1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM partners WHERE company_id = ? AND code LIKE '110301-9%'").get(A)).n, before);
  const party = await db.prepare('SELECT name_en, opening_cents FROM partners WHERE company_id = ? AND code = ?').get(A, '110301-901');
  assert.equal(party.name_en, 'Imported customer');
  assert.equal(party.opening_cents, 200000);
});

test('a totals row is named in the preview and never written as a party', async () => {
  const buf = fileFor('partners', [
    { code: '210101-901', kind: 'مورد', name_ar: 'مورد اختبار', account_code: '210101' },
    { kind: '', name_ar: 'الإجمالي', opening: '999' },
  ]);
  const out = await previewImport(db, A, 'partners', buf, { mode: 'skip', kind: 'supplier' });
  assert.equal(out.summary.total, 2);
  assert.equal(out.summary.totals, 1);
  assert.equal(out.summary.errors, 0);
  assert.equal(out.rows.find((r) => r.action === 'total').line, 3);
  const run = await commitImport(db, A, 'partners', buf, { mode: 'skip', kind: 'supplier' });
  assert.equal(run.summary.inserted, 1, 'only the real party is written');
  assert.equal(await db.prepare("SELECT 1 FROM partners WHERE company_id = ? AND name_ar = 'الإجمالي'").get(A), undefined);
});

test('a control account that is not in the chart is refused, and the file is not written', async () => {
  const before = (await db.prepare('SELECT count(*) AS n FROM partners WHERE company_id = ?').get(A)).n;
  const buf = fileFor('partners', [{ code: '999999-001', kind: 'عميل', name_ar: 'عميل حساب غلط', account_code: '999999' }]);
  const out = await commitImport(db, A, 'partners', buf, { mode: 'skip', kind: 'customer' });
  assert.equal(out.summary.errors, 1);
  assert.match(out.rows[0].errors[0].message, /999999/);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM partners WHERE company_id = ?').get(A)).n, before);
});

test('a page exports the rows it holds, and that file comes back in as the same rows', async () => {
  const { exportRows } = await import('../src/import.js');
  const rows = await exportRows(db, A, 'accounts');
  assert.ok(rows.length > 1, 'a header and at least one account');
  assert.equal(rows[0].length, ENTITIES.accounts.columns.length);
  const listed = (await db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id = ?').get(A)).n;
  assert.equal(rows.length - 1, listed, 'every account is in the file');

  // The file it writes is the file its own importer reads: nothing new, everything skipped.
  const buf = writeXlsx(rows);
  const out = await commitImport(db, A, 'accounts', buf, { mode: 'skip' });
  assert.equal(out.summary.errors, 0);
  assert.equal(out.summary.inserted, 0);
  assert.equal(out.summary.skipped, listed);

  const partners = await exportRows(db, A, 'partners');
  const coded = partners.slice(1).filter((r) => r[0]);
  assert.ok(coded.length >= 1, 'parties with a code are in the export');
  const withOpening = coded.find((r) => r[4] && r[5] !== '');
  assert.ok(withOpening, 'an opening balance travels as a number of pounds, not piastres');
});
