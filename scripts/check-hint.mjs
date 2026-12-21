// The date fields: what an empty one shows, and whether it is a value or a hint.
import os from 'node:os';
import path from 'node:path';
process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-hint-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
for (const lang of ['ar', 'en']) {
  const r = await fetch(base + '/lang/' + lang + '?next=%2Finvoices', { redirect: 'manual' });
  const cookie = String(r.headers.get('set-cookie') || '').split(';')[0];
  const html = await (await fetch(base + '/invoices', { headers: { cookie } })).text();
  const from = html.match(/id="doc-from"[^>]*/)?.[0] || '';
  const to = html.match(/id="doc-to"[^>]*/)?.[0] || '';
  const val = (t) => (t.match(/value="([^"]*)"/) || [])[1];
  const ph = (t) => (t.match(/placeholder="([^"]*)"/) || [])[1];
  console.log(lang, 'from value=', JSON.stringify(val(from)), 'placeholder=', JSON.stringify(ph(from)), '| to placeholder=', JSON.stringify(ph(to)));
}
mod.server.close();
