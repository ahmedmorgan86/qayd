// Currencies and their rates: one sheet where a currency appears once per rate date.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-fx-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { writeXlsx } = await import('../src/xlsx.js');
const { ENTITIES, commitImport, exportRows } = await import('../src/import.js');
const { setTenant } = await import('../src/db.js');
const FX = await import('../src/fx.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read the way the platform owner's list reads them: the seed asks
// for the same grant when it looks for an empty installation.
const [A, B] = await allCompanyIds(db);

function fileFor(rows) {
  const header = ENTITIES.currencies.columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES.currencies.columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const codes = async (companyId) => {
  await setTenant(db, companyId);
  return (await db.prepare('SELECT code FROM currencies WHERE company_id = ? ORDER BY code').all(companyId)).map((r) => r.code);
};

test('a currency with two rate rows is added once and gets both rates', async () => {
  const before = await codes(A);
  const result = await commitImport(db, A, 'currencies', fileFor([
    { code: 'usd', name_ar: 'دولار أمريكي', name_en: 'US dollar', decimals: '2', is_base: '', rate_date: '01/01/2026', rate: '48.25', source: 'البنك المركزي' },
    { code: 'USD', name_ar: 'دولار أمريكي', name_en: 'US dollar', decimals: '2', is_base: '', rate_date: '15/01/2026', rate: '48.40', source: 'البنك المركزي' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  const after = await codes(A);
  assert.equal(after.filter((c) => c === 'USD').length, 1, 'one currency, not two');
  assert.equal(after.length, before.length + 1);
  await setTenant(db, A);
  const rates = await db.prepare("SELECT rate_date, rate_to_egp FROM fx_rates WHERE company_id = ? AND currency_code = 'USD' ORDER BY rate_date").all(A);
  assert.equal(rates.length, 2);
  assert.equal(rates[0].rate_date, '2026-01-01');
  assert.equal(Number(rates[1].rate_to_egp), 48.4);
});

test('the conversion reads the imported rate on the document date', async () => {
  const egp = await FX.toEgp(db, A, 10000, 'USD', '2026-01-05'); // 100.00 dollars, four days after the rate
  assert.equal(egp.egp_cents, 482500, '100 dollars at 48.25 is 4,825.00 pounds');
  assert.equal(egp.rate_date, '2026-01-01');
});

test('a base currency cannot carry a rate, and there is only one base', async () => {
  const base = await db.prepare('SELECT code FROM currencies WHERE company_id = ? AND is_base = 1').get(A);
  const result = await commitImport(db, A, 'currencies', fileFor([
    { code: 'GBP', name_ar: 'جنيه إسترليني', is_base: 'نعم', rate_date: '01/02/2026', rate: '61.10' },
  ]));
  assert.equal(result.summary.errors, 1);
  const said = result.rows[0].errors.map((e) => e.column);
  assert.ok(said.includes('السعر بالجنيه'), `marked: ${said.join(', ')}`);
  if (base) assert.ok(said.includes('أساسية؟'), 'and the second base is refused too');
});

test('a rate of zero, a fake date and the same code and date twice are each marked', async () => {
  const result = await commitImport(db, A, 'currencies', fileFor([
    { code: 'EUR', name_ar: 'يورو', rate_date: '01/03/2026', rate: '0' },
    { code: 'CHF', name_ar: 'فرنك', rate_date: '31/02/2026', rate: '52' },
    { code: 'EUR', name_ar: 'يورو', rate_date: '01/03/2026', rate: '50.10' },
  ]));
  assert.equal(result.summary.errors, 3);
  assert.equal(result.rows[0].errors[0].column, 'السعر بالجنيه');
  assert.equal(result.rows[1].errors[0].column, 'تاريخ السعر');
  assert.match(result.rows[2].errors[0].message, /مكرّرة/);
  const list = await codes(A);
  assert.ok(!list.includes('EUR') && !list.includes('CHF'), 'nothing was written');
});

test('a two-letter code is refused', async () => {
  const result = await commitImport(db, A, 'currencies', fileFor([
    { code: 'US', name_ar: 'دولار', rate_date: '01/03/2026', rate: '48' },
  ]));
  assert.equal(result.summary.errors, 1);
  assert.equal(result.rows[0].errors[0].column, 'كود العملة');
});

test('another company sees none of these currencies, and its own sheet is its own', async () => {
  const before = await codes(B);
  assert.ok(!before.includes('USD'), 'company B did not gain company A\'s dollar');
  const result = await commitImport(db, B, 'currencies', fileFor([
    { code: 'USD', name_ar: 'دولار أمريكي', rate_date: '01/01/2026', rate: '48.25' },
  ]));
  assert.equal(result.summary.errors, 0);
  assert.ok((await codes(B)).includes('USD'), 'company B has its own dollar now');
});

test('what the page holds downloads as the same sheet it accepts', async () => {
  const rows = await exportRows(db, A, 'currencies');
  assert.ok(rows.length > 1);
  const codeAt = rows[0].findIndex((h) => h.includes('كود العملة'));
  const rateAt = rows[0].findIndex((h) => h.includes('السعر بالجنيه'));
  const usd = rows.filter((r) => r[codeAt] === 'USD');
  assert.equal(usd.length, 2, 'one row per rate date');
  assert.equal(Number(usd[0][rateAt]), 48.25);
});
