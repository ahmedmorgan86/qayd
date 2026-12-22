// The component library. Server-rendered functions, one per primitive, and the CSS they need.
//
// Why functions and not a framework: the application is server-rendered HTML with no build step,
// so a component is a function that returns markup. Every one of them is pure, takes escaped
// strings, and produces the same structure wherever it is used, which is the actual point: one
// button, one input, one table, so a change lands everywhere at once.
//
// The states are part of the contract, not an afterthought: every interactive primitive carries
// a visible focus state, a disabled state that cannot be focused, and an error state that a
// screen reader announces. Direction is handled with logical properties only, so nothing here
// needs a mirrored copy for Arabic.
import { esc } from './html.js';

export const cx = (...parts) => parts.filter(Boolean).join(' ');

const attr = (name, value) => (value === undefined || value === null || value === false ? '' : ` ${name}="${esc(String(value))}"`);

/* ---------- buttons ---------- */
export function button({ label, href, kind = 'primary', size = 'md', icon, type = 'button', disabled = false, name, value, title }) {
  const cls = cx('q-btn', kind !== 'primary' && `q-btn-${kind}`, size !== 'md' && `q-btn-${size}`);
  const inner = `${icon ? `<svg class="ico" aria-hidden="true" focusable="false"><use href="#${esc(icon)}"/></svg>` : ''}<span>${esc(label)}</span>`;
  if (href && !disabled) return `<a class="${cls}" href="${esc(href)}"${attr('title', title)}>${inner}</a>`;
  return `<button class="${cls}" type="${esc(type)}"${attr('name', name)}${attr('value', value)}${disabled ? ' disabled aria-disabled="true"' : ''}${attr('title', title)}>${inner}</button>`;
}

export function iconButton({ label, icon, href, type = 'button', disabled = false, name, value }) {
  const inner = `<svg class="ico" aria-hidden="true" focusable="false"><use href="#${esc(icon)}"/></svg>`;
  if (href && !disabled) return `<a class="q-btn q-btn-icon" href="${esc(href)}" aria-label="${esc(label)}">${inner}</a>`;
  return `<button class="q-btn q-btn-icon" type="${esc(type)}" aria-label="${esc(label)}"${attr('name', name)}${attr('value', value)}${disabled ? ' disabled aria-disabled="true"' : ''}>${inner}</button>`;
}

/* ---------- fields ----------
   A field is a label, a control and, when something is wrong, one sentence the control points at.
   The error is wired with aria-describedby and aria-invalid so it is announced with the input
   rather than sitting next to it as decoration. */
export function field({ id, label, name = id, type = 'text', value = '', hint, error, required = false, disabled = false, autocomplete, inputmode, placeholder, rows }) {
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const control = rows
    ? `<textarea id="${esc(id)}" name="${esc(name)}" rows="${Number(rows) || 3}"${described ? ` aria-describedby="${described}"` : ''}${error ? ' aria-invalid="true"' : ''}${required ? ' required' : ''}${disabled ? ' disabled' : ''}>${esc(value)}</textarea>`
    : `<input id="${esc(id)}" name="${esc(name)}" type="${esc(type)}" value="${esc(value)}"${described ? ` aria-describedby="${described}"` : ''}${error ? ' aria-invalid="true"' : ''}${required ? ' required' : ''}${disabled ? ' disabled' : ''}${attr('autocomplete', autocomplete)}${attr('inputmode', inputmode)}${attr('placeholder', placeholder)}>`;
  return `<div class="q-field${error ? ' q-field-error' : ''}">
      <label for="${esc(id)}">${esc(label)}${required ? ' <span class="q-req" aria-hidden="true">*</span>' : ''}</label>
      ${control}
      ${hint ? `<p class="q-hint" id="${id}-hint">${esc(hint)}</p>` : ''}
      ${error ? `<p class="q-err" id="${id}-error">${esc(error)}</p>` : ''}
    </div>`;
}

export function selectField({ id, label, name = id, options, value, hint, error, required = false, disabled = false }) {
  const opts = options.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  return `<div class="q-field${error ? ' q-field-error' : ''}">
      <label for="${esc(id)}">${esc(label)}${required ? ' <span class="q-req" aria-hidden="true">*</span>' : ''}</label>
      <select id="${esc(id)}" name="${esc(name)}"${hint ? ` aria-describedby="${esc(id)}-hint"` : ''}${error ? ' aria-invalid="true"' : ''}${required ? ' required' : ''}${disabled ? ' disabled' : ''}>${opts}</select>
      ${hint ? `<p class="q-hint" id="${id}-hint">${esc(hint)}</p>` : ''}
      ${error ? `<p class="q-err" id="${id}-error">${esc(error)}</p>` : ''}
    </div>`;
}

