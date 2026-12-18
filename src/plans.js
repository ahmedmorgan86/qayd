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
    blurbAr: 'لمن يبدأ الدفاتر الآن',
    blurbEn: 'For a business starting its books',
    featuresAr: [
      'دليل حسابات وقيود يومية',
      'فواتير بيع وشراء وإشعارات دائنة',
      'الإقرار الضريبي والتقارير',
      'طباعة الفواتير وملف PDF',
      'شركة واحدة ومستخدم واحد',
    ],
    featuresEn: [
      'Chart of accounts and journal entries',
      'Sales and purchase invoices and credit notes',
      'VAT return and reports',
      'Invoice printing and PDF',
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
    blurbAr: 'لشركة فيها محاسب وأكثر من مركز تكلفة',
    blurbEn: 'For a company with an accountant and cost centres',
    featuresAr: [
      'كل ما في المبتدئ',
      'ثلاث شركات وثلاثة مستخدمين',
      'مراكز التكلفة',
      'إغلاق الفترات',
      'المخزون والفروع',
      'الخزينة والورديات',
    ],
    featuresEn: [
      'Everything in Starter',
      'Three companies and three users',
      'Cost centres',
      'Period close',
      'Stock and branches',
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
    blurbAr: 'لشركة تُصدر بكثافة ولها فريق كبير',
    blurbEn: 'For heavy invoicing and a large team',
    featuresAr: [
      'كل ما في النمو',
      'عشر شركات ومستخدمون بلا حد',
      'نقطة البيع',
      'المساعد داخل التطبيق',
    ],
    featuresEn: [
      'Everything in Growth',
      'Ten companies and unlimited users',
      'Point of sale',
      'The in-app assistant',
    ],
    // Payroll and the authority link are built and are part of this plan. Payroll waits on one
    // thing that is not a feature: the tax and insurance rate table, which has to be read from
    // an official source before a run posts. The authority link is optional - a customer can
    // issue, print and export invoices without ever switching it on.
    // Not sold yet, and each line says what it is waiting for. Payroll is built; its rate table
    // is not confirmed from an official source, so a run would not post. The customer portal
    // needs a link secret the installation has not been given. WhatsApp needs a provider and a
    // number the owner has not chosen.
    comingAr: [
      'الرواتب — جدول الضريبة والتأمينات بيتأكد من مصدر رسمي قبل ما يترحّل أي مسيّر',
      'بوابة العميل — محتاجة مفتاح روابط (QAYD_LINK_SECRET) يتظبط على السيرفر',
      'رسائل واتساب — محتاجة مزوّد ورقم مرسل معتمد من صاحب الحساب',
      'الإرسال المباشر للمصلحة — الكود بيبعت فعلاً (POST على documentsubmissions) بس مفيش اعتماد ولا تجربة حقيقية على بيئة المصلحة بعد',
    ],
    comingEn: [
      'Payroll — the tax and insurance tables are being confirmed from an official source before a run posts',
      'Customer portal — needs a link secret (QAYD_LINK_SECRET) set on the server',
      'WhatsApp messages — needs a provider and a sending number the account owner approves',
      'Direct submission to the authority — the code really posts to documentsubmissions, but there are no credentials and no real run against the authority yet',
    ],
  },
];

export const TRIAL_DAYS = 14;

// What a seat beyond the plan costs, and what a year costs against twelve months of it.
export const EXTRA_USER_EGP = 150;
export const YEAR_PAYS_MONTHS = 10;

export const planByCode = (code) => PLANS.find((p) => p.code === code) || null;
export const defaultPlan = () => PLANS[0];

// What a visitor is told about money, in the owner's words (2026-12-18): a 30-day trial, no
// subscription and no payment details at signup, the first payment after the trial with a notice
// before it, and an account that goes read-only rather than dark if the trial ends unpaid.
export const subscriptionTerms = (lang) => lang === 'en'
  ? 'Signing up creates no subscription and takes no payment details. The trial runs 14 days. The first payment comes after the trial, with a clear notice before it. If the trial ends without payment the account stays readable and its data stays, it is not closed.'
  : 'إنشاء الحساب لا ينشئ اشتراكًا ولا يطلب أي بيانات دفع. التجربة 14 يومًا. أول دفعة تكون بعد نهاية التجربة، وبإشعار واضح قبلها. ولو انتهت التجربة بدون دفع، الحساب يفضل للقراءة وبياناته تفضل موجودة — مش بيتقفل.';

// A price is shown only once someone with the authority has set it. The slot exists so the page
// has a place for the number; it does not guess one.
export const priceLabel = (plan, lang) => (plan.priceConfirmed
  ? `${plan.egpPerMonth.toLocaleString('en-US')} ${lang === 'en' ? 'EGP / month' : 'جنيه / شهر'}`
  : (lang === 'en' ? 'Price not set yet' : 'السعر لم يُحدَّد بعد'));
