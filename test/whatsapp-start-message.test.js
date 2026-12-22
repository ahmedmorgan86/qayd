// The screen said "the code is ready to scan" for a provider that had just refused the session with
// 404 (measured 22 Dec on the micro). A success message on a failure is the defect class this
// project keeps paying for, so the route's words are pinned here: failed says failed, and names the
// reason the provider gave.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-wastart-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;
process.env.QAYD_WA_URL = 'https://wa.example';
process.env.QAYD_WA_TOKEN = 'test-token-1';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  if (target.startsWith('http://127.0.0.1')) return realFetch(url, init);
  const method = init.method || 'GET';
  if (target.endsWith('/api/sessions') && method === 'GET') return { ok: true, status: 200, text: async () => '[]' };
  if (target.endsWith('/api/sessions') && method === 'POST') return { ok: false, status: 404, text: async () => '{"message":"not found"}' };
  return { ok: true, status: 200, text: async () => '{}' };
};

const form = (fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body: body.toString(), redirect: 'manual' };
};

test('a refused session is reported as refused, not as a code ready to scan', { timeout: 120000 }, async () => {
  const signup = await fetch(`${base()}/signup`, form({ name: 'سمر', company: 'شركة الربط', email: 'wastart@qayd.example', password: 'whatsapp-start-pass-1' }));
  assert.equal(signup.status, 302);
  const cookie = String(signup.getSetCookie ? signup.getSetCookie()[0] : signup.headers.getSetCookie()[0] || '').split(';')[0];

  const started = await fetch(`${base()}/settings/whatsapp/start`, form({}, cookie));
  assert.equal(started.status, 302);
  const where = decodeURIComponent(String(started.headers.get('location')));
  assert.doesNotMatch(where, /الكود جاهز للمسح|ready to scan/, `a refusal must not read as success: ${where}`);
  assert.match(where, /err=|%D8%B1%D9%81%D8%B6|refused|failed/i, `the refusal is on the screen: ${where}`);
});

test('an accepted session with no code yet says preparing, and the screen reloads itself', { timeout: 120000 }, async () => {
  // The press used to hold the request for ten seconds while it waited for the code. Measured 22 Dec:
  // the provider is in SCAN_QR_CODE from about +20s, so the wait outlives any proxy or a phone on a
  // weak network, and the person sees a button that did nothing and presses it again. The press now
  // answers at once, and the code arrives behind it.
  process.env.QAYD_WA_QR_WAIT_MS = '1';
  process.env.QAYD_WA_QR_POLLS = '2';
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.startsWith('http://127.0.0.1')) return before(url, init);
    const method = init.method || 'GET';
    if (target.endsWith('/api/sessions') && method === 'GET') return { ok: true, status: 200, text: async () => '[]' };
    if (target.endsWith('/api/sessions') && method === 'POST') return { ok: true, status: 201, text: async () => '{"name":"qayd-c1","status":"STARTING"}' };
    // The session is named after the company, so the status read is matched on the shape, not on a
    // name this test would have to guess.
    if (/\/api\/sessions\/[^/]+$/.test(target) && method === 'GET') return { ok: true, status: 200, text: async () => '{"status":"STARTING"}' };
    return { ok: true, status: 200, text: async () => '{}' };
  };
  try {
    const signup = await fetch(`${base()}/signup`, form({ name: 'سلمى', company: 'شركة الكود', email: 'wastart2@qayd.example', password: 'whatsapp-start-pass-2' }));
    assert.equal(signup.status, 302);
    const cookie = String(signup.getSetCookie ? signup.getSetCookie()[0] : signup.headers.getSetCookie()[0] || '').split(';')[0];

    const started = await fetch(`${base()}/settings/whatsapp/start`, form({}, cookie));
    assert.equal(started.status, 302);
    const where = decodeURIComponent(String(started.headers.get('location')));
    assert.match(where, /بيجهّز الكود|Preparing the code/, `the press answers at once and says so: ${where}`);
    assert.doesNotMatch(where, /جاهز للمسح|ready to scan/, `a code that does not exist yet is not "ready to scan": ${where}`);

    // The screen reads the stored row, so it has to come back for it - but by asking for the row, not
    // by reloading the page: a reload every few seconds cuts the scroll and anything half typed in
    // the test-message box below it.
    const page = await (await fetch(`${base()}/settings/whatsapp`, { headers: { Cookie: cookie } })).text();
    assert.match(page, /data-wa-wait data-url="\/settings\/whatsapp\/state"/, 'the waiting block asks for the row');
    assert.doesNotMatch(page, /window\.location\.replace|location\.reload/, 'and it never reloads the page under the person');
    assert.doesNotMatch(page, /اضغط تحديث الحالة بعد لحظة|Press refresh in a moment/, 'it no longer asks the person to press refresh');
    // And it does not spin forever: thirty seconds without a code says so, and offers the retry.
    assert.match(page, /240 ثانية|240 seconds/, 'the screen says when it has waited long enough, and the number is the measured one');
    assert.match(page, /جرّب تاني|Try again/, 'and gives a button to try again');
    assert.match(page, /امسح الجلسة|Delete the session/, 'and one to clear the session and start over');
    // A still page for three minutes is a page people leave: the wait shows a count that moves.
    assert.match(page, /data-wa-tick/, 'the waiting block carries a counter');
    assert.match(page, /secs\+=1/, 'and the script moves it');
    assert.match(page, /setInterval/, 'on a clock of its own, not on the poll');
    // It says delay, not failure: nothing has failed yet.
    assert.doesNotMatch(page, /(?:^|>)\s*فشل\s*(?:<|$)/, 'the message does not call a slow start a failure');
    // And when the provider does report a state, the screen says it in the page's own language:
    // "failed" typed into an Arabic screen is the defect the last measurement found.
    assert.match(page, /data-wa-labels=/, 'the block carries the words for each state');
    // The attribute is HTML-escaped, which is what makes it safe to put JSON in an attribute at all.
    assert.match(page, /&quot;failed&quot;:&quot;الربط فشل&quot;/, 'including the Arabic words for a failed session');
    assert.match(page, /data-wa-badge/, 'the badge can be updated with it');
    assert.match(page, /showState/, 'and the script uses it instead of printing the internal name');

    // The row it asks for is the row the screen already reads: same auth, same company, JSON.
    const row = await fetch(`${base()}/settings/whatsapp/state`, { headers: { Cookie: cookie, Accept: 'application/json' } });
    assert.equal(row.status, 200);
    const data = await row.json();
    assert.equal(data.state, 'waiting_scan');
    assert.equal(data.has_qr, false, 'no code exists yet, and the answer does not pretend one does');
    const anon = await fetch(`${base()}/settings/whatsapp/state`, { redirect: 'manual' });
    assert.ok(anon.status === 302 || anon.status === 401, `a signed-out ask does not read the session: ${anon.status}`);
  } finally {
    globalThis.fetch = before;
  }
});
