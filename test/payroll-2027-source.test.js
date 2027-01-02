// The 2027 figures, checked against the Authority's own page, and the two things a payroll must not do
// with them: charge the employer's share to the employee, or recompute a run that was already posted.
//
// Source read on 29 December 2026: National Authority for Social Insurance, announcement of
// 22 December 2026 (https://www.nosi.gov.eg/ar/News/Pages/2026-12-22.aspx). It states the floor
// 3,200, the ceiling 19,300, and the old-age, disability and death insurance at 22% split 12.5% on
// the employer and 9.5% on the insured person. It does not state the other branches.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { allCompanies, createCompany } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-payroll-2027-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const Pay = await import('../src/payroll.js');
const { payrollBody } = await import('../src/pages-payroll.js');
const { setTenant } = await import('../src/db.js');
const seeded = (await allCompanies(db, '*'))[0];
const COMPANY = seeded.id;

test('the 2027 row quotes the Authority itself, and says what it does not cover', () => {
  const row = Pay.insurancePeriodFor('2027-01');
  assert.equal(row.min_base_cents, 320_000, 'floor 3,200');
  assert.equal(row.max_base_cents, 1_930_000, 'ceiling 19,300');
  assert.equal(row.employee_rate_bp, 1150, '11.5% on the insured person');
  assert.equal(row.employer_rate_bp, 1925, '19.25% on the employer');
  assert.equal(row.gazetted, false, 'still not in the Official Gazette, and the row says so');
  assert.equal(row.announced_at, '2026-12-22');
  assert.match(row.source_url, /nosi\.gov\.eg/, "the source is the Authority's own page, not a press report");
  assert.match(row.source_en, /National Authority for Social Insurance/);
  // The announcement covers the old-age, disability and death branch and the wage bounds. The other
  // branches keep 2026 rates, and that is an assumption, not an announced figure.
  assert.equal(Pay.branchShareBp('employee', '2027-01') - Pay.branchShareBp('employee', '2026-12'), 50, 'one point of pension, employee side');
  assert.equal(Pay.branchShareBp('employer', '2027-01') - Pay.branchShareBp('employer', '2026-12'), 50, 'one point of pension, employer side');
});

test('the employee share comes off the payslip and the employer share does not', () => {
  const row2026 = Pay.insurancePeriodFor('2026-12');
  const row2027 = Pay.insurancePeriodFor('2027-01');
  for (const [period, row] of [['2026-12', row2026], ['2027-01', row2027]]) {
    const gross = 3_000_000; // 30,000 EGP, above both ceilings
    const slip = Pay.computePayslip({ gross_cents: gross, insured: true }, { ...Pay.PAYROLL_RATES, insurance: row });
    const employeeShare = Math.round((slip.insurance_base_cents * row.employee_rate_bp) / 10000);
    const employerShare = Math.round((slip.insurance_base_cents * row.employer_rate_bp) / 10000);
    assert.equal(slip.insurance_cents, employeeShare, `the ${period} payslip carries the employee share`);
    assert.notEqual(employeeShare, employerShare, 'and the two shares are different figures');
    assert.equal(slip.net_cents, slip.gross_cents - slip.insurance_cents - slip.tax_cents,
      `nothing else is taken off the ${period} payslip, the employer share included`);
  }
});

