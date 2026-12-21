// Turning the second step on is the moment a person stops trusting a session they no longer watch.
// A device that stayed signed in through it would walk past the thing it was supposed to protect,
// so enabling two-factor signs every other device out and keeps this one, with a fresh session.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-2fa-sessions-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
const S = await import('../src/security.js');
const T = await import('../src/totp.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});
const get = (p, cookie) => fetch(base + p, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
const signIn = (email, password) => post('/signin', { email, password });

const email = 'owner@nile.example';
const password = 'first-password-1';
const signup = await post('/signup', { name: 'أحمد', company: 'شركة النيل', email, password });
assert.equal(signup.status, 302);
const deviceOne = cookieOf(signup);
const deviceTwo = cookieOf(await signIn(email, password));
assert.ok(deviceOne && deviceTwo, 'two sessions were not opened');

const user = await db.prepare('SELECT id FROM users WHERE email = ?').get(email);
let onCookie = '';

test('enabling two-factor signs the other device out and keeps this one', async () => {
  const started = await S.beginTotp(db, user.id, email);
  const code = T.codeAt(started.secret, Date.now());
  const res = await post('/account/two-factor/confirm', { code }, deviceOne);
  assert.equal(res.status, 200, `confirming answered ${res.status}`);

  const other = await get('/account/password', deviceTwo);
  assert.equal(other.status, 302, 'the other device stayed signed in after two-factor was turned on');
  assert.match(String(other.headers.get('location')), /signin/, 'the other device was not sent to sign in');

  const fresh = cookieOf(res) || deviceOne;
  onCookie = fresh;
  const here = await get('/account/password', fresh);
  assert.equal(here.status, 200, 'the device that turned two-factor on was signed out');
});

test('turning two-factor off signs the other devices out too', async () => {
  // While two-factor is on, a password alone opens no session: the code step is the only way in.
  // So the device that turns it off is the one that turned it on, holding the session from then.
  const mine = cookieOf(await signIn(email, password));
  assert.equal(mine, '', 'a password alone opened a session while two-factor was on');

  const secret = (await db.prepare('SELECT secret FROM user_totp WHERE user_id = ?').get(user.id)).secret;
  const off = await post('/account/two-factor/off', { code: T.codeAt(secret, Date.now()) }, onCookie);
  assert.equal(off.status, 302, `turning it off answered ${off.status}`);
  const after = await get('/account/password', onCookie);
  assert.equal(after.status, 302, 'the device kept the session it had before turning two-factor off');
  const fresh = cookieOf(off);
  assert.ok(fresh, 'the device that turned it off was not given a fresh session');
  const works = await get('/account/password', fresh);
  assert.equal(works.status, 200, 'the fresh session does not work');
});
