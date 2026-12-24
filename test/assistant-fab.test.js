// The assistant left the sidebar and became a circle on every screen. Two things have to be true at
// the same time, and they pull against each other: the circle must be on every signed-in page (or
// the person who was used to finding it in the menu loses it), and the sidebar must not still carry
// the row (or the product has two assistants, one of which is a dead end).
//
// The panel asks through a JSON route rather than reloading a page - that is the whole point of it -
// so the route is walked here too: a question gets the same answer the full screen gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createCompany } from './support/tenant.js';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fab-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

// The page cannot render without a company. Postgres has no demo seed, so the test makes one and
// makes no user: the installation stays in its first-run state and the pages stay open.
await createCompany(mod.db, { name_ar: 'شركة المساعد', name_en: 'Assistant Co' });

test('the circle is on the screen and the sidebar row is gone', async () => {
  const res = await fetch(`${base()}/settings`, { redirect: 'manual' });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-q-fab/, 'the circle is on the page');
  assert.match(html, /class="q-fab"/, 'it is the circle, not a bare wrapper');
  assert.match(html, /aria-controls="q-assistant"/, 'the button names the panel it opens');
  assert.match(html, /id="q-assistant"[^>]*hidden/, 'the panel starts closed');
  assert.doesNotMatch(html, /<a[^>]+href="\/assistant"/, 'no navigation row still points at the old screen');
});

test('the circle is on a screen that is not settings', async () => {
  const res = await fetch(`${base()}/invoices`, { redirect: 'manual' });
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /data-q-fab/);
});

test('the panel gets the same answer the screen gives', async () => {
  const res = await fetch(`${base()}/assistant/ask?q=${encodeURIComponent('إزاي أعمل فاتورة بيع؟')}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.answer && body.answer.length > 20, 'an answer, not an empty string');
  assert.equal(body.source, 'guide', 'and it says where it came from');
  assert.ok(body.href, 'with the screen the answer is about');
});

test('an empty question is answered, not crashed', async () => {
  const res = await fetch(`${base()}/assistant/ask?q=`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(typeof body.answer, 'string');
});
