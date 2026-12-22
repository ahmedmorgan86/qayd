// The aging screen: one row per party, four buckets, and a sentence that says what the age is
// counted from. A report that shows "over 90 days" without saying from what is a report that makes
// the reader assume a due date that does not exist in this product yet.
import { L, fmtDate, fmtDayFirst, dateHint } from './i18n.js';
import { esc } from './ui.js';
import { fmtMoney } from './money.js';
import * as C from './components.js';

const BUCKET_LABEL = (lang, i) => [
  L(lang, '0-30 يوم', '0-30 days'),
  L(lang, '31-60 يوم', '31-60 days'),
  L(lang, '61-90 يوم', '61-90 days'),
  L(lang, 'أكثر من 90', 'Over 90'),
][i];

export function agingBody({ lang, report }) {
  const side = report.side;
  const tabs = [
    { key: 'all', label: L(lang, 'الكل', 'All') },
    { key: 'receivable', label: L(lang, 'مستحق لنا', 'Owed to us') },
    { key: 'payable', label: L(lang, 'مستحق علينا', 'Owed by us') },
  ];
  const nameOf = (r) => (lang === 'en' ? r.name_en || r.name_ar : r.name_ar);
  const rowsFor = (list) => list.map((r) => [
    `<a href="/partners/${esc(String(r.partner_id))}">${esc(nameOf(r))}</a>`,
    `<span class="q-muted q-small">${esc(String(r.documents))}</span>`,
    ...['b0', 'b1', 'b2', 'b3'].map((b) => (r[b] ? `<span class="q-num">${esc(fmtMoney(r[b]))}</span>` : `<span class="q-num q-muted">—</span>`)),
    `<span class="q-num"><b>${esc(fmtMoney(r.total))}</b></span>`,
    // A credit balance sits in its own column: it is money owed to the other side, not a smaller
    // amount to collect, and adding it into a bucket would read as if the invoice were still open.
    r.credit ? `<span class="q-num">${esc(fmtMoney(r.credit))}</span>` : `<span class="q-num q-muted">—</span>`,
  ]);
  const table = (list) => C.table({
    caption: null,
    columns: [
      { label: L(lang, 'الطرف', 'Party') },
      { label: L(lang, 'مستندات', 'Docs') },
      ...[0, 1, 2, 3].map((i) => ({ label: BUCKET_LABEL(lang, i), num: true })),
      { label: L(lang, 'الإجمالي', 'Total'), num: true },
      { label: L(lang, 'رصيد دائن', 'Credit'), num: true },
    ],
    rows: rowsFor(list),
  });
  const receivables = report.rows.filter((r) => r.side === 'receivable');
  const payables = report.rows.filter((r) => r.side === 'payable');
  const showReceivable = side !== 'payable';
  const showPayable = side !== 'receivable';
  const none = C.emptyState({
    title: L(lang, 'لا يوجد رصيد مفتوح', 'Nothing open'),
    body: L(lang, 'كل الفواتير الصادرة حتى هذا اليوم مسددة أو مُعدومة بإشعار دائن.',
      'Every invoice issued up to this day is paid or cancelled by a credit note.'),
  });
  return `<div class="card">
    <form method="get" action="/reports/aging" class="actions" style="flex-wrap:wrap;margin:0">
      <label for="aging-as-of" style="margin:0">${esc(L(lang, 'كما في', 'As of'))}</label>
      <input id="aging-as-of" type="text" inputmode="numeric" autocomplete="off" name="as-of" value="${esc(fmtDayFirst(report.asOf))}" placeholder="${esc(dateHint(lang))}">
      <input type="hidden" name="side" value="${esc(side)}">
      <button class="btn sm" type="submit">${esc(L(lang, 'عرض', 'Show'))}</button>
    </form>
    <div class="actions" style="margin-top:var(--s1)">
      ${tabs.map((t) => (t.key === side
        ? `<span class="chip" style="border:1px solid var(--brand);color:var(--brand)">${esc(t.label)}</span>`
        : `<a class="chip" href="/reports/aging?as-of=${esc(report.asOf)}&side=${esc(t.key)}">${esc(t.label)}</a>`)).join('')}
    </div>
    <p class="q-muted q-small" style="margin-top:var(--s1)">${esc(L(lang,
      `العمر محسوب من تاريخ الفاتورة حتى ${fmtDate(report.asOf, lang)}، وليس من تاريخ استحقاق: قيد لا يسجّل شروط دفع بعد. الرصيد المفتوح هو إجمالي المستند ناقص ما سُدد عليه وناقص إشعارات الدائن الصادرة ضده.`,
      `The age is counted from the invoice date to ${fmtDate(report.asOf, lang)}, not from a due date: Qayd does not record payment terms yet. The open balance is the document total less what has been paid against it and less the credit notes issued against it. A negative balance is a credit - money the other side is owed - and it is shown in its own column instead of being left out, so the total here and the receivable account in the ledger agree.`))}</p>
  </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    ${C.kpi({ label: L(lang, 'مستحق لنا', 'Owed to us'), value: fmtMoney(report.bySide.receivable.all) })}
    ${C.kpi({ label: L(lang, 'مستحق علينا', 'Owed by us'), value: fmtMoney(report.bySide.payable.all) })}
    ${C.kpi({ label: L(lang, 'أرصدة دائنة للعملاء', 'Credits we owe customers'), value: fmtMoney(report.credits.receivable) })}
    ${C.kpi({ label: L(lang, 'الصافي', 'Net'), value: fmtMoney(report.bySide.receivable.all - report.credits.receivable - report.bySide.payable.all + report.credits.payable) })}
    ${C.kpi({ label: L(lang, 'مستندات مفتوحة', 'Open documents'), value: String(report.documentCount) })}
  </div>
  ${showReceivable ? C.card({
    title: L(lang, 'مستحق لنا — أعمار ديون العملاء', 'Owed to us — customer aging'),
    body: receivables.length ? table(receivables) : none,
  }) : ''}
  ${showPayable ? C.card({
    title: L(lang, 'مستحق علينا — أعمار ديون الموردين', 'Owed by us — supplier aging'),
    body: payables.length ? table(payables) : none,
  }) : ''}`;
}
