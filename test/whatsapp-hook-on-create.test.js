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
  if (String(url).endsWith('/api/sessions') && init.method === 'POST') return { ok: true, text: async () => '{}' };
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

  // Creating is a POST: the provider answered 404 to a PUT for a session that did not exist yet
  // (measured 22 Dec on the micro), so the create is the POST and the PUT is only the fallback.
  const created = calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/sessions'));
  assert.ok(created, 'the session is created by a POST');
  assert.equal(created.body.name, 'qayd-c1', 'never a shared name from the environment');
  const put = created;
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
  const creates = calls.filter((c) => c.method === 'POST' && c.url.endsWith('/api/sessions'));
  assert.equal(creates.length, 1, 'one create per press');
  assert.equal(creates[0].body.name, 'qayd-c1', 'and it is the same name every time');
});

test('the rebuild script creates no session of its own', () => {
  const script = fs.readFileSync(new URL('../deploy/qayd-whatsapp/rebuild.sh', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /api\/sessions\//,
    'a session made by the script is one the app never reads: the app creates qayd-c<companyId> when a company links');
});

test('creating is a POST; a provider that answers 422 gets the PUT instead', { timeout: 60000 }, async () => {
  const calls = [];
  const provider = (createStatus) => async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url: String(url), method, body: init.body ? JSON.parse(init.body) : null });
    if (String(url).endsWith('/api/sessions') && method === 'GET') return { ok: true, text: async () => '[]' };
    if (String(url).endsWith('/api/sessions') && method === 'POST') {
      return createStatus === 422
        ? { ok: false, status: 422, text: async () => '{"message":"already exists"}' }
        : { ok: true, status: 201, text: async () => '{}' };
    }
    if (String(url).endsWith('/api/sessions/qayd-c1') && method === 'PUT') return { ok: true, status: 200, text: async () => '{}' };
    if (String(url).endsWith('/api/sessions/qayd-c1')) return { ok: true, text: async () => JSON.stringify({ name: 'qayd-c1', status: 'SCAN_QR_CODE' }) };
    return { ok: true, text: async () => '{}' };
  };
  const config = { ...W.waConfig({}), url: 'https://wa.example', token: 't' };

  // A session that does not exist yet: the POST is the create, and no PUT is sent after it.
  await W.startSession(db, 1, config, provider(201));
  assert.ok(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/sessions')), 'a new session is created with a POST');
  assert.ok(!calls.some((c) => c.method === 'PUT'), 'and nothing is updated for a session that was just created');

  // A session that is already there: the provider answers 422, and the update goes out as a PUT.
  calls.length = 0;
  await W.startSession(db, 1, config, provider(422));
  assert.ok(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/sessions')), 'the create is tried first');
  assert.ok(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/api/sessions/qayd-c1')), 'a 422 turns it into a PUT');
});

test('a failed state carries the provider\'s own words, never a silent null', { timeout: 60000 }, async () => {
  const config = { ...W.waConfig({}), url: 'https://wa.example', token: 't' };
  // The provider answers a status the app does not recognise: the screen must be able to say what it
  // was, because "failed" with no reason is a screen that looks like it knows why and does not.
  const odd = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (String(url).endsWith('/api/sessions') && method === 'GET') return { ok: true, text: async () => '[]' };
    if (String(url).endsWith('/api/sessions/qayd-c1')) return { ok: true, text: async () => JSON.stringify({ name: 'qayd-c1', status: 'SOMETHING_ODD', engine: 'NOWEB' }) };
    return { ok: true, text: async () => '{}' };
  };
  await W.refreshSession(db, 1, config, odd);
  const row = await W.getSession(db, 1);
  assert.equal(row.state, 'failed');
  assert.ok(row.last_error, 'a failed state always carries a reason');
  assert.match(String(row.last_error), /SOMETHING_ODD/, `the provider's status is recorded: ${row.last_error}`);
  assert.match(String(row.last_error), /NOWEB/, 'and the body it came in');

  // A provider that answers 500 with a body: the code and the body both land in the row.
  const broken = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (String(url).endsWith('/api/sessions') && method === 'GET') return { ok: true, text: async () => '[]' };
    return { ok: false, status: 500, text: async () => 'engine crashed: NOWEB' };
  };
  await W.refreshSession(db, 1, config, broken);
  const after = await W.getSession(db, 1);
  assert.equal(after.state, 'failed');
  assert.match(String(after.last_error), /provider_500/);
  assert.match(String(after.last_error), /engine crashed/, 'the body is kept, not just the code');
});

