// Contrast is measured, not judged by eye. Every pair below is text a person actually reads
// against the surface it is drawn on: the body text, the muted labels, the sidebar words, the
// active row, a link, a button label, and the four status colours on their own soft
// backgrounds. WCAG AA asks 4.5:1 for body text and 3:1 for large text; the pairs here are
// all body-sized, so the bar is 4.5:1 everywhere.
//
// This covers the two modes of direction C and, because they share the same components, every
// other theme too: a palette that fails here fails the build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ui = fs.readFileSync(path.join(root, 'src/ui.js'), 'utf8');

function block(name) {
  const at = ui.indexOf(`[data-theme="${name}"]{`);
  assert.ok(at > 0, `no token block for theme ${name}`);
  const end = ui.indexOf('\n}', at);
  const body = ui.slice(at, end);
  const tokens = {};
  for (const m of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens[m[1]] = m[2].trim();
  return tokens;
}

function rgb(value) {
  const v = value.trim();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  const fn = v.match(/^rgba?\(([^)]+)\)$/i);
  if (fn) {
    const parts = fn[1].split(',').map((p) => parseFloat(p));
    return parts.slice(0, 3);
  }
  throw new Error(`cannot read colour ${value}`);
}

const channel = (c) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

function ratio(fg, bg) {
  const a = luminance(rgb(fg));
  const b = luminance(rgb(bg));
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

// The pairs every theme has to answer for: [foreground token, background token, where it is used].
const PAIRS = [
  ['ink', 'bg', 'page text'],
  ['ink', 'card', 'text inside a card'],
  ['muted', 'bg', 'muted label on the page'],
  ['muted', 'card', 'muted label in a card'],
  ['muted', 'surface-2', 'muted label in a table head'],
  ['brand', 'bg', 'a link on the page'],
  ['brand', 'card', 'a link in a card'],
  ['brand-ink', 'brand', 'the label on a filled button'],
  ['side-ink', 'side-bg', 'sidebar words'],
  ['side-strong', 'side-bg', 'the company name in the sidebar'],
  ['side-active-ink', 'side-active-bg', 'the active sidebar row'],
  ['ok', 'ok-soft', 'a success chip'],
  ['warn', 'warn-soft', 'a warning chip'],
  ['bad', 'bad-soft', 'an error chip'],
  ['info', 'info-soft', 'an info chip'],
];

// words and ledger are layouts on the clean palette, so they have no tokens of their own;
// every theme that does define a palette is checked here.
const THEMES = ['clean', 'glassy', 'neutral', 'dark', 'editorial', 'console', 'console-light'];

for (const theme of THEMES) {
  test(`every text pair is readable in theme ${theme}`, () => {
    const t = block(theme);
    const problems = [];
    for (const [fg, bg, where] of PAIRS) {
      if (!t[fg] || !t[bg]) { problems.push(`${where}: missing token ${!t[fg] ? fg : bg}`); continue; }
      // A transparent card shows the page behind it, so that is the surface to measure.
      const surface = t[bg] === 'transparent' ? t.bg : t[bg];
      const r = ratio(t[fg], surface);
      if (r < 4.5) problems.push(`${where}: ${fg} on ${bg} is ${r.toFixed(2)}:1, under 4.5:1`);
    }
    assert.deepEqual(problems, [], `contrast below AA in ${theme}:\n${problems.join('\n')}`);
  });
}
