// The premium pass, checked instead of remembered. Same idea as the spacing test: every
// rule that can be a token is one, and every rule that can be a test is a test here.
//
// Covered: one type ramp, one weight scale, one line-height scale, one tracking scale,
// three shadow steps, one motion duration, a focus ring, a sticky table head, the row
// tint, tabular amounts, the skeleton and the empty state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ui = fs.readFileSync(path.join(root, 'src/ui.js'), 'utf8');
const pages = ['src/pages-core.js', 'src/pages-docs.js']
  .map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
const { emptyState, docList, layout, APP_CSS } = await import('../src/ui.js');

// Only the stylesheet: the page modules carry markup, and a `style` attribute there is
// already covered by the spacing test.
const css = ui.slice(ui.indexOf('export const CSS = `'), ui.indexOf('export function layout'));

function values(prop) {
  const re = new RegExp('(?<![\\w-])' + prop + '\\s*:\\s*([^;}]+)', 'g');
  return [...css.matchAll(re)].map((m) => m[1].trim());
}

const off = (prop, allowed) => values(prop).filter((v) => !allowed.test(v));

test('type sizes come from the ramp, never a raw px', () => {
  // Two ramps, one rule: the app's --fs-* scale and the public site's --t-* scale. The auth
  // pages moved onto the public design system, so their sizes come from that ramp now.
  const bad = off('font-size', /^(var\(--(fs-(2xs|xs|sm|base|md|lg|xl|2xl)|t-[0-9a-z]+|h1|h2|body|small|kpi)\)|inherit)$/);
  assert.deepEqual(bad, [], 'font-size must be var(--fs-*) or a role alias');
});

// Two weights only: 400 for reading, 700 for a heading. Anything between them is a third weight
// the type scale does not have.
test('two weights only, 400 and 700', () => {
  const weights = [...new Set([...css.matchAll(/font-weight:\s*([^;}\n]+)/g)].map((m) => m[1].trim()))];
  for (const w of weights) {
    // "100 900" is the variable font's own range in @font-face, not a weight a rule chooses.
    assert.ok(/^(var\(--[a-z0-9-]+\)|inherit|normal|bold|100 900)$/.test(w), `a raw weight: ${w}`);
  }
  // Every weight token in the sheet must resolve to one of the two weights.
  for (const m of css.matchAll(/(--[a-z0-9-]*w[a-z0-9-]*):(\d{3});/g)) {
    assert.ok(m[2] === '400' || m[2] === '700', `${m[1]} is ${m[2]}`);
  }
  assert.match(css, /--w-body:400; --w-label:400; --w-bold:700; --w-display:700;/,
    'the two weights are 400 and 700');
  for (const name of ['--w-body', '--w-label', '--w-bold', '--w-display']) {
    const value = css.match(new RegExp(name + ':(\\d+)'))[1];
    assert.ok(value === '400' || value === '700', `${name} is ${value}`);
  }
});

test('line-height and letter-spacing are on their scales', () => {
  assert.deepEqual(off('line-height', /^var\(--lh-[1-6]\)$/), []);
  // 1.4 and 1.65 are the two steps the Arabic face needs: a two-line heading, and one nowrap line
  // inside a box that clips, where 1.5 cut two pixels of ink off the company name.
  assert.match(css, /--lh-1:1\.2; --lh-2:1\.2; --lh-3:1\.5; --lh-4:1\.5;[\s\S]*--lh-5:1\.4; --lh-6:1\.86;/, 'line heights are 1.2, 1.5, 1.4 and 1.86');
  assert.deepEqual(off('letter-spacing', /^(var\(--ls-(num|title|label|0|wordmark)\)|inherit)$/), []);
});

test('depth is one shadow and a ring, nothing in between', () => {
  assert.deepEqual(off('box-shadow', /^(var\(--shadow\)|var\(--shadow,[^)]+\)|var\(--sh-[123]\)|var\(--sh-ring\)|var\(--sh-underline\)|var\(--card-shadow\)|var\(--kpi-shadow\)|none)$/), []);
  // One value, and the three old names resolve to it: a menu, a dialog and a tooltip are the same
  // distance from the page, so a second elevation is a promise the product does not keep.
  const one = css.match(/--shadow:([^;]+);/);
  assert.ok(one, '--shadow must be defined once in :root');
  const steps = css.match(/--sh-1:var\(--shadow\); --sh-2:var\(--shadow\); --sh-3:var\(--shadow\);/);
  assert.ok(steps, 'the three old shadow names must resolve to the one shadow');
});

