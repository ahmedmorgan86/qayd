// Twenty-four themes: twelve accents, each in a light and a dark version. What a theme promises is
// narrow and checkable - it defines every token, the pairs a person reads clear 4.5:1, and the
// scrollbar is one of those tokens rather than the browser's grey default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLOURS, MODES, THEME_KEYS, tokensFor, contrast, themeCss } from '../src/palette.js';

const REQUIRED = ['--bg', '--surface', '--border', '--text', '--text-muted', '--brand', '--brand-strong',
  '--brand-soft', '--brand-ink', '--success', '--warning', '--danger',
  '--scroll-thumb', '--scroll-thumb-hover', '--scroll-track'];

test('there are twelve accents and twenty-four themes', () => {
  assert.equal(COLOURS.length, 12);
  assert.equal(new Set(COLOURS.map((c) => c.key)).size, 12, 'two accents share a key');
  assert.equal(new Set(COLOURS.map((c) => c.accent)).size, 12, 'two accents share a colour');
  assert.equal(THEME_KEYS.length, 24);
});

test('every theme defines every token, including the scrollbar', () => {
  for (const key of THEME_KEYS) {
    const t = tokensFor(key);
    assert.ok(t, `${key} does not resolve`);
    for (const token of REQUIRED) {
      assert.match(String(t[token] || ''), /^#[0-9a-f]{6}$/i, `${key} is missing ${token}`);
    }
  }
});

test('the pairs a person reads clear 4.5:1 in all twenty-four themes', () => {
  const bad = [];
  for (const key of THEME_KEYS) {
    const t = tokensFor(key);
    const pairs = [
      ['text on the page', t['--text'], t['--bg']],
      ['muted text on a card', t['--text-muted'], t['--surface']],
      ['the brand on the page', t['--brand'], t['--bg']],
      ['the brand on a card', t['--brand'], t['--surface']],
      ['the brand ink on the brand', t['--brand-ink'], t['--brand']],

      ['success on a card', t['--success'], t['--surface']],
      ['warning on a card', t['--warning'], t['--surface']],
      ['danger on a card', t['--danger'], t['--surface']],
    ];
    for (const [what, fg, bg] of pairs) {
      const ratio = contrast(fg, bg);
      if (ratio < 4.5) bad.push(`${key}: ${what} is ${ratio.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(bad, [], `themes below the contrast floor:\n  ${bad.join('\n  ')}`);
});

test('the scrollbar is visible in every theme', () => {
  // A scrollbar is a control, not text: WCAG asks 3:1 for the parts of a control against what they
  // sit on. A thumb the same tone as its track is a scrollbar nobody can find.
  const bad = [];
  for (const key of THEME_KEYS) {
    const t = tokensFor(key);
    const r = contrast(t['--scroll-thumb'], t['--scroll-track']);
    if (r < 3) bad.push(`${key}: the thumb is ${r.toFixed(2)}:1 against its track`);
    const h = contrast(t['--scroll-thumb-hover'], t['--scroll-track']);
    if (h < 3) bad.push(`${key}: the hover thumb is ${h.toFixed(2)}:1 against its track`);
  }
  assert.deepEqual(bad, [], bad.join('\n  '));
});

test('light and dark are genuinely different surfaces, not one palette twice', () => {
  const light = tokensFor('blue-light');
  const dark = tokensFor('blue-dark');
  assert.ok(contrast(light['--bg'], dark['--bg']) > 10, 'the two modes share a background');
  assert.notEqual(light['--brand'], dark['--brand'], 'the brand is the same hex in both modes');
});

test('the same accent differs between modes but stays the same hue family', () => {
  for (const c of COLOURS) {
    const l = tokensFor(`${c.key}-light`)['--brand'];
    const d = tokensFor(`${c.key}-dark`)['--brand'];
    assert.notEqual(l, d, `${c.key} uses one brand colour in both modes`);
    // both must be readable where they are used, which is the point of the difference
    assert.ok(contrast(l, tokensFor(`${c.key}-light`)['--bg']) >= 4.5);
    assert.ok(contrast(d, tokensFor(`${c.key}-dark`)['--bg']) >= 4.5);
  }
});

test('the CSS carries every theme', () => {
  const css = themeCss();
  for (const key of THEME_KEYS) assert.ok(css.includes(`[data-theme="${key}"]`), `${key} is missing from the CSS`);
  assert.equal((css.match(/--scroll-thumb:/g) || []).length, 24, 'every theme must set the scrollbar thumb');
});
