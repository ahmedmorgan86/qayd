// Google sign-in, driven over HTTP the way a person would: the button, the redirect out, the way
// back. Google itself is a local stand-in, so this holds the code to the protocol instead of to
// Google being reachable, and no real address is ever sent anywhere.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// --- the stand-in for Google: one token per code, one profile per token
const profiles = new Map([
  ['tok-owner', { sub: 'google-sub-owner', email: 'owner@nile.example', email_verified: true, name: 'أحمد' }],
  ['tok-stranger', { sub: 'google-sub-stranger', email: 'stranger@nile.example', email_verified: true }],
  ['tok-unverified', { sub: 'google-sub-unverified', email: 'owner@nile.example', email_verified: false }],
  ['tok-othersub', { sub: 'google-sub-other', email: 'owner@nile.example', email_verified: true }],
]);
const stub = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/token' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const code = new URLSearchParams(body).get('code');
      const token = `tok-${code}`;
      if (!profiles.has(token)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"error":"invalid_grant"}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: token, token_type: 'Bearer', expires_in: 3600 }));
    });
    return;
  }
  if (url.pathname === '/userinfo') {
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const p = profiles.get(token);
    if (!p) { res.writeHead(401); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(p));
    return;
  }
  res.writeHead(404);
  res.end();
});
await new Promise((r) => stub.listen(0, '127.0.0.1', r));
// The stand-in is a real server and holds a handle; it is closed with the file so the run ends.
after(() => { stub.closeAllConnections(); stub.close(); mod.server.closeAllConnections(); mod.server.close(); });
const stubBase = `http://127.0.0.1:${stub.address().port}`;

process.env.GOOGLE_AUTHORIZE_URL = `${stubBase}/authorize`;
process.env.GOOGLE_TOKEN_URL = `${stubBase}/token`;
process.env.GOOGLE_USERINFO_URL = `${stubBase}/userinfo`;
process.env.GOOGLE_CLIENT_ID = 'test-client';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';

const dbFile = path.join(os.tmpdir(), `qayd-google-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res, name) => (res.headers.getSetCookie() || []).map((c) => c.split(';')[0])
  .find((c) => c.startsWith(`${name}=`)) || '';

// A person with an account, made the ordinary way: Google opens accounts, it does not make them.
const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة النيل', email: 'owner@nile.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302, 'sign up redirects into the app');

const out = await fetch(base + '/auth/google', { redirect: 'manual' });
assert.equal(out.status, 302, 'the door sends the browser to Google');
const to = new URL(out.headers.get('location'));
assert.equal(to.searchParams.get('client_id'), 'test-client');
assert.equal(to.searchParams.get('response_type'), 'code');
assert.equal(to.searchParams.get('scope'), 'openid email profile');
assert.match(to.searchParams.get('redirect_uri'), /\/auth\/google\/callback$/);
const state = to.searchParams.get('state');
assert.ok(state, 'the request carries a state');
const stateCookie = cookieOf(out, 'qayd_google_state');
assert.equal(stateCookie, `qayd_google_state=${state}.`, 'the state comes back to us in a cookie, not in the URL alone');

const callback = (code, givenState, cookie = stateCookie) =>
  fetch(`${base}/auth/google/callback?code=${code}&state=${encodeURIComponent(givenState)}`, {
    headers: { cookie }, redirect: 'manual',
  });

test('the sign-in page offers Google when the deployment holds a client', async () => {
  const page = await fetch(base + '/signin');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /href="\/auth\/google"/);
});

test('a code that arrives without the state cookie is not exchanged', async () => {
  const res = await callback('owner', state, '');
  assert.equal(res.status, 400);
  assert.match(await res.text(), /الدخول بجوجل لم يكتمل/);
});

test('a code with a different state is refused too', async () => {
  const res = await callback('owner', 'someone-elses-state');
  assert.equal(res.status, 400);
});

test('a verified address that holds an account opens it, and the identity is recorded once', async () => {
  const res = await callback('owner', state);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');
  const session = cookieOf(res, 'qayd_session');
  assert.match(session, /^qayd_session=/);
  const row = await db.prepare('SELECT google_sub FROM users WHERE email = ?').get('owner@nile.example');
  assert.equal(row.google_sub, 'google-sub-owner');
  const home = await fetch(base + '/', { headers: { cookie: session } });
  assert.equal(home.status, 200, 'the session Google opened is the same session every door gives');
});

test('a second visit finds the account by the Google identity, not by the address', async () => {
  const again = await fetch(base + '/auth/google', { redirect: 'manual' });
  const st = new URL(again.headers.get('location')).searchParams.get('state');
  const res = await callback('owner', st, cookieOf(again, 'qayd_google_state'));
  assert.equal(res.status, 302);
  assert.match(cookieOf(res, 'qayd_session'), /^qayd_session=/);
});

test('an address nobody here holds is refused, and no account is made for it', async () => {
  const start = await fetch(base + '/auth/google', { redirect: 'manual' });
  const st = new URL(start.headers.get('location')).searchParams.get('state');
  const res = await callback('stranger', st, cookieOf(start, 'qayd_google_state'));
  assert.equal(res.status, 401);
  assert.match(await res.text(), /مفيش حساب قيد بالبريد ده/);
  const row = await db.prepare('SELECT id FROM users WHERE email = ?').get('stranger@nile.example');
  assert.equal(row, undefined, 'a redirect never creates a tenant');
});

test('an address Google has not verified is not an identity', async () => {
  const start = await fetch(base + '/auth/google', { redirect: 'manual' });
  const st = new URL(start.headers.get('location')).searchParams.get('state');
  const res = await callback('unverified', st, cookieOf(start, 'qayd_google_state'));
  assert.equal(res.status, 400);
});

test('an account already tied to one Google identity is not re-pointed at another', async () => {
  const start = await fetch(base + '/auth/google', { redirect: 'manual' });
  const st = new URL(start.headers.get('location')).searchParams.get('state');
  const res = await callback('othersub', st, cookieOf(start, 'qayd_google_state'));
  assert.equal(res.status, 401);
  assert.match(await res.text(), /مربوط بحساب جوجل تاني/);
  const row = await db.prepare('SELECT google_sub FROM users WHERE email = ?').get('owner@nile.example');
  assert.equal(row.google_sub, 'google-sub-owner', 'the first identity still holds the account');
});

test('the state cookie is cleared on the way back, whatever the answer', async () => {
  const res = await callback('owner', state);
  const cleared = (res.headers.getSetCookie() || []).find((c) => c.startsWith('qayd_google_state='));
  assert.ok(cleared, 'the cookie is set again');
  assert.match(cleared, /Max-Age=0/);
});
