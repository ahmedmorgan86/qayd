// Pages: dashboard, chart of accounts, journal entries.
import { L, fmtDate, fmtDayFirst, fmtPeriod, fmtMonthShort, label, count, COUNT, DOC_TYPE_LABEL, ETA_STATE_LABEL, STATUS_LABEL } from './i18n.js';
import { esc, money, pill, docList, emptyState } from './ui.js';
import * as C from './components.js';
import { fmtMoney } from './money.js';
import { unbalancedParts, unbalancedText } from './ledger.js';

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

function kpiCard({ accent, icon, label, value, deltaPct, note, noteHtml }) {
  let delta = '';
  if (deltaPct != null) {
    const up = deltaPct >= 0;
    delta = `<span class="delta ${up ? 'up' : 'down'}"><bdi dir="ltr">${up ? '↑' : '↓'} ${Math.abs(deltaPct).toFixed(1)}%</bdi></span>`;
  }
  return `<div class="kcard" data-accent="${accent}">
    <div class="kc-head"><span class="kc-ic">${kicon(icon)}</span><span class="kc-k">${esc(label)}</span></div>
    <div class="kc-v">${value}</div>
    <div class="kc-foot">${delta}${noteHtml || (note ? `<span>${esc(note)}</span>` : '')}</div>
  </div>`;
}

// The value axis is read off the data: the top of the scale is the series maximum rounded
// up to a round number, so every printed tick is a real magnitude and not decoration.
function niceMax(v) {
  if (!(v > 0)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  for (const s of [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10]) if (s * mag >= v) return s * mag;
  return 10 * mag;
}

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
  const oneYear = new Set(series.map((s) => String(s.period).slice(0, 4))).size === 1;
  const short = (p) => (oneYear ? fmtMonthShort(p, lang) : fmtPeriod(p, lang));
  const labels = `<div class="chart-x" data-lang="${lang}" data-periods="${series.map((s) => esc(s.period)).join(',')}" style="grid-template-columns:repeat(${series.length},minmax(0,1fr))">${series.map((s) => `<span title="${esc(fmtPeriod(s.period, lang))}">${esc(short(s.period))}</span>`).join('')}</div>`;
  return `<div class="chart-body">
    <div class="chart-plot">
      <svg class="chart" viewBox="0 0 ${w} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(L(lang, 'الإيرادات والضريبة، آخر 12 شهراً', 'Revenue and VAT, last 12 months'))}">
        ${guides}
        <line class="grid-base" x1="0" y1="${base}" x2="${w}" y2="${base}"/>
        ${bars}
      </svg>
      ${labels}
    </div>
    <div class="chart-y" aria-hidden="true">${axis}</div>
  </div>`;
}

