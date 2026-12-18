// Payroll: the tax arithmetic, the refusal to post unverified rates, and the entry a run posts.
// The bracket table used in these tests is a made-up one; the shipped table in src/payroll.js
// stays empty and unverified until the official figures are read cleanly, and the last test
// here proves that a run refuses to post in that state.
import test from 'node:test';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-payroll-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const Pay = await import('../src/payroll.js');
const L = await import('../src/ledger.js');

const seeded = await db.prepare('SELECT * FROM companies ORDER BY id LIMIT 1').get();
const COMPANY = seeded.id;

// A test table, deliberately not the real one: 0% to 40,000, 10% to 55,000, 20% above.
const RATES = {
  verified: true,
  brackets: [
    { up_to_cents: 4_000_000, rate_bp: 0 },
    { up_to_cents: 5_500_000, rate_bp: 1000 },
    { up_to_cents: null, rate_bp: 2000 },
  ],
  personal_exemption_cents: 2_000_000,
  insurance: { employee_rate_bp: 1100, min_base_cents: 0, max_base_cents: 1_000_000 },
};

test('progressive tax walks the slices and stops when the income runs out', () => {
  assert.equal(Pay.annualTax(3_000_000, RATES.brackets), 0, 'under the first slice: nothing');
  assert.equal(Pay.annualTax(4_500_000, RATES.brackets), 50_000, '500,000 over the zero slice at 10%');
  assert.equal(Pay.annualTax(6_000_000, RATES.brackets), 150_000 + 100_000, '15,000 at 10% then 500,000 at 20%');
});

test('a payslip is gross less insurance less tax, and the tax is the annual figure over twelve', () => {
  const slip = Pay.computePayslip({ gross_cents: 1_000_000, insured: true }, RATES);
  assert.equal(slip.insurance_cents, 110_000, '11% employee share, capped at the max base');
  const annualTaxable = (1_000_000 - 110_000) * 12 - 2_000_000;
  assert.equal(slip.tax_cents, Math.round(Pay.annualTax(annualTaxable, RATES.brackets) / 12));
  assert.equal(slip.net_cents, slip.gross_cents - slip.insurance_cents - slip.tax_cents);
});

test('an uninsured employee pays no insurance and a low wage pays no tax', () => {
  const slip = Pay.computePayslip({ gross_cents: 300_000, insured: false }, RATES);
  assert.equal(slip.insurance_cents, 0);
  assert.equal(slip.tax_cents, 0, 'below the exemption once annualised');
  assert.equal(slip.net_cents, 300_000);
});

test('the shipped rates are unverified and a run refuses to post with them', async () => {
  assert.equal(Pay.PAYROLL_RATES.verified, false, 'the shipped table is not confirmed yet');
  await Pay.addEmployee(db, COMPANY, { code: 'E1', name_ar: 'موظف اختبار', gross_cents: 900_000 }, 'owner');
  await assert.rejects(
    () => Pay.runPayroll(db, COMPANY, '2026-11', 'owner'),
    /payroll_rates_unverified/,
    'no entry is posted while the law figures are unconfirmed',
  );
  const runs = await Pay.listRuns(db, COMPANY);
  assert.equal(runs.length, 0, 'and no run row is left behind');
});

test('a run posts one balanced entry: salary expense against tax, insurance and net payable', async () => {
  await Pay.addEmployee(db, COMPANY, { code: 'E2', name_ar: 'موظف ثانٍ', gross_cents: 600_000, insured: false }, 'owner');
  const out = await Pay.runPayroll(db, COMPANY, '2026-12', 'owner', RATES);
  assert.ok(out.entry_no, 'the entry has a server number');

  const { lines: raw } = await L.getEntry(db, COMPANY, out.entry_id);
  const lines = raw.map((l) => ({ code: l.account_code, dr: Number(l.debit_cents), cr: Number(l.credit_cents) }));
  const dr = lines.reduce((s, l) => s + l.dr, 0);
  const cr = lines.reduce((s, l) => s + l.cr, 0);
  assert.equal(dr, cr, 'the entry balances');
  assert.equal(dr, out.gross_cents, 'salary expense is the whole gross');

  const by = (code) => lines.find((l) => l.code === code);
  assert.equal(by(ACCOUNTS.admin).dr, out.gross_cents, 'Dr salaries and wages');
  assert.equal(by(ACCOUNTS.payrollTax).cr, out.tax_cents, 'Cr payroll tax withheld');
  assert.equal(by(ACCOUNTS.socialInsurance).cr, out.insurance_cents, 'Cr employee insurance share');
  assert.equal(by(ACCOUNTS.netPayable).cr, out.net_cents, 'Cr net payable to staff');

  const slips = await Pay.runLines(db, COMPANY, out.run_id);
  assert.equal(slips.length, 2, 'one line per active employee');
  assert.equal(slips.reduce((s, x) => s + Number(x.net_cents), 0), out.net_cents, 'the lines add up to the net posted');
});

test('a month cannot be paid twice', async () => {
  await assert.rejects(() => Pay.runPayroll(db, COMPANY, '2026-12', 'owner', RATES), /payroll_already_posted/);
});

test('an employee code is unique inside the company', async () => {
  await assert.rejects(
    () => Pay.addEmployee(db, COMPANY, { code: 'E1', name_ar: 'مكرر', gross_cents: 100_000 }, 'owner'),
    /employee_code_taken/,
  );
});
