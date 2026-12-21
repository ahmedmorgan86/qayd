// A date field that is empty must look empty. Its hint names the order of the parts; a real-looking
// date in there reads as a value the page filled in, and a future one reads as a default the reader
// never chose. Measured on the served HTML, in both languages, on every screen with a date field.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-hint-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const pages = ['/invoices', '/purchases', '/reports/aging', '/reports/cash-flow', '/reports/eta', '/reports/ledger'];

async function htmlFor(lang, route) {
  const r = await fetch(base + '/lang/' + lang + '?next=' + encodeURIComponent(route), { redirect: 'manual' });
  const cookie = String(r.headers.get('set-cookie') || '').split(';')[0];
  return (await fetch(base + route, { headers: { cookie } })).text();
}

test('no date field carries a date as its hint, in either language', async () => {
  for (const lang of ['ar', 'en']) {
    for (const route of pages) {
      const html = await htmlFor(lang, route);
      const placeholders = [...html.matchAll(/placeholder="([^"]*)"/g)].map((m) => m[1]);
      const dates = placeholders.filter((p) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(p));
      assert.deepEqual(dates, [], `${route} ${lang}: a date field hints at a date (${dates.join(', ')})`);
    }
  }
});

test('the date hint says the order of the parts, in the reader\'s language', async () => {
  const ar = await htmlFor('ar', '/invoices');
  const en = await htmlFor('en', '/invoices');
  assert.match(ar, /id="doc-from"[^>]*placeholder="يوم\/شهر\/سنة"/, 'the Arabic hint does not name the parts');
  assert.match(en, /id="doc-from"[^>]*placeholder="DD\/MM\/YYYY"/, 'the English hint does not name the parts');
  // The filter is empty until the reader sets it: no value, so nothing pretends to be chosen.
  const value = (ar.match(/id="doc-from"[^>]*value="([^"]*)"/) || [])[1];
  assert.equal(value, '', 'the From filter arrives with a date already in it');
});