export function dashboardBody({ lang, data, company, demo, me, eta }) {
  const { vat, docs, series } = data;
  const recent = docs.slice(0, 6);
  const revNow = series && series.length ? series[series.length - 1].revenue : 0;
  const revPrev = series && series.length > 1 ? series[series.length - 2].revenue : 0;
  const pct = revPrev > 0 ? ((revNow - revPrev) / revPrev) * 100 : null;
  const firstName = me && me.name ? String(me.name).trim().split(/\s+/)[0] : '';
  const greet = firstName
    ? L(lang, `مرحبًا بك في قيد، ${firstName}`, `Welcome to Qayd, ${firstName}`)
    : L(lang, 'مرحبًا بك في قيد', 'Welcome to Qayd');
  // The demo notice uses the theme's own warning pair, so it reads in both modes.
  const demoNotice = demo ? `<div class="notice">
    <span class="notice-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6.2L4.8 18A2 2 0 0 0 6.6 21h10.8a2 2 0 0 0 1.8-3L14 9.2V3"/><path d="M7.4 15h9.2"/></svg></span>
    <div class="notice-t"><b>${esc(L(lang, 'هذه بيانات تجريبية', 'This is demo data'))}</b>
      <span>${esc(L(lang,
        'الشركة والأرقام والمؤشرات في هذه الشاشة مثال داخل تجربة البرنامج، وليست دفاتر شركة حقيقية.',
        'The company, the figures and the invoices on this screen are a worked example inside the product trial, not a real company’s books.'))}</span></div>
  </div>` : '';
  const quick = [
    ['/invoices/new', 'receipt', L(lang, 'إنشاء فاتورة بيع', 'New sales invoice')],
    ['/purchases/new', 'cart', L(lang, 'إنشاء فاتورة شراء', 'New purchase invoice')],
    ['/partners?kind=customer', 'person', L(lang, 'إضافة عميل', 'Add a customer')],
    ['/partners?kind=supplier', 'person', L(lang, 'إضافة مورد', 'Add a supplier')],
    ['/reports/vat', 'report', L(lang, 'تقرير ضريبي', 'VAT report')],
  ];
  const QICON = {
    receipt: KICON.receipt,
    cart: KICON.cart,
    person: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20c0-3.6 3.1-5.6 7-5.6s7 2 7 5.6"/>',
    report: '<path d="M4 20V4M4 20h16"/><rect x="7.5" y="12" width="2.6" height="5"/><rect x="12" y="9" width="2.6" height="8"/><rect x="16.5" y="6" width="2.6" height="11"/>',
  };
  const etaOk = !!(eta && eta.configured);
  const missing = (eta && eta.missing) || [];
  return `
  ${demoNotice}
  <div class="hero">
    <div class="hero-txt">
      <h1>${esc(greet)}</h1>
      <div class="hero-sub">${esc(L(lang, 'لوحة تحكم شركتك المالية والضريبية في مكان واحد', 'Your company’s finances and tax in one place'))}</div>
    </div>
    <div class="hero-act">
      <a class="btn" href="/invoices/new">${esc(L(lang, 'فاتورة بيع جديدة', 'New sales invoice'))}</a>
      <a class="btn ghost" href="/entries/new">${esc(L(lang, 'قيد يدوي', 'Manual entry'))}</a>
    </div>
  </div>
  <!-- Which month these figures are, said once, above the figures that depend on it, with the
       return one click away on the same month. The dashboard and the return used to pick their
       period by two different rules, so a company with a later empty period saw one month's
       numbers here and another month's return there. -->
  <style>.period-line{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--s2);margin:0 0 var(--s2);font-size:var(--fs-sm);color:var(--muted)}.period-line b{color:var(--ink)}.period-line a{color:var(--brand);font-weight:var(--w-bold)}</style>
  <div class="period-line">
    <span>${esc(L(lang, 'الفترة', 'Period'))}: <b>${esc(fmtPeriod(vat.period, lang))}</b></span>
    <a href="/reports/vat?period=${esc(vat.period)}">${esc(L(lang, 'الإقرار الضريبي لهذه الفترة', 'The VAT return for this period'))}</a>
  </div>
  <div class="kpis">
    ${kpiCard({ accent: 'violet', icon: 'receipt', label: L(lang, 'المستحق للمصلحة', 'Net VAT due'), value: money(vat.net),
      noteHtml: vat.reconciles ? pill(L(lang, 'مطابق للدفاتر', 'Ties to the ledger'), 'ok') : pill(L(lang, 'غير مطابق للدفاتر', 'Does not tie to the ledger'), 'bad') })}
    ${kpiCard({ accent: 'pink', icon: 'cart', label: L(lang, 'ضريبة المشتريات', 'Input VAT'), value: money(vat.inputTax), note: L(lang, 'من فواتير الشراء', 'From purchase invoices') })}
    ${kpiCard({ accent: 'green', icon: 'doc', label: L(lang, 'ضريبة المبيعات', 'Output VAT'), value: money(vat.outputTax), note: L(lang, 'من الفواتير الصادرة', 'From issued invoices') })}
    ${kpiCard({ accent: 'teal', icon: 'coins', label: L(lang, 'مبيعات الشهر (بدون ضريبة)', 'Sales this month (net)'), value: money(vat.salesBase), deltaPct: pct, note: L(lang, 'مقارنة بالشهر السابق', 'vs last month') })}
  </div>
  <div class="dash2">
    <div class="card chart-card">
      <div class="card-head">
        <h2>${esc(L(lang, 'الإيرادات والضريبة', 'Revenue and VAT'))}</h2>
        <span class="chip">${esc(L(lang, 'آخر 12 شهراً', 'Last 12 months'))}</span>
      </div>
      ${trendChart({ lang, series })}
      <div class="chart-legend">
        <span><i class="lg-a"></i>${esc(L(lang, 'الإيرادات بدون ضريبة', 'Revenue, net'))}</span>
        <span><i class="lg-b"></i>${esc(L(lang, 'الضريبة', 'VAT'))}</span>
      </div>
    </div>
    <div class="card quick">
      <div class="card-head"><h2>${esc(L(lang, 'إجراءات سريعة', 'Quick actions'))}</h2>
        <span class="integ-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3 5 13.5h5L9 21l8-10.5h-5z"/></svg></span></div>
      <div class="quick-list">
        ${quick.map(([href, ic, label]) => `<a class="quick-row" href="${href}">
          <span class="ql">${esc(label)}</span>
          <span class="qi" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${QICON[ic]}</svg></span></a>`).join('')}
      </div>
    </div>
    <div class="card docs">
      <div class="card-head">
        <h2>${esc(L(lang, 'آخر المستندات', 'Latest documents'))}</h2>
        <a class="more" href="/invoices">${esc(L(lang, 'عرض الكل', 'View all'))} <span aria-hidden="true">←</span></a>
      </div>
      ${recent.length ? `<div class="tscroll"><table class="doc-t stack">
        <thead><tr>
          <th>${esc(L(lang, 'رقم المستند', 'Document'))}</th>
          <th>${esc(L(lang, 'الطرف', 'Party'))}</th>
          <th class="num">${esc(L(lang, 'الإجمالي', 'Total'))}</th>
          <th>${esc(L(lang, 'الحالة', 'Status'))}</th>
          <th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
        </tr></thead>
        <tbody>${recent.map((d) => `<tr>
          <td class="stack-title"><a class="docno" href="/invoices/${d.id}"><span class="di" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${KICON.doc}</svg></span><span class="mono">${esc(d.doc_no || L(lang, 'مسودة', 'Draft'))}</span></a></td>
          <td data-label="${esc(L(lang, 'الطرف', 'Party'))}">${esc(lang === 'en' ? d.partner_name_en : d.partner_name_ar)}</td>
          <td class="num mono" data-label="${esc(L(lang, 'الإجمالي', 'Total'))}">${esc(fmtMoney(d.total_cents))}</td>
          <td data-label="${esc(L(lang, 'الحالة', 'Status'))}">${d.status === 'draft'
            ? pill(label(STATUS_LABEL, 'draft', lang), 'warn')
            : pill(label(ETA_STATE_LABEL, d.eta_state, lang), d.eta_state === 'valid' ? 'ok' : d.eta_state === 'not_submitted' ? 'warn' : 'info')}</td>
          <td class="small muted" data-label="${esc(L(lang, 'التاريخ', 'Date'))}">${esc(fmtDate(d.issue_datetime, lang))}</td>
        </tr>`).join('')}</tbody></table></div>` : emptyState({
          icon: '/invoices',
          title: L(lang, 'لا توجد مستندات بعد', 'No documents yet'),
          body: L(lang, 'أول فاتورة بيع تُصدر هنا، ويُرحَّل قيدها معها.', 'Your first sales invoice appears here, and its entry posts with it.'),
          href: '/invoices/new', cta: L(lang, 'فاتورة بيع جديدة', 'New sales invoice'),
        })}
    </div>
    <div class="card integ">
      <div class="card-head"><h2>${esc(L(lang, 'حالة التكامل الضريبي', 'Tax integration state'))}</h2>
        <span class="integ-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5.5c0 4.4-3 8-7 9.5-4-1.5-7-5.1-7-9.5V6z"/><path d="M9 12l2.2 2.2L15.5 10"/></svg></span>
      </div>
      <div class="integ-state">${etaOk
        ? pill(L(lang, 'مهيّأ للإرسال', 'Ready to submit'), 'ok')
        : pill(L(lang, 'غير مهيّأ للإرسال', 'Not configured to submit'), 'warn')}</div>
      <div class="small muted">${esc(L(lang, 'التكامل مع بوابة مصلحة الضرائب المصرية', 'Integration with the Egyptian Tax Authority portal'))}${eta && eta.env ? ` · ${esc(eta.env === 'prod' ? L(lang, 'بيئة الإنتاج', 'Production') : L(lang, 'بيئة الاختبار', 'PreProd'))}` : ''}</div>
      <div class="small">${etaOk
        ? esc(L(lang, 'بيانات الاعتماد ووكيل التوقيع محفوظة. الإرسال يتم من صفحة المستند.', 'Credentials and the signing endpoint are saved. Submitting happens from the document page.'))
        : esc(L(lang, 'ينقص: ', 'Missing: ') + (missing.length ? missing.map((m) => (lang === 'en' ? m.en : m.ar)).join(' · ') : L(lang, 'لم تُحفظ بيانات الاعتماد بعد', 'no credentials saved yet')))}</div>
      <a class="btn ghost sm" href="/settings">${esc(L(lang, 'إدارة التكامل', 'Manage integration'))}</a>
    </div>
  </div>`;
}

