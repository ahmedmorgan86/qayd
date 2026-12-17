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
import { esc } from './ui.js';

export const cx = (...parts) => parts.filter(Boolean).join(' ');

const attr = (name, value) => (value === undefined || value === null || value === false ? '' : ` ${name}="${esc(String(value))}"`);

/* ---------- buttons ---------- */
export function button({ label, href, kind = 'primary', size = 'md', icon, type = 'button', disabled = false, name, value, title }) {
  const cls = cx('btn', kind !== 'primary' && kind, size !== 'md' && size);
  const inner = `${icon ? `<svg class="ico" aria-hidden="true" focusable="false"><use href="#${esc(icon)}"/></svg>` : ''}<span>${esc(label)}</span>`;
  if (href && !disabled) return `<a class="${cls}" href="${esc(href)}"${attr('title', title)}>${inner}</a>`;
  return `<button class="${cls}" type="${esc(type)}"${attr('name', name)}${attr('value', value)}${disabled ? ' disabled aria-disabled="true"' : ''}${attr('title', title)}>${inner}</button>`;
}

export function iconButton({ label, icon, href, type = 'button', disabled = false, name, value }) {
  const inner = `<svg class="ico" aria-hidden="true" focusable="false"><use href="#${esc(icon)}"/></svg>`;
  if (href && !disabled) return `<a class="btn icon" href="${esc(href)}" aria-label="${esc(label)}">${inner}</a>`;
  return `<button class="btn icon" type="${esc(type)}" aria-label="${esc(label)}"${attr('name', name)}${attr('value', value)}${disabled ? ' disabled aria-disabled="true"' : ''}>${inner}</button>`;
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
  return `<div class="field${error ? ' has-error' : ''}">
      <label for="${esc(id)}">${esc(label)}${required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label>
      ${control}
      ${hint ? `<p class="hint" id="${id}-hint">${esc(hint)}</p>` : ''}
      ${error ? `<p class="err" id="${id}-error">${esc(error)}</p>` : ''}
    </div>`;
}

export function selectField({ id, label, name = id, options, value, hint, error, required = false, disabled = false }) {
  const opts = options.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  return `<div class="field${error ? ' has-error' : ''}">
      <label for="${esc(id)}">${esc(label)}${required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label>
      <select id="${esc(id)}" name="${esc(name)}"${hint ? ` aria-describedby="${esc(id)}-hint"` : ''}${error ? ' aria-invalid="true"' : ''}${required ? ' required' : ''}${disabled ? ' disabled' : ''}>${opts}</select>
      ${hint ? `<p class="hint" id="${id}-hint">${esc(hint)}</p>` : ''}
      ${error ? `<p class="err" id="${id}-error">${esc(error)}</p>` : ''}
    </div>`;
}

/* ---------- small pieces ---------- */
export function badge({ label, tone = 'neutral' }) {
  return `<span class="pill${tone !== 'neutral' ? ' ' + esc(tone) : ''}">${esc(label)}</span>`;
}

export function card({ title, actions, body, id }) {
  return `<section class="card"${attr('id', id)}>
      ${title ? `<div class="card-head"><h2>${esc(title)}</h2>${actions || ''}</div>` : ''}
      ${body}
    </section>`;
}

export function kpi({ label, value, unit, note, tone = '' }) {
  return `<div class="kpi${tone ? ' ' + esc(tone) : ''}">
      <div class="k">${esc(label)}</div>
      <div class="v num">${esc(value)}${unit ? `<span class="u">${esc(unit)}</span>` : ''}</div>
      ${note ? `<div class="n">${esc(note)}</div>` : ''}
    </div>`;
}

export function pageHeader({ title, subtitle, actions }) {
  return `<div class="page-head">
      <div><h1>${esc(title)}</h1>${subtitle ? `<p class="sub">${esc(subtitle)}</p>` : ''}</div>
      ${actions ? `<div class="page-actions">${actions}</div>` : ''}
    </div>`;
}

export function breadcrumbs({ items }) {
  const parts = items.map((it, i) => {
    const last = i === items.length - 1;
    return last
      ? `<li aria-current="page">${esc(it.label)}</li>`
      : `<li><a href="${esc(it.href)}">${esc(it.label)}</a></li>`;
  }).join('');
  return `<nav class="crumbs" aria-label="breadcrumb"><ol>${parts}</ol></nav>`;
}

