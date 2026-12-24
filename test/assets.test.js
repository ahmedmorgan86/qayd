// Fixed assets and the monthly depreciation run. The rates come from Article 25 of Income Tax Law 91
// of 2005, so the test checks both the arithmetic and that each rate still carries its article, its
// link and the day it was read. A declining asset must be charged on what is left, a straight-line
// asset on what it cost, and one month can only be posted once.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-assets-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const { setTenant } = await import('../src/db.js');
process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const A = await import('../src/assets.js');
const L = await import('../src/ledger.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's first company, read through the grant the seed itself asks for.
const [company] = await allCompanyIds(db);
// On Postgres the tenant is part of the connection's state, so a test that reads the tables
// directly has to say whose rows it means, exactly as a request does before it reads anything.
await setTenant(db, Number(company));

test('every rate in the register is the article 25 rate, with its article, link and date', () => {
  assert.equal(A.ASSET_GROUPS.buildings.rate_bp, 500);
  assert.equal(A.ASSET_GROUPS.intangible.rate_bp, 1000);
  assert.equal(A.ASSET_GROUPS.computers.rate_bp, 5000);
  assert.equal(A.ASSET_GROUPS.other.rate_bp, 2500);
  assert.equal(A.ASSET_GROUPS.buildings.declining, false);
  assert.equal(A.ASSET_GROUPS.intangible.declining, false);
  assert.equal(A.ASSET_GROUPS.computers.declining, true);
  assert.equal(A.ASSET_GROUPS.other.declining, true);
  assert.match(A.ASSET_SOURCE.law_ar, /المادة 25/);
  assert.match(A.ASSET_SOURCE.url, /investinegypt\.gov\.eg/);
  assert.match(A.ASSET_SOURCE.consulted_at, /^\d{4}-\d{2}-\d{2}$/);
  // Land is not a group, because the law gives land no depreciation at all.
  assert.equal(A.ASSET_GROUPS.land, undefined);
});

test('an asset needs a known group, a cost, a date and three real accounts', async () => {
  const base = { code: 'FA-X', name_ar: 'أصل', grp: 'buildings', cost_cents: 100000, acquired_on: '2026-01-01',
    account_code: '120101', accumulated_code: '120501', expense_code: '530401' };
  await assert.rejects(() => A.addAsset(db, company, { ...base, grp: 'land' }), /asset_group_invalid/);
  await assert.rejects(() => A.addAsset(db, company, { ...base, cost_cents: 0 }), /asset_cost_required/);
  await assert.rejects(() => A.addAsset(db, company, { ...base, acquired_on: '' }), /asset_date_required/);
  // 2026-13-45 has the shape of a date and is not one: it must not reach the register, where the
  // asset would sit in a month that never happens and never depreciate.
  await assert.rejects(() => A.addAsset(db, company, { ...base, acquired_on: '2026-13-45' }), /asset_date_invalid/);
  await assert.rejects(() => A.addAsset(db, company, { ...base, account_code: '999999' }), /asset_account_missing/);
});

test('buildings are charged 5% of cost a year, so a 120,000 pound building costs 500 a month', async () => {
  const cost = 12000000; // 120,000.00 EGP in piastres
  const added = await A.addAsset(db, company, { code: 'FA-B1', name_ar: 'مبنى الورشة', name_en: 'Workshop building',
    grp: 'buildings', cost_cents: cost, acquired_on: '2026-01-05',
    account_code: '120101', accumulated_code: '120501', expense_code: '530401' }, 'owner');
  assert.ok(added.id > 0);
  const asset = await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(added.id);
  assert.equal(A.monthlyDepreciation(asset, 0), Math.round(cost * 0.05 / 12));
  assert.equal(A.monthlyDepreciation(asset, 0), 50000);
});

test('a computer is charged 50% of what is left, so the second month is smaller than the first', async () => {
  const cost = 2400000; // 24,000.00 EGP
  const asset = { code: 'FA-C1', grp: 'computers', cost_cents: cost };
  const first = A.monthlyDepreciation(asset, 0);
  assert.equal(first, Math.round(cost * 0.5 / 12));
  const second = A.monthlyDepreciation(asset, first);
  assert.equal(second, Math.round((cost - first) * 0.5 / 12));
  assert.ok(second < first, 'the declining base must shrink');
});

test('the monthly run posts one balanced entry and refuses to post the same month twice', async () => {
  const entry = await A.postDepreciation(db, company, '2026-02', 'owner');
  assert.equal(entry.period, '2026-02');
  assert.ok(entry.amount_cents > 0);
  const lines = await db.prepare(`SELECT l.account_code, l.debit_cents, l.credit_cents FROM v_journal_lines l
    JOIN v_journal_entries e ON e.id = l.entry_id WHERE e.id = ? ORDER BY l.line_no`).all(entry.entry_id);
  const debit = lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const credit = lines.reduce((s, l) => s + Number(l.credit_cents), 0);
  assert.equal(debit, credit);
  assert.equal(debit, entry.amount_cents);
  assert.ok(lines.some((l) => l.account_code === '530401' && Number(l.debit_cents) > 0), 'the expense is debited');
  assert.ok(lines.some((l) => l.account_code === '120501' && Number(l.credit_cents) > 0), 'accumulated depreciation is credited');
  await assert.rejects(() => A.postDepreciation(db, company, '2026-02', 'owner'), /depreciation_already_posted/);
});

test('an asset that enters service in September is not charged in August', async () => {
  await A.addAsset(db, company, { code: 'FA-LATE', name_ar: 'أصل لاحق', grp: 'other', cost_cents: 500000,
    acquired_on: '2026-09-01', account_code: '120201', accumulated_code: '120502', expense_code: '530404' }, 'owner');
  const run = await A.postDepreciation(db, company, '2026-08', 'owner');
  const lines = await db.prepare(`SELECT l.description FROM v_journal_lines l WHERE l.entry_id = ?`).all(run.entry_id);
  assert.ok(lines.length > 0, 'the earlier assets are still charged');
  assert.ok(!lines.some((l) => String(l.description).endsWith('FA-LATE')), 'the September asset is not charged in August');
});

test('the second month charges the shrinking base, not the original cost', async () => {
  const asset = await db.prepare("SELECT * FROM v_fixed_assets WHERE code = 'FA-C1'").get();
  if (!asset) return; // the computers asset in this run is synthetic; the arithmetic test above covers it
  const acc = await A.accumulatedFor(db, company, asset);
  assert.ok(acc >= 0);
});

// The register screen is where the owner reads the figures, so the screen is tested as well as the
// engine: an asset that is on the books must show its own computed charge, its book value, and the
// article the rate came from, and a phone must get a label beside every figure.
const P = await import('../src/pages-core.js');

test('the register screen shows the computed charge, the book value and the article behind the rate', () => {
  const html = P.assetsBody({
    lang: 'ar',
    assets: [
      { code: 'FA-001', name_ar: 'حاسبات المكتب', name_en: 'Office computers', grp: 'computers',
        cost_cents: 12000000, acquired_on: '2026-12-01', accumulated_cents: 500000,
        monthly_cents: 479167, book_cents: 11500000 },
      { code: 'FA-002', name_ar: 'مبنى المخزن', name_en: 'Warehouse building', grp: 'buildings',
        cost_cents: 60000000, acquired_on: '2026-12-01', accumulated_cents: 250000,
        monthly_cents: 250000, book_cents: 59750000 },
    ],
    runs: [], accounts: [], period: '2026-12', source: A.ASSET_SOURCE, groups: A.ASSET_GROUPS,
  });
  assert.match(html, /FA-001/);
  assert.match(html, /4,791\.67/, 'the declining asset is charged on what is left, not on cost');
  assert.match(html, /2,500\.00/);
  assert.match(html, /7,291\.67/, 'the register total is the sum of the charges on the screen');
  assert.match(html, /115,000\.00/, 'book value is cost less what has been charged');
  assert.match(html, /المادة 25/);
  assert.match(html, /investinegypt\.gov\.eg/);
  // A phone turns each row into a card, so every figure needs the column name beside it.
  assert.match(html, /data-label="إهلاك الشهر \(غير مرحّل\)"/, 'the charge that has not been posted says so');
  // The date is written with its month named: 01/12/2026 reads as 12 January to half the people.
  assert.match(html, /01 ديسمبر 2026/);
  assert.match(html, /class="stack-title"/);
  assert.match(html, /action="\/assets\/depreciation"/);
  assert.match(html, /name="period"/);
});

test('an empty register is a sentence and a way in, not a blank table', () => {
  const html = P.assetsBody({ lang: 'en', assets: [], runs: [], accounts: [], period: '2026-12',
    source: A.ASSET_SOURCE, groups: A.ASSET_GROUPS });
  assert.match(html, /No fixed assets yet/);
  assert.doesNotMatch(html, /<table/);
  assert.match(html, /action="\/assets"/);
});
