// WhatsApp sending: consent, quiet hours, the queue, retries, the missing provider, and the
// signed link. The sender is a function, so these tests never touch the network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-wa-${Date.now()}.db`);
delete process.env.DATABASE_URL;
process.env.QAYD_DB = dbFile;
const { openDb, setTenant } = await import('../src/db.js');
const W = await import('../src/whatsapp.js');

const db = await openDb(dbFile);
const COMPANY = 1;
await db.prepare(`INSERT INTO companies (id, name_ar, name_en, rin, activity_code, branch_id, created_at)
                  VALUES (1, 'شركة النيل', 'Nile Co', '123456789', '4669', '0', ?)`).run(new Date().toISOString());
await setTenant(db, 1);
const partner = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code)
                                  VALUES (1, 'customer', 'أحمد', 'Ahmed', '987654321', '4669')`).run();
const PARTNER = Number(partner.lastInsertRowid);

after(async () => {
  try { await db.close(); } catch { /* gone */ }
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

// A company sends from its own session, and only while that session is connected. These tests
// are about the queue, so the connection is set up once here and its own rules are tested in
// whatsapp-session.test.js.
await W.setSessionState(db, 1, 'connected', { phone: '201000000000' });

const config = { ...W.waConfig({}), quietFrom: '21:00', quietTo: '09:00', timezone: 'Africa/Cairo' };
// 12:00 in Cairo, well outside the quiet window.
const noon = new Date('2026-12-18T10:00:00Z');
const night = new Date('2026-12-18T20:00:00Z'); // 22:00 Cairo

test('a template fills its placeholders and names the ones it is missing', () => {
  const full = W.renderTemplate('invoice', 'ar', {
    name: 'أحمد', number: 'INV-1', date: '2026-12-18', total: '1,250.00', currency: 'EGP', link: 'https://x/i/1', company: 'النيل',
  });
  assert.deepEqual(full.missing, []);
  assert.match(full.body, /INV-1/);
  const short = W.renderTemplate('invoice', 'en', { name: 'Ahmed' });
  assert.ok(short.missing.includes('link'));
  assert.match(short.body, /\{link\}/, 'an unfilled placeholder is left visible, not blanked');
});

test('nothing is queued for a partner who has not agreed', async () => {
  assert.equal(await W.optInState(db, COMPANY, PARTNER), 'unknown');
  await assert.rejects(
    () => W.queueMessage(db, COMPANY, { kind: 'invoice', partnerId: PARTNER, phone: '01000000000', vars: {} }),
    (err) => err.code === 'wa_no_consent');
});

test('after consent, the message is a row in the queue', async () => {
  await W.setOptIn(db, COMPANY, PARTNER, 'in', 1, noon);
  assert.equal(await W.optInState(db, COMPANY, PARTNER), 'in');
  const made = await W.queueMessage(db, COMPANY, {
    kind: 'test', partnerId: PARTNER, phone: '01000000000', lang: 'ar', now: noon,
  });
  assert.equal(made.queued, true);
  const rows = await W.listMessages(db, COMPANY);
  assert.equal(rows[0].status, 'queued');
  assert.equal(rows[0].phone, '01000000000');
});

test('the same message is not queued twice in a day by accident', async () => {
  const first = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000000', docId: 9, now: noon });
  const second = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000000', docId: 9, now: noon });
  assert.equal(first.queued, true);
  assert.equal(second.queued, false);
  assert.equal(second.reason, 'duplicate');
});

test('a queued message is sent once and recorded as sent', async () => {
  const calls = [];
  const send = async (row) => { calls.push(row.id); return { ok: true, ref: 'wamid.1' }; };
  const out = await W.processQueue(db, COMPANY, { send, now: noon, config });
  assert.equal(out.sent, 2, 'the test message and the duplicate-check row both went');
  assert.equal(calls.length, 2);
  const sent = (await W.listMessages(db, COMPANY)).filter((r) => r.status === 'sent');
  assert.ok(sent.every((r) => r.sent_at));
});

test('at night the queue waits for the morning instead of sending', async () => {
  await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000001', docId: 11, now: night });
  const calls = [];
  const out = await W.processQueue(db, COMPANY, { send: async (r) => { calls.push(r); return { ok: true }; }, now: night, config });
  assert.equal(out.postponed, 1);
  assert.equal(calls.length, 0, 'nothing was sent at 22:00 Cairo');
  const row = (await W.listMessages(db, COMPANY)).find((r) => r.phone === '01000000001');
  assert.ok(Date.parse(row.next_at) > night.getTime(), 'the retry is set after the window');
  // Cairo is UTC+2, so 09:00 Cairo is 07:00 UTC the next morning.
  assert.equal(new Date(row.next_at).toISOString().slice(0, 13), '2026-12-19T07');
});

test('a failure keeps its reason and comes back later, then stops', async () => {
  const made = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000002', docId: 12, now: noon });
  const failing = async () => ({ ok: false, code: 'provider_500' });
  let now = noon;
  for (let i = 1; i <= W.MAX_ATTEMPTS; i += 1) {
    await W.processQueue(db, COMPANY, { send: failing, now, config });
    const row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
    assert.equal(row.attempts, i);
    if (i < W.MAX_ATTEMPTS) {
      assert.equal(row.status, 'queued');
      assert.equal(row.error, 'provider_500');
      now = new Date(Date.parse(row.next_at));
    } else {
      assert.equal(row.status, 'failed', 'it stops after the last attempt');
    }
  }
});

test('a failure keeps what the provider actually said, not only the name we gave it', async () => {
  // Measured on the live box, 23 Dec: the row said "provider_unreachable" and nothing else, so a
  // timeout, a refused connection and a name that did not resolve all read the same. The sentence
  // the provider's own error carries is what tells them apart.
  const made = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000003', docId: 12, now: noon });
  const failing = async () => ({ ok: false, code: 'provider_unreachable', detail: 'The operation was aborted due to timeout' });
  await W.processQueue(db, COMPANY, { send: failing, now: noon, config });
  const row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(row.status, 'queued');
  assert.match(row.error, /^provider_unreachable: /);
  assert.match(row.error, /timeout/);
});

test('a message that stopped on an unreachable provider comes back once after a restart', async () => {
  // The owner should not have to press "send a test message" again after a deploy to find out
  // whether the provider is back. One restart, one more run of attempts.
  const made = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000004', docId: 12, now: noon });
  const down = async () => ({ ok: false, code: 'provider_unreachable', detail: 'connect ECONNREFUSED' });
  let now = noon;
  for (let i = 1; i <= W.MAX_ATTEMPTS; i += 1) {
    await W.processQueue(db, COMPANY, { send: down, now, config });
    const row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
    now = new Date(Date.parse(row.next_at));
  }
  let row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(row.status, 'failed');
  // The queue is shared with the tests above, so the count is at least this row; what matters is
  // that this row is the one that comes back, with its attempts back at zero.
  assert.ok(await W.reviveUnreachable(db, { now: new Date(Date.parse(row.created_at) + 60000) }) >= 1);
  row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(row.status, 'queued');
  assert.equal(row.attempts, 0, 'it gets the full run of attempts again');
  assert.equal(row.error, null);
});

test('a message the provider refused for its own reason is not revived by a restart', async () => {
  const made = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000005', docId: 12, now: noon });
  const refused = async () => ({ ok: false, code: 'provider_400', detail: 'not a whatsapp number' });
  let now = noon;
  for (let i = 1; i <= W.MAX_ATTEMPTS; i += 1) {
    await W.processQueue(db, COMPANY, { send: refused, now, config });
    const row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
    now = new Date(Date.parse(row.next_at));
  }
  const before = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(before.status, 'failed');
  await W.reviveUnreachable(db, { now: new Date(Date.parse(before.created_at) + 60000) });
  const after = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(after.status, 'failed', 'a refused send stays refused');
});

test('the provider is given eight seconds, and a send fifteen', () => {
  // The numbers are the seam's, not a caller's: a read that has not come back in eight seconds is
  // not coming back, and a send waits for the phone, which is slower than the server.
  assert.equal(W.WA_TIMEOUT_MS, 8000);
  assert.equal(W.WA_SEND_TIMEOUT_MS, 15000);
});

test('with no provider configured the row waits, and nothing pretends to be sent', async () => {
  const made = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000003', docId: 13, now: noon });
  const out = await W.processQueue(db, COMPANY, { send: W.sendViaProvider, now: noon, config: { ...config, url: '', token: '' } });
  assert.equal(out.waiting, 1);
  const row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(row.status, 'waiting_provider');
  const revived = await W.reviveWaiting(db);
  assert.equal(revived, 1);
  const after = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(after.status, 'queued', 'once a connection exists it takes its place again');
});

test('the invoice link is signed, verifies, and expires', () => {
  const secret = 'link-secret';
  const now = Date.parse('2026-12-18T10:00:00Z');
  const token = W.signDocLink(COMPANY, 7, now + 86400000, secret);
  assert.equal(W.verifyDocLink(COMPANY, 7, token, secret, now), true);
  assert.equal(W.verifyDocLink(COMPANY, 8, token, secret, now), false, 'another document is refused');
  assert.equal(W.verifyDocLink(COMPANY, 7, token, 'other-secret', now), false, 'another secret is refused');
  assert.equal(W.verifyDocLink(COMPANY, 7, token, secret, now + 2 * 86400000), false, 'an expired link is refused');
  assert.throws(() => W.signDocLink(COMPANY, 7, now, ''), (err) => err.code === 'wa_link_secret_missing');
});

test('quiet hours read the clock in Cairo, including a window that crosses midnight', () => {
  assert.equal(W.inQuietHours(new Date('2026-12-18T20:00:00Z'), '21:00', '09:00', 'Africa/Cairo'), true);
  assert.equal(W.inQuietHours(new Date('2026-12-18T10:00:00Z'), '21:00', '09:00', 'Africa/Cairo'), false);
  assert.equal(W.inQuietHours(new Date('2026-12-18T05:00:00Z'), '21:00', '09:00', 'Africa/Cairo'), true, '06:00 Cairo is still quiet');
});

test('the webhook writes what the provider says onto the company it belongs to', async () => {
  // The session name is the only thing that maps a call to a company. A body that names a company
  // is not trusted, and an unknown session is answered without writing anything.
  await W.setSessionState(db, COMPANY, 'waiting_scan', { qrDataUrl: null });
  const unknown = await W.handleWebhook(db, { event: 'session.status', session: 'qayd-c999', payload: { status: 'WORKING' } });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'unknown_session');

  const status = await W.handleWebhook(db, {
    event: 'session.status',
    session: W.sessionNameFor(COMPANY),
    payload: { status: 'WORKING', me: '201000000000@c.us' },
  });
  assert.equal(status.ok, true);
  assert.equal(status.state, 'connected');
  await setTenant(db, COMPANY);
  const row = await db.prepare('SELECT state, phone FROM wa_sessions WHERE company_id = ?').get(COMPANY);
  assert.equal(row.state, 'connected');
  assert.equal(row.phone, '201000000000@c.us');

  // An incoming message is a record on the company's own queue, with the sender's number.
  const inbound = await W.handleWebhook(db, {
    event: 'message',
    session: W.sessionNameFor(COMPANY),
    payload: { fromMe: false, from: '201234567890@c.us', body: 'وصلت الفاتورة، شكرًا', id: 'wamid.TEST1' },
  });
  assert.equal(inbound.code, 'inbound');
  await setTenant(db, COMPANY);
  const msg = await db.prepare("SELECT kind, phone, body, status, provider_ref FROM wa_messages WHERE kind = 'inbound' ORDER BY id DESC LIMIT 1").get();
  assert.equal(msg.phone, '201234567890', 'the @c.us suffix is stripped to the number');
  assert.equal(msg.body, 'وصلت الفاتورة، شكرًا');
  assert.equal(msg.status, 'received');
  assert.equal(msg.provider_ref, 'wamid.TEST1');

  // Our own outgoing message comes back as an echo, and an echo is not a second message.
  const echo = await W.handleWebhook(db, {
    event: 'message', session: W.sessionNameFor(COMPANY),
    payload: { fromMe: true, from: '201000000000@c.us', body: 'فاتورة', id: 'wamid.TEST2' },
  });
  assert.equal(echo.code, 'outbound_echo');
});

test('the provider is called the way WAHA is called, and the key travels in the header', async () => {
  const calls = [];
  const fake = (status, body) => async (url, init = {}) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  };
  const config = { url: 'https://wa.example', token: 'k-123', session: 'qayd-c1', linkSecret: 's', linkDays: 30,
    quietFrom: '21:00', quietTo: '09:00', timezone: 'Africa/Cairo' };

  const sent = await W.sendViaProvider({ phone: '201234567890', body: 'فاتورة' }, config, fake(201, { id: { _serialized: 'wamid.X1' } }));
  assert.equal(sent.ok, true);
  assert.equal(sent.ref, 'wamid.X1');
  assert.equal(calls[0].url, 'https://wa.example/api/sendText');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['X-Api-Key'], 'k-123', 'the key is a header, never a query string');
  assert.deepEqual(calls[0].body, { session: 'qayd-c1', chatId: '201234567890@c.us', text: 'فاتورة' });

  calls.length = 0;
  await W.startSession(db, COMPANY, config, fake(422, { message: 'session already exists' }));
  // The list comes first, so a session left under another name is closed before a new one starts.
  assert.equal(calls[0].url, 'https://wa.example/api/sessions');
  assert.equal(calls[0].method, 'GET');
  // Creating is a POST, and a 422 ("already exists") turns it into a PUT. This used to be PUT only,
  // and the provider answered 404 to a PUT for a session that did not exist yet (measured 22 Dec).
  assert.equal(calls[1].url, 'https://wa.example/api/sessions');
  assert.equal(calls[1].method, 'POST', 'the create is a POST');
  assert.deepEqual(calls[1].body, { name: 'qayd-c1', start: true });
  assert.equal(calls[2].url, 'https://wa.example/api/sessions/qayd-c1');
  assert.equal(calls[2].method, 'PUT', 'a 422 means it is already there, so the update is a PUT');
  assert.equal(calls[3].url, 'https://wa.example/api/sessions/qayd-c1', 'then the status is read');

  calls.length = 0;
  await W.refreshSession(db, COMPANY, config, fake(200, { name: 'qayd-c1', status: 'SCAN_QR_CODE' }));
  assert.equal(calls[0].url, 'https://wa.example/api/sessions/qayd-c1');
  const qrCall = calls.find((c) => String(c.url).includes('/auth/qr'));
  assert.equal(qrCall && qrCall.url, 'https://wa.example/api/qayd-c1/auth/qr?format=image', 'the code is asked for only while waiting to be scanned');
});

test('the session is created with the webhook that comes back to us, and only when there is one', async () => {
  const bodies = [];
  const fake = async (url, init = {}) => {
    bodies.push(init.body ? JSON.parse(init.body) : null);
    return { ok: true, text: async () => JSON.stringify({ name: 'qayd-c1', status: 'STARTING' }) };
  };
  const base = { ...W.waConfig({}), url: 'https://wa.example', token: 'k', session: 'qayd-c1' };
  await W.startSession(db, COMPANY, base, fake);
  const first = bodies.filter(Boolean);
  assert.equal(first[0].config, undefined, 'no hook configured means nothing extra is sent');

  bodies.length = 0;
  await W.startSession(db, COMPANY, { ...base, hookUrl: 'https://qayd.example/api/whatsapp/webhook', hookSecret: 'h-1' }, fake);
  const second = bodies.filter(Boolean);
  assert.equal(second[0].config.webhook.url, 'https://qayd.example/api/whatsapp/webhook');
  assert.deepEqual(second[0].config.webhook.events, ['message', 'message.any', 'session.status']);
  assert.deepEqual(second[0].config.webhook.customHeaders, [{ name: 'X-Qayd-Hook-Secret', value: 'h-1' }]);
});

test('the webhook finds the company from the session row, and says so when there is no row', async () => {
  // The row is the record: written when the session was created, read here with the tenant set from
  // the name. A name with no row behind it is a session we do not have, and that is answered and
  // logged rather than swallowed.
  await W.setSessionState(db, COMPANY, 'waiting_scan', {});
  assert.equal(await W.companyForSessionName(db, W.sessionNameFor(COMPANY)), COMPANY);
  assert.equal(await W.companyForSessionName(db, 'qayd-c999'), null, 'a name with no row is not a company');
  assert.equal(await W.companyForSessionName(db, 'qayd'), null, 'the old shared default belongs to nobody');
  assert.equal(await W.companyForSessionName(db, ''), null);

  const warned = [];
  const original = console.warn;
  console.warn = (line) => warned.push(String(line));
  try {
    const out = await W.handleWebhook(db, { event: 'message', session: 'qayd-c999', payload: { fromMe: false, from: '2012@c.us', body: 'x' } });
    assert.equal(out.code, 'unknown_session');
    assert.equal(out.session, 'qayd-c999', 'the answer names the session that arrived');
  } finally {
    console.warn = original;
  }
  assert.equal(warned.length, 1);
  assert.match(warned[0], /unknown session "qayd-c999"/);
});

test('a session left under another name is closed before a new one starts', async () => {
  const closed = [];
  const fake = async (url, init = {}) => {
    if (url.endsWith('/api/sessions') && (!init.method || init.method === 'GET')) {
      return { ok: true, text: async () => JSON.stringify([{ name: 'qayd' }, { name: 'qayd-c1' }, { name: 'qayd-c2' }]) };
    }
    if (url.includes('/logout')) { closed.push(url); return { ok: true, text: async () => '{}' }; }
    return { ok: true, text: async () => JSON.stringify({ name: 'qayd-c1', status: 'STARTING' }) };
  };
  const config = { ...W.waConfig({}), url: 'https://wa.example', token: 'k', session: 'qayd-c1' };
  await W.startSession(db, COMPANY, config, fake);
  assert.deepEqual(closed, ['https://wa.example/api/sessions/qayd/logout'],
    'the old shared session is closed, and another company session never is');
});

test('a session the provider left in FAILED is restarted by pressing link again', async () => {
  const seen = [];
  let status = 'FAILED';
  const fake = async (url, init = {}) => {
    const method = init.method || 'GET';
    seen.push(`${method} ${url}`);
    if (url.endsWith('/api/sessions') && method === 'GET') return { ok: true, text: async () => JSON.stringify([]) };
    if (method === 'PUT') return { ok: true, text: async () => '{}' };
    if (url.endsWith('/restart')) { status = 'SCAN_QR_CODE'; return { ok: true, text: async () => '{}' }; }
    if (url.endsWith('/api/sessions/qayd-c1')) return { ok: true, text: async () => JSON.stringify({ status }) };
    return { ok: true, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ value: 'x' }) };
  };
  const config = { ...W.waConfig({}), url: 'https://wa.example', token: 'k', session: 'qayd-c1' };
  const out = await W.startSession(db, COMPANY, config, fake);
  assert.ok(seen.includes('POST https://wa.example/api/sessions/qayd-c1/restart'), 'a failed session is restarted, not deleted');
  assert.equal(out.state, 'waiting_scan', 'and the screen gets a code to show instead of a dead end');
});

