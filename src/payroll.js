// Payroll. One row per employee, one run per month, and each run posts a single entry:
//
//   Dr 5250 الرواتب والأجور        gross
//      Cr 2300 ضريبة كسب العمل        income tax withheld
//      Cr 2400 التأمينات الاجتماعية   employee share of social insurance
//      Cr 2500 مستحقات الموظفين       net payable to staff
//
// The tax is computed the way the ETA payroll guide says: the monthly taxable amount is
// annualised, the personal exemption and the brackets are applied to the year, and the
// result is divided back by twelve. The bracket table and the insurance rate are NOT
// written here from memory: they live in one table below, marked unverified, and a run
// refuses to post while that flag is false. Payroll tax is law, not a preference, so the
// numbers wait for a clean read of the official table.
import { setTenant, tx, flag, isTrue } from './db.js';
import { postEntry, nowIso, createAccount } from './ledger.js';

// Salaries post to the general administrative expense account: the workbook keeps salaries in a
// header (5301) whose children name departments, and the product has no department to pick.
const SALARY_EXPENSE = ACCOUNTS.admin;
import { ACCOUNTS } from './accounts.js';

const TAX_PAYABLE = ACCOUNTS.payrollTax;
const INSURANCE_PAYABLE = ACCOUNTS.socialInsurance;
const NET_PAYABLE = ACCOUNTS.netPayable;

// ---------------------------------------------------------------------------
// The rates. Every figure here has to be quoted from an official Egyptian source
// before it is used; the flag below is what stops a run from posting until then.
// ---------------------------------------------------------------------------
export const PAYROLL_RATES = {
  // The tax table is read from the law itself. The insurance share is not: see the note below,
  // and until it is, a run still refuses to post.
  verified: false,
  tax_verified: true,
  consulted_at: '2026-12-18',
  note_ar: 'جدول الضريبة مقروء من نص القانون. حصة العامل في التأمينات لسه مش متحسمة: نص المادة 19 بيقول 9%، والمصادر المتداولة بتقول 11%، فمفيش ترحيل لحد ما يتحدد.',
  note_en: 'The tax table is read from the law. The employee insurance share is still unresolved: Article 19 says 9%, widely-cited sources say 11%, so a run will not post until that is settled.',
  source_ar: 'قانون 7 لسنة 2024 بتعديل قانون الضريبة على الدخل 91 لسنة 2005 — المادة 8 (جدول الأسعار) والمادة 13 بند 1 (الإعفاء الشخصي)، الجريدة الرسمية العدد 7 مكرر (أ) في 21 فبراير 2024',
  source_en: 'Law 7 of 2024 amending the Income Tax Law 91 of 2005 — Article 8 (the rate table) and Article 13 item 1 (the personal exemption), Official Gazette no. 7 bis (a), 21 February 2024',
  source_url: 'https://www.investinegypt.gov.eg/Documents/%D9%82%D8%A7%D9%86%D9%88%D9%86%20%D8%B1%D9%82%D9%85%207%20%D9%84%D8%B3%D9%86%D8%A9%202024.pdf',
  source_confirm_ar: 'مصلحة الضرائب المصرية: الإعفاء الشخصي 20,000 سنويًا والأسعار تبدأ 10% بعد شريحة صفرية قدرها 40,000',
  source_confirm_url: 'https://eta.gov.eg/ar/node/1382',
  // Annual slices in piastres, applied progressively. Article 8, as replaced by Law 7 of 2024.
  brackets: [
    { up_to_cents: 4_000_000, rate_bp: 0 },        // to 40,000
    { up_to_cents: 5_500_000, rate_bp: 1000 },     // to 55,000 at 10%
    { up_to_cents: 7_000_000, rate_bp: 1500 },     // to 70,000 at 15%
    { up_to_cents: 20_000_000, rate_bp: 2000 },    // to 200,000 at 20%
    { up_to_cents: 40_000_000, rate_bp: 2250 },    // to 400,000 at 22.5%
    { up_to_cents: 120_000_000, rate_bp: 2500 },   // to 1,200,000 at 25%
    { up_to_cents: null, rate_bp: 2750 },          // above 1,200,000 at 27.5%
  ],
  personal_exemption_cents: 2_000_000, // 20,000 a year, Article 13 item 1
  // Unresolved, so left at zero rather than guessed: Law 148 of 2019 Article 19(1) puts the
  // insured person's share at 9% and the employer's at 12% for private-sector workers, while the
  // figure in circulation is 11% / 18.75%, which must include other branches. The insured wage
  // floor and ceiling from 1 January 2026 are 2,700 and 16,700 (NOSI, 30 November 2025).
  insurance: { employee_rate_bp: 0, min_base_cents: 270_000, max_base_cents: 1_670_000 },
};

