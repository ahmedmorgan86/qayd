// The ETA trail on one screen: what is unsent, what is waiting and on what, what was refused and why.
import { L, fmtDate, fmtDayFirst, ETA_STATE_LABEL, dateHint } from './i18n.js';
import { esc } from './ui.js';
import { fmtMoney } from './money.js';
import * as C from './components.js';

export function etaReportBody({ lang, report }) {
  const statePill = (state) => {
    const tone = state === 'valid' ? 'ok' : state === 'submitted' ? 'info'
      : state === 'error' || state === 'invalid' || state === 'rejected' ? 'bad' : 'warn';
    return C.badge({ label: L(lang, ETA_STATE_LABEL[state]?.ar || state, ETA_STATE_LABEL[state]?.en || state), tone });
  };
  const reasonCell = (r) => {
    if (!r.reason) return `<span class="q-muted">${esc(L(lang, 'لا محاولة مسجلة', 'No attempt recorded'))}</span>`;
    if (r.reason.kind === 'error') return esc(r.reason.text);
    if (r.reason.kind === 'missing') {
      return r.reason.items.map((m) => esc(lang === 'en' ? m.en : m.ar)).join(' · ');
    }
    return '';
  };
  return `<div class="card">
    <form method="get" action="/reports/eta" class="actions" style="flex-wrap:wrap;margin:0">
      <label for="eta-from" style="margin:0">${esc(L(lang, 'من', 'From'))}</label>
      <input id="eta-from" type="text" inputmode="numeric" autocomplete="off" name="from" value="${esc(fmtDayFirst(report.from))}" placeholder="${esc(dateHint(lang))}">
      <label for="eta-to" style="margin:0">${esc(L(lang, 'إلى', 'To'))}</label>
      <input id="eta-to" type="text" inputmode="numeric" autocomplete="off" name="to" value="${esc(fmtDayFirst(report.to))}" placeholder="${esc(dateHint(lang))}">
      <label for="eta-state" style="margin:0">${esc(L(lang, 'الحالة', 'State'))}</label>
      <select id="eta-state" name="state">
        <option value="">${esc(L(lang, 'كل الحالات', 'All states'))}</option>
        ${Object.entries(ETA_STATE_LABEL).map(([k, v]) => `<option value="${esc(k)}"${report.state === k ? ' selected' : ''}>${esc(L(lang, v.ar, v.en))}</option>`).join('')}
      </select>
      <button class="btn sm" type="submit">${esc(L(lang, 'عرض', 'Show'))}</button>
    </form>
    <p class="q-muted q-small" style="margin-top:var(--s1)">${esc(L(lang,
      'السبب مأخوذ من آخر محاولة إرسال مسجلة للمستند: الناقص اللي سمّته المحاولة، أو رسالة المصلحة نفسها. مستند بلا محاولة بيقول كده، مش بيخمّن.',
      'The reason comes from the last submission attempt recorded for the document: the missing piece that attempt named, or the authority\'s own message. A document with no attempt says so rather than guessing.'))}</p>
  </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    ${C.kpi({ label: L(lang, 'لم تُرسل', 'Not submitted'), value: String(report.counts.not_submitted || 0) })}
    ${C.kpi({ label: L(lang, 'بانتظار بيانات الاعتماد', 'Waiting for credentials'), value: String(report.counts.pending_credentials || 0) })}
    ${C.kpi({ label: L(lang, 'مُرسلة أو مقبولة', 'Submitted or valid'), value: String((report.counts.submitted || 0) + (report.counts.valid || 0)) })}
    ${C.kpi({ label: L(lang, 'فشل أو مرفوضة', 'Failed or refused'), value: String((report.counts.error || 0) + (report.counts.invalid || 0) + (report.counts.rejected || 0)) })}
  </div>
  ${C.card({
    title: L(lang, 'المستندات الصادرة وحالة إرسالها', 'Issued documents and where they stand'),
    body: report.rows.length ? C.table({
      caption: null,
      columns: [
        { label: L(lang, 'المستند', 'Document') },
        { label: L(lang, 'التاريخ', 'Date') },
        { label: L(lang, 'الطرف', 'Party') },
        { label: L(lang, 'الإجمالي', 'Total'), num: true },
        { label: L(lang, 'الحالة', 'State') },
        { label: L(lang, 'السبب', 'Reason') },
      ],
      rows: report.rows.map((r) => [
        `<a class="mono" href="/invoices/${esc(String(r.id))}">${esc(r.doc_no || '—')}</a>`,
        `<span class="q-muted">${esc(fmtDate(r.issue_datetime, lang))}</span>`,
        esc(lang === 'en' ? r.name_en : r.name_ar),
        `<span class="q-num">${esc(fmtMoney(r.total_cents))}</span>`,
        statePill(r.state),
        `<span class="q-small">${reasonCell(r)}</span>`,
      ]),
    }) : C.emptyState({
      title: L(lang, 'لا مستندات صادرة في الفترة', 'No issued documents in this period'),
      body: L(lang, 'وسّع الفترة، أو أصدر فاتورة ليبدأ الإرسال.', 'Widen the period, or issue an invoice and submission can start.'),
    }),
  })}`;
}
