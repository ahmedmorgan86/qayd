// The application shell: the one frame every signed-in screen is drawn inside. It is built on
// the component library's tokens (--c-*) and needs nothing from src/ui.js, which is why the
// shell can arrive before the screens do.
//
// It replaces layout()'s chrome and nothing else: same destinations, same groups, same company
// switcher, same phone bottom bar and sheet. A screen that has not been rebuilt keeps the old
// frame until its own phase, so no screen changes appearance in the commit the shell lands.
import { esc } from './html.js';
import { COMPONENT_CSS } from './components.js';
import { showsSearch } from './page-routes.js';
import { demoBanner, subBanner } from './components.js';
// The twenty-four themes, generated from the palette - not imported from the application stylesheet,
// which the shell is not allowed to depend on. The shell paints with the tokens, so a theme missing
// from this sheet is a theme the dashboard ignores: the first run of the 24-theme gate caught the
// dashboard drawing its light surface with a green accent on top.
import { themeCssFrom } from './palette.js';
import { MOTION_TOKENS_CSS, MOTION_RULES_CSS } from './transitions.js';
import { FAB_CSS, fabMarkup, FAB_JS } from './assistant-fab.js';
import { NAV_JS } from './app-nav.js';
import { SEARCH_CSS, SEARCH_JS } from './search-suggest.js';

