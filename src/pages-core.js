// Pages: dashboard, chart of accounts, journal entries.
import { L, fmtDate, fmtDayFirst, fmtPeriod, fmtMonthShort, label, count, COUNT, DOC_TYPE_LABEL, ETA_STATE_LABEL, STATUS_LABEL, fmtDateTime, dateHint } from './i18n.js';
import { esc, money, pill, docList, emptyState } from './ui.js';
import * as C from './components.js';
import { fmtMoney } from './money.js';
import { unbalancedParts, unbalancedText } from './ledger.js';
import { randomUUID } from 'node:crypto';
import { driftNote } from './stock-drift.js';

// ---------- dashboard ----------
// One screen, read top to bottom: who you are, the four figures that matter this month,
// what you can do next, the two-series chart, the tax integration's real state, and the
// latest documents. Every figure on it is a query result; nothing here is a placeholder.
const KICON = {
  receipt: '<rect x="5" y="3" width="14" height="18" rx="2.4"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  cart: '<circle cx="9.5" cy="19.5" r="1.4"/><circle cx="17.5" cy="19.5" r="1.4"/><path d="M3 4.5h2.2l2.3 10.2h10.6L20.5 8H6.2"/>',
  doc: '<path d="M6.5 3h7l4.5 4.5V21H6.5z"/><path d="M13.5 3v4.5H18"/><path d="M9.5 13h5M9.5 16.5h3.5"/>',
  coins: '<ellipse cx="12" cy="6.2" rx="6.6" ry="2.9"/><path d="M5.4 6.2v5.6c0 1.6 2.9 2.9 6.6 2.9s6.6-1.3 6.6-2.9V6.2"/><path d="M5.4 11.8v5.6c0 1.6 2.9 2.9 6.6 2.9s6.6-1.3 6.6-2.9v-5.6"/>',
};
const kicon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${KICON[name]}</svg>`;

// The value axis is read off the data: the top of the scale is the series maximum rounded
// up to a round number, so every printed tick is a real magnitude and not decoration.
function niceMax(v) {
  if (!(v > 0)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  for (const s of [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10]) if (s * mag >= v) return s * mag;
  return 10 * mag;
}

const DASH_CSS = `
/* Four figures are one row, and the row is a strip: 8 between them, not 16, so the eye reads
   them as one band of numbers rather than four separate things to look at. */
.q-kpi-row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:8px 0;align-items:end}
@media (max-width:1180px){.q-kpi-row{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:600px){.q-kpi-row{grid-template-columns:minmax(0,1fr)}}
/* The four figures arrive as one band rather than four separate pops: 40ms apart, a third of a
   second each, movement only. Nothing counts up - a figure that climbs shows numbers that are not
   the figure, and these are money. A reader who asked for less motion gets the row as it is, and a
   printed page never depends on an animation to be visible. */
@media (prefers-reduced-motion: no-preference){
  .q-kpi-row > *{animation:q-kpi-in .28s cubic-bezier(.16,1,.3,1) both}
  .q-kpi-row > *:nth-child(2){animation-delay:40ms}
  .q-kpi-row > *:nth-child(3){animation-delay:80ms}
  .q-kpi-row > *:nth-child(4){animation-delay:120ms}
}
@keyframes q-kpi-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media print{.q-kpi-row > *{animation:none;opacity:1;transform:none}}
.q-dash{display:grid;grid-template-columns:minmax(0,2.4fr) minmax(0,1fr);gap:16px}
.q-dash>*{min-width:0}
@media (max-width:1180px){.q-dash{grid-template-columns:minmax(0,1fr)}}
.q-period{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;font-size:13px;color:var(--c-muted);margin:0 0 16px}
.q-period b{color:var(--c-ink)}
.q-period a{color:var(--c-brand);font-weight:700;text-decoration:none}
.q-period a:hover{text-decoration:underline}
.q-period-pick{display:inline-flex;align-items:center;gap:8px;margin:0}
.q-period-pick select{padding-block:var(--s1)}
.q-period-pick label{font-size:12px}
.q-chart{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:stretch}
/* Twelve month names do not fit in a phone-width plot, so whole months are dropped rather than
   truncated: the dropped cells keep their width (visibility, not display), so every label that
   is shown still sits over its own bar, and a word wider than its cell spills into the card's
   own padding instead of being cut. The rule is measured against the plot's width, not the
   screen's: the same screen gives the plot 620px beside the rail and 300px on a phone. */
.chart-plot{container-type:inline-size;min-width:0}
.chart-x span{text-align:center;white-space:nowrap}
@container (min-width:360px) and (max-width:719px){
  .chart-x[data-lang="ar"] span:nth-last-child(even){visibility:hidden}
}
@container (max-width:359px){
  .chart-x[data-lang="ar"] span:nth-last-child(3n+2),
  .chart-x[data-lang="ar"] span:nth-last-child(3n+3){visibility:hidden}
}
@container (min-width:192px) and (max-width:383px){
  .chart-x[data-lang="en"] span:nth-last-child(even){visibility:hidden}
}
@container (max-width:191px){
  .chart-x[data-lang="en"] span:nth-last-child(3n+2),
  .chart-x[data-lang="en"] span:nth-last-child(3n+3){visibility:hidden}
}
.q-chart svg{display:block;width:100%;height:200px}
.q-chart .grid-soft{stroke:var(--c-border);stroke-width:1;vector-effect:non-scaling-stroke}
.q-chart .grid-base{stroke:var(--c-muted);stroke-width:1;opacity:.45;vector-effect:non-scaling-stroke}
.q-chart .bar-a{fill:var(--c-brand)}
.q-chart .bar-a.now{fill:var(--c-brand-deep)}
.q-chart .bar-b{fill:var(--c-brand);opacity:.34}
.q-chart .bar-a.zero,.q-chart .bar-b.zero{opacity:.14}
.chart-x{display:grid;padding-inline:16px;font-size:11px;color:var(--c-muted);margin-top:8px;text-align:center;gap:0}
.q-chart-y{display:flex;flex-direction:column;justify-content:space-between;font-size:11px;color:var(--c-muted);font-variant-numeric:tabular-nums;text-align:end}
.q-legend{display:flex;flex-wrap:wrap;gap:16px;font-size:12px;color:var(--c-muted);margin-top:8px}
.q-legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-inline-end:8px;vertical-align:-1px;background:var(--c-brand)}
.q-legend i.b{opacity:.34}
/* Five actions stacked were a column as tall as the chart beside them, and a dashboard that
   spends its right half on buttons has less room for the numbers. They are one strip of 44
   controls above the panels: the chart keeps its width, and the ETA card takes the rail. */
.q-quick-bar{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 16px}
.q-quick-bar a{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;
  border:1px solid var(--c-border);border-radius:var(--r-in,16px);background:var(--c-surface);
  color:var(--c-ink);font-size:14px;font-weight:500;text-decoration:none}
.q-quick-bar a:hover{background:var(--c-surface-2);text-decoration:none}
.q-quick-bar svg{width:18px;height:18px;color:var(--c-muted);flex:0 0 auto}
.q-dash .q-wide{grid-column:1 / -1}
.q-quick{display:flex;flex-direction:column;gap:8px}
.q-quick a{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:8px;border-radius:8px;
  color:var(--c-ink);text-decoration:none;font-size:14px;font-weight:500}
.q-quick a:hover{background:var(--c-surface-2)}
.q-quick a svg{width:18px;height:18px;color:var(--c-muted);flex:0 0 auto}
.q-delta{font-weight:600;color:var(--c-ok)}
.q-delta.down{color:var(--c-error)}
/* The dashboard's own stylesheet is injected after the shell's, so the target floor is repeated
   here, last, for the two links this sheet draws itself: the period sentence and the company
   menu. A floor written only where it loses the cascade is a promise in a comment. */
.q-period a,.q-co-menu a{display:inline-block;vertical-align:middle;line-height:var(--lh-3,1.5);padding-block:8px}

`;

// The twelve-month chart. Every bar is a query result; the axis top is the data's own maximum.
function trendChart({ lang, series }) {
  if (!series || !series.length) return '';
  const H = 180, ROWS = 5, STEP = H / ROWS, top = STEP / 2, base = H - STEP / 2;
  const peak = Math.max(...series.map((s) => Math.max(s.revenue, s.vat)), 0) / 100;
  const max = niceMax(peak);
  const yOf = (cents) => base - ((cents / 100) / max) * (base - top);
  const w = 1000, padX = 8;
  const pitch = (w - padX * 2) / series.length;
  // Mirrored slots: the oldest month sits on the right, above its own label, and the
  // current month on the left, because the label grid below runs right to left.
  const bars = series.map((s, i) => {
    const cx = padX + pitch * (series.length - 1 - i) + pitch / 2;
    const revW = Math.min(40, Math.max(8, pitch * 0.42));
    const vatW = Math.min(18, Math.max(5, pitch * 0.18));
    const revH = Math.max(s.revenue ? 3 : 2, base - yOf(s.revenue));
    const vatH = Math.max(s.vat ? 3 : 2, base - yOf(s.vat));
    const isNow = i === series.length - 1;
    return `<rect class="bar-a${s.revenue ? '' : ' zero'}${isNow ? ' now' : ''}" x="${(cx - revW - 2).toFixed(1)}" y="${(base - revH).toFixed(1)}" width="${revW.toFixed(1)}" height="${revH.toFixed(1)}" rx="4"/>`
      + `<rect class="bar-b${s.vat ? '' : ' zero'}" x="${(cx + 2).toFixed(1)}" y="${(base - vatH).toFixed(1)}" width="${vatW.toFixed(1)}" height="${vatH.toFixed(1)}" rx="3"/>`;
  }).join('');
  const guides = [0, 1, 2, 3, 4].map((i) => `<line class="grid-soft" x1="0" y1="${(top + STEP * i).toFixed(1)}" x2="${w}" y2="${(top + STEP * i).toFixed(1)}"/>`).join('');
  const axis = [4, 3, 2, 1, 0].map((i) => `<span>${Math.round((max * i) / 4).toLocaleString('en-US')}</span>`).join('');
  // The axis names the month and nothing else, whatever years the series covers. A period label
  // that carries its year ("September 2026") is 90px in a 43px cell on a twelve-month axis at
  // 1280, so the neighbour is drawn over it; the axis thinning below assumes a short word and
  // cannot save a long one. The year is not lost: the chart says its range in words, and every
  // label keeps the full period in its title.
  const short = (p) => fmtMonthShort(p, lang);
  const firstPeriod = fmtPeriod(series[0].period, lang);
  const lastPeriod = fmtPeriod(series[series.length - 1].period, lang);
  const labels = `<div class="chart-x" data-lang="${lang}" data-periods="${series.map((s) => esc(s.period)).join(',')}" style="grid-template-columns:repeat(${series.length},minmax(0,1fr))">${series.map((s) => `<span title="${esc(fmtPeriod(s.period, lang))}">${esc(short(s.period))}</span>`).join('')}</div>`;
  return `<div class="q-chart">
    <div class="chart-plot">
      <svg viewBox="0 0 ${w} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(L(lang, `الإيرادات والضريبة، من ${firstPeriod} إلى ${lastPeriod}`, `Revenue and VAT, ${firstPeriod} to ${lastPeriod}`))}">
        ${guides}
        <line class="grid-base" x1="0" y1="${base}" x2="${w}" y2="${base}"/>
        ${bars}
      </svg>
      ${labels}
    </div>
    <div class="q-chart-y" aria-hidden="true">${axis}</div>
  </div>`;
}

const QICON = {
  receipt: KICON.receipt,
  cart: KICON.cart,
  person: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20c0-3.6 3.1-5.6 7-5.6s7 2 7 5.6"/>',
  report: '<path d="M4 20V4M4 20h16"/><rect x="7.5" y="12" width="2.6" height="5"/><rect x="12" y="9" width="2.6" height="8"/><rect x="16.5" y="6" width="2.6" height="11"/>',
};
const qicon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${QICON[name]}</svg>`;