test('a posted run keeps its own figures when the next year is run', async () => {
  await setTenant(db, COMPANY);
  const row = Pay.insurancePeriodFor('2026-12');
  await Pay.setInsuranceRate(db, COMPANY, { employee_bp: row.employee_rate_bp, employer_bp: row.employer_rate_bp }, 'owner');
  await Pay.addEmployee(db, COMPANY, { code: 'P2027', name_ar: 'موظف السنة', gross_cents: 2_500_000 }, 'owner');

  const dec = await Pay.runPayroll(db, COMPANY, '2026-12', 'owner');
  const decLines = await Pay.runLines(db, COMPANY, dec.run_id);
  assert.equal(decLines.length, 1, 'December wrote one line');
  const before = { ...decLines[0] };
  assert.equal(Number(before.insurance_cents), Math.round((1_670_000 * row.employee_rate_bp) / 10000),
    'December is capped at the 2026 ceiling');

  // The share is the company's own setting, not something the year changes under it: the company
  // confirms the 2027 share the way it confirmed 2026's. Until it does, the 2026 share keeps being
  // applied, which is why the figures are a setting and the band is only the fallback.
  const janRow = Pay.insurancePeriodFor('2027-01');
  await Pay.setInsuranceRate(db, COMPANY, { employee_bp: janRow.employee_rate_bp, employer_bp: janRow.employer_rate_bp }, 'owner');
  const jan = await Pay.runPayroll(db, COMPANY, '2027-01', 'owner');
  const janLines = await Pay.runLines(db, COMPANY, jan.run_id);
  assert.equal(Number(janLines[0].insurance_cents), Math.round((1_930_000 * janRow.employee_rate_bp) / 10000),
    'January is capped at the 2027 ceiling and carries the 2027 share');

  const after = (await Pay.runLines(db, COMPANY, dec.run_id))[0];
  assert.deepEqual({ ...after }, before, 'and December still says exactly what it said: a posted run is not recomputed');

  // The employer's share is the company's cost on its own line, not a deduction from anyone's wage.
  assert.equal(Number(jan.employer_insurance_cents), Math.round((1_930_000 * janRow.employer_rate_bp) / 10000),
    'the employer share is charged at the 2027 rate to the company');
  assert.equal(Number(jan.insurance_cents), Number(janLines[0].insurance_cents), 'and the run total matches the employee line');
});

// The share a company confirmed is its own setting, and the new year does not move it. That is the
// right way round, but it means a January run is computed on last year's share unless someone says
// so. The screen says so. Nothing is changed automatically - the company confirms the new figure.
test('a company still on the 2026 share is told, and a company that confirmed 11.5% is not', async () => {
  const co = await createCompany(db, { name_ar: 'شركة النسبة', name_en: 'Share Co' });
  await setTenant(db, co);

  // Nothing confirmed yet: the run itself refuses, and this is a different message.
  const fresh = await Pay.insuranceSettings(db, co);
  assert.equal(fresh.is_default, true, 'a company that never confirmed a share is on the fallback');
  assert.equal(Pay.staleShareNotice({ employee_bp: fresh.employee_bp, is_default: fresh.is_default, period: '2027-01' }), null,
    'no banner before the company has confirmed anything: the run refuses instead');

  // 2026: the company confirms 11%, and the screen is quiet all year.
  await Pay.setInsuranceRate(db, co, { employee_bp: 1100, employer_bp: 1875 }, 'owner');
  const on2026 = await Pay.insuranceSettings(db, co);
  assert.equal(on2026.is_default, false);
  for (const period of ['2026-12', '2026-01']) {
    assert.equal(Pay.staleShareNotice({ employee_bp: on2026.employee_bp, is_default: on2026.is_default, period }), null,
      `no banner in ${period}: the confirmed share is the share in force`);
  }

  // January 2027 arrives and the company is still on 11%: now the screen says so, and says the
  // figure it is missing, without touching the setting.
  const notice = Pay.staleShareNotice({ employee_bp: on2026.employee_bp, is_default: on2026.is_default, period: '2027-01' });
  assert.deepEqual(notice, { period: '2027-01', from: '2027-01-01', current_bp: 1100, required_bp: 1150 },
    'the banner carries the saved share and the share in force, nothing else');
  assert.equal((await Pay.insuranceSettings(db, co)).employee_bp, 1100,
    'and the saved share is untouched: the banner is a warning, not a change');

  const band2027 = Pay.insurancePeriodFor('2027-01');
  const ar = payrollBody({ lang: 'ar', employees: [], runs: [], lines: [], rates: Pay.PAYROLL_RATES,
    insurance: on2026, band: band2027, period: '2027-01', today: '2027-01-05', shareNotice: notice });
  assert.match(ar, /نسبتك لسه على 2026/, 'the Arabic payroll screen shows the banner, naming the year it is stuck on');
  assert.match(ar, /11\.5%/, 'with the share that is now in force');
  assert.match(ar, /11%/, 'and the one the company is still on');
  const en = payrollBody({ lang: 'en', employees: [], runs: [], lines: [], rates: Pay.PAYROLL_RATES,
    insurance: on2026, band: band2027, period: '2027-01', today: '2027-01-05', shareNotice: notice });
  assert.match(en, /still on 2026/, 'and so does the English one');

  // The company confirms 11.5%: the banner goes away on its own.
  await Pay.setInsuranceRate(db, co, { employee_bp: 1150, employer_bp: 1925 }, 'owner');
  const confirmed = await Pay.insuranceSettings(db, co);
  assert.equal(Pay.staleShareNotice({ employee_bp: confirmed.employee_bp, is_default: confirmed.is_default, period: '2027-01' }), null,
    'a company that confirmed the 2027 share sees no banner');
  const quiet = payrollBody({ lang: 'ar', employees: [], runs: [], lines: [], rates: Pay.PAYROLL_RATES,
    insurance: confirmed, band: band2027, period: '2027-01', today: '2027-01-05',
    shareNotice: Pay.staleShareNotice({ employee_bp: confirmed.employee_bp, is_default: confirmed.is_default, period: '2027-01' }) });
  assert.doesNotMatch(quiet, /نسبتك لسه على 2026/, 'and the screen is clean');
});