export const GROUPS = (lang, people, platform) => [
  { label: null, items: [
    ['/', ['لوحة التحكم', 'Dashboard'], 'dashboard'],
    ['/accounts', ['دليل الحسابات', 'Chart of accounts'], 'book'],
    ['/inventory', ['المخزون', 'Stock'], 'box'],
    ['/cost-centers', ['مراكز التكلفة', 'Cost centres'], 'chart'],
    ['/banks', ['البنوك والتسويات', 'Banks'], 'wallet'],
    ['/currencies', ['العملات', 'Currencies'], 'chart'],
    ['/stocktake', ['الجرد', 'Stock counts'], 'box'],
    ['/recurring', ['القيود المتكررة', 'Recurring entries'], 'book'],
    ['/fifo', ['تكلفة المخزون', 'Stock costing'], 'box'],
    ['/manufacturing', ['التصنيع', 'Manufacturing'], 'box'],
    ['/projects', ['المشاريع', 'Projects'], 'chart'],
    ['/assets', ['الأصول الثابتة', 'Fixed assets'], 'chart'],
    ['/approvals', ['الموافقات', 'Approvals'], 'chart'],
    ['/payroll', ['المرتبات', 'Payroll'], 'wallet'],
    ['/entries', ['القيود اليومية', 'Journal entries'], 'book'],
  ] },
  { label: ['الفواتير والضريبة', 'Invoices and VAT'], items: [
    ['/pos', ['نقطة البيع', 'Point of sale'], 'pos'],
    ['/shift', ['الخزينة', 'Cash drawer'], 'wallet'],
    ['/invoices', ['فواتير البيع', 'Sales invoices'], 'invoices'],
    ['/purchases', ['فواتير الشراء', 'Purchase invoices'], 'invoices'],
    // The second copy of the navigation lives here, not in ui.js's navGroups - a screen added to
    // one and not the other answers on its address and appears nowhere (which is how five screens
    // went missing once). Added to both on 22 Dec when purchase orders arrived.
    ['/purchase-orders', ['أوامر الشراء', 'Purchase orders'], 'invoices'],
    ['/partners', ['العملاء والموردون', 'Customers and suppliers'], 'people'],
    ['/reports/vat', ['الإقرار الضريبي', 'VAT summary'], 'chart'],
  ] },
  { label: ['التقارير', 'Reports'], items: [
    ['/reports/trial-balance', ['ميزان المراجعة', 'Trial balance'], 'chart'],
    ['/reports/income', ['قائمة الدخل', 'Income statement'], 'chart'],
    ['/reports/balance-sheet', ['الميزانية العمومية', 'Balance sheet'], 'chart'],
    ['/reports/aging', ['أعمار الديون', 'Aging'], 'chart'],
    ['/reports/cash-flow', ['التدفقات النقدية', 'Cash flow'], 'wallet'],
    ['/reports/ledger', ['دفتر الأستاذ', 'General ledger'], 'book'],
    ['/reports/eta', ['حالة الإرسال للمصلحة', 'Submission to ETA'], 'invoices'],
    ['/reports/vat-year', ['الضريبة للسنة', 'VAT for the year'], 'chart'],
  ] },
  { label: ['الإعدادات', 'Settings'], items: [
    ['/settings', ['الإعدادات والتكامل', 'Settings and integration'], 'settings'],
    ['/settings/memory', ['ملف ذاكرة الشركة', 'Company memory file'], 'book'],
    ['/settings/api-keys', ['مفاتيح الأنظمة', 'API keys'], 'settings'],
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
/* One radius scale, the same two numbers the console uses: 24 outside, 16 inside. This
   stylesheet loads on its own for the report screens, so it declares the scale itself instead
   of borrowing a token that happens to be missing on the page. */
:root{--r-out:24px;--r-in:16px;--r-xs:var(--r-in);--r-sm:var(--r-in);--r-md:var(--r-in);--r-lg:var(--r-out);--r-pill:999px}
.q-shell{display:grid;grid-template-columns:264px minmax(0,1fr);min-height:100vh;background:var(--c-bg);color:var(--c-ink)}
.q-shell-side{position:sticky;top:0;height:100vh;overflow:auto;border-inline-end:1px solid var(--c-border);
  background:var(--c-surface);padding:16px 16px;display:flex;flex-direction:column;gap:16px}
.q-shell-brand{display:flex;align-items:center;gap:16px;padding:0 8px;color:var(--c-ink);font-weight:700;font-size:22px;line-height:1;text-decoration:none}
.q-shell-brand:hover{text-decoration:none}
.q-shell-brand .m{display:grid;place-items:center;width:36px;height:36px;border-radius:var(--r-in);background:var(--c-brand);color:var(--c-brand-ink)}
.q-shell-brand .m::before{content:'';width:22px;height:22px;background:currentColor;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;
  mask:url('/static/qayd-mark.svg') center/contain no-repeat}
.q-shell-brand small{display:block;font-size:10px;letter-spacing:2.4px;color:var(--c-muted);margin-top:3px;font-weight:600}
.q-nav{display:flex;flex-direction:column;gap:8px}
.q-nav-gl{font-size:11px;letter-spacing:.4px;color:var(--c-muted);padding:16px 8px var(--sp-1,4px);font-weight:600}
.q-nav a{display:flex;align-items:center;gap:16px;padding:8px 16px;border-radius:var(--r-in);color:var(--c-ink);
  font-size:14px;font-weight:500;text-decoration:none}
.q-nav a:hover{background:var(--c-surface-2)}
.q-nav a[aria-current="page"]{background:var(--c-brand-soft);color:var(--c-brand);font-weight:700}
.q-nav a svg{width:18px;height:18px;flex:0 0 auto;opacity:.85}
.q-shell-main{min-width:0;display:flex;flex-direction:column}
.q-top{display:flex;align-items:center;gap:16px;padding:10px 24px;border-bottom:1px solid var(--c-border);
  background:var(--c-surface);position:sticky;top:0;z-index:20;flex-wrap:wrap}
.q-top h1{margin:0;font-size:17px;font-weight:700;color:var(--c-ink)}
/* On a phone the app bar and the page heading were saying the same words one above the other,
   and the pair cost the first 120px of a screen that had rows to show. When the page draws its
   own heading the bar keeps only the controls; a page without one keeps its title in the bar. */
@media (max-width:717px){body:has(main .q-page-head) .q-top h1{display:none}}
/* Under 900px the sidebar is off the page, and the mark lived in it - so the phone had no mark at
   all: a header with a bell and nothing that says whose app it is. It rides in the top bar there, at
   the size the sidebar uses, and stays out of the way on a screen that still shows the sidebar. */
.q-top-mark{display:none;place-items:center;width:32px;height:32px;flex:0 0 32px;border-radius:var(--r-in);
  background:var(--c-brand);color:var(--c-brand-ink);text-decoration:none}
.q-top-mark:hover{text-decoration:none}
.q-top-mark .m{display:grid;place-items:center;width:20px;height:20px}
.q-top-mark .m::before{content:'';width:20px;height:20px;background:currentColor;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;
  mask:url('/static/qayd-mark.svg') center/contain no-repeat}
@media (max-width:900px){.q-top-mark{display:grid}}
.q-top .sub{color:var(--c-muted);font-size:12px}
.q-top .grow{flex:1 1 auto}
.q-co{display:flex;align-items:center;gap:16px;padding:8px 16px;border:1px solid var(--c-border);border-radius:var(--r-in);
  background:var(--c-surface);font-size:13px;max-width:340px}
.q-co b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.86}
.q-co .rin{color:var(--c-muted);font-size:11px;font-variant-numeric:tabular-nums}
.q-co .dot{width:8px;height:8px;border-radius:50%;background:var(--c-ok);flex:0 0 auto}
.q-body{padding:24px;min-width:0}
.q-bottom{display:none}
@media (max-width:900px){
  .q-shell{grid-template-columns:minmax(0,1fr)}
  .q-shell-side{display:none}
  .q-body{padding:16px 16px 96px}
  .q-bottom{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));position:fixed;inset-inline:0;bottom:0;z-index:30;
    background:var(--c-surface);border-top:1px solid var(--c-border);padding:8px}
  /* The icon and its word in the phone bar: four pixels put the word against the icon, which reads
     as one shape rather than two. Eight is the floor the design asks for between an icon and text. */
  .q-bottom a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:52px;
    font-size:11px;color:var(--c-muted);text-decoration:none;min-width:0}
  .q-bottom a span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .q-bottom a[aria-current="page"]{color:var(--c-brand);font-weight:700}
  .q-bottom svg{width:20px;height:20px}
}
@media (prefers-reduced-motion:reduce){.q-nav a,.q-bottom a{transition:none}}
/* The shape of the screen that is coming, drawn while it loads: four figures, a chart and a
   table. Hidden until a link is followed, and never read aloud. */