// One screen, read top to bottom: who you are, the four figures that matter this month,
// what you can do next, the two-series chart, the tax integration's real state, and the
// latest documents. Every figure on it is a query result; nothing here is a placeholder.
// It is drawn inside the application shell on the component library, so it carries no
// stylesheet of its own beyond the chart's geometry.
export function dashboardBody({ lang, data, company, me, eta, drift = null }) {
  const { vat, docs, series } = data;
  const recent = docs.slice(0, 6);
  const revNow = series && series.length ? series[series.length - 1].revenue : 0;
  const revPrev = series && series.length > 1 ? series[series.length - 2].revenue : 0;
  const pct = revPrev > 0 ? ((revNow - revPrev) / revPrev) * 100 : null;
  const firstName = me && me.name ? String(me.name).trim().split(/\s+/)[0] : '';
  const greet = firstName
    ? L(lang, `مرحبًا بك في قيد، ${firstName}`, `Welcome to Qayd, ${firstName}`)
    : L(lang, 'مرحبًا بك في قيد', 'Welcome to Qayd');
  const quick = [
    ['/invoices/new', 'receipt', L(lang, 'إنشاء فاتورة بيع', 'New sales invoice')],
    ['/purchases/new', 'cart', L(lang, 'إنشاء فاتورة شراء', 'New purchase invoice')],
    ['/partners?kind=customer', 'person', L(lang, 'إضافة عميل', 'Add a customer')],
    ['/partners?kind=supplier', 'person', L(lang, 'إضافة مورد', 'Add a supplier')],
    ['/reports/vat', 'report', L(lang, 'تقرير ضريبي', 'VAT report')],
  ];
  const etaOk = !!(eta && eta.configured);
  const missing = (eta && eta.missing) || [];
  const kpiRow = [
    C.kpi({
      label: L(lang, 'المستحق للمصلحة', 'Net VAT due'),
      value: fmtMoney(vat.net),
      note: vat.reconciles ? L(lang, 'مطابق للدفاتر', 'Ties to the ledger') : L(lang, 'غير مطابق للدفاتر', 'Does not tie to the ledger'),
    }),
    C.kpi({ label: L(lang, 'ضريبة المشتريات', 'Input VAT'), value: fmtMoney(vat.inputTax), note: L(lang, 'من فواتير الشراء', 'From purchase invoices') }),
    C.kpi({ label: L(lang, 'ضريبة المبيعات', 'Output VAT'), value: fmtMoney(vat.outputTax), note: L(lang, 'من الفواتير الصادرة', 'From issued invoices') }),
    C.kpi({
      label: L(lang, 'مبيعات الشهر (بدون ضريبة)', 'Sales this month (net)'),
      value: fmtMoney(vat.salesBase),
      note: pct == null ? L(lang, 'لا شهر سابق للمقارنة', 'No earlier month to compare') : L(lang, 'مقارنة بالشهر السابق', 'vs last month'),
    }),
  ].join('');
  const docsCard = C.card({
    title: L(lang, 'آخر مستندات الشركة', 'Latest company documents'),
    actions: `<a href="/invoices">${esc(L(lang, 'عرض الكل', 'View all'))}</a>`,
    body: recent.length ? C.table({
      caption: L(lang, 'آخر ستة مستندات في هذه الشركة', 'The six latest documents in this company'),
      columns: [
        { label: L(lang, 'رقم المستند', 'Document') },
        { label: L(lang, 'الطرف', 'Party') },
        { label: L(lang, 'الإجمالي', 'Total'), num: true },
        { label: L(lang, 'الحالة', 'Status') },
        { label: L(lang, 'التاريخ', 'Date') },
      ],
      rows: recent.map((d) => [
        `<a href="/invoices/${d.id}"><span class="q-num">${esc(d.doc_no || L(lang, 'مسودة', 'Draft'))}</span></a>`,
        esc(lang === 'en' ? d.partner_name_en : d.partner_name_ar),
        `<span class="q-num">${esc(fmtMoney(d.total_cents))}</span>`,
        d.status === 'draft'
          ? C.badge({ label: label(STATUS_LABEL, 'draft', lang), tone: 'warn' })
          : C.badge({ label: label(ETA_STATE_LABEL, d.eta_state, lang), tone: d.eta_state === 'valid' ? 'ok' : d.eta_state === 'not_submitted' ? 'warn' : 'neutral' }),
        `<span class="q-muted">${esc(fmtDate(d.issue_datetime, lang))}</span>`,
      ]),
    }) : C.emptyState({
      title: L(lang, 'لا توجد مستندات بعد', 'No documents yet'),
      body: L(lang, 'أول فاتورة بيع تُصدر هنا، ويُرحَّل قيدها معها.', 'Your first sales invoice appears here, and its entry posts with it.'),
      action: C.button({ label: L(lang, 'فاتورة بيع جديدة', 'New sales invoice'), href: '/invoices/new', size: 'sm' }),
    }),
  });
  const etaCard = C.card({
    title: L(lang, 'حالة التكامل الضريبي', 'Tax integration state'),
    body: `<div class="q-stack">
      <div>${etaOk
        ? C.badge({ label: L(lang, 'مهيّأ للإرسال', 'Ready to submit'), tone: 'ok' })
        : C.badge({ label: L(lang, 'غير مهيّأ للإرسال', 'Not configured to submit'), tone: 'warn' })}</div>
      <div class="q-muted" style="font-size:13px">${esc(L(lang, 'التكامل مع بوابة مصلحة الضرائب المصرية', 'Integration with the Egyptian Tax Authority portal'))}${eta && eta.env ? ` · ${esc(eta.env === 'prod' ? L(lang, 'بيئة الإنتاج', 'Production') : L(lang, 'بيئة الاختبار', 'PreProd'))}` : ''}</div>
      <div style="font-size:13px">${etaOk
        ? esc(L(lang, 'بيانات الاعتماد ووكيل التوقيع محفوظة. الإرسال يتم من صفحة المستند.', 'Credentials and the signing endpoint are saved. Submitting happens from the document page.'))
        : esc(L(lang, 'ينقص: ', 'Missing: ') + (missing.length ? missing.map((m) => (lang === 'en' ? m.en : m.ar)).join(' · ') : L(lang, 'لم تُحفظ بيانات الاعتماد بعد', 'no credentials saved yet')))}</div>
      ${C.button({ label: L(lang, 'إدارة التكامل', 'Manage integration'), href: '/settings', kind: 'ghost', size: 'sm' })}
    </div>`,
  });
  return `<style>${DASH_CSS}</style>
  ${C.pageHeader({
    title: greet,
    subtitle: L(lang, 'لوحة تحكم شركتك المالية والضريبية في مكان واحد', 'Your company’s finances and tax in one place'),
    actions: `${C.button({ label: L(lang, 'فاتورة بيع جديدة', 'New sales invoice'), href: '/invoices/new' })}
      ${C.button({ label: L(lang, 'قيد يدوي', 'Manual entry'), href: '/entries/new', kind: 'ghost' })}`,
  })}
  <div class="q-period">
    <span>${esc(L(lang, 'الفترة', 'Period'))}: <b>${esc(fmtPeriod(vat.period, lang))}</b></span>
    <a href="/reports/vat?period=${esc(vat.period)}">${esc(L(lang, 'الإقرار الضريبي لهذه الفترة', 'The VAT return for this period'))}</a>
    ${/* The dashboard opens on the month of the latest posted entry, which is the same month the
         VAT return opens on. Without a picker a person could not reach another month at all, so a
         figure from a month that has been closed looked lost. The list is the same twelve months
         the chart draws. */ ''}
    <form method="get" action="/" class="q-period-pick">
      <label for="dash-period">${esc(L(lang, 'شهر تاني', 'Another month'))}</label>
      <select id="dash-period" name="period">${(series || []).slice().reverse().map((s) => `<option value="${esc(s.period)}"${s.period === vat.period ? ' selected' : ''}>${esc(fmtPeriod(s.period, lang))}</option>`).join('')}</select>
      <button class="q-btn q-btn-ghost q-btn-sm" type="submit">${esc(L(lang, 'اعرض', 'Show'))}</button>
    </form>
  </div>
  <div class="q-kpi-row">${kpiRow}</div>
  <div class="q-quick-bar">${quick.map(([href, ic, text]) => `<a href="${href}"><span>${esc(text)}</span>${qicon(ic)}</a>`).join('')}</div>
  ${driftNote({ lang, drift, style: 'margin-block:var(--s2);' })}
  <div class="q-dash">
    ${C.card({
      title: L(lang, 'الإيرادات والضريبة', 'Revenue and VAT'),
      actions: `<span class="q-muted" style="font-size:12px">${esc(L(lang, 'آخر 12 شهراً', 'Last 12 months'))}</span>`,
      body: `${trendChart({ lang, series })}
        <div class="q-legend">
          <span><i></i>${esc(L(lang, 'الإيرادات بدون ضريبة', 'Revenue, net'))}</span>
          <span><i class="b"></i>${esc(L(lang, 'الضريبة', 'VAT'))}</span>
          ${pct == null ? '' : `<span class="q-delta${pct < 0 ? ' down' : ''}"><bdi dir="ltr">${pct >= 0 ? '↑' : '↓'} ${Math.abs(pct).toFixed(1)}%</bdi> ${esc(L(lang, 'عن الشهر السابق', 'vs last month'))}</span>`}
        </div>`,
    })}
    ${etaCard}
    <div class="q-wide">${docsCard}</div>
  </div>`;
}

