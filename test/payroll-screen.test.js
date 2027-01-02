// The payroll screen shows two figures the law changes every year: the insured wage floor and
// ceiling, and the shares that go with them. A number shown without the year it belongs to reads as
// today's figure, so the screen quotes the row for the month the run will use and says where it came
// from. These tests hold it to that: the row moves with the month, and the source sentence moves with
// the row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { payrollBody } from '../src/pages-payroll.js';
import { PAYROLL_RATES, insuranceSettings, insurancePeriodFor } from '../src/payroll.js';

const render = (period, lang = 'ar') => {
  const band = insurancePeriodFor(period);
  return payrollBody({
    lang, employees: [], runs: [], lines: [], rates: PAYROLL_RATES, band,
    insurance: { employee_bp: band.employee_rate_bp, employer_bp: band.employer_rate_bp, confirmed_at: null,
      confirmed_by: null, is_default: true, min_base_cents: band.min_base_cents, max_base_cents: band.max_base_cents },
    period, today: `${period}-15`,
  });
};

test('the insured wage limits carry the year they belong to and where they came from', () => {
  const ins = PAYROLL_RATES.insurance;
  assert.match(String(ins.limits_effective_year), /^20\d\d$/, 'a four digit year');
  assert.equal(String(ins.limits_effective_from).slice(0, 4), String(ins.limits_effective_year), 'the effective date is in that year');
  assert.match(ins.limits_source_url, /^https:\/\/www\.nosi\.gov\.eg\//);
  assert.match(ins.limits_announced_at, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(ins.min_base_cents > 0 && ins.max_base_cents > ins.min_base_cents);
});

test('a 2026 month shows the 2026 limits with the date they took effect', () => {
  const html = render('2026-12');
  assert.match(html, /2,700/, 'the floor is shown');
  assert.match(html, /16,700/, 'the ceiling is shown');
  assert.match(html, /2026-01-01/, 'with the date it took effect');
  assert.match(html, /30 نوفمبر 2025/, 'and the announcement it came from');
  assert.doesNotMatch(html, /الجريدة الرسمية/, 'that row is gazetted, so there is no unpublished-figures line');
});

test('a 2027 month shows the 2027 limits, not last year\'s with a warning about them', () => {
  // The old screen printed 2026's numbers under a warning that they were 2026's. That is the failure
  // this replaces: the row for the month is what is shown, so January 2027 shows January 2027.
  const html = render('2027-01');
  assert.match(html, /3,200/, 'the 2027 floor');
  assert.match(html, /19,300/, 'the 2027 ceiling');
  assert.match(html, /2027-01-01/, 'in force from 1 January 2027');
  assert.match(html, /11\.50/, 'and the shares that go with it');
  assert.match(html, /19\.25/);
  assert.match(html, /الجريدة الرسمية/, 'the row is announced, not gazetted, and the card says so');
  assert.doesNotMatch(html, /2,700/, 'last year\'s floor is not printed at all');
});

test('an unconfirmed company is offered the row\'s own figures, never a bare constant', async () => {
  // No database here: the settings reader is exercised against a stub that answers "no rows", which
  // is a company that has never confirmed a share. What it is offered comes from the band it is given.
  const stub = { prepare: () => ({ get: async () => undefined }) };
  const for2027 = await insuranceSettings(stub, 1, insurancePeriodFor('2027-01'));
  assert.equal(for2027.employee_bp, 1150);
  assert.equal(for2027.employer_bp, 1925);
  assert.equal(for2027.is_default, true);
  assert.equal(for2027.confirmed_at, null);
  const for2026 = await insuranceSettings(stub, 1, insurancePeriodFor('2026-12'));
  assert.equal(for2026.employee_bp, 1100);
  assert.equal(for2026.employer_bp, 1875);
});
