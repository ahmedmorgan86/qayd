// The sidebar icon and its word had no space between them: the rule for a link inside a sentence
// matches a navigation anchor too (the anchors carry no class attribute) and, with the same
// specificity, won by coming later. It set display:inline-block, which blockifies a flex child and
// drops the 16px gap. Measured on the rendered page before the fix: 17 of 17 links at 1280px had a
// 0px gap; after it, 17 of 17 have 16px. This keeps the exclusion that fixed it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const shell = fs.readFileSync(new URL('../src/shell.js', import.meta.url), 'utf8');

test('the prose link rule does not reach the navigation bars', () => {
  const rule = /p a,li a,\.q-empty a,a:not\(\[class\]\)[^{]*\{[^}]*display:inline-block/.exec(shell);
  assert.ok(rule, 'the prose link rule is still there');
  assert.match(rule[0], /a:not\(\[class\]\):not\(\.q-nav a\):not\(\.q-bottom a\)/,
    'the anchors with no class are excluded when they are navigation links');
});

test('a navigation link is a flex row with a real gap', () => {
  const nav = /\.q-nav a\{[^}]*\}/.exec(shell);
  assert.ok(nav, 'the sidebar link rule exists');
  assert.match(nav[0], /display:flex/);
  assert.match(nav[0], /gap:16px/);
  const bottom = /\.q-bottom a\{[^}]*\}/.exec(shell);
  assert.ok(bottom, 'the bottom bar link rule exists');
  assert.match(bottom[0], /display:flex/);
  assert.match(bottom[0], /gap:8px/);
});

// A screen nobody can reach is not shipped. The application draws its navigation from the list in
// ui.js (the public shell has a second one), and five built pages - banks, currencies, stock counts,
// recurring entries and stock costing - were in the second list only, so they answered on their own
// address and appeared nowhere in the product.
import { layout } from '../src/ui.js';

test('every built screen the sidebar should carry has a link in the application navigation', () => {
  const html = layout({ lang: 'ar', active: '/', title: 'x', body: '' });
  for (const href of ['/banks', '/currencies', '/stocktake', '/recurring', '/fifo']) {
    assert.match(html, new RegExp(`href="${href}"`), `${href} has no link in the sidebar`);
  }
});

test('the link to a screen is marked current when that screen is open', () => {
  const html = layout({ lang: 'ar', active: '/currencies', title: 'x', body: '' });
  const link = html.match(/<a href="\/currencies"[^>]*>/);
  assert.ok(link, 'the currencies link is there');
  assert.match(link[0], /aria-current="page"/, 'and it is marked as the current page');
});

// Two shells draw the sidebar: the application layout in ui.js and the one in shell.js, which three
// screens still use. They each carried their own list of links, and that is how five built pages went
// missing - they were added to one list and not the other. Whatever the application navigation offers,
// the other shell has to offer too.
test('the two sidebars offer the same screens', async () => {
  const { GROUPS } = await import('../src/shell.js');
  const { navGroups } = await import('../src/ui.js');
  const inApp = navGroups('ar', {}).flatMap((g) => g.items.map(([href]) => href));
  const inShell = GROUPS('ar', false, false).flatMap((g) => g.items.map(([href]) => href));
  const missing = inApp.filter((href) => !inShell.includes(href));
  assert.deepEqual(missing, [], `the shell sidebar is missing: ${missing.join(', ')}`);
});
