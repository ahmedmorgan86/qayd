// Motion is a public-site flourish with three hard rules from the brief: the page is complete
// without it, a reader who asked for less motion gets none of it, and the script stays small.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PUBLIC_CSS } from '../src/public-ui.js';
import { landingPage } from '../src/pages-landing.js';

const js = fs.readFileSync(new URL('../public/static/motion.js', import.meta.url), 'utf8');

test('the motion module stays inside the budget', () => {
  assert.ok(Buffer.byteLength(js) < 4096, `motion.js is ${Buffer.byteLength(js)} bytes, the budget is 4096`);
});

test('motion is skipped entirely when the reader asked for less of it', () => {
  assert.match(js, /prefers-reduced-motion: reduce/, 'the module asks before it does anything');
  assert.match(js, /if \(quiet \|\| !\('IntersectionObserver' in window\)\) return;/, 'and returns before touching the page');
  assert.match(PUBLIC_CSS, /@media \(prefers-reduced-motion:reduce\)\{[\s\S]*data-reveal/, 'the stylesheet also shows everything, in case the class is set some other way');
});

test('the hidden state is gated on the class the module adds, so the page is complete without it', () => {
  const hidden = PUBLIC_CSS.match(/\[data-reveal\]\{[^}]*opacity:0/g) || [];
  assert.ok(hidden.length, 'a hidden state exists');
  for (const rule of PUBLIC_CSS.split('}')) {
    if (!/opacity:0/.test(rule)) continue;
    assert.match(rule, /html\.motion /, `every rule that hides a revealed block must be scoped to html.motion: ${rule.slice(0, 60)}`);
  }
});

test('the landing loads the module and carries no inline motion script', () => {
  const html = landingPage({ lang: 'ar', path: '/landing' });
  assert.match(html, /<script src="\/static\/motion\.js" defer><\/script>/);
  assert.ok(!/requestAnimationFrame/.test(html), 'the counting moved into the module, it is not repeated inline');
  assert.match(html, /data-reveal/, 'something on the page is marked to reveal');
});

test('what is above the fold is shown without waiting for a scroll', () => {
  assert.match(js, /el\.getBoundingClientRect\(\)\.top < window\.innerHeight\) reveal\(el\)/, 'anything at or above the fold is revealed at once');
});

test('a jump over the middle of the page cannot leave content hidden', () => {
  assert.match(js, /window\.addEventListener\('scroll', onScroll, \{ passive: true \}\)/, 'scrolling sweeps what was skipped');
  assert.match(js, /pending\.slice\(\)\.forEach/, 'and the sweep only looks at what is still waiting');
  assert.match(js, /if \(!pending\.length\) window\.removeEventListener/, 'the listener leaves once there is nothing left to reveal');
});