test('waiting to be scanned with no code records why, and never a null reason', { timeout: 60000 }, async () => {
  const config = { ...W.waConfig({}), url: 'https://wa.example', token: 't' };
  // The provider says the session is waiting for a scan, and the QR endpoint answers 404: the row
  // must carry the endpoint and the code, because the screen has to explain an empty box.
  const noQr = async (url, init = {}) => {
    const method = init.method || 'GET';
    const target = String(url);
    if (target.endsWith('/api/sessions') && method === 'GET') return { ok: true, text: async () => '[]' };
    if (target.includes('/auth/qr')) return { ok: false, status: 404, text: async () => 'no such route' };
    if (target.endsWith('/api/sessions/qayd-c1')) return { ok: true, text: async () => JSON.stringify({ name: 'qayd-c1', status: 'SCAN_QR_CODE' }) };
    return { ok: true, text: async () => '{}' };
  };
  const out = await W.refreshSession(db, 1, config, noQr);
  assert.equal(out.state, 'waiting_scan');
  assert.equal(out.has_qr, false);
  const row = await W.getSession(db, 1);
  assert.ok(row.last_error, 'a waiting state with no code still says why there is no code');
  assert.match(String(row.last_error), /auth\/qr/, 'the endpoint that was called is recorded');
  assert.match(String(row.last_error), /provider_404/, 'and what it answered');
  assert.equal(row.qr_data_url, null, 'no picture is stored, so the screen shows none');
});

test('a session event does not erase the reason that was already recorded', { timeout: 60000 }, async () => {
  const cfg = { ...W.waConfig({}), url: 'https://wa.example', token: 't' };
  // Who was erasing it: every session.status event wrote error:null over the row, so the reason the
  // QR call recorded was gone by the next read. Measured 22 Dec, 167 seconds of waiting_scan with a
  // null last_error after the recording was live.
  await W.setSessionState(db, 1, 'waiting_scan', { error: 'qr_provider_404 /api/qayd-c1/auth/qr?format=image' });
  const ok = await W.handleWebhook(db, { event: 'session.status', session: 'qayd-c1', payload: { status: 'SCAN_QR_CODE' } }, cfg);
  assert.equal(ok.ok, true);
  const row = await W.getSession(db, 1);
  assert.equal(row.state, 'waiting_scan');
  assert.match(String(row.last_error), /auth\/qr/, 'the reason survives a status event');

  const failed = await W.handleWebhook(db, { event: 'session.status', session: 'qayd-c1', payload: { status: 'FAILED', engine: 'NOWEB' } }, cfg);
  assert.equal(failed.ok, true);
  const after = await W.getSession(db, 1);
  assert.equal(after.state, 'failed');
  assert.match(String(after.last_error), /FAILED/, 'a failure carries the provider status');
  assert.match(String(after.last_error), /NOWEB/, 'and the body it came in');

  // Connected is the one state that clears it: there is nothing wrong to report.
  await W.handleWebhook(db, { event: 'session.status', session: 'qayd-c1', payload: { status: 'WORKING', me: '20100000000' } }, cfg);
  const up = await W.getSession(db, 1);
  assert.equal(up.state, 'connected');
  assert.equal(up.last_error, null);
});

