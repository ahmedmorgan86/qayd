// The application shell: the one frame every signed-in screen is drawn inside. It is built on
// the component library's tokens (--c-*) and needs nothing from src/ui.js, which is why the
// shell can arrive before the screens do.
//
// It replaces layout()'s chrome and nothing else: same destinations, same groups, same company
// switcher, same phone bottom bar and sheet. A screen that has not been rebuilt keeps the old
// frame until its own phase, so no screen changes appearance in the commit the shell lands.
import { esc } from './html.js';

const GROUPS = (lang, people, platform) => [
  { label: null, items: [
    ['/', ['لوحة التحكم', 'Dashboard'], 'dashboard'],
    ['/accounts', ['دليل الحسابات', 'Chart of accounts'], 'book'],
    ['/inventory', ['المخزون', 'Stock'], 'box'],
    ['/cost-centers', ['مراكز التكلفة', 'Cost centres'], 'chart'],
    ['/payroll', ['المرتبات', 'Payroll'], 'wallet'],
    ['/entries', ['القيود اليومية', 'Journal entries'], 'book'],
  ] },
  { label: ['الفواتير والضريبة', 'Invoices and VAT'], items: [
    ['/pos', ['نقطة البيع', 'Point of sale'], 'pos'],
    ['/invoices', ['فواتير البيع', 'Sales invoices'], 'invoices'],
    ['/purchases', ['فواتير الشراء', 'Purchase invoices'], 'invoices'],
    ['/partners', ['العملاء والموردون', 'Customers and suppliers'], 'people'],
    ['/reports/vat', ['الإقرار الضريبي', 'VAT summary'], 'chart'],
  ] },
  { label: ['التقارير', 'Reports'], items: [
    ['/reports/trial-balance', ['ميزان المراجعة', 'Trial balance'], 'chart'],
    ['/reports/income', ['قائمة الدخل', 'Income statement'], 'chart'],
    ['/reports/balance-sheet', ['الميزانية العمومية', 'Balance sheet'], 'chart'],
  ] },
  { label: ['الإعدادات', 'Settings'], items: [
    ['/settings', ['الإعدادات والتكامل', 'Settings and integration'], 'settings'],
    ...(people ? [['/people', ['الأشخاص', 'People'], 'people']] : []),
    ...(platform ? [['/platform', ['المنصّة', 'Platform'], 'settings']] : []),
  ] },
];

const BOTTOM = [
  ['/', ['الرئيسية', 'Home'], 'dashboard'],
  ['/invoices', ['الفواتير', 'Invoices'], 'invoices'],
  ['/pos', ['البيع', 'Sell'], 'pos'],
  ['/inventory', ['المخزون', 'Stock'], 'box'],
];

export const SHELL_CSS = `
.q-shell{display:grid;grid-template-columns:264px minmax(0,1fr);min-height:100vh;background:var(--c-bg);color:var(--c-ink)}
.q-shell-side{position:sticky;top:0;height:100vh;overflow:auto;border-inline-end:1px solid var(--c-border);
  background:var(--c-surface);padding:var(--sp-4,16px) var(--sp-3,12px);display:flex;flex-direction:column;gap:var(--sp-4,16px)}
.q-shell-brand{display:flex;align-items:center;gap:10px;padding:0 var(--sp-2,8px);color:var(--c-ink);font-weight:700;font-size:22px;line-height:1}
.q-shell-brand .m{display:grid;place-items:center;width:36px;height:36px;border-radius:10px;background:var(--c-brand);color:var(--c-brand-ink)}
.q-shell-brand .m svg{width:22px;height:22px}
.q-shell-brand small{display:block;font-size:10px;letter-spacing:2.4px;color:var(--c-muted);margin-top:3px;font-weight:600}
.q-nav{display:flex;flex-direction:column;gap:2px}
.q-nav-gl{font-size:11px;letter-spacing:.4px;color:var(--c-muted);padding:var(--sp-3,12px) var(--sp-2,8px) var(--sp-1,4px);font-weight:600}
.q-nav a{display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;color:var(--c-ink);
  font-size:14px;font-weight:500;text-decoration:none}
.q-nav a:hover{background:var(--c-surface-2)}
.q-nav a[aria-current="page"]{background:var(--c-brand-soft);color:var(--c-brand);font-weight:700}
.q-nav a svg{width:18px;height:18px;flex:0 0 auto;opacity:.85}
.q-shell-main{min-width:0;display:flex;flex-direction:column}
.q-top{display:flex;align-items:center;gap:var(--sp-4,16px);padding:10px var(--sp-6,24px);border-bottom:1px solid var(--c-border);
  background:var(--c-surface);position:sticky;top:0;z-index:20;flex-wrap:wrap}
.q-top h1{margin:0;font-size:17px;font-weight:700;color:var(--c-ink)}
.q-top .sub{color:var(--c-muted);font-size:12px}
.q-top .grow{flex:1 1 auto}
.q-co{display:flex;align-items:center;gap:10px;padding:7px 12px;border:1px solid var(--c-border);border-radius:10px;
  background:var(--c-surface);font-size:13px;max-width:340px}
.q-co b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.q-co .rin{color:var(--c-muted);font-size:11px;font-variant-numeric:tabular-nums}
.q-co .dot{width:8px;height:8px;border-radius:50%;background:var(--c-ok);flex:0 0 auto}
.q-body{padding:var(--sp-6,24px);min-width:0}
.q-bottom{display:none}
@media (max-width:900px){
  .q-shell{grid-template-columns:minmax(0,1fr)}
  .q-shell-side{display:none}
  .q-body{padding:var(--sp-4,16px) var(--sp-4,16px) 96px}
  .q-bottom{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));position:fixed;inset-inline:0;bottom:0;z-index:30;
    background:var(--c-surface);border-top:1px solid var(--c-border);padding:6px 8px}
  .q-bottom a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:48px;
    font-size:11px;color:var(--c-muted);text-decoration:none;min-width:0}
  .q-bottom a span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .q-bottom a[aria-current="page"]{color:var(--c-brand);font-weight:700}
  .q-bottom svg{width:20px;height:20px}
}
@media (prefers-reduced-motion:reduce){.q-nav a,.q-bottom a{transition:none}}
`;

