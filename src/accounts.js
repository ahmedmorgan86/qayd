// One place that knows what an account code is. Everything else - the ledger, inventory, payroll,
// the reports, the seed, the screens - asks here by meaning instead of writing a number down, so
// renumbering the chart is a change to this file and nothing else.
//
// The values are the codes Qayd's chart uses today. The workbook's own numbering is written beside
// each one in HANDS_CODE so a switch is a one-line change per account rather than a search.
export const ACCOUNTS = {
  // assets
  cash: '1100',
  banks: '1110',
  ar: '1200',
  inventory: '1300',
  vatInput: '1400',
  // liabilities
  payable: '2100',
  vatOutput: '2200',
  payrollTax: '2300',
  socialInsurance: '2400',
  // equity
  capital: '3100',
  retained: '3200',
  openingEquity: '3200',
  // revenue
  sales: '4100',
  serviceRevenue: '4200',
  salesReturns: '4900',
  // expenses
  cogs: '5100',
  admin: '5200',
  selling: '5300',
  bankCharges: '5500',
};

// The workbook's code for each of the accounts above, by the workbook's own name.
export const HANDS_CODE = {
  cash: '1101',
  banks: '1102',
  ar: '1103',
  inventory: '1105',
  vatInput: '110801',
  payable: '2101',
  vatOutput: '210501',
  payrollTax: '210502',
  socialInsurance: '210503',
  capital: '3101',
  retained: '310301',
  openingEquity: '310301',
  sales: '4101',
  serviceRevenue: '4201',
  salesReturns: '4102',
  cogs: '51',
  admin: '53',
  selling: '52',
  bankCharges: '540102',
};

// Which accounts a report treats as revenue, as cost, and so on: a report asks for the meaning,
// not for a code, so it keeps working when a code moves.
export const REVENUE_KEYS = ['sales', 'serviceRevenue'];
export const COST_KEYS = ['cogs'];
export const codesFor = (keys, table = ACCOUNTS) => keys.map((k) => table[k]).filter(Boolean);