test('a session event does not wipe the QR the app just stored', { timeout: 60000 }, async () => {
  // Measured 22 Dec: the provider returned a valid 9,760-byte PNG in 145ms, and the screen showed
  // no code. The status event the provider sends right after creation wrote the row without a QR,
  // and setSessionState writes what it is given - so the stored code was erased a moment later.
  const cfg = { ...W.waConfig({}), url: 'https://wa.example', token: 't' };
  const png = `data:image/png;base64,${'A'.repeat(240)}`;
  await W.setSessionState(db, 1, 'waiting_scan', { qrDataUrl: png });
  await W.handleWebhook(db, { event: 'session.status', session: 'qayd-c1', payload: { status: 'SCAN_QR_CODE' } }, cfg);
  const row = await W.getSession(db, 1);
  assert.equal(row.state, 'waiting_scan');
  assert.equal(row.qr_data_url, png, 'the code survives the provider\'s own status event');

  // Connected clears it: a linked phone needs no code on the screen.
  await W.handleWebhook(db, { event: 'session.status', session: 'qayd-c1', payload: { status: 'WORKING', me: '20100000000' } }, cfg);
  const up = await W.getSession(db, 1);
  assert.equal(up.state, 'connected');
  assert.equal(up.qr_data_url, null, 'and a connected session keeps no stale code');
});

test('the wait outlasts the window the provider was measured in', () => {
  // 22 Dec on the micro: the session sat in SCAN_QR_CODE from about +20s, and the code came back in
  // 145ms once it existed. A wait shorter than that window is a screen that gives up just before
  // the thing it is waiting for. This pins the production numbers without spending the time.
  const ms = process.env.QAYD_WA_QR_WAIT_MS;
  const polls = process.env.QAYD_WA_QR_POLLS;
  delete process.env.QAYD_WA_QR_WAIT_MS;
  delete process.env.QAYD_WA_QR_POLLS;
  try {
    // Measured 22 Dec on the live screen, twice: the code at +110s on one attempt, nothing at +177s
    // on the next. The wait is the longest we have watched plus room, not a guess at a fixed number.
    assert.equal(W.qrWaitMs(), 5000);
    assert.equal(W.qrWaitAttempts(), 48);
    assert.equal(W.qrWaitMs() * W.qrWaitAttempts(), 240000, 'four minutes: 177 seconds seen, with room above it');
  } finally {
    if (ms !== undefined) process.env.QAYD_WA_QR_WAIT_MS = ms;
    if (polls !== undefined) process.env.QAYD_WA_QR_POLLS = polls;
  }
});

test('starting a session waits for the code instead of asking once and giving up', { timeout: 60000 }, async () => {
  // The provider has no code for the first moment after a session is created, and the screen reads
  // the stored row: asking once stored "waiting" with no code, and nothing asked again. The wait
  // runs behind the answer now, not inside it, so this asks the returned promise how it ended.
  // The interval is set to a millisecond: the test measures the waiting, not the clock.
  process.env.QAYD_WA_QR_WAIT_MS = '1';
  process.env.QAYD_WA_QR_POLLS = '12';
  const config = { ...W.waConfig({}), url: 'https://wa.example', token: 't' };
  let qrCalls = 0;
  const slowQr = async (url, init = {}) => {
    const method = init.method || 'GET';
    const target = String(url);
    if (target.endsWith('/api/sessions') && method === 'GET') return { ok: true, text: async () => '[]' };
    if (target.endsWith('/api/sessions') && method === 'POST') return { ok: true, status: 201, text: async () => '{}' };
    if (target.includes('/auth/qr')) {
      qrCalls += 1;
      // The first two asks have nothing yet; the third has the picture.
      if (qrCalls < 3) return { ok: false, status: 404, text: async () => 'not ready' };
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ mimetype: 'image/png', data: 'A'.repeat(400) }) };
    }
    if (target.endsWith('/api/sessions/qayd-c1')) return { ok: true, text: async () => JSON.stringify({ name: 'qayd-c1', status: 'SCAN_QR_CODE' }) };
    return { ok: true, text: async () => '{}' };
  };
  const out = await W.startSession(db, 1, config, slowQr);
  assert.equal(out.state, 'waiting_scan');
  assert.equal(out.preparing, true, 'the press answers at once, before the code exists');
  assert.equal(out.has_qr, false, 'and it does not wait for the picture inside the request');
  await out.ready;
  assert.ok(qrCalls >= 3, `the code was asked for until it arrived (asks: ${qrCalls})`);
  const row = await W.getSession(db, 1);
  assert.ok(row.qr_data_url && row.qr_data_url.startsWith('data:image/png;base64,'), 'a picture the page can draw');
});
