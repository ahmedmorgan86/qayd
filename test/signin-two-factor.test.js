// The second step of a sign-in over HTTP: a correct password with the second factor on opens the code
// screen and nothing else, a wrong code keeps the door shut, the right code opens the session, and a
// recovery code works exactly once.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-2fa-flow-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const A = await import('../src/auth.js');
const S = await import('../src/security.js');
const T = await import('../src/totp.js');
const base = `http://127.0.0.1:${mod.server.address().port}`;

const email = `flow-${Date.now()}@example.com`;
const password = 'Passw0rd!123';
const created = await A.createUser(db, { email, password, name: 'صاحب' });
const userId = created.id;

const post = async (path, fields) => {
  const res = await fetch(base + path, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: res.status, text: await res.text(), cookie: res.headers.get('set-cookie') || '' };
};
const cookieToken = (cookie) => {
  const m = /qayd_session=([^;]+)/.exec(cookie || '');
  return m ? decodeURIComponent(m[1]) : '';
};

test('without a second factor the password alone still signs in', async () => {
  const out = await post('/signin?auth=1', { email, password });
  assert.ok(out.status === 302 || out.status === 303, `expected a redirect, got ${out.status}`);
  const token = cookieToken(out.cookie);
  assert.ok(token, 'a session cookie was set');
  assert.ok(await A.resolveSession(db, token));
});

test('with the second factor on, a correct password opens the code screen and no session', async () => {
  const started = await S.beginTotp(db, userId, email);
  await S.confirmTotp(db, userId, T.codeAt(started.secret, Date.now()), Date.now());
  const out = await post('/signin?auth=1', { email, password });
  assert.equal(out.status, 200, 'the answer is a page, not a redirect');
  assert.equal(cookieToken(out.cookie), '', 'no session cookie yet');
  assert.match(out.text, /name="pending"/, 'the page carries the pending token');
  const token = /name="pending" value="([^"]+)"/.exec(out.text)[1];
  assert.ok(await S.resolvePending2fa(db, token), 'the pending row exists');
});

test('a wrong code is refused and the pending row stays usable', async () => {
  const first = await post('/signin?auth=1', { email, password });
  const pending = /name="pending" value="([^"]+)"/.exec(first.text)[1];
  const bad = await post('/signin/code', { pending, code: '000000' });
  assert.equal(bad.status, 401);
  assert.equal(cookieToken(bad.cookie), '');
  assert.ok(await S.resolvePending2fa(db, pending), 'a wrong code does not burn the step');
});

test('the right code opens the session and spends the pending row', async () => {
  const started = await db.prepare('SELECT * FROM user_totp WHERE user_id = ?').get(userId);
  const first = await post('/signin?auth=1', { email, password });
  const pending = /name="pending" value="([^"]+)"/.exec(first.text)[1];
  const out = await post('/signin/code', { pending, code: T.codeAt(started.secret, Date.now()) });
  assert.ok(out.status === 302 || out.status === 303, `expected a redirect, got ${out.status}`);
  const token = cookieToken(out.cookie);
  assert.ok(token && await A.resolveSession(db, token), 'the session exists');
  assert.equal(await S.resolvePending2fa(db, pending), null, 'the step cannot be replayed');
});

test('a recovery code stands in for the phone, once', async () => {
  const codes = await S.issueRecoveryCodes(db, userId);
  assert.equal(codes.length, 8);
  const first = await post('/signin?auth=1', { email, password });
  const pending = /name="pending" value="([^"]+)"/.exec(first.text)[1];
  const out = await post('/signin/code', { pending, code: codes[0] });
  assert.ok(out.status === 302 || out.status === 303);
  assert.ok(cookieToken(out.cookie));
  assert.equal(await S.recoveryCodesLeft(db, userId), 7);

  const again = await post('/signin?auth=1', { email, password });
  const pending2 = /name="pending" value="([^"]+)"/.exec(again.text)[1];
  const reused = await post('/signin/code', { pending: pending2, code: codes[0] });
  assert.equal(reused.status, 401, 'a used recovery code does not work again');
});