/* ---------- small pieces ---------- */
export function badge({ label, tone = 'neutral' }) {
  return `<span class="q-pill${tone !== 'neutral' ? ' q-pill-' + esc(tone) : ''}">${esc(label)}</span>`;
}

export function card({ title, actions, body, id }) {
  return `<section class="q-card"${attr('id', id)}>
      ${title ? `<div class="q-card-head"><h2>${esc(title)}</h2>${actions || ''}</div>` : ''}
      ${body}
    </section>`;
}

export function kpi({ label, value, unit, note, tone = '' }) {
  return `<div class="q-kpi${tone ? ' q-kpi-' + esc(tone) : ''}">
      <div class="q-kpi-k">${esc(label)}</div>
      <div class="q-kpi-v q-num">${esc(value)}${unit ? `<span class="q-kpi-u">${esc(unit)}</span>` : ''}</div>
      ${note ? `<div class="q-kpi-n">${esc(note)}</div>` : ''}
    </div>`;
}

export function pageHeader({ title, subtitle, actions }) {
  return `<div class="q-page-head">
      <div><h1>${esc(title)}</h1>${subtitle ? `<p class="q-page-sub">${esc(subtitle)}</p>` : ''}</div>
      ${actions ? `<div class="q-page-actions">${actions}</div>` : ''}
    </div>`;
}

export function breadcrumbs({ items }) {
  const parts = items.map((it, i) => {
    const last = i === items.length - 1;
    return last
      ? `<li aria-current="page">${esc(it.label)}</li>`
      : `<li><a href="${esc(it.href)}">${esc(it.label)}</a></li>`;
  }).join('');
  return `<nav class="q-crumbs" aria-label="breadcrumb"><ol>${parts}</ol></nav>`;
}

export function alert({ tone = 'info', title, body }) {
  return `<div class="q-alert q-alert-${esc(tone)}" role="${tone === 'error' ? 'alert' : 'status'}">
      ${title ? `<b>${esc(title)}</b>` : ''}${body ? `<span>${esc(body)}</span>` : ''}
    </div>`;
}

export function emptyState({ title, body, action }) {
  return `<div class="q-empty"><b>${esc(title)}</b>${body ? `<p>${esc(body)}</p>` : ''}${action || ''}</div>`;
}

export function skeleton({ lines = 3 }) {
  const rows = Array.from({ length: Math.max(1, Number(lines) || 1) }, () => '<span class="q-sk-line" aria-hidden="true"></span>').join('');
  return `<div class="q-skeleton" role="status" aria-live="polite"><span class="q-sr-only">…</span>${rows}</div>`;
}

/* ---------- table ----------
   Cells are HTML by contract: a cell is where a link, a pill or a money span goes, so the caller
   escapes the person's text and this function inserts the result. Every other argument on every
   component here is escaped for you.
   A data table with a caption a screen reader reads, a header row of column headers, and rows
   whose cells carry data-label, which is what turns the same markup into a stacked card list on
   a phone without a second copy of the data. */