// Progressive tax over annual slices. The last bracket has up_to_cents = null.
export function annualTax(taxableCents, brackets) {
  let left = Math.max(0, Math.round(taxableCents));
  let tax = 0;
  let floor = 0;
  for (const b of brackets) {
    const top = b.up_to_cents == null ? Infinity : Math.round(b.up_to_cents);
    const slice = Math.min(left, top - floor);
    if (slice > 0) {
      tax += Math.round((slice * b.rate_bp) / 10000);
      left -= slice;
    }
    floor = top;
    if (left <= 0) break;
  }
  return tax;
}

// One employee's month. gross is what the contract says; insurance is the employee's own
// share (the employer's share is a separate cost and is not netted off the payslip), and
// tax is charged on gross less that share.
export function computePayslip({ gross_cents, insured = true }, rates = PAYROLL_RATES) {
  const gross = Math.max(0, Math.round(Number(gross_cents) || 0));
  let insurance = 0;
  if (insured && rates.insurance && rates.insurance.employee_rate_bp) {
    const base = Math.min(Math.max(gross, rates.insurance.min_base_cents || 0), rates.insurance.max_base_cents || gross);
    insurance = Math.round((base * rates.insurance.employee_rate_bp) / 10000);
  }
  const monthlyTaxable = gross - insurance;
  // Article 8 of the income tax law: the annual net income is rounded down to the nearest ten
  // pounds before the table is applied. Ten pounds is 1,000 piastres.
  const annualBeforeRounding = monthlyTaxable * 12 - (rates.personal_exemption_cents || 0);
  const annualTaxable = Math.floor(Math.max(0, annualBeforeRounding) / 1000) * 1000;
  const tax = Math.max(0, Math.round(annualTax(annualTaxable, rates.brackets || []) / 12));
  return { gross_cents: gross, insurance_cents: insurance, tax_cents: tax, net_cents: gross - insurance - tax };
}

export async function ensurePayrollAccounts(db, companyId, actor) {
  const wanted = [
    [SALARY_EXPENSE, 'الرواتب والأجور', 'Salaries and wages', 'expense', '53', 'debit'],
    [NET_PAYABLE, 'مستحقات الموظفين', 'Payroll payable', 'liability', '2000', 'credit'],
  ];
  for (const [code, ar, en, type, parent, side] of wanted) {
    const there = await db.prepare('SELECT 1 AS x FROM v_accounts WHERE code = ?').get(code);
    if (!there) {
      await createAccount(db, companyId, { code, name_ar: ar, name_en: en, type, parent_code: parent, postable: 1, normal_side: side }, actor || 'owner');
    }
  }
}

// ---------- employees ----------

export async function listEmployees(db, companyId, { activeOnly = false } = {}) {
  await setTenant(db, companyId);
  const rows = await db.prepare(`SELECT * FROM v_employees ${activeOnly ? 'WHERE active = TRUE' : ''} ORDER BY code`).all();
  return rows.map((e) => ({ ...e, active: isTrue(e.active), insured: isTrue(e.insured) }));
}

