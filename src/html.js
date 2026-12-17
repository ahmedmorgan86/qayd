// Two functions every screen needs and nothing else depends on: escaping text for markup, and
// writing money. They live here so the shell, the component library and the pages can import
// them without dragging the application stylesheet along, and so src/ui.js and
// src/components.js stop importing each other.
//
// ui.js re-exports both, which is why the screens that have not been rebuilt keep working with
// no edit: their `import { esc, money } from './ui.js'` still resolves to these functions.

export function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function money(cents) {
  return `<span class="mono">${fmtMoney(cents)}</span>`;
}

import { fmtMoney } from './money.js';