export function table({ caption, columns, rows, foot, sort }) {
  const head = columns.map((c) => {
    const sorted = Boolean(sort && sort.by === c.key);
    const aria = sorted ? ` aria-sort="${sort.dir === 'asc' ? 'ascending' : 'descending'}"` : '';
    // A sortable column only becomes a link when the page supplies somewhere to sort to; a column
    // marked sortable with no sort object is a label, not a dead link.
    const canLink = Boolean(sort && sort.href && (c.sortable || sorted));
    const label = canLink
      ? `<a href="${esc(sort.href(c.key))}">${esc(c.label)}${sorted ? `<span class="q-sort-mark" aria-hidden="true">${sort.dir === 'asc' ? '▲' : '▼'}</span>` : ''}</a>`
      : esc(c.label);
    return `<th scope="col"${c.num ? ' class="q-num"' : ''}${aria}>${label}</th>`;
  }).join('');
  const body = rows.map((r) => `<tr>${r.map((cell, i) => {
    const c = columns[i] || {};
    return `<td${c.num ? ' class="q-num"' : ''} data-label="${esc(c.label)}">${cell}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="q-table-wrap"><table class="q-table">
      ${caption ? `<caption>${esc(caption)}</caption>` : ''}
      <thead><tr>${head}</tr></thead>
      <tbody>${body}</tbody>
      ${foot ? `<tfoot>${foot}</tfoot>` : ''}
    </table></div>`;
}

// Previous and next take their href from the caller when it has one: the document list
// walks by cursor (the row's own key) so a deep page never costs the database the rows
// above it. A caller with only page numbers keeps working exactly as before.
export function pagination({ page, pages, href, prevHref = null, nextHref = null, lang = 'ar' }) {
  if (!pages || pages < 2) return '';
  const ar = lang !== 'en';
  const link = (target, label, aria) => (target
    ? `<a class="q-pager-page" href="${esc(target)}"${aria ? ` aria-label="${esc(aria)}"` : ''}>${esc(label)}</a>`
    : `<span class="q-pager-page is-current" aria-current="page">${esc(label)}</span>`);
  // "2 / 5" in an Arabic sentence is drawn "5 / 2": the slash is a neutral character between two
  // numbers, so the line's direction decides which number comes first. Said in words instead, and
  // each number is wrapped in bdi so it can never be reordered by the text around it.
  const info = ar
    ? `صفحة <bdi dir="ltr">${esc(String(page))}</bdi> من <bdi dir="ltr">${esc(String(pages))}</bdi>`
    : `Page <bdi dir="ltr">${esc(String(page))}</bdi> of <bdi dir="ltr">${esc(String(pages))}</bdi>`;
  return `<nav class="q-pager" aria-label="${ar ? 'التنقل بين الصفحات' : 'Pagination'}">
      ${page > 1 ? link(prevHref ?? href(page - 1), '‹', ar ? 'الصفحة السابقة' : 'Previous page') : ''}
      <span class="q-pager-info">${info}</span>
      ${page < pages ? link(nextHref ?? href(page + 1), '›', ar ? 'الصفحة التالية' : 'Next page') : ''}
    </nav>`;
}

/* ---------- overlay ----------
   The native dialog element, because it already traps focus, closes on Escape and returns focus
   to whatever opened it. No library reproduces that as reliably. */
export function dialog({ id, title, body, actions }) {
  return `<dialog class="q-modal" id="${esc(id)}" aria-labelledby="${esc(id)}-title">
      <h2 id="${esc(id)}-title">${esc(title)}</h2>
      <div class="q-modal-body">${body}</div>
      <div class="q-modal-actions">${actions || ''}</div>
    </dialog>`;
}

export function tabs({ items, active, href }) {
  const list = items.map((it) => {
    const on = it.key === active;
    return `<a role="tab" class="q-tab${on ? ' is-active' : ''}" aria-selected="${on ? 'true' : 'false'}" href="${esc(href(it.key))}">${esc(it.label)}</a>`;
  }).join('');
  return `<div class="q-tabs" role="tablist">${list}</div>`;
}

export function tooltip({ label, text, id }) {
  return `<span class="q-tip" tabindex="0" aria-describedby="${esc(id)}">${esc(label)}<span class="q-tip-body" role="tooltip" id="${esc(id)}">${esc(text)}</span></span>`;
}

export function dropdown({ label, items }) {
  const list = items.map((i) => `<a role="menuitem" href="${esc(i.href)}">${esc(i.label)}</a>`).join('');
  return `<details class="q-menu"><summary class="q-btn q-btn-ghost">${esc(label)}</summary><div role="menu">${list}</div></details>`;
}

// The stylesheet. It reads the tokens the page already defines (public-ui.js for the public
// site, ui.js for the application) and adds nothing of its own colour-wise, so one component set
// serves both surfaces and both themes.
export const COMPONENT_CSS = `
/* The component tokens. The library reads these and nothing else: no rule below mentions a
   surface's own palette, so a component cannot inherit the colour of whichever stylesheet
   happened to load first. Each surface maps these seventeen names to its own system - the public
   palette by default, the console's two themes by override - and a test fails if a theme leaves
   one out or if a rule reaches past them. */
:root{
  --c-bg:#e2e7f2; --c-surface:#fff; --c-surface-2:#e8ecf6; --c-border:#dde3ec;
  --c-ink:#101728; --c-muted:#55617b;
  --c-brand:#19634d; --c-brand-deep:#124b3a; --c-brand-soft:#e8f3ed; --c-brand-ink:#fdfcfa;
  --c-ring:#3f9f83; --c-tip-bg:#102823;
  --c-link:#19634d;
  --c-ok:#0b7285; --c-ok-bg:#e5f3f7; --c-warn:#8d6517; --c-warn-bg:#fbf0d8;
  --c-error:#b91c1c; --c-error-bg:#fdeaea;
}
/* The console, dark: the brief's dark palette, with the mint accent as the action colour. */
[data-theme="console"],html[data-theme="console"]{
  --c-bg:#0d1714; --c-surface:#14231e; --c-surface-2:#1b3028; --c-border:#2a4037;
  --c-ink:#f1f7f3; --c-muted:#a0b5a9;
  --c-brand:#baf4d3; --c-brand-deep:#a3e8c0; --c-brand-soft:#1b3028; --c-brand-ink:#103c2b;
  --c-ring:#baf4d3; --c-tip-bg:#1b3028;
  --c-link:#baf4d3;
  --c-ok:#22d3ee; --c-ok-bg:#0b2b33; --c-warn:#fbbf24; --c-warn-bg:#2a2110;
  --c-error:#fca5a5; --c-error-bg:#2a1414;
}
/* The console, light: the same system as the public site, stated so the library is never
   resolving against a surface that forgot to declare it. */
[data-theme="console-light"],html[data-theme="console-light"]{
  --c-bg:#e2e7f2; --c-surface:#fff; --c-surface-2:#e8ecf6; --c-border:#dde3ec;
  --c-ink:#101728; --c-muted:#55617b;
  --c-brand:#19634d; --c-brand-deep:#124b3a; --c-brand-soft:#e8f3ed; --c-brand-ink:#fdfcfa;
  --c-ring:#3f9f83; --c-tip-bg:#102823;
  --c-link:#19634d;
  --c-ok:#0b7285; --c-ok-bg:#e5f3f7; --c-warn:#8d6517; --c-warn-bg:#fdf3dd;
  --c-error:#b91c1c; --c-error-bg:#fdeaea;
}
/* Links inside a component, at the weight of the page's own link rule and no more: :where keeps
   this at element specificity, so it paints a plain link without outranking .q-btn and turning a
   button's label the colour of its own background. */
:where(.q-table,.q-card,.q-crumbs,.q-empty,.q-pager) a{color:var(--c-link);text-decoration:none}
:where(.q-table,.q-card,.q-crumbs,.q-empty,.q-pager) a:hover{text-decoration:underline}
:where(.q-table,.q-card,.q-crumbs,.q-empty,.q-pager) a.q-btn{color:var(--c-brand-ink)}
.q-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.q-btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--sp-2, var(--s1, 8px));border:1px solid transparent;
  background:var(--c-brand);color:var(--c-brand-ink);padding:var(--sp-3, var(--s2, 12px)) var(--sp-5, var(--s3, 20px));border-radius:var(--r-in,16px);
  font:inherit;font-weight:600;text-decoration:none;white-space:nowrap;cursor:pointer;
  transition:background var(--dur,200ms) var(--ease,ease-out),border-color var(--dur,200ms) var(--ease,ease-out)}
