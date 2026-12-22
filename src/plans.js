// The plans, in one place. A price is edited here and nowhere else: the pricing page, the
// signup and the trial all read this list.
//
// A card sells only what a customer can use on the site today. Anything not built yet sits
// in `comingAr`/`comingEn`, which the page prints under its own "coming" label, outside the
// list of what the plan buys. When inventory, point of sale, payroll or the ETA link ships,
// the feature moves up into `featuresAr`/`featuresEn` on the day it works.
export const PLANS = [
  {
    code: 'starter',
    nameAr: 'المبتدئ',
    nameEn: 'Starter',
    egpPerMonth: 450,
    priceConfirmed: true,
    companies: 1,
    users: 1,
    // A company always has its main branch, so a plan that cannot use stock still has one.
    branches: 1,
    blurbAr: 'لمن يبدأ الدفاتر الآن',
    blurbEn: 'For a business starting its books',
    featuresAr: [
      'دليل حسابات وقيود يومية',
      'فواتير بيع وشراء وإشعارات دائنة',
      'الإقرار الضريبي والتقارير',
      'طباعة الفواتير وحفظ PDF من المتصفح',
      'شركة واحدة ومستخدم واحد',
    ],
    featuresEn: [
      'Chart of accounts and journal entries',
      'Sales and purchase invoices and credit notes',
      'VAT return and reports',
      'Invoice printing, saved as PDF from the browser',
      'One company and one user',
    ],
    comingAr: [],
    comingEn: [],
  },
  {
    code: 'growth',
    nameAr: 'النمو',
    nameEn: 'Growth',
    egpPerMonth: 950,
    priceConfirmed: true,
    companies: 3,
    users: 3,
    branches: 3,
    blurbAr: 'لشركة فيها محاسب وأكثر من مركز تكلفة',
    blurbEn: 'For a company with an accountant and cost centres',
    featuresAr: [
      'كل ما في المبتدئ',
      'ثلاث شركات وثلاثة مستخدمين',
      'مراكز التكلفة',
      'إغلاق الفترات',
      'المخزون وثلاثة فروع',
      'الخزينة والورديات',
    ],
    featuresEn: [
      'Everything in Starter',
      'Three companies and three users',
      'Cost centres',
      'Period close',
      'Stock and three branches',
      'Cash drawer and shifts',
    ],
    comingAr: [],
    comingEn: [],
  },
  {
    code: 'pro',
    nameAr: 'الاحترافي',
    nameEn: 'Pro',
    egpPerMonth: 1900,
    priceConfirmed: true,
    companies: 10,
    users: null,
    branches: null,
    // The line said "for heavy invoicing", and invoicing is in every plan: it sold the one thing
    // that does not change between them. What changes is the number of people, the branches, and
    // the two modules only this plan opens.
    blurbAr: 'لفريق أكبر من 3، أو شركة بتصرف مرتبات أو بتستخدم نقطة بيع',
    blurbEn: 'For a team larger than 3, or a company running payroll or a till',
    featuresAr: [
      'كل ما في النمو',
      'عشر شركات ومستخدمون بلا حد',
      'فروع بلا حد',
      'نقطة البيع',
      'المساعد داخل التطبيق',
      'الرواتب ومسير الرواتب',
    ],
    featuresEn: [
      'Everything in Growth',
      'Ten companies and unlimited users',
      'Branches with no limit',
      'Point of sale',
      'The in-app assistant',
      'Payroll and payslips',
    ],
    // Payroll is sold on this plan as of 21 Dec: the tax table is read from Law 7 of 2024 and the
    // insurance shares from Law 148 of 2019 Article 19 (src/payroll.js, PAYROLL_RATES.verified),
    // and a run posts one balanced entry once the company confirms its own insurance rate. That
    // confirmation is a step a customer takes, not a module waiting to exist, so payroll reads as
    // included with the condition printed under the grid. The authority link stays optional: a
    // customer can issue, print and export invoices without ever switching it on.
    // Not sold yet, and each line says what it is waiting for. The customer portal needs a link
    // secret the installation has not been given. WhatsApp needs a provider and a number the
    // owner has not chosen.
    comingAr: [
      'بوابة العميل — محتاجة مفتاح روابط (QAYD_LINK_SECRET) يتظبط على السيرفر',
      'رسائل واتساب — محتاجة مزوّد ورقم مرسل معتمد من صاحب الحساب',
      'الإرسال المباشر للمصلحة — الكود بيبعت فعلاً (POST على documentsubmissions) بس مفيش اعتماد ولا تجربة حقيقية على بيئة المصلحة بعد',
    ],
    comingEn: [
      'Customer portal — needs a link secret (QAYD_LINK_SECRET) set on the server',
      'WhatsApp messages — needs a provider and a sending number the account owner approves',
      'Direct submission to the authority — the code really posts to documentsubmissions, but there are no credentials and no real run against the authority yet',
    ],
  },
];

