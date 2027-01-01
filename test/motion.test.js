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

// Comments and keyframes are not hidden states: a from{opacity:0} only runs when a scoped rule
// names its animation. Strip the comments, then judge the rules that actually apply.
const strippedCss = PUBLIC_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
const hides = (chunk) => /opacity:0/.test(chunk) && !/@keyframes/.test(chunk) && !/^\s*(from|to)\s*\{/.test(chunk);

test('the hidden state is gated on the class the module adds, so the page is complete without it', () => {
  const hidden = PUBLIC_CSS.match(/\[data-reveal\]\{[^}]*opacity:0/g) || [];
  assert.ok(hidden.length, 'a hidden state exists');
  for (const rule of strippedCss.split('}')) {
    if (!hides(rule)) continue;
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

test('the opening is CSS only, in order, and never hides the page without the class', async () => {
  const { landingPage } = await import('../src/pages-landing.js');
  const html = landingPage({ lang: 'ar' });
  const order = [...html.matchAll(/data-intro style="--i:(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5, 6], 'eyebrow, headline, sentence, buttons, note, figures, preview');
  assert.match(PUBLIC_CSS, /html\.motion \.lp-hero \[data-intro\]\{opacity:0;animation:q-rise/, 'the animation is gated on the class the module adds');
  assert.match(PUBLIC_CSS, /@media \(prefers-reduced-motion:reduce\)\{[\s\S]*\.lp-hero \[data-intro\]\{opacity:1;animation:none/, 'and reduced motion turns it off completely');
  // The hero is not covered by an overlay and the page is not held: nothing in the markup or the
  // stylesheet makes the content wait, so this is an entrance and not an intro screen.
  assert.ok(!/position:fixed[\s\S]{0,120}lp-hero/.test(PUBLIC_CSS), 'no overlay over the hero');
  assert.ok(!/<body[^>]*style="[^"]*overflow/.test(html), 'the page is not locked while it plays');
});

test('the bento cards answer a hovering pointer and nothing else', () => {
  // A touch screen fires hover on tap and leaves the card stuck in it, so the whole effect sits
  // inside a hover-and-fine-pointer query. Reduced motion keeps the colour answer and loses the
  // movement.
  assert.match(PUBLIC_CSS, /@media \(hover:hover\) and \(pointer:fine\)\{[\s\S]*\.feature:hover\{[^}]*transform:translateY\(-3px\)/, 'the lift is inside the hover query');
  assert.match(PUBLIC_CSS, /\.feature:hover \.feature-icon\{background:var\(--green-tint\)/, 'the icon tile warms');
  assert.match(PUBLIC_CSS, /prefers-reduced-motion:reduce\)\{[\s\S]*\.feature:hover\{transform:none\}/, 'and reduced motion drops the movement');
  const plain = PUBLIC_CSS.split('@media (hover:hover)')[0];
  assert.ok(!/\.feature:hover/.test(plain), 'no hover rule outside the query');
});

test('the story is told by the scroll, not by a script, and reads the same without it', () => {
  // The step rules draw themselves with a CSS view timeline: the reader's scrolling is the only
  // clock, nothing is pinned, and the page is complete when the browser has no scroll timeline
  // or the reader asked for less motion.
  assert.match(PUBLIC_CSS, /@supports \(animation-timeline: view\(\)\)\{/, 'guarded by a supports query');
  assert.match(PUBLIC_CSS, /animation-timeline:view\(\);animation-range:entry 10% cover 45%/, 'the range is the step coming up the screen');
  assert.match(PUBLIC_CSS, /@media \(prefers-reduced-motion: no-preference\)\{/, 'and only when motion is welcome');
  assert.ok(!/scroll-snap-type|position:sticky[\s\S]{0,40}\.step/.test(PUBLIC_CSS), 'nothing is pinned or snapped');
  assert.match(PUBLIC_CSS, /html\.motion \.features\[data-reveal\]\.in \.feature\{[^}]*transition-delay:calc\(var\(--k,0\) \* 50ms\)/, 'the cards arrive one after another');
});

test('nothing on the public site is timed longer than a third of a second', () => {
  // The brief's numbers: 140-200ms for something answering a hand, 300ms at the very most for a
  // block arriving. A template animation runs at 0.6-0.8s and that is exactly what makes a page
  // feel assembled, so the ceiling is measured here rather than remembered.
  const css = PUBLIC_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const decls = [...css.matchAll(/(?:transition|animation)(?:-duration)?\s*:\s*([^;}]+)/g)].map((m) => m[1]);
  assert.ok(decls.length > 3, 'the stylesheet does time things');
  // A duration is either written in a declaration or named by a token the declarations use, and
  // the token is the one that matters: it is the number a change edits. Both are measured.
  const literal = decls.flatMap((d) => [...d.matchAll(/(\d*\.?\d+)(ms|s)\b/g)]
    .map((m) => ({ raw: m[0], ms: m[2] === 'ms' ? Number(m[1]) : Number(m[1]) * 1000 })));
  const tokens = [...css.matchAll(/--dur(?:-in)?\s*:\s*(\d+)ms/g)]
    .map((m) => ({ raw: m[0], ms: Number(m[1]) }));
  const times = [...literal, ...tokens];
  assert.ok(times.length, 'durations are stated in time, not in words');
  for (const t of times) assert.ok(t.ms <= 300, `${t.raw} is longer than 300ms`);
  // The two durations are tokens, so a change is one edit rather than a hunt.
  assert.match(css, /--dur:200ms; --dur-in:280ms;/, 'one interaction duration and one entrance duration');
});

test('one curve does the timing, and nothing animates a shadow, a filter or a blur', () => {
  const css = PUBLIC_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const transitions = [...css.matchAll(/transition\s*:\s*([^;}]+)/g)].map((m) => m[1]).filter((d) => !/^none/.test(d.trim()));
  assert.ok(transitions.length > 3);
  for (const d of transitions) assert.match(d, /var\(--ease\)/, `one easing curve: ${d.slice(0, 50)}`);
  const timed = [...css.matchAll(/(?:transition|animation)(?:-duration)?\s*:\s*([^;}]+)/g)].map((m) => m[1]);
  for (const d of timed) assert.ok(!/box-shadow|backdrop-filter|filter|blur/.test(d), `nothing expensive is animated: ${d.slice(0, 50)}`);
  // And the same rule in the application stylesheet: the shared hover transition list.
  const app = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  const shared = app.match(/tbody tr,\.kcard,\.theme-dot\{transition:([^}]+)\}/);
  assert.ok(shared, 'the shared transition list is still there');
  assert.ok(!/box-shadow/.test(shared[1]), 'a shadow is not faded in the app either');
});

test('one effect per screen: the hero arrives, and the illustration inside it stays still', () => {
  assert.ok(!/q-grow|animation-delay:\.55s/.test(PUBLIC_CSS), 'the graph does not animate as well as the hero');
  const html = landingPage({ lang: 'ar' });
  const animated = (html.match(/data-intro/g) || []).length;
  assert.ok(animated >= 7, 'the hero entrance is the one effect');
});