.q-btn:hover{background:var(--c-brand-deep)}
.q-btn:focus-visible{outline:3px solid var(--c-ring);outline-offset:2px}
.q-btn[disabled],.q-btn[aria-disabled="true"]{opacity:.55;cursor:not-allowed;pointer-events:none}
/* A small button keeps the same air on both sides as a full one: 8/12 left a two-word label
   pressed against its edge. */
.q-btn.q-btn-sm{padding:8px 24px;font-size:var(--t-13,13px);border-radius:var(--r-in,16px)}
.q-btn.q-btn-lg{padding:var(--sp-4, var(--s2, 16px)) var(--sp-6, var(--s3, 24px));font-size:var(--t-16,16px)}
.q-btn.q-btn-ghost{background:transparent;color:var(--c-ink);border-color:var(--c-border)}
.q-btn.q-btn-ghost:hover{background:var(--c-brand-soft)}
.q-btn.q-btn-danger{background:var(--c-error)}
.q-btn.q-btn-danger:hover{filter:brightness(.92)}
.q-btn.q-btn-icon{padding:var(--sp-2, var(--s1, 8px));aspect-ratio:1}
.q-btn .ico{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}

.q-field{display:flex;flex-direction:column;gap:var(--sp-1, var(--s1, 4px));min-width:0}
.q-field label{font-size:var(--t-13,13px);font-weight:500;color:var(--c-ink)}
.q-field .q-req{color:var(--c-error)}
.q-field input,.q-field select,.q-field textarea{font:inherit;color:var(--c-ink);background-color:var(--c-surface);
  border:1px solid var(--c-border);border-radius:var(--r-in,16px);padding:var(--sp-3, var(--s2, 12px));min-width:0}
/* A field is 50 high: inside the 48-52 band a thumb aims at, and no taller. A select came out at
   57 because the browser adds its own arrow box to the padding, so the block padding is removed
   and the height is set once for every field, whatever the control. */
