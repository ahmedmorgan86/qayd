// Exporting a report: the same rows the screen shows, as a workbook, a CSV, or a print
// page the browser turns into a PDF.
//
// The rules this file keeps:
//  · A cell is data. Text that starts with = + - @ is written so a spreadsheet reads it as
//    text, never as a formula somebody else's file can run.
//  · A limit is stated with its number, not discovered as a timeout: past the cap the
//    answer says how many rows there are and what to narrow.
//  · The workbook and the print page carry the company, the period and the moment they were
//    made, because a report that cannot be dated cannot be filed.
import { todayIsoCairo } from './i18n.js';
import * as AG from './aging.js';
import * as CF from './cashflow.js';
import * as GL from './generalledger.js';
import * as ER from './eta-report.js';
import * as VY from './vat-year.js';
import { ETA_STATE_LABEL } from './i18n.js';
import { workbookBuffer } from './xlsx.js';
import * as L from './ledger.js';

export const EXPORT_LIMITS = { rowsPerSheet: 50000, rowsTotal: 100000, printRows: 10000 };

export class ExportLimitError extends Error {
  constructor(code, messageAr, messageEn, numbers = {}) {
    super(messageEn || code);
    this.code = code;
    this.messageAr = messageAr;
    this.messageEn = messageEn;
    this.numbers = numbers;
  }
}

// ---------- the reports ----------
const cents = (value) => Number(value || 0) / 100;
const nameOf = (row, lang) => (lang === 'en' ? row.name_en : row.name_ar) || row.name_ar || row.name_en;