// What each plan switches on, as the product reads it. The cards above sell these in words; this is
// the list the screens are held to, so a page cannot promise a module the gate does not enforce. A
// feature belongs to the cheapest plan that includes it, and every plan above that includes it too.
export const FEATURES = {
  cost_centres: { ar: 'مراكز التكلفة', en: 'Cost centres', plan: 'growth' },
  period_close: { ar: 'إغلاق الفترات', en: 'Period close', plan: 'growth' },
  stock: { ar: 'المخزون والفروع', en: 'Stock and branches', plan: 'growth' },
  cash_drawer: { ar: 'الخزينة والورديات', en: 'Cash drawer and shifts', plan: 'growth' },
  pos: { ar: 'نقطة البيع', en: 'Point of sale', plan: 'pro' },
  assistant: { ar: 'المساعد داخل التطبيق', en: 'The in-app assistant', plan: 'pro' },
  payroll: { ar: 'الرواتب ومسير الرواتب', en: 'Payroll and payslips', plan: 'pro' },
};

const PLAN_RANK = { starter: 0, growth: 1, pro: 2 };

// The features a plan opens. A plan code the product does not know - and a company with no plan at
// all, which is every company created before plans were enforced - gets everything, because taking a
// module away from a company that is using it is worse than giving one away.
export const featuresFor = (planCode) => {
  const known = Object.prototype.hasOwnProperty.call(PLAN_RANK, String(planCode));
  const rank = known ? PLAN_RANK[String(planCode)] : PLAN_RANK.pro;
  const out = new Set();
  for (const [key, f] of Object.entries(FEATURES)) {
    if (PLAN_RANK[f.plan] <= rank) out.add(key);
  }
  return out;
};

// The plan that includes a feature, so a locked screen can name what to buy instead of saying no.
export const planForFeature = (key) => planByCode((FEATURES[key] && FEATURES[key].plan) || 'pro');

export const TRIAL_DAYS = 14;

// Two numbers the product still carries and the page must not print. Neither is the owner's: the
// only message he sent about prices is his approval of 450 / 950 / 1,900 on 18 December, and the
// seat price and the ten-month year first appear ten seconds later, in the agent's own message. They
// stay here as proposals waiting for his word, and every label built from them returns nothing, so
// no page can advertise an unapproved price in the meantime.
export const EXTRA_USER_EGP = 150;
export const YEAR_PAYS_MONTHS = 10;

// The year's price and the two months it saves, computed from the monthly price so no page can
// carry a total that disagrees with the plan.
export const annualEgp = (plan) => (Number(plan.egpPerMonth) || 0) * YEAR_PAYS_MONTHS;
export const yearlySavingEgp = (plan) => (Number(plan.egpPerMonth) || 0) * (12 - YEAR_PAYS_MONTHS);

export const planByCode = (code) => PLANS.find((p) => p.code === code) || null;
export const defaultPlan = () => PLANS[0];

// What a visitor is told about money, in the owner's words (2026-12-18): a 14-day trial, no
// subscription and no payment details at signup, the first payment after the trial with a notice
// before it, and an account that goes read-only rather than dark if the trial ends unpaid.
// The number comes from TRIAL_DAYS, never typed twice: the sentence and the date a company is given
// have to be the same number, and the day they disagree is the day a customer is told the wrong thing.
export const subscriptionTerms = (lang) => lang === 'en'
  ? `Signing up creates no subscription and takes no payment details. The trial runs ${TRIAL_DAYS} days. The first payment comes after the trial, with a clear notice before it. If the trial ends without payment the account stays readable and its data stays, it is not closed.`
  : `إنشاء الحساب لا ينشئ اشتراكًا ولا يطلب أي بيانات دفع. التجربة ${TRIAL_DAYS} يومًا. أول دفعة تكون بعد نهاية التجربة، وبإشعار واضح قبلها. ولو انتهت التجربة بدون دفع، الحساب يفضل للقراءة وبياناته تفضل موجودة — مش بيتقفل.`;

// A price is shown only once someone with the authority has set it. The slot exists so the page
// has a place for the number; it does not guess one.
export const priceLabel = (plan, lang) => (plan.priceConfirmed
  ? `${plan.egpPerMonth.toLocaleString('en-US')} ${lang === 'en' ? 'EGP / month' : 'جنيه / شهر'}`
  : (lang === 'en' ? 'Price not set yet' : 'السعر لم يُحدَّد بعد'));

// The number and its unit as two pieces, because they are two sizes on the card: the figure is the
// thing the eye lands on and the unit sits small beside it. Printed as one string, "1,900 جنيه / شهر"
// broke after the slash at 1280 and the price read as two lines.
export const priceParts = (plan, lang) => (plan.priceConfirmed
  ? {
    amount: plan.egpPerMonth.toLocaleString('en-US'),
    unit: lang === 'en' ? 'EGP / month' : 'جنيه / شهر',
  }
  : { amount: lang === 'en' ? 'Price not set yet' : 'السعر لم يُحدَّد بعد', unit: '' });

// The year beside the month: what it costs, that it is ten months and not twelve, and what the
// two missing months are worth. A plan whose price is not set gets no year either.
// The year's price is not offered until the owner sets it, so the page shows the month only. The
// arithmetic above stays because the offer may come back; the label prints nothing until it does.
export const annualLabel = (plan, lang) => '';

// A seat past the plan's own limit. Pro has no user limit, so its card never needs this line.
// The seat price is enforced in the product but not advertised on the page: the number the owner
// never approved does not get printed. Saying nothing at all was the other failure - a customer
// reads a missing line as an unfinished page and has to ask. So the line says the price is on
// request, in both languages, and no figure appears until he sets one.
export const seatLabel = (lang) => (lang === 'en'
  ? 'An extra seat beyond the plan is priced on request.'
  : 'المقعد الزيادة عن حدود الباقة سعره عند الطلب.');
