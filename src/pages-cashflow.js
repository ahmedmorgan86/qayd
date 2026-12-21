// The cash-flow screen: the three sections, the months, and the check against the trial balance.
// The check is printed on the screen rather than hidden, because a closing balance that does not
// agree with the books is the one thing on this page a person must not miss.
import { L, fmtDate, fmtDayFirst, fmtPeriod, dateHint } from './i18n.js';
import { esc } from './ui.js';
import { fmtMoney } from './money.js';
import * as C from './components.js';

export function cashFlowBody({ lang, report }) {
  const section = (key, title) => {
    const rows = report.sections[key];
    const total = report.totals[key];
    return C.card({
      title,
      body: rows.length ? `${C.table({
        caption: null,
        columns: [
          { label: L(lang, 'الحساب', 'Account') },
          { label: L(lang, 'المبلغ', 'Amount'), num: true },
        ],
        rows: rows.map((r) => [
          `<span class="mono">${esc(r.code)}</span> ${esc(lang === 'en' ? r.name_en : r.name_ar)}`,
          `<span class="q-num">${esc(fmtMoney(r.amount))}</span>`,
        ]),
        foot: `<tr><td>${esc(L(lang, 'صافي', 'Net'))}</td><td class="q-num"><b>${esc(fmtMoney(total))}</b></td></tr>`,
      })}` : `<p class="q-muted">${esc(L(lang, 'لا حركة نقدية في هذا البند خلال الفترة.', 'No cash movement in this section during the period.'))}</p>`,
    });
  };
  return `<div class="card">
    <form method="get" action="/reports/cash-flow" class="actions" style="flex-wrap:wrap;margin:0">
      <label for="cf-from" style="margin:0">${esc(L(lang, 'من', 'From'))}</label>
      <input id="cf-from" type="text" inputmode="numeric" autocomplete="off" name="from" value="${esc(fmtDayFirst(report.from))}" placeholder="${esc(dateHint(lang))}">
      <label for="cf-to" style="margin:0">${esc(L(lang, 'إلى', 'To'))}</label>
      <input id="cf-to" type="text" inputmode="numeric" autocomplete="off" name="to" value="${esc(fmtDayFirst(report.to))}" placeholder="${esc(dateHint(lang))}">
      <button class="btn sm" type="submit">${esc(L(lang, 'عرض', 'Show'))}</button>
    </form>
    <p class="q-muted q-small" style="margin-top:var(--s1)">${esc(L(lang,
      'النقدية المقصودة هي الخزينة والبنوك فقط، والحركة بين الخزينة والبنك ليست تدفقًا نقديًا. التصنيف يتبع طبيعة الحساب المقابل: الإيرادات والمصروفات والعملاء والالتزامات المتداولة تشغيلية، والأصول الثابتة استثمارية، وحقوق الملكية والقروض طويلة الأجل تمويلية.',
      'Cash here means the cash box and the banks only, and a move between them is not a cash flow. The section follows the counterpart account: revenue, expenses, receivables and current liabilities are operating; fixed assets are investing; equity and long-term debt are financing.'))}</p>
  </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    ${C.kpi({ label: L(lang, 'رصيد أول الفترة', 'Opening balance'), value: fmtMoney(report.opening) })}
    ${C.kpi({ label: L(lang, 'صافي التدفق', 'Net change'), value: fmtMoney(report.netChange) })}
    ${C.kpi({ label: L(lang, 'رصيد آخر الفترة', 'Closing balance'), value: fmtMoney(report.closing) })}
    ${C.kpi({ label: L(lang, 'مطابقة ميزان المراجعة', 'Agrees with the trial balance'),
      value: report.check.agrees ? L(lang, 'مطابق', 'Agrees') : L(lang, 'مختلف', 'Does not agree'),
      note: report.check.agrees ? '' : L(lang, `الميزان يقول ${fmtMoney(report.check.fromTrialBalance)}`, `The trial balance says ${fmtMoney(report.check.fromTrialBalance)}`) })}
  </div>
  ${section('operating', L(lang, 'التشغيل', 'Operating'))}
  ${section('investing', L(lang, 'الاستثمار', 'Investing'))}
  ${section('financing', L(lang, 'التمويل', 'Financing'))}
  ${C.card({
    title: L(lang, 'شهرًا بشهر', 'Month by month'),
    body: report.months.length ? C.table({
      caption: null,
      columns: [
        { label: L(lang, 'الشهر', 'Month') },
        { label: L(lang, 'التشغيل', 'Operating'), num: true },
        { label: L(lang, 'الاستثمار', 'Investing'), num: true },
        { label: L(lang, 'التمويل', 'Financing'), num: true },
        { label: L(lang, 'الصافي', 'Net'), num: true },
        { label: L(lang, 'الرصيد', 'Balance'), num: true },
      ],
      rows: report.months.map((m) => [
        esc(fmtPeriod(m.month, lang)),
        `<span class="q-num">${esc(fmtMoney(m.operating))}</span>`,
        `<span class="q-num">${esc(fmtMoney(m.investing))}</span>`,
        `<span class="q-num">${esc(fmtMoney(m.financing))}</span>`,
        `<span class="q-num">${esc(fmtMoney(m.net))}</span>`,
        `<span class="q-num"><b>${esc(fmtMoney(m.closing))}</b></span>`,
      ]),
    }) : C.emptyState({
      title: L(lang, 'لا حركة نقدية في الفترة', 'No cash movement in this period'),
      body: L(lang, 'لم تُرحَّل أي قيود على الخزينة أو البنوك بين هذين التاريخين.', 'No entry touching the cash box or the banks was posted between these two dates.'),
    }),
  })}`;
}
