// Mobile layout: a table on a phone is one card per row with the column name beside each
// value, and the screen's primary action is reachable at the top rather than below the fold.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-mobile-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const mod = await import('../src/server.js');
const db = mod.db;
const port = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const url = (p) => `http://127.0.0.1:${port}${p}`;

test('the items table becomes labelled cards on a phone, not a squeezed table', async () => {
  const html = await (await fetch(url('/items'))).text();
  assert.match(html, /<table class="stack">/, 'the table carries the stack class');
  assert.match(html, /data-label="الرصيد"/, 'each cell carries its column name for the stacked view');
  assert.match(html, /data-label="سعر البيع"/, 'including the money columns');
});

test('the primary action sits above the list on a phone', async () => {
  const html = await (await fetch(url('/items'))).text();
  const action = html.indexOf('class="btn mobile-action"');
  const list = html.indexOf('<table class="stack">');
  assert.ok(action > -1, 'there is a mobile action button');
  assert.ok(action < list, 'and it comes before the list, so it is not below the fold');
});

test('the breakpoint rule exists at 717px, and the action is hidden on wider screens', () => {
  const css = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width:717px\)/, 'the mobile breakpoint is 717px');
  assert.match(css, /@media \(min-width:718px\)\{ a\.mobile-action\{display:none\} \}/, 'and the phone-only action is hidden from tablet up');
  assert.match(css, /\.stack td::before\{content:attr\(data-label\)/, 'the stacked cell prints its column name');
});

// Nothing on a screen may depend on an emoji font: the product ships its own Arabic and Latin
// faces and no CDN, so an emoji renders as an empty box for the reader. Guard every source file.
test('no source string carries an emoji glyph', () => {
  const pattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const offenders = walk(path.join(process.cwd(), 'src'))
    .filter((f) => pattern.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(process.cwd(), f));
  assert.deepEqual(offenders, [], 'emoji glyphs render as empty boxes; use an inline SVG instead');
});
