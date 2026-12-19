// The company's own WhatsApp session: one row per company, four states, a QR while it waits to be
// scanned, and a queue that refuses to send from a session that is not connected. The provider is
// a function here, so nothing reaches the network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-was-${Date.now()}.db`);
delete process.env.DATABASE_URL;
process.env.QAYD_DB = dbFile;
const { openDb, setTenant } = await import('../src/db.js');
const W = await import('../src/whatsapp.js');

const db = await openDb(dbFile);
const now = new Date('2026-12-18T10:00:00Z');
for (const [id, name] of [[1, 'شركة النيل'], [2, 'شركة البحر']]) {
  await db.prepare(`INSERT INTO companies (id, name_ar, name_en, rin, activity_code, branch_id, created_at)
                    VALUES (?, ?, ?, '123456789', '4669', '0', ?)`).run(id, name, name, now.toISOString());
}
await setTenant(db, 1);
const partner = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code)
                                  VALUES (1, 'customer', 'أحمد', 'Ahmed', '987654321', '4669')`).run();
const PARTNER = Number(partner.lastInsertRowid);

after(async () => {
  try { await db.close(); } catch { /* gone */ }
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

const config = { ...W.waConfig({}), url: 'https://wa.example', token: 't', session: 'shared-name' };
const noon = new Date('2026-12-18T10:00:00Z');

test('the four states are the only ones stored, and a company with no row is disconnected', async () => {
  const fresh = await W.getSession(db, 2);
  assert.equal(fresh.state, 'disconnected', 'a company that never connected is disconnected');
  assert.equal(fresh.session_name, W.sessionNameFor(2));
  await assert.rejects(() => W.setSessionState(db, 2, 'sleeping'), /session state is not known/);
  assert.deepEqual(W.WA_STATES, ['disconnected', 'waiting_scan', 'connected', 'failed']);
});

test('a session is the company\'s own and never a shared name from the environment', async () => {
  const a = await W.getSession(db, 1);
  const b = await W.getSession(db, 2);
  assert.notEqual(a.session_name, b.session_name, 'two companies never share one session');
  assert.equal(a.session_name, 'qayd-c1');
  assert.equal(b.session_name, 'qayd-c2');
  assert.notEqual(a.session_name, config.session, 'the env name is not what a company sends from');
});

test('the provider\'s own words map onto the four states', () => {
  assert.equal(W.mapProviderStatus('CONNECTED'), 'connected');
  assert.equal(W.mapProviderStatus('isLogged'), 'connected');
  assert.equal(W.mapProviderStatus('QRCODE'), 'waiting_scan');
  assert.equal(W.mapProviderStatus('INITIALIZING'), 'waiting_scan');
  assert.equal(W.mapProviderStatus('CLOSED'), 'disconnected');
  assert.equal(W.mapProviderStatus('something else'), 'failed');
});

test('starting a session with no provider writes disconnected and says why, instead of pretending', async () => {
  const bare = { ...W.waConfig({}), url: '', token: '', session: '' };
  const out = await W.startSession(db, 1, bare);
  assert.equal(out.state, 'disconnected');
  assert.equal(out.code, 'provider_not_configured');
  const row = await W.getSession(db, 1);
  assert.equal(row.state, 'disconnected');
  assert.equal(row.last_error, 'provider_not_configured');
});

test('a QR comes back as a data URL and a connected session keeps none', async () => {
  const qrPayload = { name: 'qayd-c1', status: 'SCAN_QR_CODE' };
  const calls = [];
  const fetchQr = async (url) => {
    calls.push(url);
    if (url.endsWith('/api/sessions/qayd-c1')) return { ok: true, text: async () => JSON.stringify(qrPayload) };
    // WAHA answers the code as { mimetype, data } with data in base64.
    if (url.endsWith('/auth/qr?format=image')) return { ok: true, text: async () => JSON.stringify({ mimetype: 'image/png', data: 'iVBORw0KGgo' + 'A'.repeat(240) }) };
    return { ok: true, text: async () => '{}' };
  };
  const waiting = await W.refreshSession(db, 1, config, fetchQr);
  assert.equal(waiting.state, 'waiting_scan');
  const row = await W.getSession(db, 1);
  assert.match(row.qr_data_url, /^data:image\/png;base64,/, 'the QR is an image the page can show');
  assert.ok(calls.some((u) => u.includes('/api/sessions/qayd-c1')), 'the company session is asked, not the env one');

  qrPayload.status = 'WORKING';
  const fetchUp = async (url) => {
    if (url.endsWith('/api/sessions/qayd-c1')) return { ok: true, text: async () => JSON.stringify({ status: 'WORKING', me: { id: '201000000000@c.us' } }) };
    return { ok: true, text: async () => '{}' };
  };
  const up = await W.refreshSession(db, 1, config, fetchUp);
  assert.equal(up.state, 'connected');
  const after = await W.getSession(db, 1);
  assert.equal(after.qr_data_url, null, 'a connected session keeps no stale code');
  assert.match(after.phone, /201000000000/);
});

test('nothing is sent while the company session is not connected', async () => {
  await W.setSessionState(db, 1, 'disconnected', {});
  await W.setOptIn(db, 1, PARTNER, 'in');
  await W.queueMessage(db, 1, { kind: 'test', partnerId: PARTNER, phone: '01000000009', now: noon });
  let called = 0;
  const out = await W.processQueue(db, 1, { send: async () => { called += 1; return { ok: true }; }, now: noon, config });
  assert.equal(called, 0, 'no send happens without a connected session');
  assert.equal(out.waiting, 1);
  const row = (await W.listMessages(db, 1)).find((r) => r.phone === '01000000009');
  assert.equal(row.status, 'waiting_session');
  assert.match(row.error, /session_disconnected/);
});

test('a connected session sends, and the send carries the company session name', async () => {
  // The clock is pinned to the same noon the queue uses, so the message revived by the connection
  // is due in this pass rather than waiting for a real clock that has moved on.
  await W.setSessionState(db, 1, 'connected', { phone: '201000000000', now: noon });
  const seen = [];
  const out = await W.processQueue(db, 1, {
    send: async (row, cfg) => { seen.push(cfg.session); return { ok: true, ref: 'wamid.9' }; },
    now: noon, config,
  });
  assert.ok(out.sent >= 1, 'the waiting message went out once the session was connected');
  assert.deepEqual([...new Set(seen)], ['qayd-c1'], 'the send uses the company session, not the env name');
});

test('a session row cannot be written for another company', async () => {
  // SQLite has no row level security, so the guard here is the tenant trigger: a write that names
  // another company is refused. On Postgres the same table is covered by the isolation policy and
  // by the policy test in tenant-rls.test.js.
  await setTenant(db, 2);
  await assert.rejects(
    () => db.prepare(`INSERT INTO wa_sessions (company_id, session_name, state, updated_at) VALUES (1, 'qayd-c1', 'connected', ?)`)
      .run(now.toISOString()),
    'a company cannot write a session row for another company');
});

test('the screen shows the QR only while the session waits to be scanned', async () => {
  const { whatsappBody } = await import('../src/pages-whatsapp.js');
  const qr = 'data:image/png;base64,AAAA';
  const waiting = whatsappBody({
    lang: 'ar',
    session: { state: 'waiting_scan', session_name: 'qayd-c1', qr_data_url: qr, phone: null, last_error: null },
    messages: [], configured: true,
  });
  assert.match(waiting, /<img src="data:image\/png;base64,AAAA"/, 'the code is an image on the page');
  assert.match(waiting, /الأجهزة المرتبطة/, 'and the person is told where to scan it');
  assert.match(waiting, /action="\/settings\/whatsapp\/start"/, 'a new code can be asked for');
  const connected = whatsappBody({
    lang: 'ar',
    session: { state: 'connected', session_name: 'qayd-c1', qr_data_url: null, phone: '201000000000', last_error: null },
    messages: [], configured: true,
  });
  assert.doesNotMatch(connected, /<img /, 'a connected session shows no code');
  assert.match(connected, /action="\/settings\/whatsapp\/close"/, 'and can be disconnected');
  const offline = whatsappBody({
    lang: 'ar',
    session: { state: 'disconnected', session_name: 'qayd-c1', qr_data_url: null, phone: null, last_error: null },
    messages: [], configured: false,
  });
  assert.doesNotMatch(offline, /action="\/settings\/whatsapp\/start"/, 'with no provider there is no button that cannot work');
  assert.match(offline, /مفيش مزوّد واتساب/, 'and the screen says why');
});

test('a QR that comes back as a PNG is turned into the same data URL', async () => {
  const png = Buffer.from('89504e470d0a1a0a' + '00'.repeat(200), 'hex');
  const fake = async (url) => {
    if (url.endsWith('/api/sessions/qayd-c1')) return { ok: true, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ status: 'SCAN_QR_CODE' }) };
    return {
      ok: true,
      headers: { get: () => 'image/png' },
      arrayBuffer: async () => png,
      text: async () => 'not json',
    };
  };
  const out = await W.refreshSession(db, 1, config, fake);
  assert.equal(out.state, 'waiting_scan');
  const row = await W.getSession(db, 1);
  assert.match(row.qr_data_url, /^data:image\/png;base64,iVBOR/, 'a PNG answer becomes the same <img src>');
});

