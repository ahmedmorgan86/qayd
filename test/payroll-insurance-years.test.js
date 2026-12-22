// The insured wage floor, ceiling and shares belong to a year, and January 2027 is not December 2026.
// Two dated rows: 2,700/16,700 at 9% for 2026, 3,200/19,300 at 9.5% from 1 January 2027. A payroll
// run resolves the row from its own month, so a 2027 payslip cannot be computed on 2026 numbers.
import test from 'node:test';
import assert from 'node:assert/strict';

const Pay = await import('../src/payroll.js');

test('each payroll month resolves to the row that covers it', () => {
  const dec = Pay.insurancePeriodFor('2026-12');
  assert.equal(dec.min_base_cents, 270_000, 'the 2026 floor');
  assert.equal(dec.max_base_cents, 1_670_000, 'the 2026 ceiling');
  assert.equal(dec.employee_rate_bp, 900);
  assert.equal(dec.employer_rate_bp, 1200);
  assert.equal(dec.gazetted, true, '2026 was published in the Official Gazette');

  const jan = Pay.insurancePeriodFor('2027-01');
  assert.equal(jan.min_base_cents, 320_000, 'the 2027 floor');
  assert.equal(jan.max_base_cents, 1_930_000, 'the 2027 ceiling');
  assert.equal(jan.employee_rate_bp, 950, '9.5% for the insured person from 2027');
  assert.equal(jan.employer_rate_bp, 1250, '12.5% for the employer from 2027');
  assert.equal(jan.gazetted, false, 'and it says it is not in the Gazette yet');

  assert.equal(Pay.insurancePeriodFor('2025-12'), null, 'a month no row covers is not paid on a guess');
  assert.equal(Pay.insurancePeriodFor('2028-01'), null);
  assert.equal(Pay.insurancePeriodFor('nonsense'), null);
});

test('the same gross gives a different insurance figure in the two years, at the right ceiling', () => {
  const gross = 2_000_000; // 20,000 EGP, above both ceilings
  const dec = Pay.computePayslip({ gross_cents: gross, insured: true }, { ...Pay.PAYROLL_RATES, insurance: Pay.insurancePeriodFor('2026-12') });
  assert.equal(dec.insurance_base_cents, 1_670_000, 'capped at the 2026 ceiling');
  assert.equal(dec.insurance_cents, 150_300, '9% of 16,700 is 1,503.00');

  const jan = Pay.computePayslip({ gross_cents: gross, insured: true }, { ...Pay.PAYROLL_RATES, insurance: Pay.insurancePeriodFor('2027-01') });
  assert.equal(jan.insurance_base_cents, 1_930_000, 'capped at the 2027 ceiling');
  assert.equal(jan.insurance_cents, 183_350, '9.5% of 19,300 is 1,833.50');

  // A wage under the floor is insured on the floor, in both years.
  const low = Pay.computePayslip({ gross_cents: 200_000, insured: true }, { ...Pay.PAYROLL_RATES, insurance: Pay.insurancePeriodFor('2027-01') });
  assert.equal(low.insurance_base_cents, 320_000, 'the 2027 floor, not the wage');
  assert.equal(low.insurance_cents, 30_400, '9.5% of 3,200');
});

test('the tax table did not change with them: the same annual brackets and exemption', () => {
  // Law 151 of 2026 amended other articles; Article 8 (the table) and Article 13 item 1 (the
  // personal exemption) are untouched, so these numbers stay as Law 7 of 2024 left them.
  assert.deepEqual(Pay.PAYROLL_RATES.brackets.map((b) => [b.up_to_cents, b.rate_bp]),
    [[4_000_000, 0], [5_500_000, 1000], [7_000_000, 1500], [20_000_000, 2000], [40_000_000, 2250], [120_000_000, 2500], [null, 2750]]);
  assert.equal(Pay.PAYROLL_RATES.personal_exemption_cents, 2_000_000, '20,000 a year, untouched');
});
