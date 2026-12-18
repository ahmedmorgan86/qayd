// A status colour has to be readable from a brand colour at a glance, or the colour is saying
// nothing. In round three three themes drew success with the brand colour itself (delta E 0)
// and four more were within delta E 18, so a "paid" chip and a brand highlight were the same
// green. Nobody could tell them apart, and no contrast test notices: both colours passed AA.
//
// This measures the distance in CIE Lab between each theme's brand and its four status colours.
// 20 is the floor here: below it two colours read as one shade at chip size. Success moved to a
// teal on the light themes and a cyan on the dark ones, which clears the floor and still passes
// AA on its own soft background.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ui = fs.readFileSync(path.join(root, 'src/ui.js'), 'utf8');
const components = fs.readFileSync(path.join(root, 'src/components.js'), 'utf8');

const THEMES = ['clean', 'dark', 'editorial', 'console', 'console-light', 'glassy', 'neutral'];

function block(name) {
  const at = ui.indexOf(`[data-theme="${name}"]{`);
  assert.ok(at > 0, `no token block for theme ${name}`);
  const end = ui.indexOf('\n}', at);
  const tokens = {};
  for (const m of ui.slice(at, end).matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens[m[1]] = m[2].trim();
  return tokens;
}

function rgb(value) {
  const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  assert.ok(hex, `not a hex colour: ${value}`);
  const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

const lin = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

function lab(value) {
  const [r, g, b] = rgb(value).map(lin);
  const X = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const Z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const [fx, fy, fz] = [f(X), f(Y), f(Z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const deltaE = (a, b) => {
  const [x, y] = [lab(a), lab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

test('no status colour is the brand colour, in any theme', () => {
  const problems = [];
  for (const name of THEMES) {
    const t = block(name);
    assert.ok(t.brand, `${name}: no --brand token`);
    for (const status of ['ok', 'warn', 'bad', 'info']) {
      // A missing token would make this loop measure nothing and still pass, which is the
      // failure mode that hid three themes drawing success in the brand colour.
      assert.ok(t[status], `${name}: no --${status} token`);
      const d = deltaE(t[status], t.brand);
      if (d < 20) problems.push(`${name}: --${status} ${t[status]} is ${d.toFixed(1)} from --brand ${t.brand} (floor 20)`);
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('the two status pairs inside a theme are also apart from each other', () => {
  const problems = [];
  for (const name of THEMES) {
    const t = block(name);
    const pairs = [['ok', 'bad'], ['ok', 'warn'], ['warn', 'info']];
    for (const [a, b] of pairs) {
      if (!t[a] || !t[b]) continue;
      const d = deltaE(t[a], t[b]);
      if (d < 20) problems.push(`${name}: --${a} and --${b} are ${d.toFixed(1)} apart (floor 20)`);
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('the component library carries the same separation', () => {
  // The report shell declares its own palette; a status chip drawn there must obey the same rule.
  for (const m of components.matchAll(/--c-brand:(#[0-9a-f]{6})[^}]*?--c-ok:(#[0-9a-f]{6})/gi)) {
    const d = deltaE(m[2], m[1]);
    assert.ok(d >= 20, `--c-ok ${m[2]} is ${d.toFixed(1)} from --c-brand ${m[1]}`);
  }
});