.navsk{display:none}
body[data-loading] .navsk{display:block}
body[data-loading] .q-body>:not(.navsk){display:none}
.navsk .sk-row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-bottom:16px}
.navsk .sk-b{height:96px;border-radius:var(--r-in);background:var(--c-surface-2)}
.navsk .sk-wide{height:220px;border-radius:var(--r-in);background:var(--c-surface-2);margin-bottom:16px}
@media (max-width:900px){.navsk .sk-row{grid-template-columns:repeat(2,minmax(0,1fr))}}

/* Utilities the shell owns so a screen never has to invent one. */
.q-muted{color:var(--c-muted)}
.q-num{font-variant-numeric:tabular-nums}
.q-h2{margin:0 0 6px;font-size:16px;font-weight:700}
.q-stack{display:flex;flex-direction:column;gap:16px}
/* Top bar actions: search, the bell, the company, the person. Same destinations as before. */
.q-search{display:flex;align-items:center;gap:8px;padding:8px 16px;border:1px solid var(--c-border);border-radius:var(--r-in);background:var(--c-surface);min-width:220px;max-width:340px}
.q-search svg{width:16px;height:16px;color:var(--c-muted);flex:0 0 auto}
.q-search input{border:0;background:transparent;color:var(--c-ink);font:inherit;font-size:13px;width:100%;min-width:0}
.q-search input:focus{outline:none}
.q-search:focus-within{outline:3px solid var(--c-ring);outline-offset:2px}
.q-ic{position:relative;display:grid;place-items:center;width:38px;height:38px;border-radius:var(--r-in);border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-ink)}


