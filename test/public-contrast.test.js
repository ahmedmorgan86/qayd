// The public site's palette is measured, not eyeballed. Every text colour is resolved through
// its var() indirection, paired with the ground it actually renders on, and held to 4.5:1 for
// body copy and 3:1 for large text. The case that breaks in the wild is a section that keeps a
// dark ground while the page around it is light, so the dark band is checked by itself.
//
// Two rules learned the hard way: measure a settled page (a mid-animation frame reports a
// contrast no reader ever sees), and identify elements by selector rather than by position.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../src/public-ui.js', import.meta.url), 'utf8');

const hex = (v) => {
  const m = String(v).trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return '#' + h.toLowerCase();
};
const tokens = {};
for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) tokens[m[1]] = hex(m[2]);
// A token that points at another token instead of naming a colour - --paper is --bg - is followed
// one hop, but only when the token has no colour of its own. Without this the pair that says "body
// copy on the paper" would resolve to nothing and the test would fail on its own indirection
// rather than on a colour.
const alias = {};
for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:\s*var\((--[a-z0-9-]+)\)\s*;/g)) alias[m[1]] = m[2];
const resolve = (value) => {
  const v = String(value).trim();
  // A bare token name, a var() indirection, or a literal colour: all three resolve here, so a
  // pair can be written the way the stylesheet writes it.
  if (v.startsWith('--')) return tokens[v] || (alias[v] ? tokens[alias[v]] || null : null);
  const ref = v.match(/^var\((--[a-z0-9-]+)\)$/);
  if (ref) return tokens[ref[1]] || (alias[ref[1]] ? tokens[alias[ref[1]]] || null : null);
  return hex(v);
};
const lum = (c) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const l1 = lum(a); const l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

// The pairs that actually meet on the public pages, each with the selector it comes from.
const PAIRS = [
  ['body copy on the paper', '--ink', '--paper', 4.5],
  ['muted copy on the paper', '--muted', '--paper', 4.5],
  ['body copy on a card', '--ink', '--surface', 4.5],
  ['muted copy on a card', '--muted', '--surface', 4.5],
  ['the navigation links', '--nav-ink', '--paper', 4.5],
  ['the brand wordmark', '--ink', '--paper', 4.5],
  ['a link on the paper', '--green', '--paper', 4.5],
  ['a button label on the button', '#ffffff', '--green', 4.5],
  ['the dark band headline', '#ffffff', '--dark', 4.5],
  ['the dark band copy', '--dark-muted', '--dark', 4.5],
  ['the dark band overline', '--dark-overline', '--dark', 4.5],
  ['a step number at rest', '--dark-muted', '--dark', 3],
  ['a step number warmed', '--mint', '--dark', 3],
  ['the illustration caption', '--muted', '--surface-2', 4.5],
  ['the coming label', '--soon', '--soon-bg', 4.5],
  ['a success pill', '--ok', '--ok-bg', 4.5],
];

test('every text and ground pair on the public pages is above its floor', () => {
  const failures = [];
  for (const [what, fg, bg, floor] of PAIRS) {
    const f = resolve(fg); const b = resolve(bg);
    assert.ok(f && b, `both colours resolve: ${what} (${fg} on ${bg})`);
    const r = ratio(f, b);
    if (r < floor) failures.push(`${what}: ${fg} ${f} on ${bg} ${b} is ${r.toFixed(2)}:1, floor ${floor}`);
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('the measurement covers enough to mean something', () => {
  // A pass over three pairs is worth less than the list, so the list is stated.
  assert.ok(PAIRS.length >= 12, `only ${PAIRS.length} pairs measured`);
  const grounds = new Set(PAIRS.map((p) => p[2]));
  assert.ok(grounds.has('--dark') && grounds.has('--paper'), 'both grounds are measured, including the dark band on a light page');
});
