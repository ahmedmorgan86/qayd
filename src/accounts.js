// One place that knows what an account code is. Everything else - the ledger, inventory, payroll,
// the reports, the seed, the screens - asks here by meaning instead of writing a number down, so
// renumbering the chart is a change to this file and nothing else.
//
// The values are the workbook's own codes, taken literally. Where the workbook's account is a
// header with no detail under it that a posting could use, the meaning points at the detail
// account: either one the workbook already has with a general name, or one of the system accounts
// below, which say in their note that they are the product's and not the workbook's.
export const ACCOUNTS = {
  // assets
  cash: '110101',          // workbook: الخزينة الرئيسية
  banks: '110201',         // workbook: بنك (1) - حساب جاري
  ar: '110309',            // system: under 1103 العملاء
  inventory: '110509',     // system: under 1105 المخزون
  vatInput: '110801',      // workbook
  // The withholding tax a company keeps back from a service supplier's invoice (خصم وإضافة). It
  // sits here until the monthly 41 pays it to the authority.
  withholdingTax: '110802', // workbook
  // liabilities
  payable: '210112',       // system: under 2101 الموردون
  vatOutput: '210501',     // workbook
  payrollTax: '210502',    // workbook
  socialInsurance: '210503', // workbook
  netPayable: '210507',    // system: under 2105 التزامات ضريبية وتأمينية
  // equity
  capital: '310101',       // workbook: رأس مال المالك
  retained: '310301',      // workbook: أرباح (خسائر) مرحّلة
  openingEquity: '310301',
  // revenue
  sales: '410108',         // system: under 4101 المبيعات
  serviceRevenue: '420105', // system: under 4201 الإيرادات الأخرى
  salesReturns: '410201',  // workbook: مردودات المبيعات
  // expenses
  cogs: '510501',          // system: under 51
  admin: '530601',         // system: under 53
  employerInsurance: '530602', // system: under 5306 — the employer's own insurance share
  stockAdjustment: '530603', // system: under 5306 — the cost of what a count found missing
  selling: '520201',       // system: under 52
  bankCharges: '540102',   // workbook
};

// The workbook leaves the balance side empty on a header («—»). A header still needs a side in the
// table, and the side of a header is the side of the accounts under it: assets and expenses are
// debit, everything else credit.
export const sideFor = (type, side) => (side === 'debit' || side === 'credit' ? side : (type === 'asset' || type === 'expense' ? 'debit' : 'credit'));

export const SYSTEM_NOTE = 'حساب نظام — مش من ملف HANDS';

// The accounts the product needs and the workbook does not carry. Each sits under the workbook's
// own parent, at the end of that parent's children, and carries SYSTEM_NOTE so a reader can tell
// it was added by the product rather than taken from the workbook.
export const SYSTEM_ACCOUNTS = [
  { code: '110309', name_ar: 'العملاء - حساب عام', name_en: 'Customers - general', type: 'asset', postable: true, normal_side: 'debit', parent_code: '1103' },
  { code: '110509', name_ar: 'المخزون - حساب عام', name_en: 'Inventory - general', type: 'asset', postable: true, normal_side: 'debit', parent_code: '1105' },
  { code: '210112', name_ar: 'الموردون - حساب عام', name_en: 'Suppliers - general', type: 'liability', postable: true, normal_side: 'credit', parent_code: '2101' },
  { code: '410108', name_ar: 'مبيعات - حساب عام', name_en: 'Sales - general', type: 'revenue', postable: true, normal_side: 'credit', parent_code: '4101' },
  { code: '420105', name_ar: 'إيرادات خدمات - حساب عام', name_en: 'Service revenue - general', type: 'revenue', postable: true, normal_side: 'credit', parent_code: '4201' },
  { code: '210507', name_ar: 'مستحقات الموظفين', name_en: 'Net payable to staff', type: 'liability', postable: true, normal_side: 'credit', parent_code: '2105' },
  { code: '5105', name_ar: 'تكلفة البضاعة المباعة', name_en: 'Cost of goods sold', type: 'expense', postable: false, normal_side: 'debit', parent_code: '51' },
  { code: '510501', name_ar: 'تكلفة البضاعة المباعة', name_en: 'Cost of goods sold', type: 'expense', postable: true, normal_side: 'debit', parent_code: '5105' },
  { code: '5202', name_ar: 'مصروفات بيع أخرى', name_en: 'Other selling expenses', type: 'expense', postable: false, normal_side: 'debit', parent_code: '52' },
  { code: '520201', name_ar: 'مصروفات بيع أخرى', name_en: 'Other selling expenses', type: 'expense', postable: true, normal_side: 'debit', parent_code: '5202' },
  { code: '5306', name_ar: 'مصروفات إدارية أخرى', name_en: 'Other administrative expenses', type: 'expense', postable: false, normal_side: 'debit', parent_code: '53' },
  { code: '530601', name_ar: 'مصروفات إدارية أخرى', name_en: 'Other administrative expenses', type: 'expense', postable: true, normal_side: 'debit', parent_code: '5306' },
  { code: '530602', name_ar: 'تأمينات صاحب العمل', name_en: "Employer's social insurance", type: 'expense', postable: true, normal_side: 'debit', parent_code: '5306' },
  { code: '530603', name_ar: 'فروق الجرد', name_en: 'Stock count differences', type: 'expense', postable: true, normal_side: 'debit', parent_code: '5306' },
];

// The workbook's code for each meaning, before the detail accounts above were chosen. Kept so a
// reader can see which workbook account each meaning came from.
export const HANDS_CODE = {
  cash: '1101', banks: '1102', ar: '1103', inventory: '1105', vatInput: '110801',
  payable: '2101', vatOutput: '210501', payrollTax: '210502', socialInsurance: '210503',
  capital: '3101', retained: '310301', openingEquity: '310301', sales: '4101',
  serviceRevenue: '4201', salesReturns: '4102', cogs: '51', admin: '53', selling: '52',
  bankCharges: '540102',
};

// Which accounts a report treats as revenue: a report asks for the meaning, not for a code, so it
// keeps working when a code moves.
export const REVENUE_KEYS = ['sales', 'serviceRevenue'];
export const COST_KEYS = ['cogs'];
export const codesFor = (keys, table = ACCOUNTS) => keys.map((k) => table[k]).filter(Boolean);