.q-ic:hover{background:var(--c-surface-2)}
.q-ic svg{width:18px;height:18px}
.q-ic .tb-badge{position:absolute;top:-6px;inset-inline-end:-6px;min-width:18px;height:18px;border-radius:var(--r-in);background:var(--c-brand);color:var(--c-brand-ink);font-size:11px;font-weight:700;display:grid;place-items:center;padding:0 8px}
.q-co{position:relative}
.q-co>summary{display:flex;align-items:center;gap:8px;padding:8px 16px;border:1px solid var(--c-border);border-radius:var(--r-in);background:var(--c-surface);font-size:13px;cursor:pointer;list-style:none;max-width:300px}
.q-co>summary::-webkit-details-marker{display:none}
.q-co>summary b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.86}
.q-co .rin{color:var(--c-muted);font-size:11px;font-variant-numeric:tabular-nums}
.q-co .dot{width:8px;height:8px;border-radius:50%;background:var(--c-ok);flex:0 0 auto}
.q-co-menu,.q-user-menu{position:absolute;inset-inline-end:0;top:calc(100% + 8px);z-index:50;min-width:240px;background:var(--c-surface);border:1px solid var(--c-border);border-radius:var(--r-in);box-shadow:var(--shadow, 0 4px 16px rgba(20,60,37,.10));padding:8px}
.q-co-menu a,.q-user-menu a,.q-user-menu button{display:block;width:100%;text-align:start;padding:8px 16px;border-radius:var(--r-in);color:var(--c-ink);text-decoration:none;font:inherit;font-size:14px;background:none;border:0;cursor:pointer}
.q-co-menu a:hover,.q-user-menu a:hover,.q-user-menu button:hover{background:var(--c-surface-2)}
.q-co-menu .q-menu-new{margin-top:8px;border-top:1px solid var(--c-border);font-weight:600;color:var(--c-brand)}
.q-menu-lbl{font-size:11px;color:var(--c-muted);padding:8px 16px;font-weight:600}
.q-menu-cur{padding:0 16px 8px;display:flex;flex-direction:column;gap:8px}
.q-user{position:relative}
.q-user>summary{list-style:none;cursor:pointer;display:grid;place-items:center;width:38px;height:38px;border-radius:50%;background:var(--c-brand-soft);color:var(--c-brand);font-weight:700}
.q-user>summary::-webkit-details-marker{display:none}
.q-um-name{padding:8px 16px 0;font-weight:700;font-size:14px}
.q-um-mail{padding:0 16px 8px;color:var(--c-muted);font-size:12px;word-break:break-all}
.q-bottom .q-more{position:relative}
.q-bottom .q-more>summary{list-style:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:48px;font-size:11px;color:var(--c-muted);cursor:pointer}
.q-bottom .q-more>summary::-webkit-details-marker{display:none}
.q-bottom .q-more>summary svg{width:20px;height:20px}
.q-more-sheet{position:fixed;inset:0;z-index:60;background:rgba(8,20,16,.45);display:flex;align-items:flex-end}
.q-more-in{background:var(--c-surface);width:100%;max-height:82vh;overflow:auto;border-radius:16px 16px 0 0;padding:16px 16px 24px}
.q-more-foot{border-top:1px solid var(--c-border);margin-top:16px;padding-top:8px;display:flex;flex-wrap:wrap;align-items:center;gap:16px;font-size:13px;color:var(--c-muted)}
.q-more-foot a{color:var(--c-brand);font-weight:600;text-decoration:none}
.q-more-foot button{background:none;border:0;color:var(--c-ink);font:inherit;font-size:13px;padding:0;cursor:pointer;text-decoration:underline}
@media (max-width:900px){.q-search,.q-co{display:none}}
/* A long list keeps its column names: the header row stays at the top of the page while the
   rows pass under it, on the same surface so a row cannot show through the header. */
.q-table thead th{position:sticky;top:0;z-index:2;background:var(--c-surface)}
/* A table on a phone becomes one card per row: the column names travel with the cells as
   data-label, so no cell is a number without the name of the thing it counts. */
@media (max-width:717px){
  .q-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .q-table,.q-table tbody,.q-table tr,.q-table td{display:block;width:100%}
  .q-table tr{border:1px solid var(--c-border);border-radius:var(--r-in);background:var(--c-surface);padding:16px;margin-bottom:8px}
  .q-table td{border:0;padding:8px 0;display:flex;justify-content:space-between;gap:16px;text-align:start}
  .q-table td::before{content:attr(data-label);color:var(--c-muted);font-size:12px;font-weight:600;flex:0 0 auto}
  /* With the table laid out as blocks the caption is wrapped in an anonymous table box and
     shrinks to its narrowest word, so a four-word title was drawn one word per line. */
  .q-table caption{display:block;width:100%;text-align:start}
  .q-table td.q-num{text-align:end}
  .q-table-wrap{overflow:visible}
}