const ICONS = {
  dashboard: '<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-4H4zM14 8h6V4h-6z"/>',
  book: '<path d="M4 4h14a2 2 0 0 1 2 2v15H6a2 2 0 0 1-2-2zM8 4v17M11 9h5M11 13h5"/>',
  box: '<path d="M3 8l9-5 9 5v9l-9 5-9-5zM3 8l9 5 9-5M12 13v9"/>',
  chart: '<path d="M4 3v17h17M8 15l4-5 4 2 5-7"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M21 10h-6a3 3 0 0 0 0 6h6"/>',
  pos: '<path d="M4 8h16l-1.5 12H5.5zM8 8V6a4 4 0 0 1 8 0v2"/>',
  invoices: '<path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0M17 8a3 3 0 0 1 0 6M18 20a6 6 0 0 0-3-5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.dashboard}</svg>`;

export function appShell({ lang = 'ar', company, companies = [], active = '/', title = '', subtitle = '', body = '', theme = 'console', people = false, platform = false, me = '' }) {
  const ar = lang === 'ar';
  const L = (a, e) => (ar ? a : e);
  const on = (href) => (href === '/' ? active === '/' : active === href || active.startsWith(href + '/'));
  const groups = GROUPS(lang, people, platform).map((g) => `
      ${g.label ? `<div class="q-nav-gl">${esc(ar ? g.label[0] : g.label[1])}</div>` : ''}
      ${g.items.map(([href, label, ic]) => `<a href="${href}"${on(href) ? ' aria-current="page"' : ''}>${icon(ic)}<span>${esc(ar ? label[0] : label[1])}</span></a>`).join('')}`).join('');
  const others = companies.filter((c) => !company || c.id !== company.id);
  const coName = company ? (ar ? company.name_ar : company.name_en) : '';
  return `<style>${SHELL_CSS}</style>
<div class="q-shell">
  <aside class="q-shell-side">
    <a class="q-shell-brand" href="/">
      <span class="m"><svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M16 3a13 13 0 1 0 0 26 13 13 0 0 0 0-26zm0 5a8 8 0 1 1 0 16 8 8 0 0 1 0-16z" fill="currentColor"/></svg></span>
      <span>${L('قيد', 'Qayd')}<small>QAYD</small></span>
    </a>
    <nav class="q-nav" aria-label="${L('التنقل', 'Navigation')}">${groups}</nav>
  </aside>
  <div class="q-shell-main">
    <header class="q-top">
      <div><h1>${esc(title)}</h1>${subtitle ? `<div class="sub">${esc(subtitle)}</div>` : ''}</div>
      <div class="grow"></div>
      ${company ? `<div class="q-co"><span class="dot" aria-hidden="true"></span><b>${esc(coName)}</b><span class="rin">RIN ${esc(company.rin || '')}</span>${others.length ? `<span class="rin">+${others.length}</span>` : ''}</div>` : ''}
      ${me ? `<span class="q-co"><b>${esc(me)}</b></span>` : ''}
    </header>
    <main class="q-body">${body}</main>
  </div>
  <nav class="q-bottom" aria-label="${L('التنقل', 'Navigation')}">
    ${BOTTOM.map(([href, label, ic]) => `<a href="${href}"${on(href) ? ' aria-current="page"' : ''}>${icon(ic)}<span>${esc(ar ? label[0] : label[1])}</span></a>`).join('')}
  </nav>
</div>`;
}
