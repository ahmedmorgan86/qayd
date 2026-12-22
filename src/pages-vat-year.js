// The VAT year: twelve rows, one per month, and a printed page that carries the same figures.
import { L, fmtPeriod } from './i18n.js';
import { esc } from './ui.js';
import { fmtMoney } from './money.js';
import * as C from './components.js';

export function vatYearBody({ lang, report, years = [] }) {
  return `<div class="card">
    <form method="get" action="/reports/vat-year" class="actions" style="flex-wrap:wrap;margin:0">
      <label for="vy-year" style="margin:0">${esc(L(lang, 'السنة', 'Year'))}</label>
      <select id="vy-year" name="year">${years.map((y) => `<option value="${esc(y)}"${String(y) === report.year ? ' selected' : ''}>${esc(y)}</option>`).join('')}</select>
      <button class="btn sm" type="submit">${esc(L(lang, 'عرض', 'Show'))}</button>
      <a class="btn ghost sm" href="/reports/vat-year/print?year=${esc(report.year)}">${esc(L(lang, 'نسخة للطباعة', 'Printable copy'))}</a>
    </form>
    <p class="q-muted q-small" style="margin-top:var(--s1)">${esc(L(lang,
      'كل شهر هنا هو نفس تقرير الشهر اللي بتفتحه لوحده، مقروء من نفس القيود. الشهر اللي مافيهوش مستندات بيظهر بصفر، مش فاضي.',
      'Each month here is the same report the single-period screen draws, read from the same entries. A month with no documents shows zero rather than a gap.'))}</p>
  </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    ${C.kpi({ label: L(lang, 'ضريبة المخرجات', 'Output tax'), value: fmtMoney(report.totals.outputTax) })}
    ${C.kpi({ label: L(lang, 'ضريبة المدخلات', 'Input tax'), value: fmtMoney(report.totals.inputTax) })}
    ${C.kpi({ label: L(lang, 'الصافي المستحق', 'Net due'), value: fmtMoney(report.totals.net) })}
    ${C.kpi({ label: L(lang, 'مطابق للدفاتر', 'Ties to the ledger'), value: report.allReconcile ? L(lang, 'نعم', 'Yes') : L(lang, 'لا', 'No'),
      note: report.allReconcile ? '' : L(lang, 'شهر واحد على الأقل لا يطابق', 'At least one month does not agree') })}
  </div>
  ${C.card({
    title: L(lang, 'الشهور', 'Months'),
    body: C.table({
      caption: null,
      columns: [
        { label: L(lang, 'الشهر', 'Month') },
        { label: L(lang, 'مبيعات قبل الضريبة', 'Sales before VAT'), num: true },
        { label: L(lang, 'مشتريات قبل الضريبة', 'Purchases before VAT'), num: true },
        { label: L(lang, 'ضريبة المخرجات', 'Output tax'), num: true },
        { label: L(lang, 'ضريبة المدخلات', 'Input tax'), num: true },
        { label: L(lang, 'الصافي', 'Net'), num: true },
        { label: L(lang, 'مستندات', 'Documents'), num: true },
      ],
      rows: report.months.map((m) => [
        `<a href="/reports/vat?period=${esc(m.period)}">${esc(fmtPeriod(m.period, lang))}</a>`,
        `<span class="q-num">${esc(fmtMoney(m.salesBase))}</span>`,
        `<span class="q-num">${esc(fmtMoney(m.purchaseBase))}</span>`,
        `<span class="q-num">${esc(fmtMoney(m.outputTax))}</span>`,
        `<span class="q-num">${esc(fmtMoney(m.inputTax))}</span>`,
        `<span class="q-num"><b>${esc(fmtMoney(m.net))}</b></span>`,
        `<span class="q-num">${esc(String(m.documents))}</span>`,
      ]),
      foot: `<tr><td>${esc(L(lang, 'السنة', 'Year'))}</td>
        <td class="q-num">${esc(fmtMoney(report.totals.salesBase))}</td>
        <td class="q-num">${esc(fmtMoney(report.totals.purchaseBase))}</td>
        <td class="q-num">${esc(fmtMoney(report.totals.outputTax))}</td>
        <td class="q-num">${esc(fmtMoney(report.totals.inputTax))}</td>
        <td class="q-num"><b>${esc(fmtMoney(report.totals.net))}</b></td>
        <td class="q-num">${esc(String(report.documents))}</td></tr>`,
    }),
  })}`;
}

