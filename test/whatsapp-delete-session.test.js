// A session left on the provider waiting for a QR is a door left open: anyone with the code could
// claim the company's number. Logging out is not enough - the session stays there, waiting. This
// proves the second verb: DELETE on the provider, and the local row telling the truth afterwards.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

const dbFile = path.join(os.tmpdir(), `qayd-wadel-${Date.now()}.db`);
delete process.env.DATABASE_URL;
process.env.QAYD_DB = dbFile;
const { openDb, setTenant } = await import('../src/db.js');
const W = await import('../src/whatsapp.js');

const db = await openDb(dbFile);
await db.prepare(`INSERT INTO companies (id, name_ar, name_en, rin, activity_code, branch_id, created_at)
                  VALUES (1, 'شركة النيل', 'Nile', '123456789', '4669', '0', '2026-12-22T10:00:00Z')`).run();
await setTenant(db, 1);
after(async () => { try { await db.close(); } catch { /* gone */ } });

const config = { ...W.waConfig({}), url: 'https://wa.example', token: 't', session: 'shared-name' };

test('deleting a session removes it from the provider and leaves the row disconnected', { timeout: 60000 }, async () => {
  await W.setSessionState(db, 1, 'waiting_scan', {});
  const calls = [];
  const fake = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {} });
    return { ok: true, status: 200, text: async () => '{}' };
  };

  const out = await W.deleteSession(db, 1, config, fake);
  assert.equal(out.deleted, true, 'the provider confirmed the delete');

  const del = calls.find((c) => c.method === 'DELETE');
  assert.ok(del, 'a DELETE was sent, not a logout');
  assert.ok(del.url.endsWith('/api/sessions/qayd-c1'), `the company's own session is the one deleted: ${del.url}`);
  assert.equal(del.headers['X-Api-Key'] || del.headers['x-api-key'], 't', 'with the key in the header');
  assert.ok(!calls.some((c) => c.url.includes('/logout')), 'logout is not what deletes a session');

  const row = await W.getSession(db, 1);
  assert.equal(row.state, 'disconnected', 'the screen says disconnected, because that is the truth');
});

test('a provider that refuses the delete is not reported as deleted', { timeout: 60000 }, async () => {
  await W.setSessionState(db, 1, 'waiting_scan', {});
  const fake = async () => ({ ok: false, status: 500, text: async () => 'boom' });
  const out = await W.deleteSession(db, 1, config, fake);
  assert.equal(out.deleted, false, 'a refused delete says so');
  assert.equal(out.code, 'provider_500');
  const row = await W.getSession(db, 1);
  assert.equal(row.state, 'disconnected');
  assert.equal(row.last_error, 'provider_500', 'and the reason is written where the screen reads it');
});