export function accountsBody({ lang, accounts }) {
  const rows = accounts.map((a) => `<tr>
    <td class="mono">${esc(a.code)}</td>
    <td style="padding-inline-start:calc(var(--s1) * ${a.code.length - 3})">
      ${a.postable ? esc(lang === 'en' ? a.name_en : a.name_ar) : `<b>${esc(lang === 'en' ? a.name_en : a.name_ar)}</b>`}
    </td>
    <td class="small muted">${esc(L(lang,
      ({ asset: 'أصول', liability: 'التزامات', equity: 'حقوق ملكية', revenue: 'إيرادات', expense: 'مصروفات' })[a.type] || a.type,
      a.type))}</td>
    <td>${a.postable ? pill(L(lang, 'قابل للترحيل', 'Postable'), 'ok') : pill(L(lang, 'تجميعي', 'Header'), '')}</td>
    <td class="small muted">${esc(a.normal_side === 'debit' ? L(lang, 'مدين', 'Debit') : L(lang, 'دائن', 'Credit'))}</td>
  </tr>`).join('');
  return `
  <div class="two">
    <div class="card">
      <div class="small muted" style="margin-bottom:var(--s1)">${esc(String(accounts.length))} ${esc(L(lang, 'حساب', 'accounts'))}</div>
      ${accounts.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th>
        <th>${esc(L(lang, 'النوع', 'Type'))}</th><th>${esc(L(lang, 'نوع الحساب', 'Kind'))}</th><th>${esc(L(lang, 'الطبيعة', 'Side'))}</th>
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
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" required placeholder="4300"></div>
          <div class="field"><label>${esc(L(lang, 'النوع', 'Type'))}</label>
            <select name="type">
              <option value="asset">${esc(L(lang, 'أصول', 'Asset'))}</option>
              <option value="liability">${esc(L(lang, 'التزامات', 'Liability'))}</option>
              <option value="equity">${esc(L(lang, 'حقوق ملكية', 'Equity'))}</option>
              <option value="revenue">${esc(L(lang, 'إيرادات', 'Revenue'))}</option>
              <option value="expense">${esc(L(lang, 'مصروفات', 'Expense'))}</option>
            </select></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en"></div>
        <button class="btn">${esc(L(lang, 'إضافة', 'Add'))}</button>
      </form>
    </div>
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

export function costCentersBody({ lang, centers }) {
  return `<div class="two">
    <div class="card">
      <h2>${esc(L(lang, 'مراكز التكلفة', 'Cost centres'))}</h2>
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
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" maxlength="16" dir="ltr" placeholder="SLS"></div>
          <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" dir="ltr"></div>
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
    <div class="c-acc"><span class="fl">${esc(L(lang, 'الحساب', 'Account'))}</span><select name="account_code" aria-label="${esc(L(lang, 'الحساب', 'Account'))}" required>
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
      <div class="row2">
        ${C.field({ id: 'je-date', label: L(lang, 'التاريخ', 'Date'), name: 'date', value: fmtDayFirst((values && values.date) || today), placeholder: 'DD/MM/YYYY', required: true, autocomplete: 'off', inputmode: 'numeric' })}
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
export function partnersBody({ lang, partners, kind }) {
  const rows = partners.map((p) => `<tr>
    <td>${p.kind === 'supplier' ? pill(L(lang, 'مورد', 'Supplier'), 'info') : pill(L(lang, 'عميل', 'Customer'), 'ok')}</td>
    <td>${esc(lang === 'en' ? p.name_en : p.name_ar)}${p.name_en && p.name_ar && lang !== 'en' ? `<div class="small muted" dir="ltr">${esc(p.name_en)}</div>` : ''}</td>
    <td class="mono">${esc(p.rin || '—')}</td>
  </tr>`).join('');
  return `
  <div class="two">
    <div class="card">
      <div class="card-head"><h2>${esc(L(lang, 'أضف طرفاً', 'Add a party'))}</h2></div>
      <form method="post" action="/partners">
        <div class="field"><label>${esc(L(lang, 'النوع', 'Kind'))}</label>
          <select name="kind">
            <option value="customer" ${kind === 'customer' ? 'selected' : ''}>${esc(L(lang, 'عميل', 'Customer'))}</option>
            <option value="supplier" ${kind === 'supplier' ? 'selected' : ''}>${esc(L(lang, 'مورد', 'Supplier'))}</option>
          </select></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" dir="ltr"></div>
        <div class="field"><label>${esc(L(lang, 'رقم التسجيل الضريبي', 'Tax registration (RIN)'))}</label><input name="rin" dir="ltr" maxlength="9" placeholder="9 ${esc(L(lang, 'أرقام', 'digits'))}"></div>
        <button class="btn">${esc(L(lang, 'حفظ', 'Save'))}</button>
      </form>
    </div>
    <div class="card">
      <div class="card-head"><h2>${esc(L(lang, 'الأطراف', 'Parties'))}</h2><span class="small muted">${esc(String(partners.length))}</span></div>
      ${partners.length ? `<div class="tscroll"><table class="stack">
        <thead><tr><th>${esc(L(lang, 'النوع', 'Kind'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th><th>${esc(L(lang, 'الرقم الضريبي', 'RIN'))}</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : emptyState({
          icon: '/partners',
          title: L(lang, 'لا يوجد أطراف بعد', 'No parties yet'),
          body: L(lang, 'أضف عميلاً أو مورداً من النموذج، ثم أصدر له فاتورة.', 'Add a customer or a supplier from the form, then invoice them.'),
        })}
    </div>
  </div>`;
}

// ---------- search ----------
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
export function notificationsBody({ lang, rows }) {
  const unread = rows.filter((r) => !r.read_at).length;
  const when = (iso) => {
    const d = new Date(iso);
    // Arabic month names, Western digits: the product rule is Latin numerals everywhere.
    return d.toLocaleString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  };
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
  return `${rows.length ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:var(--s2);margin-bottom:var(--gap)">
      <span class="muted">${esc(L(lang, `${unread} غير مقروء`, `${unread} unread`))}</span>
      ${unread ? `<form method="post" action="/notifications/read-all"><button class="btn" type="submit">${esc(L(lang, 'تحديد الكل كمقروء', 'Mark all read'))}</button></form>` : ''}
    </div>` : ''}${list}`;
}
