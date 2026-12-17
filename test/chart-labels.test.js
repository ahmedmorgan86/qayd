// The month axis drops labels when it runs out of room. The rule itself lives in CSS, as a
// container query on the width of the plot, so this test holds the arithmetic the CSS
// depends on: each threshold must be the width at which the longest month name in that
// language still has air beside it. Change the font size, the label set or a threshold
// without redoing the measurement and this fails.
//
// The widths are real: they were measured in the browser on the live dashboard, in Cairo at
// the size the axis is drawn, after the defect where أغسطس and سبتمبر were drawn as one word.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
const pages = readFileSync(new URL('../src/pages-core.js', import.meta.url), 'utf8');

const GAP = 8; // px of air required beside a label before another may sit next to it
const WIDEST = { ar: 52, en: 24 }; // أغسطس, Mar
const need = (n, lang) => n * (WIDEST[lang] + GAP);

// Every width the product actually draws the chart at, measured on the live site: a phone,
// a tablet split view, a 1024 desktop and the 1280 console layout.
const PLOT = [266, 484, 522, 532, 700];

const shown = (width, lang) => {
  if (width >= need(12, lang)) return 12;
  if (width >= need(6, lang)) return 6;
  return 4;
};

test('the axis measures its own width, not the width of the screen', () => {
  assert.match(ui, /\.chart-plot\{[^}]*container-type:inline-size/,
    'the container query needs a container to measure');
  assert.match(pages, /class="chart-x" data-lang="/,
    'the axis must say which language it is drawing, because the Arabic months are twice as wide');
});

test('each threshold is the width at which the longest month still has air beside it', () => {
  const ranges = [...ui.matchAll(/@container \(min-width: (\d+)px\) and \(max-width: (\d+)px\)\{\s*\.chart-x\[data-lang="(\w+)"\]/g)]
    .map((m) => ({ min: Number(m[1]), max: Number(m[2]), lang: m[3] }));
  const byLang = Object.fromEntries(ranges.map((r) => [r.lang, r]));
  assert.deepEqual(Object.keys(byLang).sort(), ['ar', 'en'], 'one range per language');
  for (const lang of ['ar', 'en']) {
    const r = byLang[lang];
    assert.equal(r.min, need(6, lang), `${lang}: the six-label range starts where six labels fit`);
    assert.equal(r.max + 1, need(12, lang), `${lang}: twelve labels are only shown once twelve fit`);
  }
});

test('no two labels touch at any width the chart is drawn at', () => {
  for (const lang of ['ar', 'en']) {
    for (const w of PLOT) {
      const n = shown(w, lang);
      const spacing = w / n;
      assert.ok(spacing >= WIDEST[lang] + GAP,
        `${lang} at ${w}px: ${n} labels leave ${spacing.toFixed(1)}px each, a ${WIDEST[lang]}px word needs ${WIDEST[lang] + GAP}`);
      assert.ok(n >= 3, `${lang} at ${w}px: ${n} labels is too few to read a year`);
    }
  }
});

test('the newest month is always labelled, and no label is ever truncated', () => {
  // Labels thin out from the current month backwards, so the highlighted bar is never bare.
  assert.match(ui, /nth-last-child\(even\)/);
  assert.match(ui, /nth-last-child\(3n\+2\)/);
  // A month is dropped whole or shown whole. Cutting the word leaves it saying something
  // it is not, which is why the row never clips and never ellipsises.
  const span = ui.match(/\.chart-x span\{[^}]*\}/);
  assert.ok(span, 'the axis label rule exists');
  assert.match(span[0], /white-space:nowrap/);
  assert.ok(!/text-overflow/.test(span[0]) && !/overflow:hidden/.test(span[0]), 'the axis never truncates a label');
});