export function accountsBody({ lang, accounts, total = null, q = '', type = '', companyId = '', values = null }) {
  const byCode = new Map(accounts.map((a) => [String(a.code), a]));
  const depth = (account) => {
    const seen = new Set([String(account.code)]);
    let parent = String(account.parent_code || '');
    while (byCode.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = String(byCode.get(parent).parent_code || '');
    }
    return Math.min(seen.size - 1, 5);
  };
  // A chart is a tree, and a reader has to see the levels: every level steps in, a child carries a
  // connector drawn by CSS (never a glyph the font may not have), and a child that repeats its
  // parent's name also names that parent by its code so the two rows cannot be mistaken.
  const nameOf = (x) => (lang === 'en' ? x.name_en : x.name_ar);
  const rows = accounts.map((a) => {
    const d = depth(a);
    const parent = byCode.get(String(a.parent_code || ''));
    const repeats = parent && String(nameOf(parent)).trim() === String(nameOf(a)).trim();
    const lead = d === 0 ? '' : `<span class="acc-step" aria-hidden="true"></span>${repeats
      ? `<span class="acc-parent small muted">${esc(String(parent.code))} › </span>` : ''}`;
    const indent = `calc(var(--acc-step,var(--s2)) * ${d})`;
    const name = esc(nameOf(a));
    const kindPill = a.postable ? pill(L(lang, 'قابل للترحيل', 'Postable'), 'ok') : pill(L(lang, 'تجميعي', 'Header'), '');
    const sideText = L(lang, a.normal_side === 'debit' ? 'مدين' : 'دائن', a.normal_side === 'debit' ? 'Debit' : 'Credit');
    const hasKids = accounts.some((x) => String(x.parent_code || '') === String(a.code));
    return `<tr data-level="${d}" data-code="${esc(String(a.code))}"${hasKids ? ' data-parent="1"' : ''}>
    <td class="mono" style="white-space:nowrap">${esc(a.code)}</td>
    <td class="acc-name" style="padding-inline-start:${indent};--indent:${indent}">
      ${hasKids ? `<button type="button" class="acc-fold" data-fold="${esc(String(a.code))}" aria-expanded="true" aria-label="${esc(L(lang, 'اطوِ المستوى', 'Collapse this level'))}"></button>` : '<span class="acc-fold-gap" aria-hidden="true"></span>'}
      ${lead}${a.postable ? name : `<b>${name}</b>`}
      <span class="acc-meta">${kindPill}<span class="small muted">${esc(sideText)}</span></span>
    </td>
    <td class="small muted acc-col-type">${esc(L(lang,
      ({ asset: 'أصول', liability: 'التزامات', equity: 'حقوق ملكية', revenue: 'إيرادات', expense: 'مصروفات' })[a.type] || a.type,
      a.type))}</td>
    <td class="acc-col-kind">${kindPill}</td>
    <td class="small muted acc-col-side">${esc(sideText)}</td>
  </tr>`;
  }).join('');

  const filtering = Boolean(q || type);
  const filterForm = `<form method="get" action="/accounts" class="acc-filters" role="search">
      <label class="q-field acc-search">${esc(L(lang, 'ابحث بالكود أو الاسم', 'Search by code or name'))}
        <input type="search" name="q" value="${esc(q)}" placeholder="${esc(L(lang, 'مثال: 1103 أو العملاء', 'e.g. 1103 or customers'))}"></label>
      <label class="q-field">${esc(L(lang, 'النوع', 'Type'))}
        <select name="type">
          <option value="">${esc(L(lang, 'الكل', 'All'))}</option>
          ${[['asset', 'أصول', 'Assets'], ['liability', 'التزامات', 'Liabilities'], ['equity', 'حقوق ملكية', 'Equity'], ['revenue', 'إيرادات', 'Revenue'], ['expense', 'مصروفات', 'Expenses']]
            .map(([v, ar, en]) => `<option value="${v}"${type === v ? ' selected' : ''}>${esc(L(lang, ar, en))}</option>`).join('')}
        </select></label>
      <div class="q-page-actions">
        ${C.button({ type: 'submit', label: L(lang, 'تطبيق', 'Apply'), size: 'sm' })}
        ${filtering ? C.button({ href: '/accounts', label: L(lang, 'مسح', 'Clear'), kind: 'ghost', size: 'sm' }) : ''}
      </div>
    </form>`;
  return `
  <style>
    .acc-filters{display:flex;gap:var(--s2);align-items:flex-end;flex-wrap:wrap;margin-bottom:var(--s2)}
    .acc-filters .acc-search{flex:1 1 240px}
    .acc-fold{width:20px;height:20px;border:0;background:transparent;color:var(--c-muted);cursor:pointer;
      display:inline-grid;place-items:center;margin-inline-end:var(--s1);vertical-align:middle}
    .acc-fold::before{content:"";width:7px;height:7px;border-inline-end:1.5px solid currentColor;border-bottom:1.5px solid currentColor;
      transform:rotate(45deg);transition:transform .12s ease}
    .acc-fold[aria-expanded="false"]::before{transform:rotate(-45deg)}
    .acc-fold-gap{display:inline-block;width:20px;margin-inline-end:var(--s1)}
    @media(max-width:600px){.acc-fold{width:16px}.acc-fold-gap{width:16px}}
    .account-layout{grid-template-columns:minmax(0,2fr) minmax(0,1fr)}
    /* A chart is a couple of hundred rows: inside a card that grows with it, the page became
       fifteen thousand pixels tall and the rest of the screen was a scroll away. The list scrolls
       inside its own frame, with the header staying put so the columns keep their names. */
    .fa-period-pick{display:flex;gap:var(--s2)}
    .fa-period-pick select{flex:1 1 8rem}
    .account-table-scroll{overflow-x:auto;max-height:min(60vh, 34rem);overflow-y:auto;overscroll-behavior:contain}
    .account-table thead th{position:sticky;inset-block-start:0;background:var(--c-surface,var(--surface,#fff));z-index:1}
    .account-table{width:100%;min-width:32rem;display:table;border-collapse:collapse}
    .account-table th,.account-table td{padding-block:var(--s2);padding-inline:var(--s2);text-align:start}
    .account-table th[scope=col]{white-space:nowrap}
    /* The connector is drawn, not typed: a hairline corner, the way a tree is printed. A glyph
       like U+21B3 falls back to whatever the font has, which in Arabic text reads as a stray letter. */
    .acc-col-type{white-space:nowrap}
    /* The corner is positioned against the cell, not carried in the text: an empty inline box
       between two Arabic runs gets moved by the bidi algorithm, which put it at the wrong end. */
    .acc-name{position:relative}
    .acc-step{position:absolute;inset-inline-start:calc(var(--indent,0px) - 8px);top:50%;translate:0 -50%;
      width:8px;height:8px;border-inline-start:1px solid var(--c-muted);border-top:1px solid var(--c-muted);
      border-start-start-radius:3px;opacity:.55;pointer-events:none}
    .acc-meta{display:none;gap:var(--s1);align-items:center;margin-top:var(--s1);flex-wrap:nowrap;white-space:nowrap}
    /* The step is 16px a level on a wide screen and 8px on a phone, so the tree still fits. */
    @media(max-width:600px){
      .acc-name{--acc-step:8px}
      /* Two columns of chips squeezed the name into two or three lines on a phone. The kind and the
         side move under the name as chips, and the name takes the width it needs. */
      .acc-col-kind,.acc-col-side,.acc-col-type{display:none}
      /* Eight a side instead of sixteen keeps the three remaining columns inside a 390 screen. */
      .account-table th,.account-table td{padding-inline:var(--s1)}
      .acc-meta{display:flex}
      .account-table{min-width:0}
    }
    @media(max-width:1050px){.account-layout{grid-template-columns:minmax(0,1fr)}}
  </style>
  <div class="two account-layout">
    <div class="card">
      ${filterForm}
      <div class="small muted" style="margin-bottom:var(--s1)" data-acc-count>${esc(filtering
        ? L(lang, `${accounts.length} من ${total == null ? accounts.length : total} حساب`, `${accounts.length} of ${total == null ? accounts.length : total} accounts`)
        : L(lang, `${accounts.length} حساب`, `${accounts.length} accounts`))}</div>
      ${accounts.length ? `<div class="account-table-scroll" tabindex="0" role="region" aria-label="${esc(L(lang, 'جدول الحسابات', 'Accounts table'))}"><table class="account-table" data-acc-table="${esc(String(companyId))}"><thead><tr>
        <th scope="col">${esc(L(lang, 'الكود', 'Code'))}</th><th scope="col">${esc(L(lang, 'الاسم', 'Name'))}</th>
        <th scope="col" class="acc-col-type">${esc(L(lang, 'النوع', 'Type'))}</th><th scope="col" class="acc-col-kind">${esc(L(lang, 'نوع الحساب', 'Kind'))}</th><th scope="col" class="acc-col-side">${esc(L(lang, 'الطبيعة', 'Side'))}</th>
      </tr></thead><tbody>${rows}</tbody></table></div>` : emptyState({
        icon: '/accounts',
        title: L(lang, 'لا توجد حسابات بعد', 'No accounts yet'),
        body: L(lang, 'الدليل يُنشأ مع الشركة، وأي حساب تضيفه يظهر هنا مباشرة.', 'The chart is created with the company; any account you add appears here.'),
        href: '#new-account', cta: L(lang, 'إضافة حساب', 'Add an account'),
      })}
    </div>
    <div class="card" id="new-account">
      <h2>${esc(L(lang, 'حساب جديد', 'New account'))}</h2>
      <form method="post" action="/accounts">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" required inputmode="numeric" pattern="[0-9]{1,10}" maxlength="10" placeholder="110101" value="${esc(values && values.code ? values.code : '')}"></div>
          <div class="field"><label>${esc(L(lang, 'النوع', 'Type'))}</label>
            <select name="type">
              ${[['asset', 'أصول', 'Asset'], ['liability', 'التزامات', 'Liability'], ['equity', 'حقوق ملكية', 'Equity'], ['revenue', 'إيرادات', 'Revenue'], ['expense', 'مصروفات', 'Expense']]
    .map(([v, a, e]) => `<option value="${v}"${(values && values.type ? values.type : 'asset') === v ? ' selected' : ''}>${esc(L(lang, a, e))}</option>`).join('')}
            </select></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required value="${esc(values && values.name_ar ? values.name_ar : '')}"></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" value="${esc(values && values.name_en ? values.name_en : '')}"></div>
        <div class="field"><label>${esc(L(lang, 'الحساب الأب', 'Parent account'))}</label>
          <select name="parent_code"><option value="">${esc(L(lang, 'بدون أب', 'No parent'))}</option>${accounts.filter((a) => !a.postable).map((a) => `<option value="${esc(a.code)}"${values && values.parent_code === a.code ? ' selected' : ''}>${esc(a.code)} · ${esc(lang === 'en' ? a.name_en : a.name_ar)}</option>`).join('')}</select></div>
        <div class="field"><label>${esc(L(lang, 'نوع الحساب', 'Account kind'))}</label>
          <select name="postable"><option value="1">${esc(L(lang, 'تفصيلي', 'Posting account'))}</option><option value="0">${esc(L(lang, 'تجميعي', 'Header account'))}</option></select></div>
        <div class="field"><label>${esc(L(lang, 'طبيعة الرصيد', 'Normal balance'))}</label>
          <select name="normal_side"><option value="">${esc(L(lang, 'حسب نوع الحساب', 'From account type'))}</option><option value="debit">${esc(L(lang, 'مدين', 'Debit'))}</option><option value="credit">${esc(L(lang, 'دائن', 'Credit'))}</option></select></div>
        <button class="btn">${esc(L(lang, 'إضافة', 'Add'))}</button>
      </form>
    </div>
  <script>(function(){var t=document.querySelector('[data-acc-table]');if(!t)return;
    // A level a person folded stays folded: the state is kept on this device, per company and
    // per list, and put back when the page is opened again. Without it every reload reopened
    // everything and the screen forgot what the person had just done.
    var KEY='qayd.folded.'+t.getAttribute('data-acc-table');
    function load(){try{return JSON.parse(localStorage.getItem(KEY)||'[]')}catch(e){return []}}
    function save(list){try{localStorage.setItem(KEY,JSON.stringify(list))}catch(e){}}
    function foldRows(code){var rows=[].slice.call(t.querySelectorAll('tbody tr'));
      var at=rows.findIndex(function(r){return r.getAttribute('data-code')===code;});
      if(at<0)return;var level=Number(rows[at].getAttribute('data-level'));
      for(var i=at+1;i<rows.length;i++){var lv=Number(rows[i].getAttribute('data-level'));
        if(lv<=level)break;rows[i].setAttribute('hidden','');}}
    var saved=load();
    for(var s=0;s<saved.length;s++){foldRows(saved[s]);
      var b0=t.querySelector('[data-fold="'+saved[s]+'"]');if(b0)b0.setAttribute('aria-expanded','false');}
    t.addEventListener('click',function(e){var b=e.target.closest('[data-fold]');if(!b)return;
      var code=b.getAttribute('data-fold');var rows=[].slice.call(t.querySelectorAll('tbody tr'));
      var at=rows.findIndex(function(r){return r.getAttribute('data-code')===code;});
      if(at<0)return;var level=Number(rows[at].getAttribute('data-level'));
      var open=b.getAttribute('aria-expanded')!=='false';
      b.setAttribute('aria-expanded',open?'false':'true');
      var now=load();var idx=now.indexOf(code);
      if(open){if(idx<0)now.push(code);}else if(idx>=0){now.splice(idx,1);}
      save(now);
      for(var i=at+1;i<rows.length;i++){var lv=Number(rows[i].getAttribute('data-level'));
        if(lv<=level)break; if(open){rows[i].setAttribute('hidden','');}else{rows[i].removeAttribute('hidden');}}
    });})();</script>
  </div>`;
}

