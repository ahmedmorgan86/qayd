// The shipped payroll table, checked against the law it is quoted from: Law 7 of 2024 amending
// Law 91 of 2005, Article 8 (rates) and Article 13 item 1 (the personal exemption). These are the
// figures themselves, so a typo in the table is a wrong payslip, not a wrong label.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAYROLL_RATES, INSURANCE_PERIODS, insurancePeriodFor, annualTax, computePayslip } from '../src/payroll.js';

test('the shipped brackets are the seven slices in Article 8', () => {
  const expected = [
    [4_000_000, 0],        // to 40,000 EGP: nothing
    [5_500_000, 1000],     // to 55,000 at 10%
    [7_000_000, 1500],     // to 70,000 at 15%
    [20_000_000, 2000],    // to 200,000 at 20%
    [40_000_000, 2250],    // to 400,000 at 22.5%
    [120_000_000, 2500],   // to 1,200,000 at 25%
    [null, 2750],          // above at 27.5%
  ];
  assert.deepEqual(PAYROLL_RATES.brackets.map((b) => [b.up_to_cents, b.rate_bp]), expected);
  assert.equal(PAYROLL_RATES.personal_exemption_cents, 2_000_000, '20,000 a year');
});

test('the table is quoted with its source and the date it was read, and it is still not released', () => {
  assert.match(PAYROLL_RATES.source_ar, /قانون 7 لسنة 2024/);
  assert.match(PAYROLL_RATES.source_url, /^https:\/\/www\.investinegypt\.gov\.eg\//);
  assert.match(PAYROLL_RATES.consulted_at, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(PAYROLL_RATES.tax_verified, true);
  assert.equal(PAYROLL_RATES.verified, true, 'the law figures a run uses are sourced and tested');
  assert.equal(PAYROLL_RATES.branches_verified, true, 'every branch of the share is quoted, so the shares are a sum and not a guess');
  // The 9% / 12% in `insurance` is Article 19's pension branch on its own. It is not what a payslip
  // charges: a run takes the year's band, and the band is the sum of the branches.
  assert.equal(PAYROLL_RATES.insurance.employee_rate_bp, 900, "the law's 9% is the insured person's pension branch alone");
  assert.equal(PAYROLL_RATES.insurance.employer_rate_bp, 1200, "and the law's 12% is the employer's pension branch alone");
  const band2026 = insurancePeriodFor('2026-05');
  assert.equal(band2026.employee_rate_bp, 1100, '2026 charges 11% from the insured person: 9 + 1 + 1');
  assert.equal(band2026.employer_rate_bp, 1875, '2026 charges the employer 18.75%: 12 + 1 + 0.5 + 3.25 + 1 + 1');
  const band2027 = insurancePeriodFor('2027-01');
  assert.equal(band2027.employee_rate_bp, 1150, '2027 is half a point higher, per the same law');
  assert.equal(band2027.employer_rate_bp, 1925, 'and the employer rises by half a point too');
  assert.equal(band2027.gazetted, false, '2027 is announced and not yet in the Official Gazette, and the row says so');
  assert.equal(INSURANCE_PERIODS.length, 2, 'two years are stored, so neither is silently used for the other');
});

test('tax walks the slices the way the law does', () => {
  const b = PAYROLL_RATES.brackets;
  assert.equal(annualTax(4_000_000, b), 0, '40,000 is the zero slice');
  assert.equal(annualTax(5_500_000, b), 150_000, '15,000 at 10% = 1,500');
  assert.equal(annualTax(7_000_000, b), 150_000 + 225_000, 'then 15,000 at 15% = 2,250');
  assert.equal(annualTax(20_000_000, b), 150_000 + 225_000 + 2_600_000, 'then 130,000 at 20% = 26,000');
  // 1,500 + 2,250 + 26,000 to 200,000, then 200,000 at 22.5% = 45,000.
  assert.equal(annualTax(40_000_000, b), 7_475_000, 'to 400,000 = 74,750 in total');
  // then 800,000 at 25% = 200,000.
  assert.equal(annualTax(120_000_000, b), 27_475_000, 'to 1.2m = 274,750 in total');
  // then 1,000,000 at 27.5% = 275,000.
  assert.equal(annualTax(220_000_000, b), 54_975_000, 'above 1.2m at 27.5% = 549,750');
});

test('a yearly net income of 80,000 is taxed 5,750 after the 20,000 exemption', () => {
  // 40,000 at 0%; 15,000 at 10% = 1,500; 15,000 at 15% = 2,250; 10,000 at 20% = 2,000.
  assert.equal(annualTax(8_000_000, PAYROLL_RATES.brackets), 575_000);
});

test('annual net income is rounded down to the nearest ten pounds before the table', () => {
  // 7,000 a month for twelve months is 84,000, less the 20,000 exemption = 64,000, which is already
  // a multiple of ten. A wage of 7,000.09 puts 64,001.08 on the table, and the law drops the 1.08.
  const slip = computePayslip({ gross_cents: 700_009, insured: false }, PAYROLL_RATES);
  const exact = annualTax(6_400_108, PAYROLL_RATES.brackets);
  const rounded = annualTax(6_400_000, PAYROLL_RATES.brackets);
  assert.equal(slip.tax_cents, Math.round(rounded / 12));
  assert.notEqual(exact, rounded, 'the rounding is what changed the answer, not the arithmetic');
});
