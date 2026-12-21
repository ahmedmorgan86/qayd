// The demo banner says the figures on the screen are not the company's own. If it cannot be read, it is
// not there: this measures the contrast of the colour pair it uses, in every theme the app ships, from
// the theme tokens themselves rather than from one hand-picked mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CSS } from '../src/ui.js';

// WCAG 2.1 relative luminance and contrast ratio.
const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (hex) => {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

// Every theme block that defines the warn pair, in the order the stylesheet defines them.
const pairs = [...CSS.matchAll(/--warn:(#[0-9a-fA-F]{6});\s*--warn-soft:(#[0-9a-fA-F]{6})/g)]
  .map((m) => ({ ink: m[1], paper: m[2] }));

test('the demo banner uses the theme tokens, not a fixed colour', () => {
  const rule = CSS.match(/\.msg\.warn\{([^}]*)\}/);
  assert.ok(rule, 'there is no .msg.warn rule, so the banner falls through to the page colours');
  assert.match(rule[1], /color:var\(--warn\)/, 'the banner text is not the theme warn colour');
  assert.match(rule[1], /background:var\(--warn-soft\)/, 'the banner background is not the theme warn colour');
  assert.doesNotMatch(rule[1], /#[0-9a-fA-F]{3,6}/, 'the rule carries a fixed colour, which cannot flip with the theme');
});

test('the warn pair clears 4.5:1 in every theme', () => {
  assert.ok(pairs.length >= 4, `only ${pairs.length} themes define a warn pair; the stylesheet has more`);
  const failures = pairs
    .map((p) => ({ ...p, r: ratio(p.ink, p.paper) }))
    .filter((p) => p.r < 4.5)
    .map((p) => `${p.ink} on ${p.paper} = ${p.r.toFixed(2)}`);
  assert.deepEqual(failures, [], `these warn pairs are below 4.5:1: ${failures.join(', ')}`);
});