// The insurance card is the screen's half of the same decision. A run takes the row for its month;
// the card has to take the same row, or it tells a company to confirm last year's share while the
// run would charge this year's. Every number and sentence on the card is generated from the row, so
// the two cannot disagree: the test below switches the month and watches the numbers, the limits and
// the source sentence move together.
test('the insurance card speaks for the month the run will use, not for last year', async () => {
  const band2027 = Pay.insurancePeriodFor('2027-01');
  const card2027 = Pay.insuranceCard(band2027, 'ar');
  assert.equal(card2027.employee_pct, '11.5%');
  assert.equal(card2027.employer_pct, '19.25%');
  assert.equal(card2027.min, '3,200');
  assert.equal(card2027.max, '19,300');
  assert.equal(card2027.from, '2027-01-01');
  assert.equal(card2027.gazetted, false, 'the row is announced, not gazetted');
  assert.match(card2027.gazette_line, /الجريدة الرسمية/, 'and the card says so on the card, not in a footnote');
  assert.match(card2027.source_line, /22 ديسمبر 2026/, 'the source is the authority announcement and its date');

  // A month in 2026 takes the 2026 row, and everything moves with it: shares, limits, source, and the
  // gazette line disappears because that row is published.
  const card2026 = Pay.insuranceCard(Pay.insurancePeriodFor('2026-12'), 'ar');
  assert.equal(card2026.employee_pct, '11%');
  assert.equal(card2026.employer_pct, '18.75%');
  assert.equal(card2026.min, '2,700');
  assert.equal(card2026.max, '16,700');
  assert.equal(card2026.gazetted, true);
  assert.equal(card2026.gazette_line, null);
  assert.match(card2026.source_line, /30 نوفمبر 2025/);
});

test('a new company in January 2027 is offered the 2027 figures, and confirming 9% keeps 9%', async () => {
  const co = await createCompany(db, { name_ar: 'شركة يناير', name_en: 'January Co' });
  await setTenant(db, co);
  const band = Pay.insurancePeriodFor('2027-01');

  // Nothing confirmed: the fields are offered the row's own figures, not a constant written into the
  // screen. The run still refuses until the company confirms, which is a different message.
  const fresh = await Pay.insuranceSettings(db, co, band);
  assert.equal(fresh.is_default, true);
  assert.equal(fresh.employee_bp, 1150, 'the field starts at the 2027 share');
  assert.equal(fresh.employer_bp, 1925);
  assert.equal(fresh.min_base_cents, 320_000, 'and at the 2027 floor');
  assert.equal(fresh.max_base_cents, 1_930_000);

  const html = payrollBody({ lang: 'ar', employees: [], runs: [], lines: [], rates: Pay.PAYROLL_RATES,
    insurance: fresh, band, period: '2027-01', today: '2027-01-02', shareNotice: null });
  assert.match(html, /value="11\.50"/, 'the employee field is offered 11.50');
  assert.match(html, /value="19\.25"/, 'and the employer field 19.25');
  assert.match(html, /3,200/);
  assert.match(html, /19,300/);
  assert.match(html, /الجريدة الرسمية/);

  // A company that confirms 9% anyway keeps 9%: the card never writes the setting, and the banner is
  // what tells it the share in force has moved.
  await Pay.setInsuranceRate(db, co, { employee_bp: 900, employer_bp: 1875 }, 'owner');
  const confirmed = await Pay.insuranceSettings(db, co, band);
  assert.equal(confirmed.employee_bp, 900, 'the confirmed share is untouched');
  const notice = Pay.staleShareNotice({ employee_bp: confirmed.employee_bp, is_default: confirmed.is_default, period: '2027-01' });
  assert.deepEqual(notice, { period: '2027-01', from: '2027-01-01', current_bp: 900, required_bp: 1150 });
});