// Where an entry came from, in words. "closing" is the period close: an ordinary posted
// entry that emptied the period's revenue and expense accounts into retained earnings.
export function sourceLabel(source, lang) {
  const map = {
    manual: L(lang, 'يدوي', 'Manual'),
    closing: L(lang, 'إقفال فترة', 'Period close'),
    reopen: L(lang, 'عكس إقفال', 'Reversal of a close'),
    invoice: L(lang, 'فاتورة بيع', 'Sales invoice'),
    credit_note: L(lang, 'إشعار دائن', 'Credit note'),
    purchase_invoice: L(lang, 'فاتورة شراء', 'Purchase invoice'),
    stock: L(lang, 'حركة مخزون', 'Stock movement'),
    payment: L(lang, 'تحصيل', 'Payment'),
    payroll: L(lang, 'مرتبات', 'Payroll'),
    pos: L(lang, 'نقطة بيع', 'Point of sale'),
    opening: L(lang, 'رصيد افتتاحي', 'Opening balance'),
    reversal: L(lang, 'قيد عكسي', 'Reversal'),
    adjustment: L(lang, 'تسوية', 'Adjustment'),
  };
  // Anything without a name of its own is shown as the app says it, never as a raw code.
  return map[source] || L(lang, 'أخرى', 'Other');
}