export const REPORTS = {
  'trial-balance': {
    title: ['ميزان المراجعة', 'Trial balance'],
    build: async (db, companyId, query) => {
      const asOf = query['as-of'] || todayIsoCairo();
      const tb = await L.trialBalance(db, companyId, asOf);
      return {
        subtitle: [`حتى ${asOf}`, `As of ${asOf}`],
        sheets: (lang) => [{
          name: lang === 'en' ? 'Trial balance' : 'ميزان المراجعة',
          columns: [
            { label: lang === 'en' ? 'Code' : 'الكود', width: 10 },
            { label: lang === 'en' ? 'Account' : 'الحساب', width: 34 },
            { label: lang === 'en' ? 'Debit' : 'مدين', type: 'money', width: 16 },
            { label: lang === 'en' ? 'Credit' : 'دائن', type: 'money', width: 16 },
          ],
          rows: [
            ...tb.rows.map((r) => [r.code, nameOf(r, lang), cents(r.debit), cents(r.credit)]),
            ['', lang === 'en' ? 'Total' : 'الإجمالي', cents(tb.totalDebit), cents(tb.totalCredit)],
          ],
        }],
      };
    },
  },
  income: {
    title: ['قائمة الدخل', 'Income statement'],
    build: async (db, companyId, query) => {
      const period = query.period || (await L.defaultPeriod(db, companyId));
      const range = L.periodRange(period);
      const stmt = await L.incomeStatement(db, companyId, range.from, range.to);
      return {
        subtitle: [`${range.from} — ${range.to}`, `${range.from} — ${range.to}`],
        sheets: (lang) => [{
          name: lang === 'en' ? 'Income statement' : 'قائمة الدخل',
          columns: [
            { label: lang === 'en' ? 'Code' : 'الكود', width: 10 },
            { label: lang === 'en' ? 'Account' : 'الحساب', width: 34 },
            { label: lang === 'en' ? 'Section' : 'القسم', width: 14 },
            { label: lang === 'en' ? 'Amount' : 'المبلغ', type: 'money', width: 16 },
          ],
          rows: [
            ...stmt.revenue.map((r) => [r.code, nameOf(r, lang), lang === 'en' ? 'Revenue' : 'إيرادات', cents(r.balance)]),
            ...stmt.expense.map((r) => [r.code, nameOf(r, lang), lang === 'en' ? 'Expense' : 'مصروفات', cents(r.balance)]),
            ['', lang === 'en' ? 'Total revenue' : 'إجمالي الإيرادات', '', cents(stmt.totalRevenue)],
            ['', lang === 'en' ? 'Total expenses' : 'إجمالي المصروفات', '', cents(stmt.totalExpense)],
            ['', lang === 'en' ? 'Net' : 'صافي', '', cents(stmt.net)],
          ],
        }],
      };
    },
  },
  'balance-sheet': {
    title: ['الميزانية العمومية', 'Balance sheet'],
    build: async (db, companyId, query) => {
      const asOf = query['as-of'] || todayIsoCairo();
      const bs = await L.balanceSheet(db, companyId, asOf);
      return {
        subtitle: [`حتى ${asOf}`, `As of ${asOf}`],
        sheets: (lang) => [{
          name: lang === 'en' ? 'Balance sheet' : 'الميزانية',
          columns: [
            { label: lang === 'en' ? 'Code' : 'الكود', width: 10 },
            { label: lang === 'en' ? 'Account' : 'الحساب', width: 34 },
            { label: lang === 'en' ? 'Section' : 'القسم', width: 14 },
            { label: lang === 'en' ? 'Amount' : 'المبلغ', type: 'money', width: 16 },
          ],
          rows: [
            ...bs.assets.map((r) => [r.code, nameOf(r, lang), lang === 'en' ? 'Assets' : 'أصول', cents(r.balance)]),
            ...bs.liabilities.map((r) => [r.code, nameOf(r, lang), lang === 'en' ? 'Liabilities' : 'التزامات', cents(r.balance)]),
            ...bs.equity.map((r) => [r.code, nameOf(r, lang), lang === 'en' ? 'Equity' : 'حقوق ملكية', cents(r.balance)]),
            ['', lang === 'en' ? 'Total assets' : 'إجمالي الأصول', '', cents(bs.totalAssets)],
            ['', lang === 'en' ? 'Total liabilities and equity' : 'إجمالي الالتزامات وحقوق الملكية', '', cents(bs.totalLiabilities + bs.totalEquity)],
          ],
        }],
      };
    },
  },
  vat: {
    title: ['الإقرار الضريبي', 'VAT summary'],
    build: async (db, companyId, query) => {
      const period = query.period || (await L.defaultPeriod(db, companyId));
      const vat = await L.vatReport(db, companyId, period);
      return {
        subtitle: [period, period],
        sheets: (lang) => [{
          name: lang === 'en' ? 'VAT' : 'الإقرار',
          columns: [
            { label: lang === 'en' ? 'Item' : 'البند', width: 34 },
            { label: lang === 'en' ? 'Rate' : 'النسبة', width: 12 },
            { label: lang === 'en' ? 'Base' : 'الوعاء', type: 'money', width: 16 },
            { label: lang === 'en' ? 'Tax' : 'الضريبة', type: 'money', width: 16 },
          ],
          rows: [
            ...vat.outRate.map((r) => [lang === 'en' ? 'Output VAT' : 'ضريبة المخرجات', `${r.rate_bp / 100}%`, cents(r.base), cents(r.tax)]),
            ...vat.inRate.map((r) => [lang === 'en' ? 'Input VAT' : 'ضريبة المدخلات', `${r.rate_bp / 100}%`, cents(r.base), cents(r.tax)]),
            [lang === 'en' ? 'Output tax' : 'ضريبة المخرجات', '', '', cents(vat.outputTax)],
            [lang === 'en' ? 'Input tax' : 'ضريبة المدخلات', '', '', cents(vat.inputTax)],
            [lang === 'en' ? 'Net due' : 'الصافي المستحق', '', '', cents(vat.net)],
            [lang === 'en' ? 'Matches the ledger' : 'مطابق للدفاتر', '', '', vat.reconciles ? (lang === 'en' ? 'yes' : 'نعم') : (lang === 'en' ? 'no' : 'لا')],
          ],
        }],
      };
    },
  },
  aging: {
    title: ['أعمار الديون', 'Aging'],
    build: async (db, companyId, query) => {
      const asOf = query['as-of'] || todayIsoCairo();
      const side = ['all', 'receivable', 'payable'].includes(query.side) ? query.side : 'all';
      const report = await AG.agingReport(db, companyId, { asOf, side });
      return {
        subtitle: [`حتى ${asOf}`, `As of ${asOf}`],
        sheets: (lang) => [{
          name: lang === 'en' ? 'Aging' : 'أعمار الديون',
          columns: [
            { label: lang === 'en' ? 'Party' : 'الطرف', width: 30 },
            { label: lang === 'en' ? 'Side' : 'الجهة', width: 12 },
            { label: '0-30', type: 'money', width: 14 },
            { label: '31-60', type: 'money', width: 14 },
            { label: '61-90', type: 'money', width: 14 },
            { label: lang === 'en' ? 'Over 90' : 'أكثر من 90', type: 'money', width: 14 },
            { label: lang === 'en' ? 'Total' : 'الإجمالي', type: 'money', width: 14 },
            { label: lang === 'en' ? 'Credit' : 'رصيد دائن', type: 'money', width: 14 },
          ],
          rows: [
            ...report.rows.map((r) => [nameOf(r, lang),
              r.side === 'receivable' ? (lang === 'en' ? 'Owed to us' : 'مستحق لنا') : (lang === 'en' ? 'Owed by us' : 'مستحق علينا'),
              cents(r.b0), cents(r.b1), cents(r.b2), cents(r.b3), cents(r.total), cents(r.credit)]),
            ['', lang === 'en' ? 'Total' : 'الإجمالي', cents(report.totals.b0), cents(report.totals.b1),
              cents(report.totals.b2), cents(report.totals.b3), cents(report.totals.all), cents(report.credits.all)],
          ],
        }],
      };
    },
  },
  'cash-flow': {
    title: ['التدفقات النقدية', 'Cash flow'],
    build: async (db, companyId, query) => {
      const to = query.to || todayIsoCairo();
      const from = query.from || `${to.slice(0, 4)}-01-01`;
      const report = await CF.cashFlow(db, companyId, { from, to });
      return {
        subtitle: [`${from} — ${to}`, `${from} — ${to}`],
        sheets: (lang) => [{
          name: lang === 'en' ? 'Cash flow' : 'التدفقات النقدية',
          columns: [
            { label: lang === 'en' ? 'Section' : 'البند', width: 18 },
            { label: lang === 'en' ? 'Account' : 'الحساب', width: 34 },
            { label: lang === 'en' ? 'Amount' : 'المبلغ', type: 'money', width: 16 },
          ],
          rows: [
            ...['operating', 'investing', 'financing'].flatMap((key) => {
              const title = key === 'operating' ? (lang === 'en' ? 'Operating' : 'التشغيل')
                : key === 'investing' ? (lang === 'en' ? 'Investing' : 'الاستثمار')
                  : (lang === 'en' ? 'Financing' : 'التمويل');
              return [
                ...report.sections[key].map((r) => [title, `${r.code} ${nameOf(r, lang)}`, cents(r.amount)]),
                [title, lang === 'en' ? 'Net' : 'صافي', cents(report.totals[key])],
              ];
            }),
            [lang === 'en' ? 'Opening' : 'رصيد أول الفترة', '', cents(report.opening)],
            [lang === 'en' ? 'Net change' : 'صافي التدفق', '', cents(report.netChange)],
            [lang === 'en' ? 'Closing' : 'رصيد آخر الفترة', '', cents(report.closing)],
            [lang === 'en' ? 'Agrees with the trial balance' : 'مطابق لميزان المراجعة', '',
              report.check.agrees ? (lang === 'en' ? 'yes' : 'نعم') : (lang === 'en' ? 'no' : 'لا')],
          ],
        }],
      };
    },
  },
  ledger: {
    title: ['دفتر الأستاذ العام', 'General ledger'],
    build: async (db, companyId, query) => {
      const to = query.to || todayIsoCairo();
      const from = query.from || `${to.slice(0, 7)}-01`;
      const code = query.code || null;
      const book = await GL.generalLedger(db, companyId, { from, to, code });
      return {
        subtitle: [`${from} — ${to}`, `${from} — ${to}`],
        sheets: (lang) => [{
          name: lang === 'en' ? 'General ledger' : 'دفتر الأستاذ',
          columns: [
            { label: lang === 'en' ? 'Account' : 'الحساب', width: 30 },
            { label: lang === 'en' ? 'Date' : 'التاريخ', width: 12 },
            { label: lang === 'en' ? 'Entry' : 'القيد', width: 14 },
            { label: lang === 'en' ? 'Description' : 'البيان', width: 34 },
            { label: lang === 'en' ? 'Debit' : 'مدين', type: 'money', width: 14 },
            { label: lang === 'en' ? 'Credit' : 'دائن', type: 'money', width: 14 },
            { label: lang === 'en' ? 'Balance' : 'الرصيد', type: 'money', width: 14 },
          ],
          rows: book.accounts.flatMap((a) => {
            const name = `${a.code} ${nameOf(a, lang)}`;
            return [
              [name, '', '', lang === 'en' ? 'Opening balance' : 'رصيد أول الفترة', '', '', cents(a.opening)],
              ...a.entries.map((e) => [name, e.date, `JE-${e.year}-${String(e.entry_no).padStart(4, '0')}`,
                e.description || e.memo || '', cents(e.debit), cents(e.credit), cents(e.balance)]),
              [name, '', '', lang === 'en' ? 'Closing balance' : 'الرصيد الختامي', cents(a.debit), cents(a.credit), cents(a.closing)],
            ];
          }),
        }],
      };
    },
  },
  eta: {
    title: ['حالة الإرسال للمصلحة', 'Submission to the authority'],
    build: async (db, companyId, query) => {
      const to = query.to || todayIsoCairo();
      const from = query.from || `${to.slice(0, 4)}-01-01`;
      const state = query.state || null;
      const report = await ER.etaReport(db, companyId, { from, to, state });
      return {
        subtitle: [`${from} — ${to}`, `${from} — ${to}`],
        sheets: (lang) => [{
          name: lang === 'en' ? 'Submission' : 'الإرسال للمصلحة',
          columns: [
            { label: lang === 'en' ? 'Document' : 'المستند', width: 16 },
            { label: lang === 'en' ? 'Date' : 'التاريخ', width: 12 },
            { label: lang === 'en' ? 'Party' : 'الطرف', width: 28 },
            { label: lang === 'en' ? 'Total' : 'الإجمالي', type: 'money', width: 14 },
            { label: lang === 'en' ? 'State' : 'الحالة', width: 20 },
            { label: lang === 'en' ? 'Reason' : 'السبب', width: 40 },
          ],
          rows: report.rows.map((r) => [
            r.doc_no || '', r.issue_datetime, nameOf(r, lang), cents(r.total_cents),
            (ETA_STATE_LABEL[r.state] || {})[lang === 'en' ? 'en' : 'ar'] || r.state,
            r.reason ? (r.reason.kind === 'error' ? r.reason.text : (r.reason.items || []).map((m) => (lang === 'en' ? m.en : m.ar)).join(' · ')) : '',
          ]),
        }],
      };
    },
  },
  'vat-year': {
    title: ['ضريبة القيمة المضافة للسنة', 'VAT for the year'],
    build: async (db, companyId, query) => {
      const year = query.year || todayIsoCairo().slice(0, 4);
      const report = await VY.vatYear(db, companyId, year);
      return {
        subtitle: [year, year],
        sheets: (lang) => [{
          name: lang === 'en' ? 'VAT year' : 'الضريبة للسنة',
          columns: [
            { label: lang === 'en' ? 'Month' : 'الشهر', width: 12 },
            { label: lang === 'en' ? 'Sales before VAT' : 'مبيعات قبل الضريبة', type: 'money', width: 16 },
            { label: lang === 'en' ? 'Purchases before VAT' : 'مشتريات قبل الضريبة', type: 'money', width: 16 },
            { label: lang === 'en' ? 'Output tax' : 'ضريبة المخرجات', type: 'money', width: 14 },
            { label: lang === 'en' ? 'Input tax' : 'ضريبة المدخلات', type: 'money', width: 14 },
            { label: lang === 'en' ? 'Net' : 'الصافي', type: 'money', width: 14 },
          ],
          rows: [
            ...report.months.map((m) => [m.period, cents(m.salesBase), cents(m.purchaseBase), cents(m.outputTax), cents(m.inputTax), cents(m.net)]),
            [lang === 'en' ? 'Year' : 'السنة', cents(report.totals.salesBase), cents(report.totals.purchaseBase),
              cents(report.totals.outputTax), cents(report.totals.inputTax), cents(report.totals.net)],
          ],
        }],
      };
    },
  },
  'cost-centers': {
    title: ['مراكز التكلفة', 'Cost centres'],
    build: async (db, companyId, query) => {
      const period = query.period || (await L.defaultPeriod(db, companyId));
      const report = await L.costCenterReport(db, companyId, period);
      return {
        subtitle: [`${report.from} — ${report.to}`, `${report.from} — ${report.to}`],
        sheets: (lang) => [{
          name: lang === 'en' ? 'Cost centres' : 'مراكز التكلفة',
          columns: [
            { label: lang === 'en' ? 'Code' : 'الكود', width: 10 },
            { label: lang === 'en' ? 'Centre' : 'المركز', width: 28 },
            { label: lang === 'en' ? 'Revenue' : 'إيراد', type: 'money', width: 16 },
            { label: lang === 'en' ? 'Expense' : 'مصروف', type: 'money', width: 16 },
            { label: lang === 'en' ? 'Net' : 'الصافي', type: 'money', width: 16 },
          ],
          rows: [
            ...report.lines.map((l) => [l.code || '', nameOf(l, lang), cents(l.revenue), cents(l.expense), cents(l.net)]),
            ['', lang === 'en' ? 'Total' : 'الإجمالي', cents(report.totalRevenue), cents(report.totalExpense), cents(report.totalNet)],
          ],
        }],
      };
    },
  },
};