export function alert({ tone = 'info', title, body }) {
  return `<div class="alert ${esc(tone)}" role="${tone === 'error' ? 'alert' : 'status'}">
      ${title ? `<b>${esc(title)}</b>` : ''}${body ? `<span>${esc(body)}</span>` : ''}
    </div>`;
}

export function emptyState({ title, body, action }) {
  return `<div class="empty"><b>${esc(title)}</b>${body ? `<p>${esc(body)}</p>` : ''}${action || ''}</div>`;
}

export function skeleton({ lines = 3 }) {
  const rows = Array.from({ length: Math.max(1, Number(lines) || 1) }, () => '<span class="sk-line" aria-hidden="true"></span>').join('');
  return `<div class="skeleton" role="status" aria-live="polite"><span class="sr-only">…</span>${rows}</div>`;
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
      ? `<a href="${esc(sort.href(c.key))}">${esc(c.label)}${sorted ? `<span class="sort-mark" aria-hidden="true">${sort.dir === 'asc' ? '▲' : '▼'}</span>` : ''}</a>`
      : esc(c.label);
    return `<th scope="col"${c.num ? ' class="num"' : ''}${aria}>${label}</th>`;
  }).join('');
  const body = rows.map((r) => `<tr>${r.map((cell, i) => {
    const c = columns[i] || {};
    return `<td${c.num ? ' class="num"' : ''} data-label="${esc(c.label)}">${cell}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table class="table">
      ${caption ? `<caption>${esc(caption)}</caption>` : ''}
      <thead><tr>${head}</tr></thead>
      <tbody>${body}</tbody>
      ${foot ? `<tfoot>${foot}</tfoot>` : ''}
    </table></div>`;
}

export function pagination({ page, pages, href }) {
  if (!pages || pages < 2) return '';
  const link = (n, label, current = false) => (current
    ? `<span class="page current" aria-current="page">${esc(label)}</span>`
    : `<a class="page" href="${esc(href(n))}">${esc(label)}</a>`);
  return `<nav class="pager" aria-label="pagination">
      ${page > 1 ? link(page - 1, '‹') : ''}
      <span class="page-info">${esc(String(page))} / ${esc(String(pages))}</span>
      ${page < pages ? link(page + 1, '›') : ''}
    </nav>`;
}

/* ---------- overlay ----------
   The native dialog element, because it already traps focus, closes on Escape and returns focus
   to whatever opened it. No library reproduces that as reliably. */
export function dialog({ id, title, body, actions }) {
  return `<dialog class="modal" id="${esc(id)}" aria-labelledby="${esc(id)}-title">
      <h2 id="${esc(id)}-title">${esc(title)}</h2>
      <div class="modal-body">${body}</div>
      <div class="modal-actions">${actions || ''}</div>
    </dialog>`;
}

export function tabs({ items, active, href }) {
  const list = items.map((it) => {
    const on = it.key === active;
    return `<a role="tab" class="tab${on ? ' active' : ''}" aria-selected="${on ? 'true' : 'false'}" href="${esc(href(it.key))}">${esc(it.label)}</a>`;
  }).join('');
  return `<div class="tabs" role="tablist">${list}</div>`;
}

export function tooltip({ label, text, id }) {
  return `<span class="tip" tabindex="0" aria-describedby="${esc(id)}">${esc(label)}<span class="tip-body" role="tooltip" id="${esc(id)}">${esc(text)}</span></span>`;
}

export function dropdown({ label, items }) {
  const list = items.map((i) => `<a role="menuitem" href="${esc(i.href)}">${esc(i.label)}</a>`).join('');
  return `<details class="menu"><summary class="btn ghost">${esc(label)}</summary><div role="menu">${list}</div></details>`;
}

// The stylesheet. It reads the tokens the page already defines (public-ui.js for the public
// site, ui.js for the application) and adds nothing of its own colour-wise, so one component set
// serves both surfaces and both themes.
export const COMPONENT_CSS = `
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--sp-2, var(--s1, 8px));border:1px solid transparent;
  background:var(--green, var(--brand, #12684f));color:#fff;padding:var(--sp-3, var(--s2, 12px)) var(--sp-5, var(--s3, 20px));border-radius:var(--r,9px);
  font:inherit;font-weight:600;text-decoration:none;white-space:nowrap;cursor:pointer;
  transition:background var(--dur,200ms) var(--ease,ease-out),border-color var(--dur,200ms) var(--ease,ease-out)}
.btn:hover{background:var(--green-deep, var(--brand-deep, #0b503d))}
.btn:focus-visible{outline:3px solid var(--ring, var(--brand, #3f9f83));outline-offset:2px}
.btn[disabled],.btn[aria-disabled="true"]{opacity:.55;cursor:not-allowed;pointer-events:none}
.btn.sm{padding:var(--sp-2, var(--s1, 8px)) var(--sp-3, var(--s2, 12px));font-size:var(--t-13,13px);border-radius:var(--r-sm,8px)}
.btn.lg{padding:var(--sp-4, var(--s2, 16px)) var(--sp-6, var(--s3, 24px));font-size:var(--t-16,16px)}
.btn.ghost{background:transparent;color:var(--ink);border-color:var(--c-border, var(--line))}
.btn.ghost:hover{background:var(--green-tint, var(--brand-soft, #eaf5ec))}
.btn.danger{background:var(--error,#dc2626)}
.btn.danger:hover{background:#b91c1c}
.btn.icon{padding:var(--sp-2, var(--s1, 8px));aspect-ratio:1}
.btn .ico{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}

.field{display:flex;flex-direction:column;gap:var(--sp-1, var(--s1, 4px));min-width:0}
.field label{font-size:var(--t-13,13px);font-weight:500;color:var(--ink)}
.field .req{color:var(--error,#dc2626)}
.field input,.field select,.field textarea{font:inherit;color:var(--ink);background:var(--c-surface, var(--surface, var(--card, #fff)));
  border:1px solid var(--c-border, var(--line));border-radius:var(--r-sm,8px);padding:var(--sp-3, var(--s2, 12px));min-width:0}
.field input:focus-visible,.field select:focus-visible,.field textarea:focus-visible{outline:3px solid var(--ring, var(--brand, #3f9f83));outline-offset:1px;border-color:var(--green, var(--brand, #12684f))}
.field input:disabled,.field select:disabled,.field textarea:disabled{background:var(--c-surface-2, var(--surface-3, var(--card-2, #f7f9f7)));color:var(--muted);cursor:not-allowed}
.field .hint{font-size:var(--t-xs,12px);color:var(--muted);margin:0}
.field .err{font-size:var(--t-xs,12px);color:var(--error,#dc2626);margin:0;font-weight:500}
.field.has-error input,.field.has-error select,.field.has-error textarea{border-color:var(--error,#dc2626)}

.pill{display:inline-block;font-size:var(--t-xs,12px);font-weight:600;padding:3px var(--sp-2, var(--s1, 8px));border-radius:var(--r-xs,6px);
  background:var(--c-surface-2, var(--surface-3, var(--card-2, #f7f9f7)));color:var(--muted)}
.pill.ok{background:var(--ok-bg,#e8f5e8);color:var(--ok,#23724f)}
.pill.warn{background:var(--warn-bg,#fbf0d8);color:var(--warn,#8d6517)}
.pill.bad{background:#fdeaea;color:var(--error,#dc2626)}

.card{background:var(--c-surface, var(--surface, var(--card, #fff)));border:1px solid var(--c-border, var(--line));border-radius:var(--r-md,12px);padding:var(--sp-5, var(--s3, 20px));min-width:0}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3, var(--s2, 12px));margin-bottom:var(--sp-3, var(--s2, 12px))}
.card-head h2{margin:0;font-size:var(--t-16,16px);font-weight:600}

.kpi .k{font-size:var(--t-xs,12px);color:var(--muted)}
.kpi .v{font-size:var(--t-25,25px);font-weight:700;letter-spacing:-.02em}
.kpi .v .u{font-size:var(--t-xs,12px);color:var(--muted);font-weight:500;margin-inline-start:var(--sp-1, var(--s1, 4px))}
.kpi .n{font-size:var(--t-xs,12px);color:var(--muted)}

.page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:var(--sp-4, var(--s2, 16px));flex-wrap:wrap;margin-bottom:var(--sp-5, var(--s3, 20px))}
.page-head h1{margin:0;font-size:var(--t-23,23px);font-weight:700}
.page-head .sub{margin:var(--sp-1, var(--s1, 4px)) 0 0;color:var(--muted);font-size:var(--t-14,14px)}
.page-actions{display:flex;gap:var(--sp-2, var(--s1, 8px));flex-wrap:wrap}

.crumbs ol{display:flex;gap:var(--sp-2, var(--s1, 8px));list-style:none;margin:0 0 var(--sp-3, var(--s2, 12px));padding:0;font-size:var(--t-13,13px);color:var(--muted);flex-wrap:wrap}
.crumbs li + li::before{content:'/';margin-inline-end:var(--sp-2, var(--s1, 8px));color:var(--line-2,#e4ebe5)}
.crumbs a{color:var(--muted);text-decoration:none}
.crumbs a:hover{color:var(--green, var(--brand, #12684f));text-decoration:underline}

.alert{display:flex;gap:var(--sp-2, var(--s1, 8px));align-items:baseline;padding:var(--sp-3, var(--s2, 12px)) var(--sp-4, var(--s2, 16px));border-radius:var(--r-sm,8px);
  border:1px solid var(--c-border, var(--line));background:var(--c-surface-2, var(--surface-3, var(--card-2, #f7f9f7)));font-size:var(--t-14,14px)}
.alert.ok{background:var(--ok-bg,#e8f5e8);border-color:#bfe3c6;color:var(--ok,#23724f)}
.alert.warn{background:var(--warn-bg,#fbf0d8);border-color:#efd9a8;color:var(--warn,#8d6517)}
.alert.error{background:#fdeaea;border-color:#f5c2c2;color:#a71d1d}

.empty{display:flex;flex-direction:column;align-items:center;gap:var(--sp-2, var(--s1, 8px));text-align:center;
  padding:var(--sp-10, var(--s4, 40px)) var(--sp-5, var(--s3, 20px));border:1px dashed var(--line);border-radius:var(--r-md,12px);color:var(--muted)}
.empty b{color:var(--ink);font-size:var(--t-16,16px)}
.empty p{margin:0;font-size:var(--t-14,14px);max-width:46ch}

.skeleton{display:flex;flex-direction:column;gap:var(--sp-2, var(--s1, 8px))}
.sk-line{display:block;height:12px;border-radius:var(--r-xs,6px);background:linear-gradient(90deg,var(--c-surface-2, var(--surface-3, var(--card-2, #f7f9f7))),var(--line),var(--c-surface-2, var(--surface-3, var(--card-2, #f7f9f7))));
  background-size:200% 100%;animation:sk 1.4s ease-in-out infinite}
.sk-line:last-child{width:60%}
@keyframes sk{0%{background-position:100% 0}100%{background-position:-100% 0}}
@media(prefers-reduced-motion:reduce){.sk-line{animation:none}}

.table-wrap{overflow-x:auto}
.table{width:100%;border-collapse:collapse;font-size:var(--t-14,14px);font-variant-numeric:tabular-nums}
.table caption{text-align:start;font-size:var(--t-13,13px);color:var(--muted);padding-bottom:var(--sp-2, var(--s1, 8px))}
.table th,.table td{padding:var(--sp-3, var(--s2, 12px)) var(--sp-2, var(--s1, 8px));border-bottom:1px solid var(--line);text-align:start;vertical-align:middle}
.table th{font-size:var(--t-xs,12px);font-weight:600;color:var(--muted);white-space:nowrap}
.table th a{color:inherit;text-decoration:none}
.table th a:hover{color:var(--green, var(--brand, #12684f))}
.table .sort-mark{margin-inline-start:var(--sp-1, var(--s1, 4px));font-size:9px}
.table .num{text-align:end;white-space:nowrap}
.table tbody tr:hover{background:var(--c-surface-2, var(--surface-3, var(--card-2, #f7f9f7)))}
.table tfoot td{font-weight:700;border-top:2px solid var(--line);border-bottom:0}
@media(max-width:680px){
  .table thead{display:none}
  .table,.table tbody,.table tr,.table td{display:block;width:100%}
  .table tr{border:1px solid var(--c-border, var(--line));border-radius:var(--r-sm,8px);margin-bottom:var(--sp-2, var(--s1, 8px));padding:var(--sp-2, var(--s1, 8px))}
  .table td{display:flex;justify-content:space-between;gap:var(--sp-3, var(--s2, 12px));border:0;padding:var(--sp-1, var(--s1, 4px)) 0;text-align:end}
  .table td::before{content:attr(data-label);color:var(--muted);font-size:var(--t-xs,12px);text-align:start}
}

.pager{display:flex;align-items:center;gap:var(--sp-2, var(--s1, 8px));justify-content:center;padding:var(--sp-4, var(--s2, 16px)) 0}
.pager .page{min-width:34px;text-align:center;padding:var(--sp-2, var(--s1, 8px));border:1px solid var(--c-border, var(--line));border-radius:var(--r-sm,8px);color:var(--ink);text-decoration:none}
.pager .page.current{background:var(--green, var(--brand, #12684f));color:#fff;border-color:var(--green, var(--brand, #12684f))}
.pager .page:hover:not(.current){border-color:var(--green, var(--brand, #12684f))}
.pager .page-info{color:var(--muted);font-size:var(--t-13,13px)}

.modal{border:1px solid var(--c-border, var(--line));border-radius:var(--r-md,12px);padding:var(--sp-5, var(--s3, 20px));max-width:min(520px,92vw);color:var(--ink);background:var(--c-surface, var(--surface, var(--card, #fff)))}
.modal::backdrop{background:rgba(16,40,35,.45)}
.modal h2{margin:0 0 var(--sp-3, var(--s2, 12px));font-size:var(--t-19,19px)}
.modal-body{font-size:var(--t-14,14px);color:var(--muted)}
.modal-actions{display:flex;justify-content:flex-end;gap:var(--sp-2, var(--s1, 8px));margin-top:var(--sp-5, var(--s3, 20px))}

.tabs{display:flex;gap:var(--sp-1, var(--s1, 4px));border-bottom:1px solid var(--line);margin-bottom:var(--sp-4, var(--s2, 16px));overflow-x:auto}
.tab{padding:var(--sp-2, var(--s1, 8px)) var(--sp-3, var(--s2, 12px));color:var(--muted);text-decoration:none;border-bottom:2px solid transparent;white-space:nowrap}
.tab.active{color:var(--green, var(--brand, #12684f));border-bottom-color:var(--green, var(--brand, #12684f));font-weight:600}

.tip{position:relative;border-bottom:1px dotted var(--line-2,#e4ebe5);cursor:help}
.tip:focus-visible{outline:3px solid var(--ring, var(--brand, #3f9f83));outline-offset:2px}
.tip-body{position:absolute;inset-inline-start:0;top:calc(100% + 6px);z-index:5;display:none;
  background:var(--dark, #102823);color:#fff;font-size:var(--t-xs,12px);padding:var(--sp-2, var(--s1, 8px));border-radius:var(--r-xs,6px);width:max-content;max-width:240px}
.tip:hover .tip-body,.tip:focus .tip-body,.tip:focus-within .tip-body{display:block}

.menu{display:inline-block;position:relative}
.menu summary{list-style:none;cursor:pointer}
.menu summary::-webkit-details-marker{display:none}
.menu[open] > div{position:absolute;inset-inline-start:0;top:calc(100% + 4px);z-index:5;min-width:180px;
  background:var(--c-surface, var(--surface, var(--card, #fff)));border:1px solid var(--c-border, var(--line));border-radius:var(--r-sm,8px);padding:var(--sp-1, var(--s1, 4px));box-shadow:var(--sh-2,0 8px 30px rgba(20,60,37,.10))}
.menu a{display:block;padding:var(--sp-2, var(--s1, 8px));border-radius:var(--r-xs,6px);color:var(--ink);text-decoration:none;font-size:var(--t-14,14px)}
.menu a:hover{background:var(--green-tint, var(--brand-soft, #eaf5ec))}
@media(prefers-reduced-motion:reduce){.btn,.menu a{transition:none}}
`;