.q-field input,.q-field select,.q-field textarea{height:50px}
.q-field select{padding-block:0}
.q-field textarea{height:auto;min-height:50px}
.q-field input:focus-visible,.q-field select:focus-visible,.q-field textarea:focus-visible{outline:3px solid var(--c-ring);outline-offset:1px;border-color:var(--c-brand)}
.q-field input:disabled,.q-field select:disabled,.q-field textarea:disabled{background-color:var(--c-surface-2);color:var(--c-muted);cursor:not-allowed}
/* ---------- native controls ----------
   A select, a bare button, a date field and a number field are drawn by the browser unless the
   stylesheet takes them over: the system face, a white field on a dark page, the system's own
   arrow. The dashboard showed exactly that beside our own inputs. Every one of them is reset
   here - Cairo, the surface's own colour, our arrow (an inline SVG, so no request and it flips
   with the direction), and color-scheme following the theme so the popup is dark on a dark page. */
/* One arrow, drawn one way. It is a background image and nothing else - no pseudo-element, no
   theme variant - at a fixed 16px, in a grey that reads on the light page and on the dark one.
   A second copy or a vanished one is a defect the native-controls check now fails on. */
select{appearance:none;-webkit-appearance:none;-moz-appearance:none;cursor:pointer;
  font-family:inherit;color:var(--c-ink);background-color:var(--c-surface);border:1px solid var(--c-border);
  border-radius:var(--r-in,16px);padding-inline:var(--s2) var(--s3);height:50px;
  background-image:url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%237d8c86' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E");
  background-repeat:no-repeat;background-size:16px 16px;background-position:right 6px center}
html[dir="rtl"] select{background-position:left 6px center}

/* The open list, drawn by us: see the same block in ui.js for why this is asked for inside
   @supports and why the browser keeps the keyboard. */
@supports (appearance: base-select) {
  select,select::picker(select){appearance:base-select}
  select::picker-icon{display:none}
  /* The same block as ui.js, in this bundle's colour tokens. This bundle carries no spacing token
     and no shadow token, so the steps are written as 8 and 16 (both on the scale the spacing test
     enforces) and the shadow is a local custom property the depth test reads as a var(). */
  select::picker(select){--picker-shadow:0 4px 16px rgba(20,60,37,.10);
    background:var(--c-surface);color:var(--c-ink);border:1px solid var(--c-border);
    border-radius:var(--r-in);box-shadow:var(--picker-shadow);padding:8px;margin-block:8px;
    font-family:inherit;max-height:min(60vh,420px);overflow-y:auto}
  select option{font-family:inherit;color:var(--c-ink);background:var(--c-surface);
    padding:8px 16px;border-radius:var(--r-in);cursor:pointer}
  select option:checked{background:var(--c-brand-soft);color:var(--c-brand)}
  select option:hover,select option:focus-visible{background:var(--c-brand-soft);color:var(--c-brand)}
  select option:disabled{color:var(--c-muted);cursor:not-allowed}
}
option,optgroup{background:var(--c-surface);color:var(--c-ink);font-family:inherit}
input[type=date],input[type=month],input[type=time],input[type=datetime-local],input[type=number]{color-scheme:inherit}
input::-webkit-calendar-picker-indicator{cursor:pointer;opacity:.7}
[data-theme$="-dark"] input::-webkit-calendar-picker-indicator{filter:invert(1);opacity:.85}
[data-theme$="-dark"]{color-scheme:dark}
button{font-family:inherit;appearance:none;-webkit-appearance:none}
.q-field .q-hint{font-size:var(--t-xs,12px);color:var(--c-muted);margin:0}
.q-field .q-err{font-size:var(--t-xs,12px);color:var(--c-error);margin:0;font-weight:500}
.q-field.q-field-error input,.q-field.q-field-error select,.q-field.q-field-error textarea{border-color:var(--c-error)}

.q-pill{display:inline-block;font-size:var(--t-xs,12px);font-weight:600;padding:3px var(--sp-2, var(--s1, 8px));border-radius:var(--r-in,16px);
  background:var(--c-surface-2);color:var(--c-muted)}
.q-pill.q-pill-ok{background:var(--c-ok-bg);color:var(--c-ok)}
.q-pill.q-pill-warn{background:var(--c-warn-bg);color:var(--c-warn)}
.q-pill.q-pill-bad{background:var(--c-error-bg);color:var(--c-error)}

.q-card{background:var(--c-surface);border:1px solid var(--c-border);border-radius:var(--r-out,24px);padding:var(--sp-5, var(--s3, 20px));min-width:0}
.q-card-head{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3, var(--s2, 12px));margin-bottom:var(--sp-3, var(--s2, 12px))}
.q-card-head h2{margin:0;font-size:var(--t-16,16px);font-weight:600}
/* The card's own action - "View all" - is read beside that heading, so it carries the heading's
   weight. It measured 6.70:1 on the card already; what made it look faint was a 400 next to a 600,
   and a link nobody notices is a link that is not there. The colour stays the theme's own. */
.q-card-head a{font-weight:600}

