// The three sheets a business brings in when it moves onto the books: its fixed assets, its bank
// accounts, and the opening trial balance. The opening sheet is one entry, not a list, so it is
// checked as a whole: it balances, every account is real and postable, and it is posted once.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-x-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { writeXlsx, readXlsx } = await import('../src/xlsx.js');
const { ENTITIES, template, previewImport, commitImport, exportRows } = await import('../src/import.js');
const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read the way the platform owner's list reads them: the seed asks
// for the same grant when it looks for an empty installation.
const [A, B] = await allCompanyIds(db);

// A sheet built the way a person fills the template: the template's own Arabic header, then rows.
function fileFor(entity, rows) {
  const header = ENTITIES[entity].columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES[entity].columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const count = async (companyId, table, where = '') => {
  await setTenant(db, companyId);
  return Number((await db.prepare(`SELECT count(*) AS n FROM ${table} WHERE company_id = ? ${where}`).get(companyId)).n);
};

const asset = (code, extra = {}) => ({
  code, name_ar: `أصل ${code}`, name_en: `Asset ${code}`, grp: 'حاسبات', cost: '12000.50',
  acquired_on: '01/02/2026', account_code: '120402', accumulated_code: '120504', expense_code: '510404', ...extra,
});

test('an asset sheet writes the asset the way the asset screen would', async () => {
  const before = await count(A, 'fixed_assets');
  const result = await commitImport(db, A, 'fixed-assets', fileFor('fixed-assets', [asset('FA-001')]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows[0].errors));
  assert.equal(result.summary.inserted, 1);
  assert.equal(await count(A, 'fixed_assets'), before + 1);
  await setTenant(db, A);
  const row = await db.prepare("SELECT * FROM fixed_assets WHERE code = 'FA-001'").get();
  assert.equal(row.cost_cents, 1200050, 'the cost is read in pounds and stored in piastres');
  assert.equal(row.acquired_on, '2026-02-01', 'day first: 01/02/2026 is 1 February');
  assert.equal(row.grp, 'computers', 'the Arabic group name maps to the law group');
  assert.equal(row.expense_code, '510404');
});

test('a preview of an asset writes nothing, and the second upload skips it', async () => {
  const before = await count(A, 'fixed_assets');
  const preview = await previewImport(db, A, 'fixed-assets', fileFor('fixed-assets', [asset('FA-002')]));
  assert.equal(preview.summary.inserted, 0);
  assert.equal(preview.summary.ok, 1);
  assert.equal(await count(A, 'fixed_assets'), before, 'the preview kept nothing');
  await commitImport(db, A, 'fixed-assets', fileFor('fixed-assets', [asset('FA-002')]));
  const again = await commitImport(db, A, 'fixed-assets', fileFor('fixed-assets', [asset('FA-002')]));
  assert.equal(again.summary.skipped, 1);
  assert.equal(again.summary.inserted, 0);
  assert.equal(await count(A, 'fixed_assets'), before + 1);
});

test('an asset in a group the law does not have is refused, and nothing is written', async () => {
  const before = await count(A, 'fixed_assets');
  const result = await commitImport(db, A, 'fixed-assets', fileFor('fixed-assets', [asset('FA-003', { grp: 'أجهزة مطبخ' })]));
  assert.equal(result.summary.errors, 1);
  assert.match(JSON.stringify(result.rows[0].errors), /مجموعة/);
  assert.equal(await count(A, 'fixed_assets'), before);
});

test('a bank sheet adds the account and refuses one that is not an asset', async () => {
  const before = await count(A, 'bank_accounts');
  const ok = await commitImport(db, A, 'banks', fileFor('banks', [
    { code: 'BANK-1', name_ar: 'البنك الأهلي', name_en: 'NBE', account_code: '110202', currency: 'egp' },
  ]));
  assert.equal(ok.summary.errors, 0, JSON.stringify(ok.rows[0].errors));
  assert.equal(await count(A, 'bank_accounts'), before + 1);
  await setTenant(db, A);
  const row = await db.prepare("SELECT * FROM bank_accounts WHERE code = 'BANK-1'").get();
  assert.equal(row.account_code, '110202');
  assert.equal(row.currency, 'EGP', 'the currency is upper-cased, as the screen does');

  const bad = await commitImport(db, A, 'banks', fileFor('banks', [
    { code: 'BANK-2', name_ar: 'مورد', account_code: '210112', currency: 'EGP' },
  ]));
  assert.equal(bad.summary.errors, 1);
  assert.match(JSON.stringify(bad.rows[0].errors), /أصول/);
  assert.equal(await count(A, 'bank_accounts'), before + 1);
});

test('an opening trial balance posts as one entry, on the date the sheet carries', async () => {
  const opening = [
    { date: '01/01/2026', account_code: '110101', debit: '25000', credit: '', description: 'خزينة أول المدة' },
    { date: '01/01/2026', account_code: '110201', debit: '40000', credit: '', description: 'بنك أول المدة' },
    { date: '01/01/2026', account_code: '210112', debit: '', credit: '15000', description: 'موردون' },
    { date: '01/01/2026', account_code: '310101', debit: '', credit: '50000', description: 'رأس المال' },
  ];
  const preview = await previewImport(db, A, 'opening-entries', fileFor('opening-entries', opening));
  assert.equal(preview.summary.errors, 0, JSON.stringify(preview.rows.map((r) => r.errors)));
  assert.equal(await count(A, 'journal_entries', "AND source = 'opening'"), 0, 'the preview posted nothing');

  const done = await commitImport(db, A, 'opening-entries', fileFor('opening-entries', opening));
  assert.equal(done.summary.errors, 0);
  assert.equal(done.summary.inserted, 4);
  await setTenant(db, A);
  const entry = await db.prepare("SELECT * FROM journal_entries WHERE company_id = ? AND source = 'opening'").get(A);
  assert.ok(entry, 'one opening entry exists');
  assert.equal(entry.entry_date, '2026-01-01');
  const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM journal_lines WHERE entry_id = ? ORDER BY line_no').all(entry.id);
  assert.equal(lines.length, 4, 'four lines, one per sheet row, not one entry per row');
  assert.equal(lines[0].debit_cents, 2500000);
  // The books agree with the sheet: the trial balance reads the same balances.
  const tb = await L.trialBalance(db, A, '2026-01-31');
  const cash = tb.rows.find((a) => a.code === '110101');
  assert.equal(Number(cash.debit), 2500000, 'the trial balance reads the opening cash');
  assert.ok(tb.balanced, 'the books balance after the opening entry');
});

test('an opening sheet that does not balance is refused whole, with both totals named', async () => {
  const before = await count(B, 'journal_entries', "AND source = 'opening'");
  await assert.rejects(
    () => commitImport(db, B, 'opening-entries', fileFor('opening-entries', [
      { date: '01/01/2026', account_code: '110101', debit: '1000', credit: '', description: 'خزينة' },
      { date: '01/01/2026', account_code: '310101', debit: '', credit: '900', description: 'رأس المال' },
    ])),
    (err) => {
      assert.equal(err.code, 'opening_unbalanced');
      assert.match(err.ar, /1,000\.00/);
      assert.match(err.ar, /900\.00/);
      return true;
    });
  assert.equal(await count(B, 'journal_entries', "AND source = 'opening'"), before, 'nothing was posted');
});

test('a second opening entry is refused while the first is still posted', async () => {
  await assert.rejects(
    () => commitImport(db, A, 'opening-entries', fileFor('opening-entries', [
      { date: '01/01/2026', account_code: '110101', debit: '500', credit: '', description: 'خزينة' },
      { date: '01/01/2026', account_code: '310101', debit: '', credit: '500', description: 'رأس المال' },
    ])),
    (err) => {
      assert.equal(err.code, 'opening_exists');
      assert.match(err.ar, /قيد افتتاحي مرحّل/);
      return true;
    });
  assert.equal(await count(A, 'journal_entries', "AND source = 'opening'"), 1, 'still exactly one');
});

test('a row that is both debit and credit, a header account and two dates are each refused', async () => {
  const refused = async (rows, code, pattern) => {
    await assert.rejects(() => commitImport(db, B, 'opening-entries', fileFor('opening-entries', rows)),
      (err) => { assert.equal(err.code, code); assert.match(err.ar, pattern); return true; });
  };
  await refused([
    { date: '01/01/2026', account_code: '110101', debit: '100', credit: '100', description: 'خزينة' },
    { date: '01/01/2026', account_code: '310101', debit: '', credit: '100', description: 'رأس المال' },
  ], 'opening_one_side', /مدين أو دائن/);

  await refused([
    { date: '01/01/2026', account_code: '12', debit: '100', credit: '', description: 'أصول' },
    { date: '01/01/2026', account_code: '310101', debit: '', credit: '100', description: 'رأس المال' },
  ], 'opening_not_postable', /حساب رئيسي/);

  await refused([
    { date: '01/01/2026', account_code: '110101', debit: '100', credit: '', description: 'خزينة' },
    { date: '02/01/2026', account_code: '310101', debit: '', credit: '100', description: 'رأس المال' },
  ], 'opening_dates_differ', /نفس التاريخ/);

  await refused([
    { date: '31/02/2026', account_code: '110101', debit: '100', credit: '', description: 'خزينة' },
    { date: '31/02/2026', account_code: '310101', debit: '', credit: '100', description: 'رأس المال' },
  ], 'opening_date_invalid', /تاريخ حقيقي/);
  assert.equal(await count(B, 'journal_entries', "AND source = 'opening'"), 0);
});

test('another company sees none of these sheets', async () => {
  const rows = await exportRows(db, B, 'fixed-assets');
  assert.equal(rows.length, 1, 'header only: company B has no assets');
  const banks = await exportRows(db, B, 'banks');
  assert.equal(banks.length, 1, 'header only: company B has no bank accounts');
});

test('what a page holds downloads as the same rows its template accepts', async () => {
  const rows = await exportRows(db, A, 'fixed-assets');
  assert.equal(rows.length, 3, 'the header and the two assets the sheets wrote');
  const header = rows[0];
  const body = rows[1];
  const costAt = header.findIndex((h) => h.includes('التكلفة'));
  const grpAt = header.findIndex((h) => h.includes('المجموعة'));
  const dateAt = header.findIndex((h) => h.includes('تاريخ التشغيل'));
  assert.equal(Number(body[costAt]), 12000.5, 'the cost comes back in pounds');
  assert.ok(String(body[grpAt]).includes('حاسبات'), 'the group comes back in the words the template uses');
  assert.equal(body[dateAt], '2026-02-01');

  const opening = await exportRows(db, A, 'opening-entries');
  assert.equal(opening.length, 5, 'the header and the four lines of the opening entry');
  const debitAt = opening[0].findIndex((h) => h.includes('مدين'));
  assert.equal(Number(opening[1][debitAt]), 25000, 'the debit comes back in pounds');
});

test('the templates for the three sheets carry both languages and an example row', () => {
  for (const entity of ['fixed-assets', 'banks', 'opening-entries']) {
    const rows = readXlsx(template(entity, 'ar'));
    assert.equal(rows.length, 2, `${entity}: a header and an example`);
    assert.equal(rows[0].length, ENTITIES[entity].columns.length);
    ENTITIES[entity].columns.forEach((c, i) => {
      assert.ok(rows[0][i].includes(c.ar) && rows[0][i].includes(c.en), `${entity}: ${c.key} is named in both languages`);
    });
  }
});
