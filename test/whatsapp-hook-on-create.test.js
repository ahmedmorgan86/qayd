// The webhook is set on the session at the moment it is created, and nowhere else. If that body is
// wrong, nothing fails: the session links, the phone scans, and no message ever arrives - the defect
// surfaces on the first company that links, which is the worst time to find it. So the body is
// pinned here, and the rebuild script is pinned too: it must not create a session under a name the
// app never reads (measured 22 Dec: rebuild.sh made "qayd" while the app asks for "qayd-c<id>").
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-wahook-${Date.now()}.db`);
delete process.env.DATABASE_URL;
process.env.QAYD_DB = dbFile;
const { openDb, setTenant } = await import('../src/db.js');
const W = await import('../src/whatsapp.js');

const db = await openDb(dbFile);
const now = new Date('2026-12-22T10:00:00Z');
await db.prepare(`INSERT INTO companies (id, name_ar, name_en, rin, activity_code, branch_id, created_at)
                  VALUES (1, 'شركة النيل', 'Nile', '123456789', '4669', '0', ?)`).run(now.toISOString());
await setTenant(db, 1);

after(async () => {
  try { await db.close(); } catch { /* gone */ }
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

// A provider that records every call and answers the session as waiting for its QR.
const recorder = (calls) => async (url, init = {}) => {
  calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
  if (String(url).endsWith('/api/sessions') && (init.method || 'GET') === 'GET') return { ok: true, text: async () => '[]' };
  if (String(url).endsWith('/api/sessions/qayd-c1') && init.method === 'PUT') return { ok: true, text: async () => '{}' };
  if (String(url).endsWith('/api/sessions/qayd-c1')) return { ok: true, text: async () => JSON.stringify({ name: 'qayd-c1', status: 'SCAN_QR_CODE' }) };
  return { ok: true, text: async () => '{}' };
};

test('the session is created with the webhook and its secret already on it', { timeout: 60000 }, async () => {
  const calls = [];
  const config = {
    ...W.waConfig({}),
    url: 'https://wa.example',
    token: 't',
    hookUrl: 'https://qayd.example/api/whatsapp/webhook',
    hookSecret: 'hook-secret-1',
  };
  await W.startSession(db, 1, config, recorder(calls));

  const put = calls.find((c) => c.method === 'PUT' && c.url.endsWith('/api/sessions/qayd-c1'));
  assert.ok(put, 'the session is created by a PUT to the company\'s own name');
  assert.equal(put.body.name, 'qayd-c1', 'never a shared name from the environment');
  assert.ok(put.body.config && put.body.config.webhook, 'the create body carries the webhook, or no event ever arrives');
  assert.equal(put.body.config.webhook.url, config.hookUrl);
  assert.deepEqual(put.body.config.webhook.events, ['message', 'message.any', 'session.status'],
    'an event the provider does not send is a message nobody sees');
  assert.deepEqual(put.body.config.webhook.customHeaders,
    [{ name: 'X-Qayd-Hook-Secret', value: 'hook-secret-1' }],
    'the secret header is what proves an incoming call is the provider\'s');
});

test('a company linking a second time updates the same session instead of creating a twin', { timeout: 60000 }, async () => {
  const calls = [];
  await W.startSession(db, 1, { ...W.waConfig({}), url: 'https://wa.example', token: 't', hookUrl: 'https://qayd.example/api/whatsapp/webhook', hookSecret: 's' }, recorder(calls));
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 1, 'one PUT per press, to the same name');
  assert.ok(!calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/sessions/')), 'no second session is created');
});

test('the rebuild script creates no session of its own', () => {
  const script = fs.readFileSync(new URL('../deploy/qayd-whatsapp/rebuild.sh', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /api\/sessions\//,
    'a session made by the script is one the app never reads: the app creates qayd-c<companyId> when a company links');
});