export async function addEmployee(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const code = String(input.code || '').trim();
  const nameAr = String(input.name_ar || '').trim();
  const nameEn = String(input.name_en || nameAr).trim();
  if (!code) throw new Error('employee_code_required');
  if (!nameAr) throw new Error('employee_name_required');
  const gross = Math.round(Number(input.gross_cents) || 0);
  if (gross <= 0) throw new Error('employee_gross_required');
  const dup = await db.prepare('SELECT 1 AS x FROM v_employees WHERE code = ?').get(code);
  if (dup) throw new Error('employee_code_taken');
  const info = await db.prepare(`INSERT INTO employees (company_id, code, name_ar, name_en, hired_on, gross_cents, insured, active, created_at)
                                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, code, nameAr, nameEn, input.hired_on || null, gross,
         flag(db, input.insured !== false && input.insured !== '0'), flag(db, true), await nowIso());
  return { id: Number(info.lastInsertRowid), code };
}

// ---------- the run ----------

export async function listRuns(db, companyId, limit = 24) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_payroll_runs ORDER BY period DESC LIMIT ?').all(limit);
}

export async function runLines(db, companyId, runId) {
  await setTenant(db, companyId);
  return await db.prepare(`SELECT l.*, e.code AS employee_code, e.name_ar, e.name_en
                           FROM payroll_lines l JOIN v_employees e ON e.id = l.employee_id
                           WHERE l.run_id = ? ORDER BY e.code`).all(runId);
}

export async function runPayroll(db, companyId, period, actor, rates = PAYROLL_RATES) {
  await setTenant(db, companyId);
  if (!/^\d{4}-\d{2}$/.test(String(period || ''))) throw new Error('bad_period');
  if (!rates.verified) throw new Error('payroll_rates_unverified');
  await ensurePayrollAccounts(db, companyId, actor);
  const employees = await listEmployees(db, companyId, { activeOnly: true });
  if (!employees.length) throw new Error('payroll_no_employees');
  const existing = await db.prepare('SELECT * FROM v_payroll_runs WHERE period = ?').get(period);
  if (existing && existing.status === 'posted') throw new Error('payroll_already_posted');

  const slips = employees.map((e) => ({ employee: e, ...computePayslip({ gross_cents: e.gross_cents, insured: e.insured }, rates) }));
  const gross = slips.reduce((s, x) => s + x.gross_cents, 0);
  const insurance = slips.reduce((s, x) => s + x.insurance_cents, 0);
  const tax = slips.reduce((s, x) => s + x.tax_cents, 0);
  const net = slips.reduce((s, x) => s + x.net_cents, 0);

  const [y, m] = period.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const entry = await postEntry(db, companyId, {
    date: lastDay,
    memo: `رواتب ${period}`,
    source: 'payroll',
    lines: [
      { account_code: SALARY_EXPENSE, debit_cents: gross, description: `رواتب ${period}` },
      { account_code: TAX_PAYABLE, credit_cents: tax, description: `ضريبة كسب العمل ${period}` },
      { account_code: INSURANCE_PAYABLE, credit_cents: insurance, description: `تأمينات ${period}` },
      { account_code: NET_PAYABLE, credit_cents: net, description: `صافي مستحقات ${period}` },
    ].filter((l) => l.debit_cents || l.credit_cents),
  }, actor);

  const ts = await nowIso();
  const runId = await tx(db, async () => {
    let id;
    if (existing) {
      await db.prepare(`UPDATE payroll_runs SET status='posted', gross_cents=?, insurance_cents=?, tax_cents=?, net_cents=?, journal_entry_id=? WHERE id=?`)
        .run(gross, insurance, tax, net, entry.id, existing.id);
      id = existing.id;
      await db.prepare('DELETE FROM payroll_lines WHERE run_id = ?').run(id);
    } else {
      const info = await db.prepare(`INSERT INTO payroll_runs (company_id, period, status, gross_cents, insurance_cents, tax_cents, net_cents, journal_entry_id, created_at)
                                     VALUES (?, ?, 'posted', ?, ?, ?, ?, ?, ?)`)
        .run(companyId, period, gross, insurance, tax, net, entry.id, ts);
      id = Number(info.lastInsertRowid);
    }
    for (const s of slips) {
      await db.prepare(`INSERT INTO payroll_lines (company_id, run_id, employee_id, gross_cents, insurance_cents, tax_cents, net_cents)
                        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(companyId, id, s.employee.id, s.gross_cents, s.insurance_cents, s.tax_cents, s.net_cents);
    }
    return id;
  });
  return { run_id: runId, entry_id: entry.id, entry_no: entry.entry_no, gross_cents: gross, insurance_cents: insurance, tax_cents: tax, net_cents: net, lines: slips.length };
}
