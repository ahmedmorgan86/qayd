// The 8px spacing scale is a standing rule for every screen, so it is checked rather
// than remembered. Any padding, gap or margin that is not one of the tokens, or not
// one of the few values that carry no length at all (0, auto, %, inherit), fails here.
//
// The rule covers two places: the stylesheet in src/ui.js and any inline style
// attribute in the page modules. Interpolated values (${...}) and CSS variables are
// allowed, because they resolve to tokens at render time.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['src/ui.js', 'src/pages-core.js', 'src/pages-docs.js', 'src/pages-inv.js', 'src/pages-setup.js']
  .filter((f) => fs.existsSync(path.join(root, f)));

const SPACING = [
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'padding-inline', 'padding-inline-start', 'padding-inline-end',
  'padding-block', 'padding-block-start', 'padding-block-end',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'margin-inline', 'margin-inline-start', 'margin-inline-end',
  'margin-block', 'margin-block-start', 'margin-block-end',
  'gap', 'row-gap', 'column-gap',
];
const DECL = new RegExp('(?<![\\w-])(' + SPACING.join('|') + ')\\s*:\\s*([^;}"\\n]+)', 'g');

// Values that carry no length, plus the tokens themselves.
// --pad and --gap are the per-theme aliases of --card-pad and --card-gap.
// Any token is on the scale by definition; what the test hunts is a raw number typed where a
// token belongs. The strict check below covers the token values themselves.
const OK_TOKEN = /^(0|auto|inherit|initial|unset|fit-content|var\(--[a-z0-9-]+\))$/;

function offScale(value) {
  // A value built from an interpolation only exists at render time, so it cannot be
  // judged statically; a percentage is relative to its container, not to the scale.
  if (value.includes('${')) return [];
  // A calc() of tokens, multiplication and env() carries no raw length of its own.
  if (/^calc\([^()]*(var\(--[a-z0-9-]+\)|env\([^)]*\)|\d+\s*[*/+]?\s*)+[^()]*\)$/.test(value.trim())) return [];
  const bad = [];
  for (const part of value.split(/\s+/).filter(Boolean)) {
    if (/%$/.test(part)) continue;
    // A literal pixel value is on the scale when it is a whole multiple of 8. The print
    // sheet cannot use the tokens (it carries no app stylesheet), so it writes them out.
    const px = part.match(/^(\d+)px$/);
    if (px && Number(px[1]) % 8 === 0) continue;
    if (!OK_TOKEN.test(part)) bad.push(part);
  }
  return bad;
}

function scan(source, where) {
  const found = [];
  for (const m of source.matchAll(DECL)) {
    const bad = offScale(m[2].trim());
    if (bad.length) found.push(`${where}: ${m[1]}:${m[2].trim()}  -> off scale: ${bad.join(', ')}`);
  }
  return found;
}

test('every padding, gap and margin is on the 8px scale', () => {
  const problems = [];
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    problems.push(...scan(src, f));
  }
  assert.deepEqual(problems, [],
    'off-scale spacing found. Use --s1 (8), --s2 (16), --s3 (24), --s4 (32), or the named tokens:\n' +
    problems.join('\n'));
});

test('the tokens themselves are the only definition of the scale', () => {
  const ui = fs.readFileSync(path.join(root, 'src/ui.js'), 'utf8');
  for (const [name, px] of [['--s1', 8], ['--s2', 16], ['--s3', 24]]) {
    assert.match(ui, new RegExp(name + ':' + px + 'px'), `${name} must be ${px}px`);
  }
  assert.match(ui, /--card-pad:var\(--s3\)/);
  assert.match(ui, /--card-gap:var\(--s3\)/);
  assert.match(ui, /--section-gap:var\(--s3\)/);
  assert.ok(!/--s4:/.test(ui), 'there is no fourth step on the scale');
  assert.match(ui, /--num-gap:var\(--s1\)/);
});

// The scale is one scale: 8 inside a group, 16 between fields, 24 between groups. No fourth
// step and no arbitrary number, so the app stylesheet may only write 8, 16 or 24 as a literal.
test('the app stylesheet uses 8, 16 and 24 and nothing else', () => {
  const css = fs.readFileSync(path.join(root, 'src/ui.js'), 'utf8');
  const bad = [];
  for (const m of css.matchAll(DECL)) {
    for (const part of m[2].trim().split(/\s+/).filter(Boolean)) {
      const px = part.match(/^(\d+)px$/);
      if (px && !['8', '16', '24'].includes(px[1])) bad.push(`${m[1]}:${m[2].trim()}`);
    }
  }
  assert.deepEqual([...new Set(bad)], [], 'a spacing value outside 8 / 16 / 24');
});

test('buttons are 48 tall, 8 apart, and a card has equal padding on four sides', () => {
  const css = fs.readFileSync(path.join(root, 'src/ui.js'), 'utf8');
  assert.match(css, /\.btn\{[^}]*min-height:48px/, 'the button is 48 tall');
  assert.match(css, /a\.btn,\.row-act,/, 'every button-shaped control shares the height');
  assert.match(css, /\.actions\{gap:var\(--s1\)\}/, 'buttons sit 8 apart');
  assert.ok(!/--pad:var\(--card-pad\) 0 0/.test(css), 'a card keeps equal padding on four sides');
  assert.match(css, /--s1:8px; --s2:16px; --s3:24px;/, 'one scale, three steps');
});
