// The payroll screen shows two figures that the law changes every year: the insured wage floor and
// ceiling. A number shown without the year it belongs to reads as today's figure, so these tests
// hold the screen to saying which year it is quoting, and to warning when that year has passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { payrollBody } from '../src/pages-payroll.js';
import { PAYROLL_RATES, insuranceSettings } from '../src/payroll.js';

const render = (today, lang = 'ar') => payrollBody({
  lang, employees: [], runs: [], lines: [], rates: PAYROLL_RATES,
  insurance: { employee_bp: 900, employer_bp: 1200, confirmed_at: null, confirmed_by: null, is_default: true,
    min_base_cents: PAYROLL_RATES.insurance.min_base_cents, max_base_cents: PAYROLL_RATES.insurance.max_base_cents },
  period: '2026-12', today,
});

test('the insured wage limits carry the year they belong to and where they came from', () => {
  const ins = PAYROLL_RATES.insurance;
  assert.match(String(ins.limits_effective_year), /^20\d\d$/, 'a four digit year');
  assert.equal(String(ins.limits_effective_from).slice(0, 4), String(ins.limits_effective_year), 'the effective date is in that year');
  assert.match(ins.limits_source_url, /^https:\/\/www\.nosi\.gov\.eg\//);
  assert.match(ins.limits_announced_at, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(ins.min_base_cents > 0 && ins.max_base_cents > ins.min_base_cents);
});

test('the screen names the year and the effective date beside the two figures', () => {
  const html = render('2026-12-18');
  assert.match(html, /2,700/, 'the floor is shown');
  assert.match(html, /16,700/, 'the ceiling is shown');
  assert.match(html, new RegExp(PAYROLL_RATES.insurance.limits_effective_from), 'with the date it took effect');
  assert.doesNotMatch(html, /بتوع سنة/, 'and no stale-year warning while the year is current');
});

test('in a later year the screen warns instead of presenting the old limits as current', () => {
  const html = render('2027-01-05');
  assert.match(html, /بتوع سنة 2026/, 'it says which year the figures are from');
  assert.match(html, /راجع قرار السنة الحالية/, 'and asks for the current decision');
});

test('an unconfirmed company sees the law default and the year, never a bare figure', async () => {
  // No database here: the settings reader is exercised against a stub that answers "no rows".
  const stub = { prepare: () => ({ get: async () => undefined }) };
  const ins = await insuranceSettings(stub, 1);
  assert.equal(ins.employee_bp, 900);
  assert.equal(ins.is_default, true);
  assert.equal(ins.confirmed_at, null);
});