export function costCentersBody({ lang, centers, values = null }) {
  return `<div class="two">
    <div class="card">
      <div class="actions">
        <h2>${esc(L(lang, 'مراكز التكلفة', 'Cost centres'))}</h2>
        <a class="btn ghost" href="/reports/cost-centers">${esc(L(lang, 'تقرير مراكز التكلفة', 'Cost centre report'))}</a>
      </div>
      ${centers.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th><th>${esc(L(lang, 'الحالة', 'State'))}</th><th></th>
      </tr></thead><tbody>
      ${centers.map((c) => `<tr><td class="mono">${esc(c.code)}</td><td>${esc(lang === 'en' ? c.name_en : c.name_ar)}</td>
        <td>${c.active ? pill(L(lang, 'نشط', 'Active'), 'ok') : pill(L(lang, 'موقوف', 'Inactive'), 'info')}</td>
        <td><form method="post" action="/cost-centers/${esc(c.code)}/toggle" style="margin:0">
          <button class="btn ghost sm">${esc(c.active ? L(lang, 'إيقاف', 'Deactivate') : L(lang, 'تفعيل', 'Activate'))}</button></form></td></tr>`).join('')}
      </tbody></table></div>` : emptyState({
        icon: '/cost-centers',
        title: L(lang, 'لا مراكز تكلفة بعد', 'No cost centres yet'),
        body: L(lang, 'مركز التكلفة يحدد أي جزء من النشاط تحمّل المصروف أو حقق الإيراد.', 'A cost centre says which part of the business carried the expense or earned the revenue.'),
        href: '/cost-centers', cta: L(lang, 'أضف مركزًا', 'Add one'),
      })}
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'مركز جديد', 'New cost centre'))}</h2>
      <form method="post" action="/cost-centers">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" maxlength="16" dir="ltr" placeholder="SLS" value="${esc(values && values.code ? values.code : '')}"></div>
          <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required value="${esc(values && values.name_ar ? values.name_ar : '')}"></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" dir="ltr" value="${esc(values && values.name_en ? values.name_en : '')}"></div>
        <button class="btn">${esc(L(lang, 'إضافة', 'Add'))}</button>
      </form>
      <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'الإيقاف لا يحذف شيئًا: القيود القديمة تبقى على مركزها، والمركز الموقوف لا يظهر في القيود الجديدة.',
        'Deactivating deletes nothing: old entries keep their cost centre, and an inactive one is not offered on new entries.'))}</p>
    </div>
  </div>`;
}

// The journal, rebuilt on the component library: a page header with one primary action, the
// count as a caption rather than a floating label, a real table with scoped column headers and a
// per-cell label so the same markup stacks on a phone, and the empty state as a component.
//
// The amount column is the entry's total, which is what the ledger stores. A running balance
// belongs to the account ledger (/reports/account/:code), where the rows are one account's lines
// in date order; on a list of whole entries a running total would be a number that means nothing.
export function entriesBody({ lang, entries }) {
  const cols = [
    { key: 'no', label: L(lang, 'رقم القيد', 'Entry') },
    { key: 'date', label: L(lang, 'التاريخ', 'Date') },
    { key: 'memo', label: L(lang, 'البيان', 'Memo') },
    { key: 'amount', label: L(lang, 'المبلغ', 'Amount'), num: true },
    { key: 'source', label: L(lang, 'المصدر', 'Source') },
  ];
  const rows = entries.map((e) => [
    `<a class="mono" href="/entries/${e.id}">JE-${esc(e.year)}-${String(e.entry_no).padStart(4, '0')}</a>`,
    esc(fmtDate(e.entry_date, lang)),
    esc(e.memo || ''),
    money(e.amount_cents),
    `<span class="small muted">${esc(sourceLabel(e.source, lang))}</span>`,
  ]);
  // The shell draws the page title, so this screen does not draw a second one: breadcrumbs, then
  // one card whose action row carries the count and the only primary action on the screen.
  return C.breadcrumbs({ items: [{ label: L(lang, 'الرئيسية', 'Home'), href: '/' }, { label: L(lang, 'القيود', 'Journal') }] })
    + (entries.length
      ? C.card({
        title: L(lang, 'كل القيود', 'All entries'),
        actions: `<span class="small muted">${esc(count(lang, entries.length, COUNT.entry))}</span>`
          + C.button({ label: L(lang, 'قيد جديد', 'New entry'), href: '/entries/new', icon: 'q-plus', size: 'sm' }),
        body: C.table({ caption: L(lang, 'قيود مرتبة من الأحدث', 'Entries, newest first'), columns: cols, rows }),
      })
      : C.emptyState({
        title: L(lang, 'لا توجد قيود بعد', 'No entries yet'),
        body: L(lang, 'كل فاتورة تُصدر تُرحَّل قيدها تلقائياً، ويمكنك ترحيل قيد يدوي من هنا.', 'Every issued invoice posts its own entry; you can also post one by hand.'),
        action: C.button({ label: L(lang, 'قيد جديد', 'New entry'), href: '/entries/new' }),
      }));
}

// The entry form, on the library. Two things here are not decoration:
//
// 1. The line grid is a real table of inputs: account, debit, credit, cost centre, description,
//    with a totals row that always shows both sides, so a person can see the imbalance before
//    they post rather than after they are refused.
// 2. The refusal the browser shows and the refusal the server returns are the same sentence,
//    built from the same three pieces (unbalancedParts in ledger.js). The server is still the
//    only thing that decides: the browser's line is a warning, and posting is never blocked here.
export function entryFormBody({ lang, accounts, today, values, costCenters, err, errField }) {
  const postable = accounts.filter((a) => a.postable);
  const centers = costCenters || [];
  const lines = (values && values.lines) || [{}, {}, {}];
  const parts = unbalancedParts(lang);
  const cents = (v) => {
    const n = Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
  };
  const totD = lines.reduce((s, l) => s + cents(l.debit), 0);
  const totC = lines.reduce((s, l) => s + cents(l.credit), 0);
  const rowHtml = (l, i) => `<div class="entryline">
    <div class="c-acc"><span class="fl">${esc(L(lang, 'الحساب', 'Account'))}</span>
      <input class="acc-filter" type="text" autocomplete="off" placeholder="${esc(L(lang, 'اكتب للتصفية ثم اختر', 'Type to narrow, then pick'))}" aria-label="${esc(L(lang, 'تصفية الحسابات', 'Filter the accounts'))}" aria-controls="acc-${i}">
      <select id="acc-${i}" name="account_code" aria-label="${esc(L(lang, 'الحساب', 'Account'))}" required>
      ${postable.map((a) => `<option value="${esc(a.code)}" ${l.account_code === a.code ? 'selected' : ''}>${esc(a.code)} — ${esc(lang === 'en' ? a.name_en : a.name_ar)}</option>`).join('')}
    </select></div>
    <div class="c-deb"><span class="fl">${esc(L(lang, 'مدين', 'Debit'))}</span><input name="debit" inputmode="decimal" aria-label="${esc(L(lang, 'مدين', 'Debit'))}" value="${esc(l.debit || '')}" placeholder="0.00"></div>
    <div class="c-cre"><span class="fl">${esc(L(lang, 'دائن', 'Credit'))}</span><input name="credit" inputmode="decimal" aria-label="${esc(L(lang, 'دائن', 'Credit'))}" value="${esc(l.credit || '')}" placeholder="0.00"></div>
    <div class="c-cc"><span class="fl">${esc(L(lang, 'مركز التكلفة', 'Cost centre'))}</span><select name="cost_center" aria-label="${esc(L(lang, 'مركز التكلفة', 'Cost centre'))}">
      <option value="">${esc(L(lang, 'بدون', 'None'))}</option>
      ${centers.map((c) => `<option value="${esc(c.code)}" ${l.cost_center === c.code ? 'selected' : ''}>${esc(c.code)} — ${esc(lang === 'en' ? c.name_en : c.name_ar)}</option>`).join('')}
    </select></div>
    <div class="c-desc"><span class="fl">${esc(L(lang, 'الوصف', 'Description'))}</span><input name="description" aria-label="${esc(L(lang, 'الوصف', 'Description'))}" value="${esc(l.description || '')}"></div>
  </div>`;
  const form = `<form method="post" action="/entries" data-entry-form data-unbalanced="${esc(JSON.stringify(parts))}">
      <input type="hidden" name="client_token" value="${esc(randomUUID())}">
      <div class="row2">
        ${C.field({ id: 'je-date', label: L(lang, 'التاريخ', 'Date'), name: 'date', value: fmtDayFirst((values && values.date) || today), placeholder: dateHint(lang), required: true, autocomplete: 'off', inputmode: 'numeric' })}
        ${C.field({ id: 'je-memo', label: L(lang, 'البيان', 'Memo'), name: 'memo', value: (values && values.memo) || '', required: true })}
      </div>
      <div class="entrylines" data-field="lines">
        <div class="entryhead" aria-hidden="true"><span>${esc(L(lang, 'الحساب', 'Account'))}</span><span>${esc(L(lang, 'مدين', 'Debit'))}</span>
          <span>${esc(L(lang, 'دائن', 'Credit'))}</span><span>${esc(L(lang, 'مركز التكلفة', 'Cost centre'))}</span>
          <span>${esc(L(lang, 'الوصف', 'Description'))}</span></div>
        ${lines.map(rowHtml).join('')}
      </div>
      <div class="je-totals">
        <span>${esc(L(lang, 'إجمالي المدين', 'Total debit'))} <b class="mono" data-tot="debit">${money(totD)}</b></span>
        <span>${esc(L(lang, 'إجمالي الدائن', 'Total credit'))} <b class="mono" data-tot="credit">${money(totC)}</b></span>
      </div>
      <p class="je-msg small" data-msg role="status"${totD !== totC && (totD || totC) ? ' data-bad="1"' : ''}>${totD !== totC && (totD || totC) ? esc(unbalancedText(lang, totD, totC)) : ''}</p>
      <div class="actions">
        ${C.button({ label: L(lang, 'ترحيل القيد', 'Post entry'), type: 'submit' })}
        <span class="small muted">${esc(L(lang, 'لازم يتساوى المدين والدائن، وبعد الترحيل لا يُعدّل.', 'Debit must equal credit; after posting the entry cannot be changed.'))}</span>
      </div>
    </form>
    <script>
    // A warning, not a gate: the server still decides, and the form still posts when the browser
    // thinks it is balanced. The sentence it shows is assembled from the same three pieces the
    // server uses, which is why the two can never word it differently.
    (function () {
      var box = document.querySelector('[data-entry-form]');
      if (!box) return;
      var p = JSON.parse(box.getAttribute('data-unbalanced'));
      var cents = function (v) { var n = Number(String(v || '').replace(/[^0-9.\-]/g, '')); return isFinite(n) ? Math.round(n * 100) : 0; };
      var fmt = function (c) { return (c / 100).toFixed(2); };
      var upd = function () {
        var d = 0, cr = 0;
        Array.prototype.forEach.call(box.querySelectorAll('input[name="debit"]'), function (i) { d += cents(i.value); });
        Array.prototype.forEach.call(box.querySelectorAll('input[name="credit"]'), function (i) { cr += cents(i.value); });
        box.querySelector('[data-tot="debit"]').textContent = fmt(d);
        box.querySelector('[data-tot="credit"]').textContent = fmt(cr);
        var msg = box.querySelector('[data-msg]');
        if ((d || cr) && d !== cr) { msg.textContent = p.pre + fmt(d) + p.mid + fmt(cr) + p.post; msg.setAttribute('data-bad', '1'); }
        else { msg.textContent = ''; msg.removeAttribute('data-bad'); }
      };
      box.addEventListener('input', upd);

      // A chart of accounts is 158 rows: a plain select asks a person to scroll a list longer than
      // the screen. The filter narrows the options as you type and the select stays the control
      // that is submitted, so a typo can never become an account code.
      var filters = box.querySelectorAll('.acc-filter');
      Array.prototype.forEach.call(filters, function (input) {
        var select = input.parentElement.querySelector('select');
        var all = Array.prototype.slice.call(select.options).map(function (o) {
          return { value: o.value, text: o.textContent, el: o };
        });
        input.addEventListener('input', function () {
          var q = input.value.trim().toLowerCase();
          var keep = select.value;
          select.textContent = '';
          var shown = 0;
          all.forEach(function (o) {
            if (!q || o.text.toLowerCase().indexOf(q) >= 0) { select.appendChild(o.el); shown += 1; }
          });
          if (!shown) { all.forEach(function (o) { select.appendChild(o.el); }); }
          if (all.some(function (o) { return o.value === keep; })) select.value = keep;
          else if (select.options.length === 1) select.selectedIndex = 0;
          upd();
        });
      });
      upd();
    })();
    </script>`;
  // One refusal, not three. The shell already prints the server's sentence in the banner and
  // places the same sentence against the control it belongs to (attachFieldError in ui.js), so the
  // form does not add a third copy of it: a single refusal shouted three times reads as a broken
  // page and makes it longer than it needs to be.
  return C.breadcrumbs({ items: [{ label: L(lang, 'الرئيسية', 'Home'), href: '/' }, { label: L(lang, 'القيود', 'Journal'), href: '/entries' }, { label: L(lang, 'قيد جديد', 'New entry') }] })
    + C.card({ title: L(lang, 'قيد جديد', 'New entry'), body: form });
}

export function entryViewBody({ lang, entry, lines }) {
  const totD = lines.reduce((s2, l) => s2 + l.debit_cents, 0);
  const totC = lines.reduce((s2, l) => s2 + l.credit_cents, 0);
  const rows = lines.map((l) => [
    `<span class="mono">${esc(l.account_code)}</span> ${esc(lang === 'en' ? (l.name_en || '') : (l.name_ar || ''))}`
      + (l.description ? `<div class="small muted">${esc(l.description)}</div>` : ''),
    l.debit_cents ? money(l.debit_cents) : '',
    l.credit_cents ? money(l.credit_cents) : '',
  ]);
  return C.breadcrumbs({ items: [
    { label: L(lang, 'الرئيسية', 'Home'), href: '/' },
    { label: L(lang, 'القيود', 'Journal'), href: '/entries' },
    { label: `JE-${entry.year}-${String(entry.entry_no).padStart(4, '0')}` },
  ] })
  + C.card({
    title: `JE-${entry.year}-${String(entry.entry_no).padStart(4, '0')}`,
    actions: C.badge({ label: L(lang, 'مُرحَّل', 'Posted'), tone: 'ok' }),
    body: `<p class="small muted" style="margin:0 0 var(--s2)">${esc(fmtDate(entry.entry_date, lang))} · ${esc(entry.memo || '')} · ${esc(sourceLabel(entry.source, lang))}</p>`
      + C.table({
        caption: L(lang, 'أسطر القيد', 'The lines of this entry'),
        columns: [
          { key: 'acc', label: L(lang, 'الحساب', 'Account') },
          { key: 'debit', label: L(lang, 'مدين', 'Debit'), num: true },
          { key: 'credit', label: L(lang, 'دائن', 'Credit'), num: true },
        ],
        rows,
        foot: `<tr><th scope="row" colspan="1">${esc(L(lang, 'الإجمالي', 'Total'))}</th>`
          + `<th class="q-num">${money(totD)}</th><th class="q-num">${money(totC)}</th></tr>`,
      }),
  })
  + C.card({
    title: L(lang, 'لماذا لا يُعدّل', 'Why it cannot be edited'),
    body: `<p class="small muted" style="margin:0">${esc(L(lang,
      'القيد المرحّل مقفول على مستوى قاعدة البيانات نفسها، فأي محاولة تعديل أو حذف تُرفض من محرّك التخزين، والتصحيح يكون بقيد عكسي.',
      'A posted entry is locked at the database level itself: any attempt to change or delete it is refused by the storage engine, and a correction is made with a reversing entry.'))}</p>`,
  });
}

// ---------- customers and suppliers ----------
// The parties an invoice names. Adding one is a real form that writes a real row, because
// the dashboard's quick actions point here.
export function partnersBody({ lang, partners, kind, active = kind, counts = {}, portal = false, values = null }) {
  const rows = partners.map((p) => `<tr>
    <td>${p.kind === 'supplier' ? pill(L(lang, 'مورد', 'Supplier'), 'info') : pill(L(lang, 'عميل', 'Customer'), 'ok')}</td>
    <td class="mono" style="white-space:nowrap">${esc(p.code || '—')}</td>
    <td class="p-name"><a href="/partners/${esc(String(p.id))}">${esc(lang === 'en' ? p.name_en : p.name_ar)}</a>${p.name_en && p.name_ar && p.name_en !== p.name_ar && lang !== 'en' ? `<div class="small muted" dir="ltr">${esc(p.name_en)}</div>` : ''}${portal && p.kind === 'customer' ? `<div class="small"><a href="/partners/${esc(String(p.id))}/portal" target="_blank" rel="noopener">${esc(L(lang, 'بوابة العميل', 'Customer portal'))}</a></div>` : ''}</td>
    <td class="mono">${esc(p.rin || '—')}</td>
    <td class="num mono">${p.opening_cents ? esc(fmtMoney(p.opening_cents)) : '—'}</td>
  </tr>`).join('');
  return `
  <style>
    .parties-table-card{margin-block-start:var(--s3)}
    .parties-table{min-width:46rem}
    .parties-table th,.parties-table td{white-space:nowrap}
    .parties-table td.p-name{white-space:normal;min-width:12rem}
  </style>
  <div>
    <div class="card">
      <div class="card-head"><h2>${esc(L(lang, 'أضف طرفاً', 'Add a party'))}</h2></div>
      <form method="post" action="/partners">
        <div class="field"><label>${esc(L(lang, 'النوع', 'Kind'))}</label>
          <select name="kind">
            <option value="customer" ${(values && values.kind ? values.kind : kind) === 'customer' ? 'selected' : ''}>${esc(L(lang, 'عميل', 'Customer'))}</option>
            <option value="supplier" ${(values && values.kind ? values.kind : kind) === 'supplier' ? 'selected' : ''}>${esc(L(lang, 'مورد', 'Supplier'))}</option>
          </select></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required value="${esc(values && values.name_ar ? values.name_ar : '')}"></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" dir="ltr" value="${esc(values && values.name_en ? values.name_en : '')}"></div>
        <div class="field"><label>${esc(L(lang, 'رقم التسجيل الضريبي', 'Tax registration (RIN)'))}</label><input name="rin" dir="ltr" maxlength="9" placeholder="9 ${esc(L(lang, 'أرقام', 'digits'))}" value="${esc(values && values.rin ? values.rin : '')}"></div>
        <button class="btn">${esc(L(lang, 'حفظ', 'Save'))}</button>
      </form>
    </div>
    <div class="card parties-table-card">
      <div class="card-head"><h2>${esc(L(lang, 'الأطراف', 'Parties'))}</h2><span class="small muted">${esc(String(partners.length))}</span></div>
      ${C.tabs({
        items: [
          { key: 'customer', label: `${L(lang, 'العملاء', 'Customers')} (${counts.customer || 0})` },
          { key: 'supplier', label: `${L(lang, 'الموردون', 'Suppliers')} (${counts.supplier || 0})` },
          { key: 'all', label: `${L(lang, 'الكل', 'All')} (${counts.all || 0})` },
        ],
        active,
        href: (k) => `/partners?kind=${k}`,
      })}
      ${partners.length ? `<div class="tscroll"><table class="stack parties-table">
        <thead><tr><th>${esc(L(lang, 'النوع', 'Kind'))}</th><th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th><th>${esc(L(lang, 'الرقم الضريبي', 'RIN'))}</th><th>${esc(L(lang, 'رصيد أول المدة', 'Opening balance'))}</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : emptyState({
          icon: '/partners',
          title: L(lang, 'لا يوجد أطراف بعد', 'No parties yet'),
          body: L(lang, 'أضف عميلاً أو مورداً من النموذج، ثم أصدر له فاتورة.', 'Add a customer or a supplier from the form, then invoice them.'),
        })}
    </div>
  </div>`;
}

// ---------- search ----------
// The rows under the top bar's search field: what each row says, what kind of record it is, and
// where clicking it goes. The words live here, next to the search page's own, so a suggestion and
// the page it opens cannot call the same record two different things.
export function searchSuggestItems({ lang, accounts = [], partners = [], docs = [] }) {
  const pick = (ar, en) => (lang === 'en' ? en : ar);
  const kind = {
    account: pick('حساب', 'Account'),
    partner: pick('طرف', 'Contact'),
    document: pick('فاتورة', 'Invoice'),
  };
  const rows = [
    ...accounts.map((a) => ({
      label: `${a.code} · ${lang === 'en' ? a.name_en : a.name_ar}`,
      sub: kind.account,
      // A header account has no postings of its own, so it opens the chart filtered to it.
      href: a.postable ? `/reports/ledger?code=${encodeURIComponent(a.code)}` : `/accounts?q=${encodeURIComponent(a.code)}`,
    })),
    ...partners.map((p) => ({
      label: lang === 'en' ? p.name_en : p.name_ar,
      sub: kind.partner,
      href: `/partners/${p.id}`,
    })),
    ...docs.map((d) => ({
      label: d.doc_no || pick('مسودة', 'Draft'),
      sub: `${kind.document}${d.partner_name_ar || d.partner_name_en ? ' · ' + (lang === 'en' ? d.partner_name_en : d.partner_name_ar) : ''}`,
      href: `/invoices/${d.id}`,
    })),
  ];
  return rows.slice(0, 8);
}

