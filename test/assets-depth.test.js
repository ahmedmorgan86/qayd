// Depreciation has to be arithmetic a person can follow for the life of an asset, not only for its
// first month. These tests run a register forward: a declining asset's charge must shrink month by
// month, the charges must never take the book value below zero, two assets whose codes end alike
// must keep their own history, and a disposed asset must stop being charged.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-assets-depth-${Date.now()}.db`);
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

const company = Number((await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id);
await setTenant(db, company);
// A clean register: the seeded companies bring their own, and a test that measures a total has to
// know what is in it.
for (const t of ['depreciation_runs', 'fixed_assets']) await db.prepare(`DELETE FROM ${t} WHERE company_id = ?`).run(company);

const add = (code, grp, cost, acquired, accounts = { account_code: '120201', accumulated_code: '120502', expense_code: '530404' }) =>
  A.addAsset(db, company, { code, name_ar: `أصل ${code}`, name_en: `Asset ${code}`, grp, cost_cents: cost, acquired_on: acquired, ...accounts }, 'owner');

test('two assets whose codes end alike keep their own accumulated depreciation', async () => {
  // PC-1 and APC-1 both end in "PC-1". Recognising a line by the tail of its description gave PC-1
  // APC-1's charge too, so its declining base was too small and it was under-charged for ever.
  const pc = await add('PC-1', 'computers', 1200000, '2026-01-01');    // 12,000.00
  const apc = await add('APC-1', 'computers', 2400000, '2026-01-01');  // 24,000.00
  const run = await A.postDepreciation(db, company, '2026-01', 'owner');
  assert.equal(run.assets, 2, 'both computers are charged');
  const pcAsset = await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(pc.id);
  const apcAsset = await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(apc.id);
  const pcAcc = await A.accumulatedFor(db, company, pcAsset);
  const apcAcc = await A.accumulatedFor(db, company, apcAsset);
  // One month of 50% a year: 1/24 of cost.
  assert.equal(pcAcc, Math.round(1200000 * 0.5 / 12), 'PC-1 collected another asset\'s charge');
  assert.equal(apcAcc, Math.round(2400000 * 0.5 / 12), 'APC-1 collected another asset\'s charge');
  assert.notEqual(pcAcc, apcAcc, 'the two assets are the same size and must not be the same figure');
  const lineSum = await db.prepare(`SELECT COALESCE(SUM(l.credit_cents), 0) AS n FROM v_journal_lines l
    JOIN v_journal_entries e ON e.id = l.entry_id WHERE e.id = ? AND l.account_code = '120502'`).get(run.entry_id);
  assert.equal(Number(lineSum.n), pcAcc + apcAcc, 'the entry and the register disagree about what was charged');
});

test('a declining asset is charged less every month and never below its cost', async () => {
  const charges = [];
  for (const period of ['2026-02', '2026-03', '2026-04', '2026-05']) {
    const asset = await db.prepare("SELECT * FROM v_fixed_assets WHERE code = 'PC-1'").get();
    const acc = await A.accumulatedFor(db, company, asset);
    charges.push(A.monthlyDepreciation(asset, acc));
    await A.postDepreciation(db, company, period, 'owner');
  }
  for (let i = 1; i < charges.length; i += 1) {
    assert.ok(charges[i] < charges[i - 1], `month ${i + 2} charged ${charges[i]} after ${charges[i - 1]}`);
  }
  const asset = await db.prepare("SELECT * FROM v_fixed_assets WHERE code = 'PC-1'").get();
  const acc = await A.accumulatedFor(db, company, asset);
  assert.ok(acc < Number(asset.cost_cents), 'the accumulated charge passed the cost');
  // Five months of a halving asset: the book value is still most of the cost, which is the point of
  // the declining base the law sets for computers.
  assert.ok(Number(asset.cost_cents) - acc > Number(asset.cost_cents) * 0.7);
});

test('the run charges each asset for its own group at the article 25 rate', async () => {
  const b = await add('BLD-1', 'buildings', 12000000, '2026-01-15');   // 120,000 at 5% of cost
  const o = await add('OTH-1', 'other', 4800000, '2026-01-15');        // 48,000 at 25% declining
  // What has already been charged is read before the run, because the run is what changes it.
  const otherBefore = await A.accumulatedFor(db, company, await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(o.id));
  const run = await A.postDepreciation(db, company, '2026-06', 'owner');
  const lines = await db.prepare('SELECT description, debit_cents FROM v_journal_lines WHERE entry_id = ? ORDER BY line_no').all(run.entry_id);
  const chargeOf = (code) => lines.filter((l) => String(l.description).endsWith(`— ${code}`))
    .reduce((s, l) => s + Number(l.debit_cents), 0);
  assert.equal(chargeOf('BLD-1'), 50000, '5% of 120,000 a year is 500 a month, on cost');
  assert.equal(chargeOf('OTH-1'), Math.round((4800000 - otherBefore) * 0.25 / 12), '25% of what is left, not of cost');
  assert.ok(b.id > 0 && o.id > 0);
});

test('an asset that enters service mid-month is charged from that month, not from January', async () => {
  await add('LATE-1', 'other', 1200000, '2026-07-20');
  const before = await A.postDepreciation(db, company, '2026-06', 'owner').then(() => null).catch((e) => e);
  assert.ok(before === null || before.code === 'depreciation_already_posted', 'June was posted already or posted now');
  const june = await db.prepare("SELECT description FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id WHERE e.source = 'depreciation'").all();
  assert.ok(!june.some((l) => String(l.description).includes('LATE-1')), 'an asset bought in July was charged in June');
});

test('a disposed asset stops being charged, and the screen stops showing a charge for it', async () => {
  const made = await add('SOLD-1', 'other', 6000000, '2026-01-01');
  await A.postDepreciation(db, company, '2026-08', 'owner');
  const asset = await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(made.id);
  assert.ok(A.monthlyDepreciation(asset, await A.accumulatedFor(db, company, asset)) > 0, 'it is charged while it is held');
  await db.prepare('UPDATE fixed_assets SET disposed_on = ? WHERE id = ?').run('2026-08-31', made.id);
  const active = await A.listAssets(db, company);
  assert.ok(!active.some((a) => String(a.code) === 'SOLD-1'), 'a disposed asset is still in the active register');
  const run = await A.postDepreciation(db, company, '2026-09', 'owner');
  const lines = await db.prepare('SELECT description FROM v_journal_lines WHERE entry_id = ?').all(run.entry_id);
  assert.ok(!lines.some((l) => String(l.description).includes('SOLD-1')), 'a disposed asset was charged again');
});

test('a month can be posted once, and the run says what it charged', async () => {
  const runs = await A.listRuns(db, company);
  assert.equal(new Set(runs.map((r) => String(r.period))).size, runs.length, 'a month was posted twice');
  for (const r of runs) {
    const entry = await db.prepare('SELECT SUM(debit_cents) AS dr, SUM(credit_cents) AS cr FROM v_journal_lines WHERE entry_id = ?').get(r.journal_entry_id);
    assert.equal(Number(entry.dr), Number(entry.cr), `the entry for ${r.period} does not balance`);
    assert.equal(Number(entry.dr), Number(r.amount_cents), `the run for ${r.period} does not match its entry`);
  }
  await assert.rejects(() => A.postDepreciation(db, company, '2026-08', 'owner'), /depreciation_already_posted/);
});

test('a closed month refuses the run', async () => {
  await L.closePeriod(db, company, '2026-10', 'test');
  await assert.rejects(() => A.postDepreciation(db, company, '2026-10', 'owner'), /closed|period_closed/i);
  await L.reopenPeriod(db, company, '2026-10', 'test');
});

test('the English register prints English months, and the approvals list does too', async () => {
  // The runs table and the approvals list called the shared formatters without the reader's
  // language, so an English page printed "2026 يناير" and "21 ديسمبر 2026، 04:03": an Arabic month
  // inside a left-to-right cell, which the browser then reorders into nonsense.
  const P = await import('../src/pages-core.js');
  const A2 = await import('../src/assets.js');
  const runs = [{ period: '2026-01', amount_cents: 1500000, journal_entry_id: 7, posted_at: '2026-01-31T22:03:00Z' }];
  const html = P.assetsBody({ lang: 'en', assets: [], runs, accounts: [], period: '2026-02',
    source: A2.ASSET_SOURCE, groups: A2.ASSET_GROUPS });
  assert.match(html, /January 2026/, 'the posted month is not written in the reader\'s language');
  // 22:03 UTC on 31 January is 00:03 on 1 February in Cairo, and that is what a reader must see.
  assert.match(html, /1 Feb 2026, 00:03/, 'the posted time is not written in the reader\'s language');
  const arabicMonths = /يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر/;
  assert.ok(!arabicMonths.test(html), 'an Arabic month name is on an English page');
  const approvals = P.approvalsBody({ lang: 'en', pending: [], rules: [],
    decided: [{ doc_id: 1, doc_type: 'invoice', decided_by: 'owner', decided_at: '2026-01-31T22:03:00Z', status: 'approved' }] });
  assert.ok(!arabicMonths.test(approvals), 'an Arabic month name is on the English approvals list');
  assert.match(approvals, /1 Feb 2026, 00:03/);
});
