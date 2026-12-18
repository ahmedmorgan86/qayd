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
