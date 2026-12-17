// The module graph is part of the design. src/ui.js is the old application stylesheet and the
// screens it still serves; the shell and the component library must be able to work without it,
// or the redesign ends up with two designs that both have to be kept alive.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { esc, money } from '../src/html.js';

const read = (f) => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

test('escaping and money live on their own, and behave as they did', () => {
  assert.equal(esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  assert.equal(esc(null), '');
  assert.equal(money(25000), '<span class="mono">250.00</span>');
  assert.equal(money(-1234), '<span class="mono">-12.34</span>');
});

test('ui.js re-exports them, so the screens that have not been rebuilt need no edit', () => {
  const ui = read('ui.js');
  assert.match(ui, /import \{ esc, money \} from '\.\/html\.js';/, 'ui.js imports them');
  assert.match(ui, /export \{ esc, money \};/, 'and re-exports them');
  assert.ok(!/^export function esc\(/m.test(ui), 'it no longer defines its own');
  assert.ok(!/^export function money\(/m.test(ui), 'either of them');
});

test('the component library no longer imports from ui.js', () => {
  const c = read('components.js');
  assert.match(c, /import \{ esc \} from '\.\/html\.js';/);
  assert.ok(!/from '\.\/ui\.js'/.test(c), 'the import cycle between ui.js and components.js is gone');
});