// The printed year: one A4 page, its own stylesheet, the same numbers as the screen.
export function printVatYearPage({ lang, report, company }) {
  const ar = lang !== 'en';
  const money = (c) => fmtMoney(Number(c || 0));
  return `<!doctype html>
<html lang="${lang}" dir="${ar ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<title>${esc(ar ? `ضريبة القيمة المضافة ${report.year}` : `VAT ${report.year}`)}</title>
<style>
@font-face{font-family:'Cairo';font-weight:100 900;font-display:swap;src:url('/fonts/cairo-arabic.woff2') format('woff2');
  unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC}
@font-face{font-family:'Cairo';font-weight:100 900;font-display:swap;src:url('/fonts/cairo-latin.woff2') format('woff2');
  unicode-range:U+0000-00FF}
@page{size:A4;margin:56px}
*{box-sizing:border-box}
body{margin:0;font-family:'Cairo',sans-serif;color:#101828;font-size:11pt;line-height:1.5;background:#fff}
.sheet{max-width:700px;margin:0 auto}
.head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;border-bottom:2px solid #19634d;padding-bottom:14px}
.co b{display:block;font-size:14pt;font-weight:800}
.co span{display:block;font-size:9pt;color:#475467}
.doc{text-align:end}
.doc b{display:block;font-size:14pt;font-weight:800}
.doc span{display:block;font-size:9pt;color:#475467}
table{width:100%;border-collapse:collapse;margin-top:18px;font-variant-numeric:tabular-nums}
th,td{padding:7px 8px;border-bottom:1px solid #e7eaf0;text-align:start;font-size:10pt}
th{background:#f5f6f8;font-size:9pt;color:#475467;font-weight:500}
td.n,th.n{text-align:end;white-space:nowrap}
tfoot td{font-weight:800;border-top:2px solid #101828}
.note{margin-top:14px;font-size:9pt;color:#475467}
.foot{margin-top:26px;padding-top:12px;border-top:1px solid #e7eaf0;font-size:8.5pt;color:#667085;display:flex;justify-content:space-between;gap:16px}
@media screen{body{background:#eef0f5;padding:28px}.sheet{background:#fff;padding:44px;box-shadow:0 2px 12px rgba(16,24,40,.12)}}
</style>
</head>
<body><div class="sheet">
  <div class="head">
    <div class="co"><b>${esc(ar ? company.name_ar : company.name_en)}</b>
      <span>RIN ${esc(company.rin)} · ${esc(company.activity_code || '')}</span></div>
    <div class="doc"><b>${esc(ar ? 'ضريبة القيمة المضافة' : 'Value added tax')}</b>
      <span class="mono">${esc(report.year)}</span></div>
  </div>
  <table>
    <thead><tr>
      <th>${esc(ar ? 'الشهر' : 'Month')}</th>
      <th class="n">${esc(ar ? 'مبيعات' : 'Sales')}</th>
      <th class="n">${esc(ar ? 'مشتريات' : 'Purchases')}</th>
      <th class="n">${esc(ar ? 'ض. المخرجات' : 'Output VAT')}</th>
      <th class="n">${esc(ar ? 'ض. المدخلات' : 'Input VAT')}</th>
      <th class="n">${esc(ar ? 'الصافي' : 'Net')}</th>
    </tr></thead>
    <tbody>
    ${report.months.map((m) => `<tr>
      <td>${esc(m.period)}</td>
      <td class="n">${esc(money(m.salesBase))}</td>
      <td class="n">${esc(money(m.purchaseBase))}</td>
      <td class="n">${esc(money(m.outputTax))}</td>
      <td class="n">${esc(money(m.inputTax))}</td>
      <td class="n">${esc(money(m.net))}</td>
    </tr>`).join('')}
    </tbody>
    <tfoot><tr>
      <td>${esc(ar ? 'إجمالي السنة' : 'Year total')}</td>
      <td class="n">${esc(money(report.totals.salesBase))}</td>
      <td class="n">${esc(money(report.totals.purchaseBase))}</td>
      <td class="n">${esc(money(report.totals.outputTax))}</td>
      <td class="n">${esc(money(report.totals.inputTax))}</td>
      <td class="n">${esc(money(report.totals.net))}</td>
    </tr></tfoot>
  </table>
  <p class="note">${esc(ar
    ? `محسوبة من المستندات الصادرة والقيود المرحّلة في دفاتر الشركة لسنة ${report.year}. كل شهر في هذه الورقة هو نفس تقرير الشهر على الشاشة.`
    : `Computed from the documents issued and the entries posted in the company books for ${report.year}. Each month on this sheet is the same monthly report the screen shows.`)}</p>
  <div class="foot">
    <span>${esc(ar ? 'قيد · محاسبة وفوترة إلكترونية' : 'Qayd · accounting and e-invoicing')}</span>
    <span>${esc(ar ? 'طُبعت في' : 'Printed')} <span class="mono">${esc(new Date().toISOString().slice(0, 10))}</span></span>
  </div>
</div></body></html>`;
}