// Motion, the six rules the owner set for every screen: ease-out rather than linear, a short
// stagger on a list, a press that scales to .96 and springs back, 200-300ms for short
// interactions, a popover that grows out of the control that opened it, and reduced motion
// honoured with the state still readable without movement.
test('motion follows the six rules and never falls back to linear', () => {
  const durations = [...css.matchAll(/--dur[a-z-]*:(\d+)ms/g)].map((m) => Number(m[1]));
  assert.ok(durations.length >= 2, 'a duration scale must exist');
  for (const d of durations) assert.ok(d >= 200 && d <= 300, `duration out of the 200-300ms band: ${d}ms`);

  const ease = css.match(/--ease:([^;]+);/);
  assert.ok(ease, '--ease must be defined');
  assert.ok(!/linear/.test(ease[1]), 'the default curve may not be linear');
  assert.match(css, /--ease-spring:cubic-bezier\([^)]*\.(4|5|6)/, 'a spring curve must exist for the press release');

  // No transition or animation may name a bare keyword curve; they all come from the tokens.
  for (const v of values('transition')) {
    assert.ok(!/\b(linear|ease-in|ease-out|ease-in-out)\b/.test(v.replace(/var\(--ease[^)]*\)/g, '')),
      `transition uses a raw curve: ${v}`);
  }
  for (const v of values('animation')) {
    const bare = v.replace(/var\(--[a-z-]+\)/g, '');
    assert.ok(!/\b(linear|ease|ease-in|ease-out)\b/.test(bare), `animation uses a raw curve: ${v}`);
  }

  // Press: .96, spring back, and the surface changes too so the press reads without motion.
  const active = [...css.matchAll(/:active\{[^}]*\}/g)].map((m) => m[0]).join('');
  assert.match(active, /transform:scale\(\.96\)/, 'a press must scale to .96');
  assert.match(css, /\.btn:active[^{]*\{[^}]*filter:brightness/, 'the press must also change the surface');

  // Stagger: list rows share one small interval.
  assert.match(css, /animation-delay:calc\(var\(--i,0\) \* 24ms\)/, 'list rows need a stagger');
  assert.match(css, /tbody tr\.rise/, 'the stagger must reach table rows');

  // A popover grows out of its control, in both directions.
  assert.match(css, /\.co-sw \.co-menu[^{]*\{[^}]*transform-origin:top right/);
  assert.match(css, /\[dir="ltr"\] \.co-sw \.co-menu[^{]*\{[^}]*transform-origin:top left/);

  // Reduced motion turns movement off for everything, and no state relies on motion alone.
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\s*\*,\*::before,\*::after\{[^}]*animation-duration:1ms!important/);
});