export function searchBody({ lang, q, docs, partners, entries }) {
  const total = docs.length + partners.length + entries.length;
  if (!q) {
    return emptyState({
      icon: '/search',
      title: L(lang, 'اكتب ما تبحث عنه', 'Type what you are looking for'),
      body: L(lang, 'رقم فاتورة، اسم عميل أو مورد، أو كلمة في بيان قيد.', 'An invoice number, a customer or supplier name, or a word in an entry memo.'),
    });
  }
  if (!total) {
    return emptyState({
      icon: '/search',
      title: L(lang, 'لا نتائج', 'No results'),
      body: L(lang, `لم نجد شيئاً يطابق «${q}» في المستندات أو الأطراف أو القيود.`, `Nothing matches “${q}” in the documents, parties or entries.`),
    });
  }
  const docRows = docs.map((d) => `<tr>
    <td><a class="docno" href="/invoices/${d.id}"><span class="mono">${esc(d.doc_no || L(lang, 'مسودة', 'Draft'))}</span></a></td>
    <td>${esc(lang === 'en' ? d.partner_name_en : d.partner_name_ar)}</td>
    <td class="num mono">${esc(fmtMoney(d.total_cents))}</td>
    <td class="small muted">${esc(fmtDate(d.issue_datetime, lang))}</td>
  </tr>`).join('');
  const partnerRows = partners.map((p) => `<tr>
    <td>${esc(lang === 'en' ? p.name_en : p.name_ar)}</td>
    <td>${p.kind === 'supplier' ? pill(L(lang, 'مورد', 'Supplier'), 'info') : pill(L(lang, 'عميل', 'Customer'), 'ok')}</td>
    <td class="mono">${esc(p.rin || '—')}</td>
  </tr>`).join('');
  const entryRows = entries.map((e) => `<tr>
    <td><a class="mono" href="/entries/${e.id}">JE-${esc(e.year)}-${String(e.entry_no).padStart(4, '0')}</a></td>
    <td>${esc(e.memo || '')}</td>
    <td class="small muted">${esc(fmtDate(e.entry_date, lang))}</td>
  </tr>`).join('');
  const block = (title, count, head, body) => (count ? `<div class="card">
    <div class="card-head"><h2>${esc(title)}</h2><span class="small muted">${esc(String(count))}</span></div>
    <div class="tscroll"><table class="stack"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>
  </div>` : '');
  return `<div class="stack">
    ${block(L(lang, 'المستندات', 'Documents'), docs.length,
      `<th>${esc(L(lang, 'رقم المستند', 'Document'))}</th><th>${esc(L(lang, 'الطرف', 'Party'))}</th><th class="num">${esc(L(lang, 'الإجمالي', 'Total'))}</th><th>${esc(L(lang, 'التاريخ', 'Date'))}</th>`, docRows)}
    ${block(L(lang, 'الأطراف', 'Parties'), partners.length,
      `<th>${esc(L(lang, 'الاسم', 'Name'))}</th><th>${esc(L(lang, 'النوع', 'Kind'))}</th><th>${esc(L(lang, 'الرقم الضريبي', 'RIN'))}</th>`, partnerRows)}
    ${block(L(lang, 'القيود', 'Entries'), entries.length,
      `<th>${esc(L(lang, 'رقم القيد', 'Entry'))}</th><th>${esc(L(lang, 'البيان', 'Memo'))}</th><th>${esc(L(lang, 'التاريخ', 'Date'))}</th>`, entryRows)}
  </div>`;
}

// The bell's records, one per row: what happened, when, and whether it has been read.
// Marking one read posts the id; marking all posts to the one route that clears the rest.
export function notificationsBody({ lang, rows, prefs = null }) {
  const KIND_LABEL = {
    invoice: [L(lang, 'فواتير', 'Invoices')],
    partner: [L(lang, 'عملاء وموردون', 'Customers and suppliers')],
    member: [L(lang, 'أعضاء الشركة', 'Company members')],
    tax_deadline: [L(lang, 'مواعيد ضريبية', 'Tax deadlines')],
  };
  // The switches a person needs to stop the bell without losing the record. Each one posts on its
  // own, so switching one kind off cannot switch another on by accident.
  const prefsBlock = prefs ? `<div class="card" style="margin-bottom:var(--gap)">
      <h2>${esc(L(lang, 'أنبّهك على إيه؟', 'What should I tell you about?'))}</h2>
      <p class="small muted">${esc(L(lang,
        'إطفاء نوع بيوقف التنبيه ليك إنت بس، والسجل بيتبني زي ما هو. الباقي من الشركة بيتنبّهوا عادي.',
        'Switching a kind off stops it for you alone; the record is still written. Everyone else in the company is told as usual.'))}</p>
      ${Object.entries(KIND_LABEL).map(([kind, [label]]) => `<form method="post" action="/notifications/prefs" class="actions" style="justify-content:space-between;margin:0 0 var(--s1)">
        <input type="hidden" name="kind" value="${esc(kind)}">
        <input type="hidden" name="enabled" value="${prefs[kind] ? '0' : '1'}">
        <span>${esc(label)} ${prefs[kind] ? `<span class="pill ok">${esc(L(lang, 'مفتوح', 'On'))}</span>` : `<span class="pill">${esc(L(lang, 'مقفول', 'Off'))}</span>`}</span>
        <button class="q-btn q-btn-ghost q-btn-sm" type="submit">${esc(prefs[kind] ? L(lang, 'أطفئه', 'Turn it off') : L(lang, 'شغّله', 'Turn it on'))}</button>
      </form>`).join('')}
    </div>` : '';

  const unread = rows.filter((r) => !r.read_at).length;
  // One clock for the whole product: the shared formatter reads a stored UTC value as UTC and
  // prints it in Cairo time, so the bell agrees with the entry it points at. A row written by
  // the database as a naive timestamp used to reach Date() as local time and print a wrong hour.
  const when = (iso) => fmtDateTime(iso, lang);
  const list = rows.length
    ? `<div class="card"><table><thead><tr>
        <th>${esc(L(lang, 'الحدث', 'Event'))}</th>
        <th>${esc(L(lang, 'التفصيل', 'Detail'))}</th>
        <th>${esc(L(lang, 'الوقت', 'When'))}</th>
        <th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr${r.read_at ? ' class="read"' : ''}>
        <td>${r.href ? `<a href="${esc(r.href)}">${esc(L(lang, r.title_ar, r.title_en))}</a>` : esc(L(lang, r.title_ar, r.title_en))}</td>
        <td class="muted">${esc(L(lang, r.body_ar, r.body_en))}</td>
        <td class="muted mono">${esc(when(r.created_at))}</td>
        <td>${r.read_at
          ? `<span class="pill ok">${esc(L(lang, 'مقروء', 'Read'))}</span>`
          : `<form method="post" action="/notifications/read"><input type="hidden" name="id" value="${esc(r.id)}"><button class="linkbtn" type="submit">${esc(L(lang, 'تحديد كمقروء', 'Mark read'))}</button></form>`}</td>
      </tr>`).join('')}
      </tbody></table></div>`
    : emptyState({ icon: 'bell', title: L(lang, 'لا تنبيهات بعد', 'No notifications yet'),
        body: L(lang, 'كل حدث حقيقي في شركتك يظهر هنا: فاتورة، عميل أو مورد، وعضو جديد.',
          'Every real event in your company shows up here: an invoice, a customer or supplier, a new member.') });
  return `${prefsBlock}${rows.length ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:var(--s2);margin-bottom:var(--gap)">
      <span class="muted">${esc(L(lang, `${unread} غير مقروء`, `${unread} unread`))}</span>
      ${unread ? `<form method="post" action="/notifications/read-all"><button class="btn" type="submit">${esc(L(lang, 'تحديد الكل كمقروء', 'Mark all read'))}</button></form>` : ''}
    </div>` : ''}${list}`;
}

