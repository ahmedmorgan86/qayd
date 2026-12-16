// Pages: dashboard, chart of accounts, journal entries.
import { L, fmtDate, fmtPeriod, fmtMonthShort, label, DOC_TYPE_LABEL, ETA_STATE_LABEL } from './i18n.js';
import { esc, money, pill, docList, emptyState } from './ui.js';
import { fmtMoney } from './money.js';

const KICON = {
  trend: '<path d="M3 17l5-5 4 4 8-8"/><path d="M15 8h5v5"/>',
  out: '<path d="M12 3v11"/><path d="M8 10l4 4 4-4"/><path d="M4 19h16"/>',
  in: '<path d="M12 20V9"/><path d="M8 13l4-4 4 4"/><path d="M4 5h16"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M16 12h2"/>',
};
const kicon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${KICON[name]}</svg>`;

// One number per card, a small label, a delta chip that is the real month-over-month
// move, and its own accent. No invented figures: if there is nothing to compare with,
// the chip says so instead of showing a percentage.
function kpiCard({ accent, icon, label, value, deltaPct, note, highlight }) {
  let delta = '';
  if (deltaPct != null) {
    const up = deltaPct >= 0;
    delta = `<span class="delta ${up ? 'up' : 'down'}"><bdi dir="ltr">${up ? '+' : ''}${deltaPct.toFixed(1)}%</bdi></span>`;
  }
  return `<div class="kcard ${highlight ? 'hl' : ''}" data-accent="${accent}">
    <span class="kc-ic">${kicon(icon)}</span>
    <span class="kc-k">${esc(label)}</span>
    <div class="kc-v">${value}</div>
    <div class="kc-foot">${delta}<span>${esc(note || '')}</span></div>
  </div>`;
}

function trendChart({ lang, series }) {
  if (!series || !series.length) return '';
  const w = 1080, h = 200, padX = 8, base = h - 6, top = 14;
  const max = Math.max(...series.map((s) => s.revenue), 1);
  // A capped bar width, centred in an even slot: bars stay bars, not slabs, and the
  // pitch is identical between every pair. At 1280 a 27-unit bar draws ~28px; the
  // same units on a phone draw ~9px.
  const barW = 27;
  const pitch = (w - padX * 2) / series.length;
  // Twelve slots with the same capped width and the same pitch. A month with no
  // entries keeps its slot and shows a stub, so the axis never changes shape.
  const bars = series.map((s, i) => {
    const zero = !s.revenue;
    const bh = zero ? 2 : Math.max(3, Math.round((s.revenue / max) * (base - top)));
    // SVG coordinates always run left to right, whatever the page direction, while the
    // month labels below are a grid that runs right to left. Drawing the first month on
    // the left put every bar under the wrong label, so the slots are mirrored here: the
    // oldest month sits on the right, above its own label, and the current month on the left.
    const x = padX + pitch * (series.length - 1 - i + 0.5) - barW / 2;
    const cls = `bar${zero ? ' zero' : ''}${i === series.length - 1 ? ' now' : ''}`;
    return `<rect class="${cls}" x="${x.toFixed(1)}" y="${(base - bh).toFixed(1)}" width="${barW}" height="${bh}" rx="4"/>`;
  }).join('');
  const guides = [0.25, 0.5, 0.75].map((f) => {
    const y = (base - (base - top) * f).toFixed(1);
    return `<line class="grid-soft" x1="0" y1="${y}" x2="${w}" y2="${y}"/>`;
  }).join('');
  const oneYear = new Set(series.map((s) => String(s.period).slice(0, 4))).size === 1;
  // Twelve labels across 340px on a phone: short month names always, and the year only
  // when the window actually spans two of them.
  const short = (p) => (oneYear ? fmtMonthShort(p, lang) : fmtPeriod(p, lang));
  // One grid cell per month, so a label always sits under its own bar even when the
  // others are hidden on a phone: the hidden cells keep their width.
  const labels = `<div class="chart-x" data-periods="${series.map((s) => esc(s.period)).join(',')}" style="grid-template-columns:repeat(${series.length},minmax(0,1fr))">${series.map((s) => `<span title="${esc(fmtPeriod(s.period, lang))}">${esc(short(s.period))}</span>`).join('')}</div>`;
  return `<div class="chart-wrap"><svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(L(lang, 'الإيرادات الشهرية', 'Monthly revenue'))}">
    ${guides}
    <line class="grid-line" x1="0" y1="${base}" x2="${w}" y2="${base}"/>
    ${bars}
  </svg>${labels}</div>`;
}

export function dashboardBody({ lang, data, company, demo }) {
  const { vat, docs, entries, tb, period, series } = data;
  const recent = docs.slice(0, 6);
  const revNow = series && series.length ? series[series.length - 1].revenue : 0;
  const revPrev = series && series.length > 1 ? series[series.length - 2].revenue : 0;
  const pct = revPrev > 0 ? ((revNow - revPrev) / revPrev) * 100 : null;
  const hi = L(lang, 'من الفواتير الصادرة', 'From issued invoices');
  // The numbers below are invented. Saying so on the screen he lands on is the only honest
  // way to show a demo company to someone who will read the figures as real.
  // The notice uses the theme's own warning pair. It used a token that does not exist and a
  // cream fallback, which left light text on a light box in the dark mode: unreadable, and
  // invisible to anyone checking the light mode only.
  const demoNotice = demo ? `<div class="card" style="margin-bottom:var(--card-gap);border:1px solid var(--warn);background:var(--warn-soft);color:var(--ink)">
    <b>${esc(L(lang, 'هذه بيانات تجريبية', 'This is demo data'))}</b>
    <div class="small">${esc(L(lang,
      'الشركة والأرقام والفواتير في هذه الشاشة مثال جاهز لتجربة البرنامج، وليست دفاتر شركة حقيقية. أي شركة تنشئها من صفحة حساب جديد تبدأ بدفاترها الفارغة.',
      "The company, the figures and the invoices on this screen are a worked example for trying the product, not a real company's books. A company you create from the sign-up page starts with its own empty ledger."))}</div>
  </div>` : '';
  return `
  ${demoNotice}
  <div class="hero">
    <div class="actions">
      <a class="btn" href="/invoices/new">${esc(L(lang, 'فاتورة بيع جديدة', 'New sales invoice'))}</a>
      <a class="btn ghost" href="/entries/new">${esc(L(lang, 'قيد يدوي', 'Manual entry'))}</a>
    </div>
  </div>
  <div class="grid kpis">
    ${kpiCard({ accent: 'blue', icon: 'trend', label: L(lang, 'مبيعات الشهر (بدون ضريبة)', 'Sales this month (net)'), value: money(vat.salesBase), deltaPct: pct, note: L(lang, 'مقارنة بالشهر السابق', 'vs last month') })}
    ${kpiCard({ accent: 'violet', icon: 'out', label: L(lang, 'ضريبة المخرجات', 'Output VAT'), value: money(vat.outputTax), deltaPct: null, note: hi })}
    ${kpiCard({ accent: 'teal', icon: 'in', label: L(lang, 'ضريبة المدخلات', 'Input VAT'), value: money(vat.inputTax), deltaPct: null, note: L(lang, 'من فواتير الشراء', 'From purchase invoices') })}
    ${kpiCard({ accent: 'amber', icon: 'wallet', label: L(lang, 'المستحق للمصلحة', 'Net VAT due'), value: money(vat.net), deltaPct: null, note: vat.reconciles ? L(lang, 'مطابق للدفاتر', 'Ties to the ledger') : L(lang, 'غير مطابق', 'Does not tie'), highlight: true })}
  </div>
  <div class="card chart">
    <div class="actions" style="justify-content:space-between;margin-bottom:var(--s1)">
      <h2 style="margin:0">${esc(L(lang, 'الإيرادات والضريبة', 'Revenue and VAT'))}</h2>
      <span class="small muted">${esc(L(lang, 'آخر 12 شهراً', 'Last 12 months'))}</span>
    </div>
    ${trendChart({ lang, series })}
    <div class="chart-legend">
      <span><i style="background:var(--brand)"></i>${esc(L(lang, 'الإيرادات بدون ضريبة', 'Revenue, net'))}</span>
      <span><i style="background:var(--brand);opacity:.32"></i>${esc(L(lang, 'الشهر الحالي', 'Current month'))}</span>
    </div>
  </div>
  <div class="dash">
    <div class="card wide">
      <h2>${esc(L(lang, 'آخر المستندات', 'Latest documents'))}</h2>
      ${docList({ lang, docs: recent, scroll: true,
        empty: L(lang, 'لا توجد مستندات بعد', 'No documents yet'),
        emptyBody: L(lang, 'أول فاتورة بيع تُصدر هنا، ويُرحَّل قيدها معها.', 'Your first sales invoice appears here, and its entry posts with it.'),
        emptyHref: '/invoices/new', emptyCta: L(lang, 'فاتورة بيع جديدة', 'New sales invoice') })}
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'حالة الامتثال', 'Compliance state'))}</h2>
      <div class="dl">
        <dt>${esc(L(lang, 'رقم التسجيل الضريبي', 'Tax registration'))}</dt>
        <dd><span class="mono">${esc(company.rin)}</span></dd>
        <dt>${esc(L(lang, 'كود النشاط', 'Activity code'))}</dt>
        <dd><span class="mono">${esc(company.activity_code)}</span></dd>
        <dt class="span2">${esc(L(lang, 'فواتير لم تُرسل', 'Invoices not submitted'))}
          ${vat.unsubmitted.length ? pill(String(vat.unsubmitted.length), 'warn') : pill(L(lang, 'لا شيء', 'None'), 'ok')}</dt>
        <dt class="span2">${esc(L(lang, 'ميزان المراجعة', 'Trial balance'))}
          ${tb.balanced ? pill(L(lang, 'متوازن', 'Balanced'), 'ok') : pill(L(lang, 'غير متوازن', 'Not balanced'), 'bad')}</dt>
      </div>
      <div class="hr"></div>
      <a class="small" href="/reports/vat?period=${esc(period)}">${esc(L(lang, 'فتح الإقرار الضريبي', 'Open the VAT summary'))}</a>
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'آخر القيود', 'Latest entries'))}</h2>
      ${entries.map((e) => `<div style="display:flex;justify-content:space-between;gap:var(--s1);padding:var(--s1) 0;border-bottom:1px solid var(--line)">
        <a href="/entries/${e.id}" class="mono">JE-${esc(e.year)}-${String(e.entry_no).padStart(4, '0')}</a>
        <span class="small muted">${esc(e.memo || '')}</span>
        <span class="mono small">${esc(fmtMoney(e.amount_cents))}</span>
      </div>`).join('') || emptyState({
        icon: '/entries',
        title: L(lang, 'لا توجد قيود بعد', 'No entries yet'),
        body: L(lang, 'كل فاتورة تُرحّل قيدها، ويمكنك ترحيل قيد يدوي.', 'Every invoice posts its entry; you can also post one by hand.'),
        href: '/entries/new', cta: L(lang, 'قيد جديد', 'New entry'),
      })}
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
    <td>${a.postable ? pill(L(lang, 'يُقيَّد عليه', 'Postable'), 'ok') : pill(L(lang, 'تجميعي', 'Header'), '')}</td>
    <td class="small muted">${esc(a.normal_side === 'debit' ? L(lang, 'مدين', 'Debit') : L(lang, 'دائن', 'Credit'))}</td>
  </tr>`).join('');
  return `
  <div class="two">
    <div class="card">
      <div class="small muted" style="margin-bottom:var(--s1)">${esc(String(accounts.length))} ${esc(L(lang, 'حساب', 'accounts'))}</div>
      ${accounts.length ? `<div class="tscroll"><table><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th>
        <th>${esc(L(lang, 'النوع', 'Type'))}</th><th>${esc(L(lang, 'الترحيل', 'Posting'))}</th><th>${esc(L(lang, 'الطبيعة', 'Side'))}</th>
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
  };
  return map[source] || String(source || '');
}

export function costCentersBody({ lang, centers }) {
  return `<div class="two">
    <div class="card">
      <h2>${esc(L(lang, 'مراكز التكلفة', 'Cost centres'))}</h2>
      ${centers.length ? `<div class="tscroll"><table><thead><tr>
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

export function entriesBody({ lang, entries }) {
  return `<div class="card">
    <div class="actions" style="justify-content:space-between;margin-bottom:var(--s1)">
      <span class="small muted">${esc(String(entries.length))} ${esc(L(lang, 'قيد', 'entries'))}</span>
      <a class="btn" href="/entries/new">${esc(L(lang, 'قيد جديد', 'New entry'))}</a>
    </div>
    ${entries.length ? `<div class="tscroll"><table><thead><tr>
      <th>${esc(L(lang, 'رقم القيد', 'Entry'))}</th><th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
      <th>${esc(L(lang, 'البيان', 'Memo'))}</th><th class="num">${esc(L(lang, 'المبلغ', 'Amount'))}</th>
      <th>${esc(L(lang, 'المصدر', 'Source'))}</th>
    </tr></thead><tbody>
    ${entries.map((e) => `<tr>
      <td><a class="mono" href="/entries/${e.id}">JE-${esc(e.year)}-${String(e.entry_no).padStart(4, '0')}</a></td>
      <td>${esc(fmtDate(e.entry_date, lang))}</td>
      <td>${esc(e.memo || '')}</td>
      <td class="num">${money(e.amount_cents)}</td>
      <td class="small muted">${esc(sourceLabel(e.source, lang))}</td>
    </tr>`).join('')}
    </tbody></table></div>` : emptyState({
      icon: '/entries',
      title: L(lang, 'لا توجد قيود بعد', 'No entries yet'),
      body: L(lang, 'كل فاتورة تُصدر تُرحَّل قيدها تلقائياً، ويمكنك ترحيل قيد يدوي من هنا.', 'Every issued invoice posts its own entry; you can also post one by hand.'),
      href: '/entries/new', cta: L(lang, 'قيد جديد', 'New entry'),
    })}
  </div>`;
}

export function entryFormBody({ lang, accounts, today, values, costCenters }) {
  const postable = accounts.filter((a) => a.postable);
  const centers = costCenters || [];
  const rows = (values && values.lines) || [{}, {}, {}];
  const rowHtml = (l, i) => `<div class="entryline">
    <div class="c-acc"><span class="fl">${esc(L(lang, 'الحساب', 'Account'))}</span><select name="account_code" required>
      ${postable.map((a) => `<option value="${esc(a.code)}" ${l.account_code === a.code ? 'selected' : ''}>${esc(a.code)} — ${esc(lang === 'en' ? a.name_en : a.name_ar)}</option>`).join('')}
    </select></div>
    <div class="c-deb"><span class="fl">${esc(L(lang, 'مدين', 'Debit'))}</span><input name="debit" inputmode="decimal" value="${esc(l.debit || '')}" placeholder="0.00"></div>
    <div class="c-cre"><span class="fl">${esc(L(lang, 'دائن', 'Credit'))}</span><input name="credit" inputmode="decimal" value="${esc(l.credit || '')}" placeholder="0.00"></div>
    <div class="c-cc"><span class="fl">${esc(L(lang, 'مركز التكلفة', 'Cost centre'))}</span><select name="cost_center">
      <option value="">${esc(L(lang, 'بدون', 'None'))}</option>
      ${centers.map((c) => `<option value="${esc(c.code)}" ${l.cost_center === c.code ? 'selected' : ''}>${esc(c.code)} — ${esc(lang === 'en' ? c.name_en : c.name_ar)}</option>`).join('')}
    </select></div>
    <div class="c-desc"><span class="fl">${esc(L(lang, 'الوصف', 'Description'))}</span><input name="description" value="${esc(l.description || '')}"></div>
  </div>`;
  return `<div class="card">
    <form method="post" action="/entries">
      <div class="row2">
        <div class="field"><label>${esc(L(lang, 'التاريخ', 'Date'))}</label><input type="date" name="date" value="${esc((values && values.date) || today)}" required></div>
        <div class="field"><label>${esc(L(lang, 'البيان', 'Memo'))}</label><input name="memo" value="${esc((values && values.memo) || '')}" required></div>
      </div>
      <div class="entrylines">
        <div class="entryhead"><span>${esc(L(lang, 'الحساب', 'Account'))}</span><span>${esc(L(lang, 'مدين', 'Debit'))}</span>
          <span>${esc(L(lang, 'دائن', 'Credit'))}</span><span>${esc(L(lang, 'مركز التكلفة', 'Cost centre'))}</span>
          <span>${esc(L(lang, 'الوصف', 'Description'))}</span></div>
        ${rows.map(rowHtml).join('')}
      </div>
      <div class="actions" style="margin-top:var(--s2)">
        <button class="btn">${esc(L(lang, 'ترحيل القيد', 'Post entry'))}</button>
        <span class="small muted">${esc(L(lang, 'لازم يتساوى المدين والدائن، وبعد الترحيل لا يُعدّل.', 'Debit must equal credit; after posting the entry cannot be changed.'))}</span>
      </div>
    </form>
  </div>`;
}

export function entryViewBody({ lang, entry, lines }) {
  return `<div class="two">
    <div class="card">
      <div class="actions" style="justify-content:space-between">
        <h2 style="margin:0" class="mono">JE-${esc(entry.year)}-${String(entry.entry_no).padStart(4, '0')}</h2>
        ${pill(L(lang, 'مُرحَّل', 'Posted'), 'ok')}
      </div>
      <div class="small muted" style="margin:var(--s1) 0 var(--s2)">${esc(fmtDate(entry.entry_date, lang))} · ${esc(entry.memo || '')} · ${esc(sourceLabel(entry.source, lang))}</div>
      <div class="tscroll"><table><thead><tr>
        <th>${esc(L(lang, 'الحساب', 'Account'))}</th><th class="num">${esc(L(lang, 'مدين', 'Debit'))}</th><th class="num">${esc(L(lang, 'دائن', 'Credit'))}</th>
      </tr></thead><tbody>
      ${lines.map((l) => `<tr>
        <td><span class="mono">${esc(l.account_code)}</span> ${esc(lang === 'en' ? (l.name_en || '') : (l.name_ar || ''))}
          ${l.description ? `<div class="small muted">${esc(l.description)}</div>` : ''}</td>
        <td class="num">${l.debit_cents ? money(l.debit_cents) : ''}</td>
        <td class="num">${l.credit_cents ? money(l.credit_cents) : ''}</td>
      </tr>`).join('')}
      </tbody><tfoot><tr>
        <th>${esc(L(lang, 'الإجمالي', 'Total'))}</th>
        <th class="num">${money(lines.reduce((s, l) => s + l.debit_cents, 0))}</th>
        <th class="num">${money(lines.reduce((s, l) => s + l.credit_cents, 0))}</th>
      </tr></tfoot></table></div>
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'لماذا لا يُعدّل', 'Why it cannot be edited'))}</h2>
      <p class="small">${esc(L(lang,
        'القيد المُرحَّل مقفول على مستوى قاعدة البيانات نفسها، لا على مستوى الشاشة. أي محاولة تعديل أو حذف تُرفض من محرك التخزين، والتصحيح يكون بقيد عكسي.',
        'A posted entry is locked by the database itself, not by the screen. Any update or delete is rejected by the storage engine; corrections are made with a reversing entry.'))}</p>
    </div>
  </div>`;
}
