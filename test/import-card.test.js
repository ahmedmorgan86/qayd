// The Import from Excel card is three download links and one button, and each of the three things
// the review found is a claim a test can hold: the links are a list (so a screen reader reads three
// links, not one run-on string), every link is a 44px tap target, and the preview control is the
// library's button rather than a class the component library never defined.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-impcard-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const page = await (await fetch(base + '/accounts')).text();

test('the download links are a list, so each one is its own link to a screen reader', () => {
  const block = page.match(/<ul class="q-import-links">[\s\S]*?<\/ul>/);
  assert.ok(block, 'the three download links are not a list');
  const items = [...block[0].matchAll(/<li>/g)];
  assert.equal(items.length, 3, `the list holds ${items.length} items, not three`);
});

test('every link in the card is a 44px tap target', () => {
  assert.match(page, /a\.q-import-link,a\.link-sm\{[^}]*min-height:44px/, 'the small-link rule lost its 44px floor');
});

test('the preview control is the component library button', () => {
  assert.match(page, /<button class="q-btn[^"]*" type="button" data-act="preview"/, 'the preview control is not a q-btn');
  assert.ok(!/class="btn" type="button" data-act="preview"/.test(page), 'the preview control is still on the old class');
});