// ---------- fixed assets ----------
// What the company owns and does not sell, and the depreciation the law charges on it each month.
// The rates are not a house convention: they are Income Tax Law 91 of 2005, Articles 25 and 26, and
// the article, the link and the day it was read sit under the table, so a figure on this screen can
// be traced back to the paragraph it came from. The monthly charge is computed from the asset's own
// history, not typed in: a declining asset is charged on what is left, a straight-line one on cost.
export function assetsBody({ lang, assets, runs, accounts, period, source, groups, orphans = [] }) {
  const postable = accounts.filter((a) => a.postable);
  const accOpts = (placeholder) => `<option value="">${esc(placeholder)}</option>` + postable.map((a) =>
    `<option value="${esc(a.code)}">${esc(a.code)} — ${esc(lang === 'en' ? a.name_en : a.name_ar)}</option>`).join('');
  // The select is one line wide, so it carries the short name of the group and its rate; the full
  // article-25 name is in the table beside it.
  const SHORT = { buildings: ['مباني', 'Buildings'], intangible: ['معنوية', 'Intangible'],
    computers: ['حاسبات', 'Computers'], other: ['أخرى', 'Other'] };
  const groupOpts = Object.entries(groups).map(([key, g]) =>
    `<option value="${esc(key)}">${esc(L(lang, ...(SHORT[key] || [g.ar, g.en])))} — ${esc(String(g.rate_bp / 100))}%</option>`).join('');
  // A date on this screen is written with its month named. 01/12/2026 reads as 12 January to half
  // the people who see it, and a depreciation date that is misread is a wrong number in the books.
  const longDate = (iso) => {
    const [y, m, d] = String(iso || '').slice(0, 10).split('-');
    return y && m && d ? `${d} ${fmtMonthShort(`${y}-${m}`, lang)} ${y}` : String(iso || '');
  };
  // The month lists carry the Arabic names the rest of the app uses, and the year list runs from
  // the oldest asset's service year to next year so a month ahead can be posted.
  const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const names = lang === 'en' ? MONTHS_EN : MONTHS_AR;
  const [pYear, pMonth] = String(period || '').split('-');
  const firstYear = assets.reduce((min, a) => {
    const y = Number(String(a.acquired_on || '').slice(0, 4));
    return y && (!min || y < min) ? y : min;
  }, 0) || Number(pYear);
  const thisYear = Number(pYear);
  const years = [];
  for (let y = Math.min(firstYear, thisYear); y <= Math.max(thisYear, thisYear) + 1; y += 1) years.push(y);
  const monthOptions = names.map((n, i) => {
    const v = String(i + 1).padStart(2, '0');
    return `<option value="${v}"${v === pMonth ? ' selected' : ''}>${esc(n)}</option>`;
  }).join('');
  const yearOptions = years.map((y) => `<option value="${y}"${String(y) === pYear ? ' selected' : ''}>${y}</option>`).join('');
  const sum = assets.reduce((acc, a) => ({
    cost: acc.cost + Number(a.cost_cents),
    month: acc.month + Number(a.monthly_cents),
    accumulated: acc.accumulated + Number(a.accumulated_cents),
    book: acc.book + Number(a.book_cents),
  }), { cost: 0, month: 0, accumulated: 0, book: 0 });

  const table = assets.length
    ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th>
        <th>${esc(L(lang, 'الأصل', 'Asset'))}</th>
        <th>${esc(L(lang, 'المجموعة', 'Group'))}</th>
        <th class="num">${esc(L(lang, 'التكلفة', 'Cost'))}</th>
        <th class="num">${esc(L(lang, 'إهلاك الشهر (غير مرحّل)', 'This month (not posted)'))}</th>
        <th class="num">${esc(L(lang, 'مجمع الإهلاك', 'Accumulated'))}</th>
        <th class="num">${esc(L(lang, 'القيمة الدفترية', 'Book value'))}</th>
      </tr></thead><tbody>
      ${assets.map((a) => `<tr>
        <td class="mono" data-label="${esc(L(lang, 'الكود', 'Code'))}">${esc(a.code)}</td>
        <td class="stack-title">${esc(lang === 'en' ? a.name_en : a.name_ar)}
          <div class="small muted">${esc(L(lang, 'دخل الخدمة', 'In service'))} <span>${esc(longDate(a.acquired_on))}</span></div></td>
        <td data-label="${esc(L(lang, 'المجموعة', 'Group'))}">${esc(lang === 'en' ? groups[a.grp].en : groups[a.grp].ar)}
          <div class="small muted mono">${esc(String(groups[a.grp].rate_bp / 100))}%${groups[a.grp].declining ? esc(L(lang, ' متناقص', ' declining')) : ''}</div></td>
        <td class="num" data-label="${esc(L(lang, 'التكلفة', 'Cost'))}">${money(a.cost_cents)}</td>
        <td class="num" data-label="${esc(L(lang, 'إهلاك الشهر (غير مرحّل)', 'This month (not posted)'))}">${money(a.monthly_cents)}</td>
        <td class="num" data-label="${esc(L(lang, 'مجمع الإهلاك', 'Accumulated'))}">${money(a.accumulated_cents)}</td>
        <td class="num" data-label="${esc(L(lang, 'القيمة الدفترية', 'Book value'))}">${money(a.book_cents)}</td>
      </tr>`).join('')}
      </tbody></table></div>
      <div class="fa-sum" style="display:flex;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s2);padding-top:var(--s2);border-top:1px solid var(--line)">
        <div style="flex:1 1 110px"><div class="small muted">${esc(L(lang, 'الأصول', 'Assets'))}</div>
          <div class="mono" style="font-weight:var(--w-bold)">${esc(count(lang, assets.length, COUNT.asset))}</div></div>
        ${[[L(lang, 'التكلفة', 'Cost'), sum.cost], [L(lang, 'إهلاك الشهر (غير مرحّل)', 'This month (not posted)'), sum.month],
           [L(lang, 'مجمع الإهلاك', 'Accumulated'), sum.accumulated], [L(lang, 'القيمة الدفترية', 'Book value'), sum.book]]
          .map(([label, value]) => `<div style="flex:1 1 110px"><div class="small muted">${esc(label)}</div>
          <div class="mono" style="font-weight:var(--w-bold)">${money(value)}</div></div>`).join('')}
      </div>`
    : emptyState({
        icon: 'chart',
        title: L(lang, 'لا أصول ثابتة بعد', 'No fixed assets yet'),
        body: L(lang, 'الأصل الثابت حاجة بتشتغل في النشاط ومش بتتباع: مبنى، ماكينة، عربية، حاسب. سجّله هنا والإهلاك بيتحسب بنسبة القانون.',
          'A fixed asset is something that works in the business and is not for sale: a building, a machine, a vehicle, a computer. Record it here and the depreciation follows the law rate.'),
      });

  const runRows = runs.length
    ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الشهر', 'Month'))}</th>
        <th class="num">${esc(L(lang, 'المبلغ', 'Amount'))}</th>
        <th>${esc(L(lang, 'القيد', 'Entry'))}</th>
        <th>${esc(L(lang, 'الترحيل', 'Posted'))}</th>
      </tr></thead><tbody>
      ${runs.map((r) => `<tr>
        <td class="mono stack-title">${esc(fmtPeriod(r.period, lang))}</td>
        <td class="num" data-label="${esc(L(lang, 'المبلغ', 'Amount'))}">${money(r.amount_cents)}</td>
        <td data-label="${esc(L(lang, 'القيد', 'Entry'))}"><a href="/entries/${esc(r.journal_entry_id)}" class="mono">#${esc(r.journal_entry_id)}</a></td>
        <td data-label="${esc(L(lang, 'الترحيل', 'Posted'))}">${esc(fmtDateTime(r.posted_at, lang))}</td>
      </tr>`).join('')}
      </tbody></table></div>`
    : `<p class="small muted">${esc(L(lang, 'مفيش شهر مرحّل بعد. أول شهر ترحّله بيظهر هنا بقيده.',
        'No month posted yet. The first month you post shows up here with its entry.'))}</p>`;

  // A posted charge with no asset on it is left out of the accumulated figure in silence, and the
  // figure on this screen is what somebody plans around. So the screen carries the list, and an
  // answer per line: link it to the asset it belongs to, or say it belongs to none. Both answers are
  // kept; a line that stays unread keeps asking until somebody answers.
  // scroll-margin-top: the answer redirects back to #orphans, and the header is sticky, so without it
  // the section lands with its own title under the header.
  const orphanBlock = `<div class="card" style="margin-top:var(--gap);scroll-margin-top:88px" id="orphans">
      <div class="actions">
        <h2>${esc(L(lang, 'سطور إهلاك مالها أصل', 'Depreciation lines with no asset'))}</h2>
        <span class="muted small">${esc(count(lang, orphans.length, COUNT.line))}</span>
      </div>
      ${orphans.length
    ? `<p class="small muted">${esc(L(lang,
      'السطور دي مرحّلة، ومكتوب في وصفها كود أصل مش موجود في السجل، فمجمع الإهلاك بيتخطاها. اربطها بالأصل اللي بتخصّه، أو استبعدها بسبب لو مش بتاعة أصل عندك.',
      'These lines are posted and their description names a code that is not in the register, so the accumulated figure walks past them. Link one to the asset it belongs to, or exclude it with a reason if it belongs to no asset of yours.'))}</p>
        <div class="tscroll"><table class="stack"><thead><tr>
          <th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
          <th>${esc(L(lang, 'الكود', 'Code'))}</th>
          <th class="num">${esc(L(lang, 'المبلغ', 'Amount'))}</th>
          <th>${esc(L(lang, 'القرار', 'Answer'))}</th>
        </tr></thead><tbody>
        ${orphans.map((o) => `<tr>
          <td class="mono stack-title">${esc(o.entry_date)}
            <div class="small muted">${esc(L(lang, 'قيد', 'Entry'))} <a href="/entries/${esc(o.entry_id)}" class="mono">#${esc(o.entry_no || o.entry_id)}</a></div></td>
          <td class="mono" data-label="${esc(L(lang, 'الكود', 'Code'))}">${esc(o.code || '—')}</td>
          <td class="num" data-label="${esc(L(lang, 'المبلغ', 'Amount'))}">${money(o.amount_cents)}</td>
          <td class="stack-wide" data-label="${esc(L(lang, 'القرار', 'Answer'))}">
            ${o.candidates.length
      ? `<form method="post" action="/assets/orphans" style="margin:0;display:flex;flex-direction:column;gap:var(--s1);align-items:stretch;max-width:240px;width:100%">
              <input type="hidden" name="line_id" value="${esc(o.line_id)}">
              <input type="hidden" name="action" value="link">
              <!-- A field and a button side by side in a phone-width cell overflow it: the select came out
                   cut to "…-14" and the reason box hung off the card. One control per line, full width,
                   at every width, so nothing is squeezed and nothing hangs. -->
              <select name="asset_id" style="min-width:0;width:100%">
                ${o.candidates.map((a) => `<option value="${esc(a.id)}">${esc(a.code)} — ${esc(lang === 'en' ? a.name_en : a.name_ar)}</option>`).join('')}
              </select>
              <button class="btn sm" style="white-space:nowrap;align-self:flex-start">${esc(L(lang, 'اربطه', 'Link'))}</button>
            </form>`
      : `<p class="small muted" style="margin:0">${esc(L(lang, 'مفيش أصل بالكود ده في السجل.', 'No asset carries that code.'))}</p>`}
            <form method="post" action="/assets/orphans" style="margin:var(--s1) 0 0;display:flex;flex-direction:column;gap:var(--s1);align-items:stretch;max-width:240px;width:100%">
              <input type="hidden" name="line_id" value="${esc(o.line_id)}">
              <input type="hidden" name="action" value="exclude">
              <input name="reason" maxlength="200" required placeholder="${esc(L(lang, 'سبب الاستبعاد', 'Why it is excluded'))}" style="min-width:0;width:100%">
              <button class="btn ghost sm" style="white-space:nowrap;align-self:flex-start">${esc(L(lang, 'استبعده', 'Exclude'))}</button>
            </form>
          </td>
        </tr>`).join('')}
        </tbody></table></div>`
    : `<p class="small muted">${esc(L(lang, 'كل سطر إهلاك مرحّل مربوط بأصل. مفيش حاجة مستخبية في المجموع.',
      'Every posted depreciation line names its asset. Nothing is hidden inside the total.'))}</p>`}
    </div>`;

  return `<div class="card">
      <div class="actions">
        <h2>${esc(L(lang, 'الأصول الثابتة', 'Fixed assets'))}</h2>
        <span class="muted small">${esc(L(lang, 'الإهلاك بيتحسب من تاريخ دخول الأصل الخدمة، بنسبة مجموعته.',
          'Depreciation runs from the date the asset entered service, at its group rate.'))}</span>
      </div>
      ${table}
      <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'إهلاك الشهر (غير مرحّل) هو اللي هيترحّل لما ترحّل الشهر الجاي، ومجمع الإهلاك هو اللي اترحّل فعلًا. الفرق بينهم إن الشهر الجاري لسه ما اترحّلش.',
        'This month (not posted) is what the next run will charge; accumulated is what has actually been posted. They differ because the current month has not been posted yet.'))}</p>
      <p class="small muted" style="margin-top:var(--s2)">${esc(L(lang, source.law_ar, source.law_en))}
        <a href="${esc(source.url)}" target="_blank" rel="noopener" class="mono">${esc(L(lang, 'المصدر', 'Source'))}</a>
        <span class="mono">${esc(source.consulted_at)}</span></p>
    </div>
    ${orphanBlock}
    <div class="two" style="margin-top:var(--gap)">
      <div class="card">
        <h2>${esc(L(lang, 'ترحيل إهلاك شهر', 'Post a month'))}</h2>
        <form method="post" action="/assets/depreciation">
          <!-- The browser's own month control prints "December 2026" in its own language, on an
               Arabic screen. Two lists of our own say the month in Arabic and still send one period. -->
          <div class="field"><label for="fa-month">${esc(L(lang, 'الشهر', 'Month'))}</label>
            <div class="fa-period-pick">
              <select id="fa-month" name="month" aria-label="${esc(L(lang, 'الشهر', 'Month'))}">${monthOptions}</select>
              <select id="fa-year" name="year" aria-label="${esc(L(lang, 'السنة', 'Year'))}">${yearOptions}</select>
            </div>
            <input type="hidden" id="fa-period" name="period" value="${esc(period)}">
          </div>
          <script>
          (function () {
            var m = document.getElementById('fa-month'), y = document.getElementById('fa-year'), p = document.getElementById('fa-period');
            if (!m || !y || !p) return;
            function sync() { p.value = y.value + '-' + m.value; }
            m.addEventListener('change', sync);
            y.addEventListener('change', sync);
            sync();
          })();
          </script>
          <button class="btn">${esc(L(lang, 'احسب وارحّل', 'Compute and post'))}</button>
        </form>
        <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
          'الترحيل بيعمل قيد واحد للشهر كله: كل أصل على حساب مصروفه ومجمع إهلاكه. الشهر الواحد بيترحّل مرة واحدة، والقيد المرحّل مبيتعدّلش.',
          'Posting writes one entry for the whole month: each asset to its own expense and accumulated accounts. A month posts once, and a posted entry is never edited.'))}</p>
        <h3 style="margin-top:var(--s3)">${esc(L(lang, 'الأشهر المرحّلة', 'Posted months'))}</h3>
        ${runRows}
      </div>
      <div class="card">
        <h2>${esc(L(lang, 'أصل جديد', 'New asset'))}</h2>
        <form method="post" action="/assets">
          <div class="row2">
            <div class="field"><label for="fa-code">${esc(L(lang, 'الكود', 'Code'))}</label><input id="fa-code" name="code" maxlength="24" dir="ltr" placeholder="FA-001" required></div>
            <div class="field"><label for="fa-grp">${esc(L(lang, 'المجموعة', 'Group'))}</label><select id="fa-grp" name="grp" required>${groupOpts}</select></div>
          </div>
          <div class="field"><label for="fa-name-ar">${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input id="fa-name-ar" name="name_ar" required></div>
          <div class="field"><label for="fa-name-en">${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input id="fa-name-en" name="name_en" dir="ltr"></div>
          <div class="row2">
            <div class="field"><label for="fa-cost">${esc(L(lang, 'التكلفة', 'Cost'))}</label><input id="fa-cost" name="cost" inputmode="decimal" dir="ltr" required></div>
            <div class="field"><label for="fa-date">${esc(L(lang, 'تاريخ دخول الخدمة', 'In service from'))}</label>
              <input id="fa-date" name="acquired_on" dir="ltr" placeholder="01/12/2026" pattern="\d{1,2}/\d{1,2}/\d{4}" required>
              <div class="small muted">${esc(L(lang, 'يوم/شهر/سنة', 'day/month/year'))}</div></div>
          </div>
          <div class="field"><label for="fa-acc">${esc(L(lang, 'حساب الأصل', 'Asset account'))}</label><select id="fa-acc" name="account_code" required>${accOpts(L(lang, 'اختر حسابًا', 'Pick an account'))}</select></div>
          <div class="field"><label for="fa-accum">${esc(L(lang, 'حساب مجمع الإهلاك', 'Accumulated depreciation account'))}</label><select id="fa-accum" name="accumulated_code" required>${accOpts(L(lang, 'اختر حسابًا', 'Pick an account'))}</select></div>
          <div class="field"><label for="fa-exp">${esc(L(lang, 'حساب مصروف الإهلاك', 'Depreciation expense account'))}</label><select id="fa-exp" name="expense_code" required>${accOpts(L(lang, 'اختر حسابًا', 'Pick an account'))}</select></div>
          <button class="btn">${esc(L(lang, 'إضافة', 'Add'))}</button>
        </form>
      </div>
    </div>`;
}