/* Two kinds of target, two rules.
   A control - a button, an icon button, a tab, a filter chip, a field, a nav item - is what a
   finger aims at, so it is 44x44 for real. A link inside running text or inside a table cell is
   not a control: growing every one of them to 44px would stretch a ledger to twice its height for
   nothing. WCAG 2.2 AA asks 24x24 with space around it, and the hit area grows through padding and
   line height, so the link is easier to hit without the row getting taller. The gate measures the
   two classes separately: one number for both would either pass a 30px button or fail a 22px link
   in a sentence.
   The doubled class is deliberate: the themes size these controls with a scoped selector such as
   .console .tb-ic, which is a class and a class. A plain .tb-ic loses to it whatever the order, so
   the floor would be a promise in a comment. Written this way it holds in every theme. */
a.q-btn,button.q-btn,a.btn,button.btn,select,summary,[role="button"],.q-tab,.q-chip{min-height:44px}
a.btn.btn,button.btn.btn,.q-btn.q-btn{min-height:48px;min-width:44px}
/* A report screen's export bar is a row of .btn controls, and this stylesheet never painted one: an
   <a> came out as bare text and the background button came out as Chrome's own grey face, which the
   visual gate rejects on the one report that renders through this shell. Painted here from the
   shell's own tokens, so the bar looks like the product in every theme. */
a.btn,button.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;
  padding:0 16px;border-radius:var(--r-in);border:1px solid var(--c-border);
  background:var(--c-surface-2);color:var(--c-ink);font:inherit;font-size:14px;cursor:pointer;text-decoration:none}
a.btn:hover,button.btn:hover{filter:brightness(1.04)}
/* A field is aimed at, so it is 44 at the very least and 48 in practice: the minimum is a
   floor for the odd dense screen, not the size a form is drawn at. */
input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]){min-height:48px}
.tb-ic.tb-ic,.q-ic.q-ic,.menu-btn.menu-btn{width:44px;height:44px;min-width:44px;min-height:44px}
a.q-import-link,a.link-sm{display:inline-flex;align-items:center;min-height:44px;padding-block:8px}
tbody td a,td a.mono{display:inline-flex;align-items:center;justify-content:center;min-height:24px;min-width:24px;padding-block:8px}
.q-shell-side a,.q-shell nav a{min-height:44px}
/* A bare button in a form - sign out, cancel - is a control like any other. */
button{min-height:44px;min-width:44px}
/* A link inside a sentence is read as text and clicked as a target: it keeps its place in the
   line and gains height from its own line box and padding, never from a box that would break the
   sentence around it. */
/* A nav link is a flex row of icon and label, not a link inside a sentence. The rule for an
   anchor with no class matches the nav links too (they carry no class attribute), and with the
   same specificity it won by coming later: the sidebar links became display:inline-block inside
   a flex column, which blockifies them and drops the 16px gap, so the icon sat against the word.
   Excluding the two navigation bars keeps the prose rule for prose. */
p a,li a,.q-empty a,a:not([class]):not(.q-nav a):not(.q-bottom a),.q-co-menu a,.q-period a,.q-note a{display:inline-block;vertical-align:middle;line-height:var(--lh-3);padding-block:8px}

${MOTION_TOKENS_CSS}${MOTION_RULES_CSS}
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
  bell: '<path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6"/><path d="M10.5 20a1.8 1.8 0 0 0 3 0"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.dashboard}</svg>`;

