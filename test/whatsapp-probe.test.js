// When a company says "the code never appears", the owner needs the provider's own answer, and
// nobody needs the API key to change hands to get it. This route makes three calls server-side and
// returns facts. Two things must hold or it is worse than nothing: a company owner is refused, and
// the key never appears in the answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-waprobe-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;
process.env.QAYD_WA_URL = 'https://wa.example';
process.env.QAYD_WA_TOKEN = 'probe-secret-token';

const mod = await import('../src/server.js');
const db = mod.db;
const W = await import('../src/whatsapp.js');
const { withConnection, setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  if (target.startsWith('http://127.0.0.1')) return realFetch(url, init);
  if (target.endsWith('/api/version')) return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ version: '2025.11.1' }) };
  if (target.includes('/auth/qr')) return { ok: true, status: 200, headers: { get: () => 'image/png' }, text: async () => 'PNGDATA' };
  if (target.includes('/api/sessions/')) return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ name: 'qayd-c1', status: 'SCAN_QR_CODE', engine: 'NOWEB' }) };
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => '{}' };
};

const form = (fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body: body.toString(), redirect: 'manual' };
};

test('the provider probe answers facts to the owner and refuses everyone else, without the key', { timeout: 120000 }, async () => {
  const signup = await fetch(`${base()}/signup`, form({ name: 'نادر', company: 'شركة الفحص', email: 'probe@qayd.example', password: 'whatsapp-probe-pass-1' }));
  assert.equal(signup.status, 302);
  const cookie = String(signup.headers.getSetCookie()[0] || '').split(';')[0];

  // A company owner is not the platform owner: refused before any provider call is made.
  const refused = await fetch(`${base()}/platform/whatsapp-probe`, { headers: { Cookie: cookie } });
  assert.equal(refused.status, 403, 'a company owner cannot reach the probe');
  const refusedBody = await refused.text();
  assert.doesNotMatch(refusedBody, /SCAN_QR_CODE/, 'and nothing about the provider leaks in the refusal');

  // The probe itself, called the way the owner would: facts, and no key.
  const facts = await withConnection(db, async () => {
    const c = await withConnection(db, () => companyIdOf(db, 'probe@qayd.example'));
    await setTenant(db, c);
    await W.setSessionState(db, c, 'waiting_scan', {});
    return W.probeProvider({ ...W.waConfig({}), url: 'https://wa.example', token: 'probe-secret-token' }, W.sessionNameFor(c));
  });
  assert.equal(facts.configured, true);
  assert.equal(facts.version.status, 200);
  assert.match(String(facts.version.body), /2025\.11\.1/, 'the version string is the fact the owner asked for');
  assert.equal(facts.state.status, 200);
  assert.match(String(facts.state.body), /SCAN_QR_CODE/);
  assert.equal(facts.qr.content_type, 'image/png');
  assert.equal(facts.qr.body, '(image)', 'an image is reported by size and type, never as bytes');
  assert.ok(Number.isFinite(facts.qr.ms), 'and every call carries its round-trip time');
  const whole = JSON.stringify(facts);
  assert.doesNotMatch(whole, /probe-secret-token/, 'the API key never appears in the answer');
});
