// The plans, in one place. A price is edited here and nowhere else: the pricing page, the
// signup and the trial all read this list.
export const PLANS = [
  {
    code: 'starter',
    nameAr: 'المبتدئ',
    nameEn: 'Starter',
    egpPerMonth: 450,
    blurbAr: 'لمن يبدأ الدفاتر الآن',
    blurbEn: 'For a business starting its books',
    featuresAr: ['فاتورة واحدة كل شهر بلا حد', 'دليل حسابات وقيود يومية', 'الإقرار الضريبي والتقارير', 'مستخدم واحد'],
    featuresEn: ['Unlimited invoices', 'Chart of accounts and journal entries', 'VAT return and reports', 'One user'],
  },
  {
    code: 'growth',
    nameAr: 'النمو',
    nameEn: 'Growth',
    egpPerMonth: 950,
    blurbAr: 'لشركة فيها محاسب وأكثر من فرع',
    blurbEn: 'For a company with an accountant and branches',
    featuresAr: ['كل ما في المبتدئ', 'ثلاثة مستخدمين', 'مراكز التكلفة والفترات', 'المخزون والفروع'],
    featuresEn: ['Everything in Starter', 'Three users', 'Cost centres and periods', 'Stock and branches'],
  },
  {
    code: 'pro',
    nameAr: 'الاحترافي',
    nameEn: 'Pro',
    egpPerMonth: 1900,
    blurbAr: 'لشركة تُصدر بكثافة وتحتاج ربطًا كاملًا',
    blurbEn: 'For heavy invoicing and full integration',
    featuresAr: ['كل ما في النمو', 'مستخدمون بلا حد', 'نقطة البيع والرواتب', 'ربط المصلحة والتوقيع'],
    featuresEn: ['Everything in Growth', 'Unlimited users', 'Point of sale and payroll', 'ETA integration and signing'],
  },
];

export const TRIAL_DAYS = 30;

export const planByCode = (code) => PLANS.find((p) => p.code === code) || null;
export const defaultPlan = () => PLANS[0];
