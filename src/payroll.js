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
import { setTenant, tx, flag, boolFlag, isTrue } from './db.js';
import { postEntry, nowIso, createAccount } from './ledger.js';

// Salaries post to the general administrative expense account: the workbook keeps salaries in a
// header (5301) whose children name departments, and the product has no department to pick.
const SALARY_EXPENSE = ACCOUNTS.admin;
import { ACCOUNTS } from './accounts.js';

const TAX_PAYABLE = ACCOUNTS.payrollTax;
const INSURANCE_PAYABLE = ACCOUNTS.socialInsurance;
const NET_PAYABLE = ACCOUNTS.netPayable;
const EMPLOYER_INSURANCE_EXPENSE = ACCOUNTS.employerInsurance;

// ---------------------------------------------------------------------------
// The rates. Every figure here has to be quoted from an official Egyptian source
// before it is used; the flag below is what stops a run from posting until then.
// ---------------------------------------------------------------------------
export const PAYROLL_RATES = {
  // The tax table is read from the law itself. The insurance shares are a sum of branches, each
  // quoted from its own source (INSURANCE_BRANCHES), and a run still refuses to post until the
  // company confirms its own rate for itself: the law's 9% / 12% is the pension branch alone, not
  // what a payslip charges.
  // True once the figures a run actually uses are sourced and tested: the tax table from Law 7 of
  // 2024, and the insurance branches that add up to the year's shares.
  verified: true,
  tax_verified: true,
  // The branches are covered now, each with its own rate and source (INSURANCE_BRANCHES). The one
  // branch a company must still set for itself is the establishment risk rate, because no official
  // table of degrees is published.
  branches_verified: true,
  consulted_at: '2026-12-18',
  note_ar: 'جدول الضريبة من نص القانون. التأمينات مجموع فروع: المؤمن عليه 11% (معاش 9 + مرض 1 + مكافأة 1) وصاحب العمل 18.75% (معاش 12 + إصابات 1 + مخاطر المنشأة 0.5 + مرض 3.25 + بطالة 1 + مكافأة 1)، وترتفع في 2027 لـ11.5% و19.25%. نسبة مخاطر المنشأة (0.5–1%) تدخلها الشركة، ومفيش جدول درجات منشور رسميًا. والشركة تؤكد نسبتها قبل أول ترحيل.',
  note_en: "The tax table is read from the law. Insurance is a sum of branches: 11% from the insured person (pension 9 + illness 1 + bonus 1) and 18.75% from the employer (pension 12 + injuries 1 + establishment risk 0.5 + illness 3.25 + unemployment 1 + bonus 1), rising to 11.5% and 19.25% in 2027. The establishment risk rate (0.5-1%) is the company's to enter; no official table of degrees is published. The company confirms its own rate before the first run.", 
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
  // The employee's own share is a per-company setting (see insuranceSettings): the law's figure is
  // 9% and that is the default a company starts from. The employer's share is the same article's
  // 12% and is the company's cost, never netted off the wage. Other branches are not included.
  insurance: {
    employee_rate_bp: 900, employer_rate_bp: 1200,
    min_base_cents: 270_000, max_base_cents: 1_670_000,
    source_ar: 'قانون التأمينات الاجتماعية والمعاشات 148 لسنة 2019، المادة 19 بند 1: حصة صاحب العمل 12% وحصة المؤمن عليه 9%؛ واللائحة التنفيذية (قرار رئيس الوزراء 2437 لسنة 2021) بالنص نفسه',
    source_en: "Social Insurance and Pensions Law 148 of 2019, Article 19 item 1: the employer's share is 12% and the insured person's is 9%; the Executive Regulations (Prime Minister decree 2437 of 2021) repeat the same figures",
    source_url: 'https://www.nosi.gov.eg/ar/Lists/NOSILibrary/2-12-2019%20%D9%83%D8%AA%D8%A7%D8%A8%20%D8%A7%D9%84%D9%82%D8%A7%D9%86%D9%88%D9%86%20%D8%A7%D9%84%D8%AC%D8%AF%D9%8A%D8%AF.pdf',
    consulted_at: '2026-12-18',
    // The insured wage floor and ceiling are re-decided every year, so the numbers travel with the
    // year they belong to and the date they take effect. A screen that shows them without that is
    // claiming today's figure for a decision that may already have been replaced.
    limits_source_url: 'https://www.nosi.gov.eg/ar/News/Pages/2025-11-30.aspx',
    limits_source_ar: 'الهيئة القومية للتأمين الاجتماعي، خبر 30 نوفمبر 2025: رفع الحدين الأدنى والأقصى لأجر الاشتراك اعتبارًا من 1 يناير 2026',
    limits_source_en: 'National Authority for Social Insurance, news of 30 November 2025: the insured wage floor and ceiling are raised from 1 January 2026',
    limits_announced_at: '2025-11-30',
    limits_effective_from: '2026-01-01',
    limits_effective_year: 2026,
    // On 18 Dec 2026 the press reported a 2027 decision (floor 3,200, ceiling 19,300 from January).
    // It is NOT in here: only secondary sources have been seen, and a figure that moves every year is
    // exactly the one not to take from a newspaper. When the authority publishes it, the two numbers
    // and limits_effective_year change together and the screen stops warning.
  },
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

// The insured wage floor and ceiling, and the shares, travel with the year they belong to. Two rows,
// because from 1 January 2027 both the bounds and the shares change: 2,700/16,700 and 9%/12% for
// 2026, then 3,200/19,300 and 9.5%/12.5%. A single row is a payroll that is right this month and
// wrong in January, and nobody notices until the first 2027 payslip is printed.
//
// The 2027 row is published by the National Authority for Social Insurance (22 Dec 2026) and has not
// been confirmed in the Official Gazette yet, so it says so: the numbers are stored with their
// source and their date, and `gazetted: false` is the fact a person needs before relying on them.
// The shares rise by law: Law 148 of 2019 and its regulations raise them half a point a year.
export const INSURANCE_PERIODS = [
  {
    from: '2026-01-01', to: '2026-12-31',
    min_base_cents: 270_000, max_base_cents: 1_670_000,
    // The sums of the branches below, not the pension share alone: 9+1+1 from the insured person and
    // 12+1+0.5+3.25+1+1 from the company.
    employee_rate_bp: 1100, employer_rate_bp: 1875,
    gazetted: true, announced_at: '2025-11-30',
    source_ar: 'الهيئة القومية للتأمين الاجتماعي، خبر 30 نوفمبر 2025: الحد الأدنى 2,700 والأقصى 16,700 لأجر الاشتراك من 1 يناير 2026',
    source_en: 'National Authority for Social Insurance, 30 November 2025: the insured wage floor is 2,700 and the ceiling 16,700 from 1 January 2026',
    source_url: 'https://www.nosi.gov.eg/ar/News/Pages/2025-11-30.aspx',
  },
  {
    from: '2027-01-01', to: '2027-12-31',
    min_base_cents: 320_000, max_base_cents: 1_930_000,
    employee_rate_bp: 1150, employer_rate_bp: 1925,
    // Announced, not yet in the Official Gazette. The row exists so January 2027 is not run on 2026
    // numbers, and it carries the fact that it is not final.
    //
    // What the announcement covers is the old-age, disability and death insurance (22% between the
    // two sides) and the wage floor and ceiling. It says nothing about the other branches - illness,
    // work injuries, the establishment's risk rate, unemployment, the bonus fund - so those stay at
    // their 2026 rates here, which is an assumption and is written down as one rather than presented
    // as an announced figure.
    // The link is the Authority's own news page for the announcement (22 December 2026), read on
    // 29 December 2026: it states the floor 3,200, the ceiling 19,300 and the old-age, disability
    // and death insurance at 22% split 12.5% on the employer and 9.5% on the insured person. The
    // Authority's news list loads by script, but each announcement has its own page, and this is the
    // one for 2027. What the page does not say is the other branches, and they stay at 2026 rates
    // above, written down as an assumption.
    gazetted: false, announced_at: '2026-12-22',
    source_ar: 'الهيئة القومية للتأمين الاجتماعي، خبر 22 ديسمبر 2026: الحد الأدنى لأجر الاشتراك 3,200 والأقصى 19,300 من 1 يناير 2027، وإجمالي تأمين الشيخوخة والعجز والوفاة يرتفع نقطة واحدة إلى 22% (9.5% على المؤمن عليه و12.5% على صاحب العمل). لم يُنشر في الوقائع المصرية بعد',
    source_en: 'National Authority for Social Insurance, announcement of 22 December 2026: the insured wage floor is 3,200 and the ceiling 19,300 from 1 January 2027, and the old-age, disability and death insurance rises by one point to 22% (9.5% on the insured person, 12.5% on the employer). Not yet published in the Official Gazette',
    source_url: 'https://www.nosi.gov.eg/ar/News/Pages/2026-12-22.aspx',
  },
];

// The shares are a sum of branches, not one number, and the sum is the part that is easy to get
// wrong: the law's 9% and 12% are the pension branch alone, while what leaves a wage and what a
// company pays also carry illness, the bonus fund, work injuries, the establishment's own risk rate
// and unemployment. 9 + 1 + 1 = 11% from the insured person, and 12 + 1 + 0.5 + 3.25 + 1 + 1 =
// 18.75% from the company at the lowest risk rate. Storing one total would hide which branch changed
// when the law changes one of them, so each branch is a row and the total is computed.
export const INSURANCE_BRANCHES = {
  employee: [
    { key: 'pension', ar: 'المعاش', en: 'Pension', bp_2026: 900, bp_2027: 950, source: 'Law 148 of 2019 art. 19(1)' },
    { key: 'illness', ar: 'المرض', en: 'Illness', bp_2026: 100, bp_2027: 100, source: 'Law 148 of 2019 art. 19(1)' },
    { key: 'bonus', ar: 'المكافأة', en: 'Bonus fund', bp_2026: 100, bp_2027: 100, source: 'Law 148 of 2019 art. 19(1)' },
  ],
  employer: [
    { key: 'pension', ar: 'المعاش', en: 'Pension', bp_2026: 1200, bp_2027: 1250, source: 'Law 148 of 2019 art. 19(1)' },
    { key: 'injuries', ar: 'إصابات العمل', en: 'Work injuries', bp_2026: 100, bp_2027: 100, source: 'Law 148 of 2019 art. 19(2)' },
    // The establishment's own risk rate: 0.5% at the lowest degree, up to 1%. No official published
    // table of degrees exists, so it is the company's to enter, and 0.5% is the floor it starts from.
    { key: 'risk', ar: 'مخاطر المنشأة', en: 'Establishment risk', bp_2026: 50, bp_2027: 50, min_bp: 50, max_bp: 100, company_set: true, source: 'Law 148 of 2019 art. 19(2); degrees not published' },
    { key: 'illness', ar: 'المرض', en: 'Illness', bp_2026: 325, bp_2027: 325, source: 'Law 148 of 2019 art. 19(1)' },
    { key: 'unemployment', ar: 'البطالة', en: 'Unemployment', bp_2026: 100, bp_2027: 100, source: 'Law 148 of 2019 art. 19(1)' },
    { key: 'bonus', ar: 'المكافأة', en: 'Bonus fund', bp_2026: 100, bp_2027: 100, source: 'Law 148 of 2019 art. 19(1)' },
  ],
};

// The share for a year, as the sum of its branches. The 2027 column carries the half point the law
// adds to the pension branch on 1 January.
export function branchShareBp(side, period, branches = INSURANCE_BRANCHES) {
  const year = String(period || '').slice(0, 4) === '2027' ? 'bp_2027' : 'bp_2026';
  return (branches[side] || []).reduce((sum, b) => sum + Number(b[year] || 0), 0);
}

// A company confirms its own share, and the year does not move it: a company that confirmed 11% in
// 2026 keeps being charged 11% in January 2027 until it confirms the new figure. That is the right
// way round - the rate is the company's own decision, not something a date changes under it - but it
// means the first 2027 run can be computed on last year's share without anyone noticing. This is the
// fact the payroll screen says out loud. It changes nothing.
export function staleShareNotice({ employee_bp, is_default = false, period }, table = INSURANCE_PERIODS) {
  // A company that never confirmed a share is refused by the run itself; that is a different message.
  if (is_default) return null;
  const band = insurancePeriodFor(period, table);
  if (!band) return null;
  const confirmed = Number(employee_bp);
  if (!Number.isFinite(confirmed) || confirmed >= band.employee_rate_bp) return null;
  return {
    period: String(period).slice(0, 7),
    from: band.from,
    current_bp: confirmed,
    required_bp: band.employee_rate_bp,
  };
}

// The insurance card's words, generated from the row the run will use.
//
// Written by hand, the card falls a year behind the run the moment a new row lands: the numbers move
// and the sentence does not, so the screen tells a company to confirm 2026's share while the run
// would charge 2027's. One record feeds both, and the sentence cannot disagree with the arithmetic.
//
// A row that is announced but not gazetted says so in its own words, on the card and not in a
// footnote: a person is about to confirm a figure that will decide what leaves every wage, and
// "this is not published yet" is the fact they need before they press it.
export function insuranceCard(band, lang = 'ar') {
  const ar = lang !== 'en';
  const pct = (bp) => {
    const n = Number(bp) / 100;
    return `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, '')}%`;
  };
  const money = (cents) => (Number(cents) / 100).toLocaleString('en-US');
  const year = String(band.from || '').slice(0, 4);
  const announced = band.announced_at || null;
  const gazetted = band.gazetted !== false;
  return {
    employee_pct: pct(band.employee_rate_bp),
    employer_pct: pct(band.employer_rate_bp),
    min: money(band.min_base_cents),
    max: money(band.max_base_cents),
    from: band.from,
    year,
    gazetted,
    announced_at: announced,
    source_url: band.source_url || null,
    default_line: ar
      ? `النسبة الافتراضية هي نسبة ${year}: ${pct(band.employee_rate_bp)} على العامل و${pct(band.employer_rate_bp)} على صاحب العمل، وأجر الاشتراك من ${money(band.min_base_cents)} إلى ${money(band.max_base_cents)} جنيهًا، سارية من ${band.from}. أكّدها لشركتك قبل أول ترحيل، ولو مكتب التأمينات بيطبّق نسبة تانية حطها هنا.`
      : `The default is the ${year} figure: ${pct(band.employee_rate_bp)} for the employee and ${pct(band.employer_rate_bp)} for the employer, with the insured wage from ${money(band.min_base_cents)} to ${money(band.max_base_cents)} EGP, in force from ${band.from}. Confirm it for your company before the first run, and enter a different figure if your insurance office applies one.`,
    gazette_line: gazetted
      ? null
      : (ar
        ? `الأرقام دي من إعلان الهيئة${announced ? ` بتاريخ ${announced}` : ''}، ولسه مش منشورة في الجريدة الرسمية — راجعها قبل ما تأكّد.`
        : `These figures come from the authority's announcement${announced ? ` of ${announced}` : ''} and are not yet published in the Official Gazette. Check them before you confirm.`),
    source_line: ar
      ? `المصدر: ${band.source_ar}${announced ? ` (${announced})` : ''}.`
      : `Source: ${band.source_en}${announced ? ` (${announced})` : ''}.`,
  };
}

// The row that covers a payroll month. A month no row covers is refused rather than paid on last
// year's numbers: a wage figure that quietly came from the wrong year is the defect this prevents.
export function insurancePeriodFor(period, table = INSURANCE_PERIODS) {
  const month = `${String(period || '').slice(0, 7)}-01`;
  if (!/^\d{4}-\d{2}-01$/.test(month)) return null;
  return table.find((r) => month >= r.from && (!r.to || month <= r.to)) || null;
}

// One employee's month. gross is what the contract says; insurance is the employee's own
// share (the employer's share is a separate cost and is not netted off the payslip), and
// tax is charged on gross less that share.
export function computePayslip({ gross_cents, insured = true }, rates = PAYROLL_RATES) {
  const gross = Math.max(0, Math.round(Number(gross_cents) || 0));
  let insurance = 0;
  let base = 0;
  if (insured && rates.insurance && rates.insurance.employee_rate_bp) {
    base = Math.min(Math.max(gross, rates.insurance.min_base_cents || 0), rates.insurance.max_base_cents || gross);
    insurance = Math.round((base * rates.insurance.employee_rate_bp) / 10000);
  }
  const monthlyTaxable = gross - insurance;
  // Article 8 of the income tax law: the annual net income is rounded down to the nearest ten
  // pounds before the table is applied. Ten pounds is 1,000 piastres.
  const annualBeforeRounding = monthlyTaxable * 12 - (rates.personal_exemption_cents || 0);
  const annualTaxable = Math.floor(Math.max(0, annualBeforeRounding) / 1000) * 1000;
  const tax = Math.max(0, Math.round(annualTax(annualTaxable, rates.brackets || []) / 12));
  return { gross_cents: gross, insurance_base_cents: base, insurance_cents: insurance, tax_cents: tax, net_cents: gross - insurance - tax };
}

// The employee's insurance share is the company's to set, because the branch rates a company's
// insurance office applies can differ from the law's single figure. The default is the law's 9%,
// and a run will not post until the owner has confirmed the rate for this company: a wage figure
// that quietly came from a default is the kind of number nobody notices until an inspection.
export const INSURANCE_KEYS = {
  employee: 'insurance_employee_share_bp',
  employer: 'insurance_employer_share_bp',
  confirmedAt: 'insurance_rate_confirmed_at',
  confirmedBy: 'insurance_rate_confirmed_by',
};

const readSetting = async (db, companyId, key) => {
  const row = await db.prepare('SELECT value FROM company_settings WHERE company_id = ? AND key = ?').get(companyId, key);
  return row ? row.value : null;
};

export async function insuranceSettings(db, companyId, band = PAYROLL_RATES.insurance) {
  const fallback = band;
  const num = (raw, def) => {
    const n = Number(raw);
    return raw == null || raw === '' || !Number.isFinite(n) ? def : Math.round(n);
  };
  return {
    employee_bp: num(await readSetting(db, companyId, INSURANCE_KEYS.employee), fallback.employee_rate_bp),
    employer_bp: num(await readSetting(db, companyId, INSURANCE_KEYS.employer), fallback.employer_rate_bp),
    confirmed_at: await readSetting(db, companyId, INSURANCE_KEYS.confirmedAt),
    confirmed_by: await readSetting(db, companyId, INSURANCE_KEYS.confirmedBy),
    is_default: (await readSetting(db, companyId, INSURANCE_KEYS.employee)) == null,
    min_base_cents: fallback.min_base_cents,
    max_base_cents: fallback.max_base_cents,
  };
}

// Setting the rate is a company decision, so it is recorded with who made it and when, next to the
// numbers, and the confirmation is part of the same write.
export async function setInsuranceRate(db, companyId, { employee_bp, employer_bp }, actor) {
  await setTenant(db, companyId);
  const employee = Math.round(Number(employee_bp));
  const employer = Math.round(Number(employer_bp));
  if (!Number.isFinite(employee) || employee < 0 || employee > 5000) throw new Error('insurance_rate_out_of_range');
  if (!Number.isFinite(employer) || employer < 0 || employer > 5000) throw new Error('insurance_rate_out_of_range');
  const at = await nowIso();
  const before = await insuranceSettings(db, companyId);
  await tx(db, async () => {
    const put = async (key, value) => {
      const there = await db.prepare('SELECT 1 AS x FROM company_settings WHERE company_id = ? AND key = ?').get(companyId, key);
      if (there) await db.prepare('UPDATE company_settings SET value = ? WHERE company_id = ? AND key = ?').run(String(value), companyId, key);
      else await db.prepare('INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?)').run(companyId, key, String(value));
    };
    await put(INSURANCE_KEYS.employee, employee);
    await put(INSURANCE_KEYS.employer, employer);
    await put(INSURANCE_KEYS.confirmedAt, at);
    await put(INSURANCE_KEYS.confirmedBy, actor || 'owner');
    await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                      VALUES (?, 'company_settings', ?, 'insurance_rate', ?, ?, ?)`)
      .run(companyId, companyId, actor || 'owner', at,
        JSON.stringify({ from: { employee_bp: before.employee_bp, employer_bp: before.employer_bp }, to: { employee_bp: employee, employer_bp: employer } }));
  });
  return await insuranceSettings(db, companyId);
}

export async function ensurePayrollAccounts(db, companyId, actor) {
  const wanted = [
    [SALARY_EXPENSE, 'الرواتب والأجور', 'Salaries and wages', 'expense', '53', 'debit'],
    [EMPLOYER_INSURANCE_EXPENSE, 'تأمينات صاحب العمل', "Employer's social insurance", 'expense', '5306', 'debit'],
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
         boolFlag(db, input.insured !== false && input.insured !== '0'), boolFlag(db, true), await nowIso());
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
  const band = insurancePeriodFor(period);
  if (!band) throw new Error('payroll_insurance_period_unpublished');
  const ins = await insuranceSettings(db, companyId, band);
  if (!ins.confirmed_at) throw new Error('payroll_insurance_unconfirmed');
  // The company's confirmed share replaces the law's default for this company, and the employer's
  // share is charged on the same insured base.
  const effective = {
    ...rates,
    insurance: { ...band, employee_rate_bp: ins.employee_bp, min_base_cents: ins.min_base_cents, max_base_cents: ins.max_base_cents },
  };
  await ensurePayrollAccounts(db, companyId, actor);
  const employees = await listEmployees(db, companyId, { activeOnly: true });
  if (!employees.length) throw new Error('payroll_no_employees');
  const existing = await db.prepare('SELECT * FROM v_payroll_runs WHERE period = ?').get(period);
  if (existing && existing.status === 'posted') throw new Error('payroll_already_posted');

  const slips = employees.map((e) => ({ employee: e, ...computePayslip({ gross_cents: e.gross_cents, insured: e.insured }, effective) }));
  const gross = slips.reduce((s, x) => s + x.gross_cents, 0);
  const insurance = slips.reduce((s, x) => s + x.insurance_cents, 0);
  const tax = slips.reduce((s, x) => s + x.tax_cents, 0);
  const net = slips.reduce((s, x) => s + x.net_cents, 0);
  // The employer's share is the company's own cost: it is charged on the same insured base and
  // posted to its own expense line, never taken out of the employee's wage.
  const employerInsurance = slips.reduce((sum, x) => sum + (x.insurance_base_cents ? Math.round((x.insurance_base_cents * ins.employer_bp) / 10000) : 0), 0);

  const [y, m] = period.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

  // The claim and the posting are one transaction, and the period row is locked inside it. The
  // earlier shape claimed the period in one transaction and posted the entry in a later one, which
  // left a window: a second request read the run row as 'draft' (the status only changes at the very
  // end), took the row lock, took the id, and posted a second entry for the same month. The books
  // carried two salary expenses for one month and the run row still said one. Measured on the
  // deployed build: 2 of 4 concurrent attempts doubled the month.
  //
  // Two things close it. The row lock is held until this transaction commits, so the second request
  // waits and then reads the status the first one committed - the only read that decides anything.
  // And the entry carries the run's id in source_id, so the database itself refuses a second payroll
  // entry for the same run (ux_payroll_one_entry_per_run, migration 029) even if a code path we have
  // not thought of gets that far.
  const ts = await nowIso();
  let out;
  try {
    out = await tx(db, async () => {
      // A read outside a lock decides nothing: it is kept only to refuse an obviously posted month
      // without computing the slips. The decision is the locked read below.
      const locked = db.driver === 'postgres'
        ? await db.prepare('SELECT id, status FROM payroll_runs WHERE company_id = ? AND period = ? FOR UPDATE').get(companyId, period)
        : await db.prepare('SELECT id, status FROM payroll_runs WHERE company_id = ? AND period = ?').get(companyId, period);
      let runId;
      if (locked) {
        if (locked.status === 'posted') throw new Error('payroll_already_posted');
        runId = Number(locked.id);
      } else {
        const info = await db.prepare(`INSERT INTO payroll_runs (company_id, period, status, gross_cents, insurance_cents, tax_cents, net_cents, employer_insurance_cents, journal_entry_id, created_at)
                                       VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, NULL, ?)`)
          .run(companyId, period, gross, insurance, tax, net, employerInsurance, ts);
        runId = Number(info.lastInsertRowid);
      }

      const entry = await postEntry(db, companyId, {
        date: lastDay,
        memo: `رواتب ${period}`,
        source: 'payroll',
        source_id: runId,
        lines: [
          { account_code: SALARY_EXPENSE, debit_cents: gross, description: `رواتب ${period}` },
          { account_code: EMPLOYER_INSURANCE_EXPENSE, debit_cents: employerInsurance, description: `تأمينات صاحب العمل ${period}` },
          { account_code: TAX_PAYABLE, credit_cents: tax, description: `ضريبة كسب العمل ${period}` },
          { account_code: INSURANCE_PAYABLE, credit_cents: insurance + employerInsurance, description: `تأمينات ${period} (${ins.employee_bp / 100}% عامل + ${ins.employer_bp / 100}% صاحب عمل)` },
          { account_code: NET_PAYABLE, credit_cents: net, description: `صافي مستحقات ${period}` },
        ].filter((l) => l.debit_cents || l.credit_cents),
      }, actor);

      await db.prepare(`UPDATE payroll_runs SET status='posted', gross_cents=?, insurance_cents=?, tax_cents=?, net_cents=?, employer_insurance_cents=?, journal_entry_id=? WHERE id=?`)
        .run(gross, insurance, tax, net, employerInsurance, entry.id, runId);
      await db.prepare('DELETE FROM payroll_lines WHERE run_id = ?').run(runId);
      for (const s of slips) {
        await db.prepare(`INSERT INTO payroll_lines (company_id, run_id, employee_id, gross_cents, insurance_cents, tax_cents, net_cents)
                          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(companyId, runId, s.employee.id, s.gross_cents, s.insurance_cents, s.tax_cents, s.net_cents);
      }
      return { runId, entry };
    });
  } catch (err) {
    // The database's own refusal is the same answer as the locked read's: this month is posted.
    if (/unique|duplicate key/i.test(String((err && err.message) || ''))) throw new Error('payroll_already_posted');
    throw err;
  }
  const { runId, entry } = out;
  return { run_id: runId, entry_id: entry.id, entry_no: entry.entry_no, gross_cents: gross, insurance_cents: insurance,
           employer_insurance_cents: employerInsurance, tax_cents: tax, net_cents: net, lines: slips.length };
}