export function appShell({ lang = 'ar', company, companies = [], active = '/', title = '', subtitle = '', body = '', theme = 'console', people = false, platform = false, me = '', meEmail = '', notif = 0, flash = '', skel = 'dashboard', sub = null, demo = false }) {
  const ar = lang === 'ar';
  const L = (a, e) => (ar ? a : e);
  const on = (href) => (href === '/' ? active === '/' : active === href || active.startsWith(href + '/'));
  const nav = (mark = true) => GROUPS(lang, people, platform).map((g) => `
      ${g.label ? `<div class="q-nav-gl">${esc(ar ? g.label[0] : g.label[1])}</div>` : ''}
      ${g.items.map(([href, label, ic]) => `<a href="${href}"${mark && on(href) ? ' aria-current="page"' : ''}>${icon(ic)}<span>${esc(ar ? label[0] : label[1])}</span></a>`).join('')}`).join('');
  const others = companies.filter((c) => !company || c.id !== company.id);
  const coName = company ? (ar ? company.name_ar : company.name_en) : '';
  const otherLang = ar ? 'en' : 'ar';
  const initial = String(me || meEmail || '').trim().charAt(0).toUpperCase();
  const bell = `<a class="q-ic" href="/notifications" aria-label="${esc(L(`التنبيهات${notif ? `، ${notif} غير مقروء` : ''}`, `Notifications${notif ? `, ${notif} unread` : ''}`))}">${icon('bell')}${notif ? `<span class="tb-badge">${notif}</span>` : ''}</a>`;
  const search = `<form class="q-search" method="get" action="/search" role="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>
      <input type="search" name="q" placeholder="${esc(L('بحث عن فاتورة، عميل، مورد…', 'Search an invoice, customer, supplier…'))}" aria-label="${esc(L('بحث', 'Search'))}">
    </form>`;
  const co = company ? `<details class="q-co">
      <summary><span class="dot" aria-hidden="true"></span><b>${esc(coName)}</b><span class="rin">RIN ${esc(company.rin || '')}</span></summary>
      <div class="q-co-menu">
        <div class="q-menu-lbl">${esc(L('أنت داخل', 'You are in'))}</div>
        <div class="q-menu-cur"><b>${esc(coName)}</b>${company.archived ? `<span class="rin">${esc(L('مؤرشفة', 'Archived'))}</span>` : ''}<span class="rin">RIN ${esc(company.rin || '')}</span></div>
        ${others.length ? `<div class="q-menu-lbl">${esc(L('تبديل الشركة', 'Switch company'))}</div>${others.map((c) => `<a href="/switch?company=${c.id}" data-full-nav>${esc(ar ? c.name_ar : c.name_en)}${c.archived ? `<span class="rin">${esc(L('مؤرشفة', 'Archived'))}</span>` : ''}<span class="rin">RIN ${esc(c.rin)}</span></a>`).join('')}` : ''}
        ${people ? `<a class="q-menu-new" href="/companies/new">${esc(L('شركة جديدة', 'New company'))}</a>` : ''}
      </div>
    </details>` : '';
  const user = (me || meEmail) ? `<details class="q-user">
      <summary aria-label="${esc(L('الحساب', 'Account'))}">${esc(initial || '•')}</summary>
      <div class="q-user-menu">
        <div class="q-um-name">${esc(me)}</div>
        <div class="q-um-mail">${esc(meEmail)}</div>
        <a href="/settings">${esc(L('الإعدادات والمظهر', 'Settings and appearance'))}</a>
        <a href="/lang/${otherLang}" hreflang="${otherLang}">${ar ? 'English' : 'العربية'}</a>
        <form method="post" action="/signout" data-full-nav><button type="submit">${esc(L('تسجيل الخروج', 'Sign out'))}</button></form>
      </div>
    </details>` : '';
  const skeleton = `<div class="navsk" data-skel="${esc(skel)}" aria-hidden="true">
      <div class="sk-row"><span class="sk-b"></span><span class="sk-b"></span><span class="sk-b"></span><span class="sk-b"></span></div>
      <div class="sk-wide"></div>
      <div class="sk-wide"></div>
    </div>`;
  const more = `<details class="q-more">
      <summary>${icon('settings')}<span>${esc(L('المزيد', 'More'))}</span></summary>
      <div class="q-more-sheet"><div class="q-more-in">
        <nav class="q-nav" aria-label="${esc(L('التنقل', 'Navigation'))}">${nav(false)}</nav>
        <div class="q-more-foot">
          ${meEmail ? `<span>${esc(meEmail)}</span>` : ''}
          <a href="/lang/${otherLang}" hreflang="${otherLang}">${ar ? 'English' : 'العربية'}</a>
          <form method="post" action="/signout" data-full-nav><button type="submit">${esc(L('تسجيل الخروج', 'Sign out'))}</button></form>
        </div>
      </div></div>
    </details>`;
  return `<div class="q-shell" data-page="${esc(String(active || "/"))}">
  <aside class="q-shell-side">
    <a class="q-shell-brand" href="/">
      <span class="m" aria-hidden="true"></span>
      <span>${esc(L('قيد', 'QAYD'))}${ar ? '<small>QAYD</small>' : ''}</span>
    </a>
    <nav class="q-nav" aria-label="${esc(L('التنقل', 'Navigation'))}">${nav()}</nav>
  </aside>
  <div class="q-shell-main">
    <header class="q-top">
      <a class="q-top-mark" href="/" aria-label="${esc(L('قيد', 'QAYD'))}"><span class="m" aria-hidden="true"></span></a>
      <div class="q-top-t"><h1>${esc(title)}</h1>${subtitle ? `<div class="sub">${esc(subtitle)}</div>` : ''}</div>
      <div class="grow"></div>
      ${company && showsSearch(active) ? search : ''}
      ${company ? bell : ''}
      ${co}
      ${user}
    </header>
    <main class="q-body">${skeleton}${subBanner(sub, lang)}${demoBanner(demo, lang)}${flash || ''}${body}</main>
  </div>
  <nav class="q-bottom" aria-label="${esc(L('التنقل', 'Navigation'))}">
    ${BOTTOM.map(([href, label, ic]) => `<a href="${href}"${on(href) ? ' aria-current="page"' : ''}>${icon(ic)}<span>${esc(ar ? label[0] : label[1])}</span></a>`).join('')}
    ${more}
  </nav>
  ${fabMarkup(lang)}
</div>`;
}

