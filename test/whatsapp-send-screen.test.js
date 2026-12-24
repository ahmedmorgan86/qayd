// A channel is only proven by a message that leaves. Until now the only way to find out whether
// sending worked was to wait for a real invoice, which means a customer finds out for you. This
// walks the screen's own button: signed in, provider configured, session connected, one test
// message - and it checks both halves: that the provider was actually called with the company's own
// session and the API key, and that the row the screen shows says sent. Then the honest other half:
// with the session not connected, nothing leaves and the row says why.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-wasend-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;
process.env.QAYD_WA_URL = 'https://wa.example';
process.env.QAYD_WA_TOKEN = 'test-token-1';
// The queue does not send between 21:00 and 09:00 Cairo, so this file passed all afternoon and
// failed every evening - a test that changes its answer with the clock is worse than no test. The
// window is switched off here (equal bounds mean no quiet window at all) because quiet hours are
// their own behaviour with their own test, not something this one is measuring.
process.env.QAYD_WA_QUIET_FROM = '00:00';
process.env.QAYD_WA_QUIET_TO = '00:00';

const mod = await import('../src/server.js');
const db = mod.db;
const W = await import('../src/whatsapp.js');
const { withConnection, setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

// The provider is not reachable from a test, and must not be. Everything that is not the app under
// test goes to a recorder that answers the way WAHA answers.
const realFetch = globalThis.fetch;
const providerCalls = [];
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  if (target.startsWith('http://127.0.0.1')) return realFetch(url, init);
  providerCalls.push({ url: target, method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
  if (target.endsWith('/api/sendText')) return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'wamid.out.1' }) };
  return { ok: true, status: 200, text: async () => '{}' };
};

// A screen answers before the work behind it finishes: the flush that releases a message waiting
// for the phone runs after the POST returns, so counting provider calls the instant the response
// arrives measures the machine, not the behaviour. This waits for the condition with a deadline and
// then lets the assertion say what it saw. A fixed sleep would pass on a fast runner and fail on a
// loaded one - which is what happened: the same tree went red on this file and green on the one
// before it.
const until = async (check, ms = 10000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return await check();
};

const form = (fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body: body.toString(), redirect: 'manual' };
};

test('the screen sends one test message from the company\'s own session, and says so honestly when it cannot', { timeout: 120000 }, async () => {
  const signup = await fetch(`${base()}/signup`, form({ name: 'هالة', company: 'شركة الإرسال', email: 'wasend@qayd.example', password: 'whatsapp-send-pass-1' }));
  assert.equal(signup.status, 302);
  const cookie = String(signup.headers.getSetCookie()[0] || '').split(';')[0];

  const company = await withConnection(db, async () => {
    const c = await withConnection(db, () => companyIdOf(db, 'wasend@qayd.example'));
    await setTenant(db, c);
    return c;
  });

  // The button is on the screen only when a provider exists: offering one that cannot work is the
  // defect this screen was written to avoid.
  let screen = await (await fetch(`${base()}/settings/whatsapp`, { headers: { Cookie: cookie } })).text();
  assert.match(screen, /action="\/settings\/whatsapp\/test"/, 'the screen offers the test send');

  // Nothing leaves while the session is not connected: the row waits, with the reason written down.
  const waiting = await fetch(`${base()}/settings/whatsapp/test`, form({ phone: '20100000011' }, cookie));
  assert.equal(waiting.status, 302);
  const waited = decodeURIComponent(String(waiting.headers.get('location')));
  assert.match(waited, /ok=/, `the screen answers with what happened: ${waited}`);
  const rowWhileWaiting = await withConnection(db, async () => {
    await setTenant(db, company);
    return db.prepare("SELECT status, error FROM wa_messages WHERE company_id = ? AND kind = 'test' ORDER BY id DESC LIMIT 1").get(company);
  });
  assert.equal(rowWhileWaiting.status, 'waiting_session', 'a disconnected session leaves the message waiting, not sent');
  assert.equal(providerCalls.filter((c) => c.url.endsWith('/api/sendText')).length, 0, 'and the provider was not called');

  // Connected: the same press goes out, from this company's session, with the key.
  await withConnection(db, async () => { await setTenant(db, company); await W.setSessionState(db, company, 'connected', { phone: '20100000000' }); });
  const sent = await fetch(`${base()}/settings/whatsapp/test`, form({ phone: '20100000012' }, cookie));
  assert.equal(sent.status, 302);
  const sentLocation = decodeURIComponent(String(sent.headers.get('location')));
  assert.match(sentLocation, /ok=/, `the send is reported: ${sentLocation}`);

  // Two messages leave, and that is the right answer: the one that waited for the phone goes back
  // into the queue the moment the phone is there, so connecting does not strand the message that
  // was typed first.
  // The button queues; the worker sends on its next pass, and its pass is a minute apart. Rather
  // than wait a minute for a timer, the test runs the same pass the worker runs - processQueue is
  // the function the tick calls, with the same arguments.
  await withConnection(db, () => W.processQueue(db, company));
  const sentCalls = () => providerCalls.filter((c) => c.url.endsWith('/api/sendText'));
  const both = await until(() => sentCalls().length === 2);
  const calls = sentCalls();
  assert.equal(both, true, `the waiting message caught up, and the new one went out (saw ${calls.length})`);
  const numbers = calls.map((c) => String(c.body.chatId || '')).join(' ');
  assert.ok(numbers.includes('20100000011'), 'the message that waited left too');
  assert.ok(numbers.includes('20100000012'), 'and the number typed on the screen');
  for (const call of calls) {
    assert.equal(call.url, 'https://wa.example/api/sendText', 'through the configured provider');
    assert.equal(call.body.session, W.sessionNameFor(company), 'from the company\'s own session, never a shared one');
    assert.equal(call.headers['X-Api-Key'] || call.headers['x-api-key'], 'test-token-1', 'with the API key in the header');
  }

  const readRows = async () => await withConnection(db, async () => {
    await setTenant(db, company);
    return db.prepare("SELECT phone, status, sent_at, provider_ref FROM wa_messages WHERE company_id = ? AND kind = 'test' ORDER BY id").all(company);
  });
  await until(async () => (await readRows()).every((r) => r.status === 'sent'));
  const rows = await readRows();
  assert.equal(rows.length, 2, 'two rows, one per press');
  for (const row of rows) {
    assert.equal(row.status, 'sent', `the row for ${row.phone} says sent`);
    assert.ok(row.sent_at, 'with the time it left');
  }

  screen = await (await fetch(`${base()}/settings/whatsapp`, { headers: { Cookie: cookie } })).text();
  assert.match(screen, /20100000012/, 'and the number appears on the screen');
});