export function isReport(kind) {
  return Object.prototype.hasOwnProperty.call(REPORTS, kind);
}

// ---------- limits ----------
export function assertWithinLimits(sheets, format) {
  const rows = sheets.reduce((n, s) => n + s.rows.length, 0);
  const biggest = sheets.reduce((n, s) => Math.max(n, s.rows.length), 0);
  if (biggest > EXPORT_LIMITS.rowsPerSheet) {
    throw new ExportLimitError('export_too_large',
      `الورقة تحتوي ${biggest} صفًا، والحد ${EXPORT_LIMITS.rowsPerSheet}. ضيّق الفترة وصدّرها على دفعات.`,
      `A sheet holds ${biggest} rows and the limit is ${EXPORT_LIMITS.rowsPerSheet}. Narrow the period and export it in parts.`,
      { rows: biggest, limit: EXPORT_LIMITS.rowsPerSheet });
  }
  if (rows > EXPORT_LIMITS.rowsTotal) {
    throw new ExportLimitError('export_too_large',
      `الإجمالي ${rows} صفًا، والحد ${EXPORT_LIMITS.rowsTotal}. ضيّق الفترة وصدّرها على دفعات.`,
      `The export holds ${rows} rows and the limit is ${EXPORT_LIMITS.rowsTotal}. Narrow the period and export it in parts.`,
      { rows, limit: EXPORT_LIMITS.rowsTotal });
  }
  if (format === 'print' && rows > EXPORT_LIMITS.printRows) {
    throw new ExportLimitError('export_too_large_print',
      `الطباعة محدودة بـ ${EXPORT_LIMITS.printRows} صفًا وهذا التقرير فيه ${rows}. صدّر Excel، أو ضيّق الفترة.`,
      `Printing is limited to ${EXPORT_LIMITS.printRows} rows and this report has ${rows}. Export Excel, or narrow the period.`,
      { rows, limit: EXPORT_LIMITS.printRows });
  }
  return rows;
}