.q-grid-2,.q-grid-3,.q-grid-4{display:grid;gap:var(--sp-3, 12px);min-width:0}
.q-grid-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.q-grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.q-grid-4{grid-template-columns:repeat(4,minmax(0,1fr))}
/* Six filters belong on one line on a desktop screen: a filter row that wraps to two lines asks
   the eye to scan twice for one question. Below 1100 there is no room, so it keeps two columns. */
/* The filter sheet: a row of fields on a desktop screen, one button on a phone. The button is a
   control, so it is 44 high, and it carries the number of filters that are on so the screen never
   hides a filter that is changing the rows below it. */
.q-filters-sheet>summary{display:none}
/* A card around one button is a wide empty box: on a phone the wrapper drops its surface and the
   button stands on its own, while the desktop row keeps the card it lives in. */
@media (max-width:900px){.q-filters-wrap>.q-card{padding:0;border:0;background:transparent}}
.q-filters-sheet>form{display:block}
@media (max-width:900px){
  .q-filters-sheet>summary{display:flex;align-items:center;justify-content:center;gap:8px;min-height:44px;
    padding:8px 24px;border:1px solid var(--c-border);border-radius:var(--r-in,16px);cursor:pointer;
    font-weight:600;color:var(--c-ink);list-style:none}
  .q-filters-sheet>summary::-webkit-details-marker{display:none}
  .q-filters-sheet:not([open])>form{display:none}
  .q-filters-count{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 6px;
    border-radius:999px;background:var(--c-brand);color:var(--c-brand-ink);font-size:12px;font-weight:700}
}
@media (min-width:1100px){.q-filters .q-grid-3{grid-template-columns:repeat(6,minmax(0,1fr))}}
@media (max-width:900px){.q-grid-3,.q-grid-4{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:520px){.q-grid-2,.q-grid-3,.q-grid-4{grid-template-columns:minmax(0,1fr)}}
.q-kpi .q-kpi-k{font-size:var(--t-xs,12px);color:var(--c-muted)}
.q-kpi .q-kpi-v{font-size:var(--t-25,25px);font-weight:700;letter-spacing:-.02em}
.q-kpi .q-kpi-v .q-kpi-u{font-size:var(--t-xs,12px);color:var(--c-muted);font-weight:500;margin-inline-start:var(--sp-1, var(--s1, 4px))}
.q-kpi .q-kpi-n{font-size:var(--t-xs,12px);color:var(--c-muted)}

.q-page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:var(--sp-4, var(--s2, 16px));flex-wrap:wrap;margin-bottom:var(--sp-5, var(--s3, 20px))}
.q-page-head h1{margin:0;font-size:var(--t-23,23px);font-weight:700}
.q-page-head .q-page-sub{margin:var(--sp-1, var(--s1, 4px)) 0 0;color:var(--c-muted);font-size:var(--t-14,14px)}
.q-page-actions{display:flex;gap:var(--sp-2, var(--s1, 8px));flex-wrap:wrap}

