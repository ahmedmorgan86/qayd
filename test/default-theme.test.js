// A visitor with no cookie must get the light theme. The fallback was console (night), while the
// comment above it said light and every design review was done on the light palette: the same page
// read as two different designs depending on whether the browser already had a theme cookie.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-theme-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SEED = '1';

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;

after(async () => {
  await new Promise((r) => mod.server.close(r));
  try { await mod.db.close(); } catch { /* already closed */ }
  try { fs.rmSync(dbFile, { force: true }); } catch { /* ignore */ }
});

test('a first visit with no cookie is the light theme, and a cookie can still choose night', async () => {
  const plain = await fetch(`${base}/`);
  assert.equal(plain.status, 200);
  assert.match(await plain.text(), /<html[^>]*data-theme="console-light"/, 'no cookie means the light theme');

  const night = await fetch(`${base}/`, { headers: { cookie: 'qayd_theme=console' } });
  assert.match(await night.text(), /<html[^>]*data-theme="console"/, 'the stored choice still wins');
});
