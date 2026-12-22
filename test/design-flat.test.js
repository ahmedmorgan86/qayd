// The brief is flat: no gradients, no glow, no glass. A soft radial behind a hero is a gradient,
// and a glow written with a literal colour is worse than that: it does not follow the theme, so the
// same rule is a faint tint in the light theme and a bright blob in the dark one. The public page
// shipped exactly that (a hardcoded #dff0e3 radial behind the hero) and nobody saw it in the dark.
//
// Two exceptions, both functional rather than decorative:
//   - the skeleton shimmer, which is a loading state and reads its colours from tokens;
//   - the theme preview dots, which have to draw two colours to show what a theme looks like.
// Anything else fails here with its file and line, so the next one cannot slip in quietly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const files = readdirSync(path.join(root, 'src'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => 'src/' + f);

const ALLOWED = [
  { selector: '.q-sk-line', why: 'the skeleton shimmer, a loading state' },
  { selector: '.sk::after', why: 'the skeleton shimmer, a loading state' },
  { selector: '.theme-dot', why: 'a theme preview that has to draw two colours' },
];

// The printable sheets (a document, a partner statement, the year's VAT return) are their own
// self-contained paper: they carry a print palette of literal white and grey because they are not
// the app and they are meant to survive being saved as a PDF. Their shadow is part of that palette.
const PRINT_SHEETS = ['src/pages-docs.js', 'src/pages-partners.js', 'src/pages-vat-year.js'];

const literalColour = /#[0-9a-fA-F]{3,8}\b|\brgba?\(/;

test('no gradient or glow in the product stylesheet, except the loading shimmer and the theme previews', () => {
  const bad = [];
  for (const rel of files) {
    const text = readFileSync(path.join(root, rel), 'utf8');
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!/radial-gradient\(|linear-gradient\(|conic-gradient\(/.test(line)) continue;
      // The selector may be on this line or on one of the two before it, since a rule can wrap.
      const context = lines.slice(Math.max(0, i - 2), i + 1).join(' ');
      if (ALLOWED.some((a) => context.includes(a.selector))) continue;
      bad.push(`${rel}:${i + 1} ${line.trim().slice(0, 90)}`);
    }
  }
  assert.deepEqual(bad, [], `a gradient or a glow is in the stylesheet:\n  ${bad.join('\n  ')}`);
});

test('no shadow carries a colour written by hand, because it cannot follow the theme', () => {
  const bad = [];
  for (const rel of files) {
    const text = readFileSync(path.join(root, rel), 'utf8');
    if (PRINT_SHEETS.includes(rel)) continue;
    text.split('\n').forEach((line, i) => {
      const m = line.match(/box-shadow\s*:\s*([^;}]*)/);
      if (!m) return;
      const value = m[1];
      if (value.trim() === 'none' || value.includes('var(')) return;
      if (!literalColour.test(value)) return;
      bad.push(`${rel}:${i + 1} ${line.trim().slice(0, 90)}`);
    });
  }
  assert.deepEqual(bad, [], `a shadow is written with a literal colour:\n  ${bad.join('\n  ')}`);
});