// ---------- approvals ----------
// A rule says which documents need a second pair of eyes above an amount, and the decision is a row
// of its own. The screen shows the three things that make the control real: what is waiting, who
// asked, and the rule that made it wait. The person who raised a request cannot decide it, so the
// buttons here are for everyone else in the company.
export function approvalsBody({ lang, pending, rules, decided, roleCounts = {} }) {
  // A role is a key in the database, not a word in either language. The screen says the word.
  const ROLE = {
    owner: ['المالك', 'Owner'], manager: ['مدير', 'Manager'], accountant: ['محاسب', 'Accountant'],
    cashier: ['كاشير', 'Cashier'], storekeeper: ['أمين مخزن', 'Storekeeper'], viewer: ['مشاهدة فقط', 'Viewer'],
  };
  const roleName = (key) => (ROLE[key] ? L(lang, ROLE[key][0], ROLE[key][1]) : String(key || ''));
  const docName = (type) => {
    const row = DOC_TYPE_LABEL[type];
    return row ? L(lang, row.ar, row.en) : String(type);
  };
  // The reader's language, or an English page prints "21 ديسمبر 2026، 04:03" and a right-to-left
  // run inside a left-to-right cell comes out as "21 04:03،2026 ديسمبر".
  const when = (ts) => (ts ? fmtDateTime(ts, lang) : '');
  const pendingTable = pending.length
    ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'المستند', 'Document'))}</th>
        <th class="num">${esc(L(lang, 'المبلغ', 'Amount'))}</th>
        <th>${esc(L(lang, 'طلبه', 'Raised by'))}</th>
        <th>${esc(L(lang, 'القرار', 'Decision'))}</th>
      </tr></thead><tbody>
      ${pending.map((r) => `<tr>
        <td class="stack-title"><a href="/invoices/${esc(r.doc_id)}">${esc(docName(r.doc_type))} #${esc(r.doc_id)}</a>
          <div class="small muted">${esc(when(r.requested_at))}</div></td>
        <td class="num" data-label="${esc(L(lang, 'المبلغ', 'Amount'))}">${money(r.amount_cents)}</td>
        <td data-label="${esc(L(lang, 'طلبه', 'Raised by'))}">${esc(r.requested_label
          || (r.requested_is_owner ? L(lang, 'المالك', 'Owner') : (r.requested_by ? `#${r.requested_by}` : '—')))}</td>
        <td data-label="${esc(L(lang, 'القرار', 'Decision'))}">
          <form method="post" action="/approvals/decide" style="margin:0;display:flex;gap:var(--s1);flex-wrap:wrap;align-items:center;justify-content:flex-end">
            <input type="hidden" name="id" value="${esc(r.id)}">
            <input name="note" maxlength="120" placeholder="${esc(L(lang, 'ملاحظة (اختياري)', 'Note (optional)'))}" style="width:140px;min-width:0">
            <span style="display:flex;gap:var(--s1);flex-wrap:nowrap">
              <button class="btn sm" name="decision" value="approve" style="white-space:nowrap">${esc(L(lang, 'اعتماد', 'Approve'))}</button>
              <button class="btn ghost sm" name="decision" value="reject" style="white-space:nowrap">${esc(L(lang, 'رفض', 'Reject'))}</button>
            </span>
          </form></td>
      </tr>`).join('')}
      </tbody></table></div>`
    : emptyState({
        icon: 'chart',
        title: L(lang, 'مفيش طلبات مستنية', 'Nothing is waiting'),
        body: L(lang, 'المستند اللي بيتعدّى حد القاعدة بيوقف هنا لحد ما حد تاني يعتمده أو يرفضه.',
          'A document over a rule’s limit stops here until someone else approves or rejects it.'),
      });

  const ruleRows = rules.length
    ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'نوع المستند', 'Document type'))}</th>
        <th class="num">${esc(L(lang, 'ابتداءً من مبلغ', 'From amount'))}</th>
        <th class="num">${esc(L(lang, 'الخصم من', 'Discount from'))}</th>
        <th>${esc(L(lang, 'الصلاحية', 'Approving role'))}</th>
      </tr></thead><tbody>
      ${rules.map((r) => `<tr>
        <td class="stack-title">${esc(docName(r.doc_type))}</td>
        <td class="num" data-label="${esc(L(lang, 'ابتداءً من مبلغ', 'From amount'))}">${money(r.min_amount_cents)}</td>
        <td class="num" data-label="${esc(L(lang, 'الخصم من', 'Discount from'))}">${Number(r.min_discount_percent || 0) > 0 ? esc(`${Number(r.min_discount_percent)}%`) : '—'}</td>
        <td data-label="${esc(L(lang, 'الصلاحية', 'Approving role'))}">${esc(roleName(r.approver_role))}
          ${r.approver_role !== 'owner' && Number(roleCounts[r.approver_role] || 0) === 0 ? `<div class="small" style="color:var(--c-error)">${esc(L(lang,
            'مفيش حد بالدور ده — المالك بس يقدر يعتمد', 'Nobody holds this role — only the owner can approve'))}</div>` : ''}</td>
      </tr>`).join('')}
      </tbody></table></div>`
    : `<p class="small muted">${esc(L(lang, 'مفيش قواعد بعد: كل مستند بيترحّل من غير اعتماد. أول قاعدة بتوقف المستندات اللي بتعدّي حدها.',
        'No rules yet: every document posts without an approval. The first rule stops the documents that cross its amount.'))}</p>`;

  const decidedRows = decided.length
    ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'المستند', 'Document'))}</th>
        <th class="num">${esc(L(lang, 'المبلغ', 'Amount'))}</th>
        <th>${esc(L(lang, 'القرار', 'Decision'))}</th>
        <th>${esc(L(lang, 'قرره', 'Decided by'))}</th>
      </tr></thead><tbody>
      ${decided.map((r) => `<tr>
        <td class="stack-title"><a href="/invoices/${esc(r.doc_id)}">${esc(docName(r.doc_type))} #${esc(r.doc_id)}</a></td>
        <td class="num" data-label="${esc(L(lang, 'المبلغ', 'Amount'))}">${money(r.amount_cents)}</td>
        <td data-label="${esc(L(lang, 'القرار', 'Decision'))}">${r.status === 'approved' ? pill(L(lang, 'معتمد', 'Approved'), 'ok') : pill(L(lang, 'مرفوض', 'Rejected'), 'info')}
          ${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}</td>
        <td data-label="${esc(L(lang, 'قرره', 'Decided by'))}" style="overflow-wrap:anywhere">${esc(r.decided_by || '')}<div class="small muted" style="white-space:nowrap">${esc(when(r.decided_at))}</div></td>
      </tr>`).join('')}
      </tbody></table></div>`
    : `<p class="small muted">${esc(L(lang, 'مفيش قرارات بعد.', 'No decisions yet.'))}</p>`;

  return `<div class="card">
      <div class="actions">
        <h2>${esc(L(lang, 'طلبات الاعتماد', 'Approval requests'))}</h2>
        <span class="muted small">${esc(count(lang, pending.length, COUNT.request))}</span>
      </div>
      ${pendingTable}
    </div>
    <div class="two" style="margin-top:var(--gap)">
      <div class="card" style="grid-column:1 / -1">
        <h2>${esc(L(lang, 'قواعد الاعتماد', 'Approval rules'))}</h2>
        ${ruleRows}
        <form method="post" action="/approvals/rules" style="margin-top:var(--s2)">
          <div class="row2">
            <div class="field"><label for="ap-type">${esc(L(lang, 'نوع المستند', 'Document type'))}</label>
              <select id="ap-type" name="doc_type" required>
                ${Object.entries(DOC_TYPE_LABEL).map(([k, v]) => `<option value="${esc(k)}">${esc(L(lang, v.ar, v.en))}</option>`).join('')}
              </select></div>
            <div class="field"><label for="ap-min">${esc(L(lang, 'ابتداءً من مبلغ', 'From amount'))}</label>
              <input id="ap-min" name="min_amount" inputmode="decimal" dir="ltr" placeholder="5000.00" required></div>
            <div class="field"><label for="ap-disc">${esc(L(lang, 'أو خصم من (%)', 'Or a discount from (%)'))}</label>
              <input id="ap-disc" name="min_discount_percent" inputmode="numeric" dir="ltr" placeholder="10" min="0" max="100">
              <div class="small muted">${esc(L(lang, 'اتركه فاضي أو صفر لو الخصم مش داخل في القاعدة.', 'Leave it empty or zero when the discount is not part of this rule.'))}</div></div>
          </div>
          <div class="field"><label for="ap-role">${esc(L(lang, 'الصلاحية اللي تعتمد', 'Role that approves'))}</label>
            <select id="ap-role" name="approver_role" required>
              ${Object.entries(ROLE).map(([key, label]) => `<option value="${esc(key)}">${esc(L(lang, label[0], label[1]))}</option>`).join('')}
            </select></div>
          <button class="btn">${esc(L(lang, 'احفظ القاعدة', 'Save the rule'))}</button>
        </form>
        <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
          'القاعدة بتنطبق على المستندات الجديدة. الحد صفر معناه كل مستندات النوع ده.',
          'A rule applies to new documents. A limit of zero means every document of that type.'))}</p>
      </div>
    </div>
    <div class="card" style="margin-top:var(--gap)">
      <h2>${esc(L(lang, 'آخر القرارات', 'Recent decisions'))}</h2>
      ${decidedRows}
    </div>`;
}
