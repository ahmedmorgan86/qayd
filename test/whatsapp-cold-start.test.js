// A cold provider is not a person's mistake.
//
// Measured on the live box on 23 Dec: a session went SCAN_QR_CODE, SCAN_QR_CODE, then FAILED inside
// 40 seconds, and the next press produced the code in one. The wait restarts the session once by
// itself, and only when no code was ever shown - a session that failed after a code appeared is a
// different thing (a phone that dropped), and restarting it would hide that from the person.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-cold-${Date.now()}.db`);
delete process.env.DATABASE_URL;
process.env.QAYD_DB = dbFile;
process.env.QAYD_WA_QR_POLLS = '12';
process.env.QAYD_WA_QR_WAIT_MS = '5';
const { openDb, setTenant } = await import('../src/db.js');
const W = await import('../src/whatsapp.js');

const db = await openDb(dbFile);
await db.prepare(`INSERT INTO companies (id, name_ar, name_en, rin, activity_code, branch_id, created_at)
                  VALUES (1, 'شركة النيل', 'Nile', '123456789', '4669', '0', ?)`).run(new Date().toISOString());
await setTenant(db, 1);
after(async () => { try { await db.close(); } catch { /* gone */ } try { fs.unlinkSync(dbFile); } catch { /* ignore */ } });

const config = { ...W.waConfig({}), url: 'https://wa.example', token: 't' };
const session = W.sessionNameFor(1);

// The provider as the live one behaved: a code was never handed over, the session died, and after a
// restart it answered with a code.
function coldProvider() {
  const calls = [];
  let phase = 'cold';
  const json = (body) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || 'GET').toUpperCase();
    calls.push(`${method} ${u.replace('https://wa.example', '')}`);
    if (method === 'POST' && u.endsWith(`/api/sessions/${session}/restart`)) {
      phase = 'after-restart';
      return json({ ok: true });
    }
    if (u.endsWith(`/api/sessions/${session}`)) {
      return json({ name: session, status: phase === 'cold' ? 'FAILED' : 'SCAN_QR_CODE', engine: 'NOWEB' });
    }
    if (u.includes('/auth/qr')) {
      if (phase === 'cold') return { ok: false, status: 404, headers: { get: () => 'text/plain' }, text: async () => 'no code' };
      return {
        ok: true, status: 200, headers: { get: () => 'image/png' },
        // A real code is a picture: long enough that the reader can tell it from a word.
        arrayBuffer: async () => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 7)]),
      };
    }
    return { ok: false, status: 500, headers: { get: () => 'text/plain' }, text: async () => 'unexpected' };
  };
  return { fetchImpl, calls };
}

test('a session that dies before any code is restarted once, and the code arrives', async () => {
  const { fetchImpl, calls } = coldProvider();
  const last = await W.waitForCode(db, 1, config, fetchImpl);
  const restarts = calls.filter((c) => c.includes('/restart'));
  assert.equal(restarts.length, 1, `the session was restarted ${restarts.length} times, not once`);
  assert.equal(last.state, 'waiting_scan');
  assert.equal(last.has_qr, true, 'the code never arrived after the restart');
  const row = await W.getSession(db, 1);
  assert.equal(row.state, 'waiting_scan');
  assert.ok(row.qr_data_url, 'the row does not carry the code');
});

test('a session that dies after showing a code is not restarted behind the person\'s back', async () => {
  await W.setSessionState(db, 1, 'disconnected');
  let phase = 'code-then-death';
  const calls = [];
  const json = (body) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || 'GET').toUpperCase();
    calls.push(`${method} ${u.replace('https://wa.example', '')}`);
    if (method === 'POST' && u.includes('/restart')) return json({ ok: true });
    if (u.endsWith(`/api/sessions/${session}`)) {
      return json({ name: session, status: phase === 'code-then-death' ? 'SCAN_QR_CODE' : 'FAILED' });
    }
    if (u.includes('/auth/qr')) {
      if (phase === 'code-then-death') {
        phase = 'dead';
        return { ok: true, status: 200, headers: { get: () => 'image/png' }, arrayBuffer: async () => Buffer.concat([Buffer.from('89504e47', 'hex'), Buffer.alloc(400, 9)]) };
      }
      return { ok: false, status: 404, headers: { get: () => 'text/plain' }, text: async () => 'no code' };
    }
    return json({});
  };
  const last = await W.waitForCode(db, 1, config, fetchImpl);
  // It stopped at the code, which is the point: a code that appeared is not a cold start.
  assert.equal(last.has_qr, true);
  assert.equal(calls.filter((c) => c.includes('/restart')).length, 0, 'a code that appeared was thrown away for a restart');
});