test('every interactive element carries the focus ring', () => {
  // A ring plus a soft halo: the ring carries the contrast on a dark surface, the halo the glow.
  assert.match(css, /:focus-visible\{outline:2px solid var\(--ring\);outline-offset:2px;box-shadow:var\(--sh-ring\)\}/,
    'the focus state is a 2px ring and a soft halo');
  assert.match(css, /input:focus,select:focus,textarea:focus\{outline:2px solid var\(--ring\)/);
  assert.ok(!/outline:\s*none/.test(css), 'a focus outline is removed somewhere');
  assert.ok(!/outline:\s*0/.test(css), 'a focus outline is removed somewhere');
});

test('both offered themes define the new tokens and a deep accent', () => {
  for (const theme of ['clean', 'glassy']) {
    const block = css.match(new RegExp('\\[data-theme="' + theme + '"\\]\\{[\\s\\S]*?\\n\\}'))[0];
    for (const token of ['--ring', '--ring-soft', '--row-hover', '--sk-base', '--sk-hi', '--card-shadow', '--kpi-shadow']) {
      assert.match(block, new RegExp(token + ':'), `${theme} is missing ${token}`);
    }
    assert.match(block, /--card-border:1px solid var\(--line\)/, `${theme}: cards need a hairline`);
    assert.match(block, /--card-shadow:var\(--sh-1\)/, `${theme}: cards sit on step 1`);
  }
  const clean = css.match(/\[data-theme="clean"\]\{[\s\S]*?\n\}/)[0];
  assert.match(clean, /--brand:#19634d/, 'the light accent uses Qayd green');
  assert.ok(!/#2563eb/.test(clean), 'the old bright blue is gone from the light theme');
});

const shellSource = fs.readFileSync(new URL('../src/shell.js', import.meta.url), 'utf8');

test('amounts are tabular, right-aligned and the header sticks', () => {
  assert.match(css, /td\.num,th\.num\{text-align:right;font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1/);
  assert.match(css, /tbody tr:hover td\{background:var\(--row-hover\)\}/);
  assert.match(css, /\.tscroll\{max-height:min\(70vh,620px\);overflow:auto/);
  assert.match(css, /\.tscroll thead th\{position:sticky;top:0;z-index:2\}/);
  assert.match(css, /\.doclist\.scroll \.dochead\{position:sticky;top:0/);
  // A sticky head is only sticky if the list actually scrolls. The document list scrolls with the
  // page now, so the header row sticks to the top of the page instead of to a box.
  assert.match(shellSource, /\.q-table thead th\{position:sticky;top:0/, 'the list header does not stick');
  // The dashboard's document table is a table on a wide screen and a card per document on a phone,
  // and it sits in the same scroll box.
  // The dashboard's document table is the library's table now: the same column names on every
  // cell, and the phone card rule that turns the row into a card without a second copy of the data.
  assert.match(pages, /C\.table\(\{[\s\S]*caption: L\(lang, 'آخر ستة مستندات/, 'the dashboard document table is not the library table');
  assert.match(shellSource, /\.q-table td::before\{content:attr\(data-label\)/, 'the dashboard document table has no phone card rule');
});

test('the KPI value and document totals are the bold ones', () => {
  assert.match(css, /\.kcard \.kc-v\{[^}]*font-weight:var\(--w-bold\)/);
  assert.match(css, /\.kpi \.v\{[^}]*font-weight:var\(--w-bold\)/);
  assert.match(css, /tfoot th,tfoot td\{font-weight:var\(--w-bold\)\}/);
  assert.match(css, /\.invtot\{[^}]*font-weight:var\(--w-bold\)/);
});

test('the page ships a skeleton and an empty state that offers one action', () => {
  const html = layout({ lang: 'ar', company: { id: 1, name_ar: 'شركة', name_en: 'Co', rin: '100' }, companies: [], active: '/', title: 'لوحة', body: '<div class="card">x</div>' });
  assert.match(html, /class="navsk"/, 'no skeleton in the page');
  // The app sheet is a file the page links, not a block inside it: markup and sheet are read
  // together, which is what the browser ends up with.
  assert.match(html + APP_CSS, /body\[data-loading\] \.navsk/, 'the skeleton is never shown');
  assert.match(html, /data-loading/, 'no navigation loading state');
  assert.match(html, /pageshow/, 'the loading state is not cleared on back');

  const empty = emptyState({ icon: '/invoices', title: 'لا توجد فواتير', body: 'أصدر أول فاتورة.', href: '/invoices/new', cta: 'فاتورة بيع' });
  assert.match(empty, /class="empty"/);
  assert.match(empty, /class="empty-t"/);
  assert.match(empty, /class="empty-b"/);
  assert.match(empty, /href="\/invoices\/new"/);

  const list = docList({ lang: 'ar', docs: [], empty: 'لا يوجد', emptyHref: '/invoices/new', emptyCta: 'جديد' });
  assert.match(list, /class="empty"/, 'an empty list must not be a bare line of text');
  assert.match(list, /href="\/invoices\/new"/);
  assert.ok((pages.match(/emptyState\(\{/g) || []).length >= 4, 'not every empty card got an empty state');
});

// A document is issued at a moment: a reader in Cairo sees Cairo time, on screen and on paper,
// and a stored UTC value is never printed as if it were local.
test('issue times are shown in Cairo time, not UTC', async () => {
  const { fmtDateTime } = await import('../src/i18n.js');
  assert.equal(fmtDateTime('2026-12-16T21:30:00Z', 'ar'), '16 ديسمبر 2026، 23:30');
  assert.equal(fmtDateTime('2026-12-16T23:30:00Z', 'en'), '17 Dec 2026, 01:30', 'the date must roll with the clock');
  assert.equal(fmtDateTime('2026-12-16 09:00:00', 'en'), '16 Dec 2026, 11:00', 'a naive value is UTC');
  assert.equal(fmtDateTime('2026-12-16', 'en'), '16/12/2026', 'a plain date is not shifted');
});

// A table is a list of rows, not a grid: one thin line between rows, no box around every cell.
// The header is quiet, the numbers are tabular and on one edge, and a status is a colour, a dot
// and one word.
test('tables are rows, not a grid, with a quiet header and a dotted status', () => {
  assert.match(css, /th,td\{padding:var\(--s1\) var\(--s1\);border-bottom:1px solid var\(--line\)/,
    'cells carry one bottom line, not a border on four sides');
  assert.ok(!/td\{[^}]*border:\s*1px solid/.test(css), 'a cell is boxed');
  assert.match(css, /th\{[^}]*color:var\(--muted\)[^}]*text-transform:uppercase/, 'the header is quiet');
  assert.match(css, /td\.num,th\.num\{text-align:right/, 'amounts sit on one edge');
  assert.match(css, /font-variant-numeric:tabular-nums/, 'and in one width');
  assert.match(css, /\.pill::before\{content:"";width:6px;height:6px;border-radius:50%;background:currentColor/,
    'a status pill carries a dot');
});