const FONT_CSS = `
@font-face{font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
  src:url('/fonts/cairo-arabic.woff2') format('woff2');
  unicode-range:U+0600-06FF,U+0750-077F,U+0870-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC,U+102E0-102FB,U+10E60-10E7E,U+1EE00-1EEBB;}
@font-face{font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
  src:url('/fonts/cairo-latin.woff2') format('woff2');
  unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}
`;
const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:'Cairo',system-ui,-apple-system,'Segoe UI',sans-serif;background:var(--c-bg);color:var(--c-ink);
  font-size:15px;line-height:1.6;font-feature-settings:"kern" 1}
a{color:var(--c-link)}
:focus-visible{outline:3px solid var(--c-ring);outline-offset:2px}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

// The whole document for a signed-in screen: fonts, the library's tokens, the shell.
// Built once, from the shell's own stylesheet, so a token the shell paints with exists in every
// generated theme. A failure here is loud: an empty string would ship a dashboard that ignores the
// theme, which is exactly the defect this fixes.
const SHELL_THEMES = themeCssFrom(BASE_CSS + COMPONENT_CSS + SHELL_CSS + FAB_CSS);

export function shellPage({ lang = 'ar', theme = 'console', title = '', head = '', ...rest }) {
  return `<!doctype html>
<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" data-theme="${esc(theme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="preload" href="/fonts/cairo-arabic.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/cairo-latin.woff2" as="font" type="font/woff2" crossorigin>
${head}
<title>${esc(title)} · ${esc(lang === 'ar' ? 'قيد' : 'Qayd')}</title>
<style>${FONT_CSS}${BASE_CSS}${COMPONENT_CSS}${SHELL_CSS}${FAB_CSS}${SHELL_THEMES}${SEARCH_CSS}</style>
</head>
<body>${appShell({ lang, theme, title, ...rest })}<script>
// Following a link inside the app shows the shape of the next screen until it paints. It is
// cleared on pageshow, so going back to a cached page does not leave the skeleton up.
(function(){
  document.addEventListener('click', function(e){
    var a = e.target.closest && e.target.closest('a[href]');
    if(!a || a.target || a.hasAttribute('download')) return;
    var u = new URL(a.href, location.href);
    if(u.origin !== location.origin) return;
    if(u.hash && u.pathname === location.pathname && u.search === location.search) return;
    if(e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    document.body.setAttribute('data-loading','1');
  });
  addEventListener('pageshow', function(){ document.body.removeAttribute('data-loading'); });
})();
</script><script>${FAB_JS}</script><script>${NAV_JS}</script><script>${SEARCH_JS}</script></body>
</html>`;
}