.q-crumbs ol{display:flex;gap:var(--sp-2, var(--s1, 8px));list-style:none;margin:0 0 var(--sp-3, var(--s2, 12px));padding:0;font-size:var(--t-13,13px);color:var(--c-muted);flex-wrap:wrap}
.q-crumbs li + li::before{content:'/';margin-inline-end:var(--sp-2, var(--s1, 8px));color:var(--c-border,#e4ebe5)}
.q-crumbs a{color:var(--c-muted);text-decoration:none}
.q-crumbs a:hover{color:var(--c-brand);text-decoration:underline}

.q-alert{display:flex;gap:var(--sp-2, var(--s1, 8px));align-items:baseline;padding:var(--sp-3, var(--s2, 12px)) var(--sp-4, var(--s2, 16px));border-radius:var(--r-in,16px);
  border:1px solid var(--c-border);background:var(--c-surface-2);font-size:var(--t-14,14px)}
.q-alert.q-alert-ok{background:var(--c-ok-bg);border-color:var(--c-ok);color:var(--c-ok)}
.q-alert.q-alert-warn{background:var(--c-warn-bg);border-color:var(--c-warn);color:var(--c-warn)}
/* Three parts - what, why, what to do - do not fit side by side on a phone: the link ends up in a
   column two words wide. Below the wide breakpoint they stack, and the link takes its own line. */
.q-drift{flex-direction:column;align-items:flex-start;gap:var(--s1)}
.q-drift a{display:inline-block}
@media (min-width:48rem){.q-drift{flex-direction:row;align-items:baseline;gap:var(--s2)}}
.q-alert.q-alert-error{background:var(--c-error-bg);border-color:var(--c-error);color:var(--c-error)}

.q-empty{display:flex;flex-direction:column;align-items:center;gap:var(--sp-2, var(--s1, 8px));text-align:center;
  padding:var(--sp-10, var(--s4, 40px)) var(--sp-5, var(--s3, 20px));border:1px dashed var(--c-border);border-radius:var(--r-out,24px);color:var(--c-muted)}
.q-empty b{color:var(--c-ink);font-size:var(--t-16,16px)}
.q-empty p{margin:0;font-size:var(--t-14,14px);max-width:46ch}

.q-skeleton{display:flex;flex-direction:column;gap:var(--sp-2, var(--s1, 8px))}
.q-sk-line{display:block;height:12px;border-radius:var(--r-in,16px);background:linear-gradient(90deg,var(--c-surface-2),var(--c-border),var(--c-surface-2));
  background-size:200% 100%;animation:sk 1.4s ease-in-out infinite}
.q-sk-line:last-child{width:60%}
@keyframes sk{0%{background-position:100% 0}100%{background-position:-100% 0}}
@media(prefers-reduced-motion:reduce){.q-sk-line{animation:none}}

.q-table-wrap{overflow-x:auto}
.q-table{width:100%;border-collapse:collapse;font-size:var(--t-14,14px);font-variant-numeric:tabular-nums}
.q-table caption{text-align:start;font-size:var(--t-13,13px);color:var(--c-muted);padding-bottom:var(--sp-2, var(--s1, 8px))}
.q-table th,.q-table td{padding:var(--sp-3, var(--s2, 12px)) var(--sp-2, var(--s1, 8px));border-bottom:1px solid var(--c-border);text-align:start;vertical-align:middle}
.q-table th{font-size:var(--t-xs,12px);font-weight:600;color:var(--c-muted);white-space:nowrap}
.q-table th a{color:inherit;text-decoration:none}
.q-table th a:hover{color:var(--c-brand)}
.q-table .q-sort-mark{margin-inline-start:var(--sp-1, var(--s1, 4px));font-size:9px}
.q-table .q-num{text-align:right;white-space:nowrap}
.q-table tbody tr:hover{background:var(--c-surface-2)}
.q-table tfoot td{font-weight:700;border-top:2px solid var(--c-border);border-bottom:0}
@media(max-width:680px){
  .q-table thead{display:none}
  .q-table,.table tbody,.q-table tr,.q-table td{display:block;width:100%}
  .q-table tr{border:1px solid var(--c-border);border-radius:var(--r-in,16px);margin-bottom:var(--sp-2, var(--s1, 8px));padding:var(--sp-2, var(--s1, 8px))}
  .q-table td{display:flex;justify-content:space-between;gap:var(--sp-3, var(--s2, 12px));border:0;padding:var(--sp-1, var(--s1, 4px)) 0;text-align:end}
  .q-table td::before{content:attr(data-label);color:var(--c-muted);font-size:var(--t-xs,12px);text-align:start}
}

.q-pager{display:flex;align-items:center;gap:var(--sp-2, var(--s1, 8px));justify-content:center;padding:var(--sp-4, var(--s2, 16px)) 0}
.q-pager .q-pager-page{min-width:34px;text-align:center;padding:var(--sp-2, var(--s1, 8px));border:1px solid var(--c-border);border-radius:var(--r-in,16px);color:var(--c-ink);text-decoration:none}
.q-pager .q-pager-page.is-current{background:var(--c-brand);color:var(--c-brand-ink);border-color:var(--c-brand)}
.q-pager .q-pager-page:hover:not(.is-current){border-color:var(--c-brand)}
.q-pager .q-pager-info{color:var(--c-muted);font-size:var(--t-13,13px)}

.q-modal{border:1px solid var(--c-border);border-radius:var(--r-out,24px);padding:var(--sp-5, var(--s3, 20px));max-width:min(520px,92vw);color:var(--c-ink);background:var(--c-surface)}
.q-modal::backdrop{background:rgba(16,40,35,.45)}
.q-modal h2{margin:0 0 var(--sp-3, var(--s2, 12px));font-size:var(--t-19,19px)}
.q-modal-body{font-size:var(--t-14,14px);color:var(--c-muted)}
.q-modal-actions{display:flex;justify-content:flex-end;gap:var(--sp-2, var(--s1, 8px));margin-top:var(--sp-5, var(--s3, 20px))}

.q-tabs{display:flex;gap:var(--sp-1, var(--s1, 4px));border-bottom:1px solid var(--c-border);margin-bottom:var(--sp-4, var(--s2, 16px));overflow-x:auto}
.q-tab{padding:var(--sp-2, var(--s1, 8px)) var(--sp-3, var(--s2, 12px));color:var(--c-muted);text-decoration:none;border-bottom:2px solid transparent;white-space:nowrap}
.q-tab.is-active{color:var(--c-brand);border-bottom-color:var(--c-brand);font-weight:600}

.q-tip{position:relative;border-bottom:1px dotted var(--c-border,#e4ebe5);cursor:help}
.q-tip:focus-visible{outline:3px solid var(--c-ring);outline-offset:2px}
.q-tip-body{position:absolute;inset-inline-start:0;top:calc(100% + 6px);z-index:5;display:none;
  background:var(--c-tip-bg);color:var(--c-brand-ink);font-size:var(--t-xs,12px);padding:var(--sp-2, var(--s1, 8px));border-radius:var(--r-in,16px);width:max-content;max-width:240px}
.tip:hover .q-tip-body,.tip:focus .q-tip-body,.tip:focus-within .q-tip-body{display:block}

.q-menu{display:inline-block;position:relative}
.q-menu summary{list-style:none;cursor:pointer}
.q-menu summary::-webkit-details-marker{display:none}
.q-menu[open] > div{position:absolute;inset-inline-start:0;top:calc(100% + 4px);z-index:5;min-width:180px;
  background:var(--c-surface);border:1px solid var(--c-border);border-radius:var(--r-in,16px);padding:var(--sp-1, var(--s1, 4px));box-shadow:var(--shadow,0 4px 16px rgba(20,60,37,.10))}
.q-menu a{display:block;padding:var(--sp-2, var(--s1, 8px));border-radius:var(--r-in,16px);color:var(--c-ink);text-decoration:none;font-size:var(--t-14,14px)}
.q-menu a:hover{background:var(--c-brand-soft)}
@media(prefers-reduced-motion:reduce){.btn,.q-menu a{transition:none}}
`;

// The subscription speaks on every page while it matters: a warning in its last week, and a plain
// statement once the account is read-only. Both say what still works, because a person who reads
// "read only" needs to know their books are still there.
// The banner that says the books on this screen are the worked example, not a company's own. It lives
// here rather than in one page's body because every screen that shows a figure has to carry it: the
// dashboard had it and the reports did not, so a trial user could print an income statement with
// nothing on it to say the numbers were sample numbers. One function, drawn once by the shell.
export function demoBanner(demo, lang) {
  if (!demo) return '';
  const ar = lang !== 'en';
  const text = ar
    ? 'هذه بيانات تجريبية — الشركة والأرقام والمستندات في هذه الشاشة مثال داخل تجربة البرنامج، وليست دفاتر شركة حقيقية.'
    : 'This is demo data — the company, the figures and the documents on this screen are a worked example inside the product trial, not a real company’s books.';
  return `<div class="msg warn" data-demo-banner role="status">${esc(text)}</div>`;
}

export function subBanner(sub, lang) {
  if (!sub || (!sub.warning && !sub.readOnly)) return '';
  const ar = lang !== 'en';
  const date = sub.endsAt || '';
  let text = '';
  if (sub.readOnly) {
    text = ar
      ? `انتهى الاشتراك${date ? ` في ${date}` : ''}. الحساب للقراءة فقط: تقدر تفتح كل شاشة وتطبع وتصدّر، ومش تقدر تضيف أو تعدّل أو ترحّل. البيانات كلها مكانها.`
      : `The subscription ended${date ? ` on ${date}` : ''}. The account is read only: every screen, print and export still works, and adding, editing and posting do not. All the data is still here.`;
  } else if (sub.daysLeft === 0) {
    text = ar
      ? `آخر يوم في الاشتراك هو النهارده (${date}). من بكره الحساب يبقى للقراءة فقط.`
      : `Today is the last day of the subscription (${date}). From tomorrow the account is read only.`;
  } else if (sub.status === 'trial') {
    text = ar
      ? `التجربة تنتهي ${date} — باقي ${sub.daysLeft} ${sub.daysLeft === 1 ? 'يوم' : 'أيام'}. بعدها الحساب يبقى للقراءة فقط.`
      : `The trial ends ${date} — ${sub.daysLeft} ${sub.daysLeft === 1 ? 'day' : 'days'} left. After that the account is read only.`;
  } else {
    text = ar
      ? `الاشتراك ينتهي ${date} — باقي ${sub.daysLeft} ${sub.daysLeft === 1 ? 'يوم' : 'أيام'}. بعدها الحساب يبقى للقراءة فقط.`
      : `The subscription ends ${date} — ${sub.daysLeft} ${sub.daysLeft === 1 ? 'day' : 'days'} left. After that the account is read only.`;
  }
  return `<div class="msg ${sub.readOnly ? 'err' : 'info'}" data-sub-banner data-sub-state="${esc(sub.status)}">${esc(text)}</div>`;
}