// ---------- CSV ----------
// A cell that a spreadsheet would run as a formula gets a leading apostrophe: the value is
// kept, the execution is not. Quotes are doubled, as CSV requires.
export function csvCell(value, { numeric = false } = {}) {
  let text = value === null || value === undefined ? '' : String(value);
  // The apostrophe is for text a spreadsheet would run as a formula. A number is not a formula, and
  // a negative amount written as '-400.00 is read by Excel as text: the column stops adding up and
  // the file is quietly wrong. Money arrives here already checked to be a number.
  if (!numeric && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function csvText(sheets) {
  const sheet = sheets[0];
  const lines = [sheet.columns.map((c) => csvCell(c.label)).join(',')];
  // Money keeps two decimals in the file too: a column of 1000 and 1000.5 reads as one
  // amount typed twice, and the accountant has to check every row by hand.
  const cell = (value, column) => (column && column.type === 'money' && typeof value === 'number'
    ? csvCell(value.toFixed(2), { numeric: true })
    : csvCell(value));
  for (const row of sheet.rows) lines.push(row.map((v, i) => cell(v, sheet.columns[i])).join(','));
  // The BOM is what makes Excel open Arabic as Arabic instead of mojibake.
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

// ---------- print / PDF ----------
export function printHtml({ sheets, title, subtitle, company, lang, generatedAt }) {
  const ar = lang !== 'en';
  const sheet = sheets[0];
  const money = (value) => (typeof value === 'number'
    ? new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
    : value ?? '');
  const head = sheet.columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('');
  const body = sheet.rows.map((row) => `<tr>${row.map((v, i) => `<td${sheet.columns[i] && sheet.columns[i].type === 'money' ? ' class="n"' : ''}>${escapeHtml(money(v))}</td>`).join('')}</tr>`).join('');
  return `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head>
<meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "Segoe UI", Tahoma, "Noto Naskh Arabic", system-ui, sans-serif; color: #111; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 1px solid #ddd; padding-bottom: 8px; margin-bottom: 12px; }
  h1 { font-size: 18px; margin: 0; }
  .meta { font-size: 12px; color: #555; text-align: ${ar ? 'left' : 'right'}; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { padding: 6px 8px; border-bottom: 1px solid #e5e5e5; text-align: ${ar ? 'right' : 'left'}; }
  th { background: #f6f6f6; font-weight: 700; }
  td.n { font-variant-numeric: tabular-nums; text-align: ${ar ? 'left' : 'right'}; direction: ltr; }
  tr:last-child td { font-weight: 700; border-top: 2px solid #999; }
  .bar { margin: 0 0 12px; }
  .bar button { font: inherit; padding: 6px 14px; border: 1px solid #bbb; background: #fff; border-radius: 6px; cursor: pointer; }
  @media print { .bar { display: none; } }
</style></head><body>
<div class="bar"><button type="button" data-print>${ar ? 'طباعة / حفظ PDF' : 'Print / save PDF'}</button></div><script>document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-print]');if(b){e.preventDefault();window.print();}});</script>
<header><div><h1>${escapeHtml(title)}</h1><div class="meta">${escapeHtml(subtitle || '')}</div></div>
<div class="meta">${escapeHtml(company || '')}<br>${escapeHtml(generatedAt)}</div></header>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
</body></html>`;
}

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function workbook(sheets) {
  return workbookBuffer(sheets);
}

// The three buttons every report carries. The same query the screen was opened with travels
// into the export, so what is downloaded is what was being looked at.
export function exportBar(lang, kind, params = {}) {
  const ar = lang !== 'en';
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
  const href = (format) => {
    const q = new URLSearchParams(search);
    q.set('format', format);
    return `/reports/${kind}/export?${q.toString()}`;
  };
  const link = (format, label) => `<a class="btn ghost small" href="${href(format)}" style="margin-inline-start:8px">${label}</a>`;
  // The same workbook, built away from the request. A report big enough to make the browser wait is
  // the reason this exists: the person is sent to the queue screen, which watches it and hands over
  // the file, instead of a tab that hangs until the server gives up.
  const hidden = [...search.entries()]
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`).join('');
  const background = `<form method="post" action="/reports/${escapeHtml(kind)}/export-async" style="display:inline;margin-inline-start:8px">
      <input type="hidden" name="format" value="xlsx"><input type="hidden" name="ui" value="1">${hidden}
      <button class="btn ghost small" type="submit">${ar ? 'في الخلفية' : 'In the background'}</button>
    </form>`;
  return `<div class="q-page-actions" style="margin:0 0 var(--s1)">
    ${link('xlsx', ar ? 'Excel' : 'Excel')}${link('csv', ar ? 'CSV' : 'CSV')}${link('print', ar ? 'طباعة / PDF' : 'Print / PDF')}${background}
  </div>`;
}
