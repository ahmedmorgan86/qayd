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
    priceConfirmed: false,
    blurbAr: 'لمن يبدأ الدفاتر الآن',
    blurbEn: 'For a business starting its books',
    featuresAr: [
      'دليل حسابات وقيود يومية',
      'فواتير بيع وشراء وإشعارات دائنة',
      'الإقرار الضريبي والتقارير',
      'طباعة الفواتير وملف PDF',
      'مستخدم واحد',
    ],
    featuresEn: [
      'Chart of accounts and journal entries',
      'Sales and purchase invoices and credit notes',
      'VAT return and reports',
      'Invoice printing and PDF',
      'One user',
    ],
    comingAr: [],
    comingEn: [],
  },
  {
    code: 'growth',
    nameAr: 'النمو',
    nameEn: 'Growth',
    egpPerMonth: 950,
    priceConfirmed: false,
    blurbAr: 'لشركة فيها محاسب وأكثر من مركز تكلفة',
    blurbEn: 'For a company with an accountant and cost centres',
    featuresAr: [
      'كل ما في المبتدئ',
      'ثلاثة مستخدمين',
      'مراكز التكلفة',
      'إغلاق الفترات',
      'المخزون والفروع',
    ],
    featuresEn: [
      'Everything in Starter',
      'Three users',
      'Cost centres',
      'Period close',
      'Stock and branches',
    ],
    comingAr: [],
    comingEn: [],
  },
  {
    code: 'pro',
    nameAr: 'الاحترافي',
    nameEn: 'Pro',
    egpPerMonth: 1900,
    blurbAr: 'لشركة تُصدر بكثافة ولها فريق كبير',
    blurbEn: 'For heavy invoicing and a large team',
    featuresAr: [
      'كل ما في النمو',
      'مستخدمون بلا حد',
      'نقطة البيع',
      'الرواتب',
      'الإرسال المباشر للمصلحة (اختياري)',
    ],
    featuresEn: [
      'Everything in Growth',
      'Unlimited users',
      'Point of sale',
      'Payroll',
      'Direct submission to the authority (optional)',
    ],
    // Payroll and the authority link are built and are part of this plan. Payroll waits on one
    // thing that is not a feature: the tax and insurance rate table, which has to be read from
    // an official source before a run posts. The authority link is optional - a customer can
    // issue, print and export invoices without ever switching it on.
    comingAr: [],
    comingEn: [],
  },
];

export const TRIAL_DAYS = 30;

export const planByCode = (code) => PLANS.find((p) => p.code === code) || null;
export const defaultPlan = () => PLANS[0];

// What a visitor is told about money, in the owner's words (2026-12-18): a 30-day trial, no
// subscription and no payment details at signup, the first payment after the trial with a notice
// before it, and an account that goes read-only rather than dark if the trial ends unpaid.
export const subscriptionTerms = (lang) => lang === 'en'
  ? 'Signing up creates no subscription and takes no payment details. The trial runs 30 days. The first payment comes after the trial, with a clear notice before it. If the trial ends without payment the account stays readable and its data stays, it is not closed.'
  : 'إنشاء الحساب لا ينشئ اشتراكًا ولا يطلب أي بيانات دفع. التجربة 30 يومًا. أول دفعة تكون بعد نهاية التجربة، وبإشعار واضح قبلها. ولو انتهت التجربة بدون دفع، الحساب يفضل للقراءة وبياناته تفضل موجودة — مش بيتقفل.';

// A price is shown only once someone with the authority has set it. The slot exists so the page
// has a place for the number; it does not guess one.
export const priceLabel = (plan, lang) => (plan.priceConfirmed
  ? `${plan.egpPerMonth.toLocaleString('en-US')} ${lang === 'en' ? 'EGP / month' : 'جنيه / شهر'}`
  : (lang === 'en' ? 'Price not set yet' : 'السعر لم يُحدَّد بعد'));
