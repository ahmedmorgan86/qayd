// Signing out is a POST. A GET that ends a session can be fired by a prefetch, a crawler
// or an <img src>, so the route refuses to act on one - but every place in the app that
// offers sign-out has to send a POST, or the button silently does nothing and the person
// stays signed in. This holds the route and the markup to that, over HTTP.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-signout-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
// The server keeps the process alive, so a file that starts it has to stop it: without this
// the tests all pass and the runner never exits, which reads as a hang.
test.after(() => { try { mod.server.closeAllConnections?.(); mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (cookie) headers.cookie = cookie;
  return { method: 'POST', headers, body: body.toString(), redirect: 'manual' };
};

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة النيل', email: 'owner@nile.example', password: 'a-long-password',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
assert.match(cookie, /^qayd_session=/);

test('the app offers sign-out as a POST form, never as a link', async () => {
  const home = await fetch(base + '/', { headers: { cookie } });
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /<form[^>]*method="post"[^>]*action="\/signout"/,
    'the account menu posts to /signout');
  assert.doesNotMatch(html, /<a[^>]*href="\/signout"/,
    'no anchor asks for sign-out with a GET');
});

test('no page in the source asks for sign-out with a GET', () => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(text, /href="\/signout"/, `${f} has no GET link to /signout`);
  }
});

test('a GET to /signout changes nothing, and shows the button', async () => {
  const get = await fetch(base + '/signout', { headers: { cookie }, redirect: 'manual' });
  assert.equal(get.status, 200, 'a GET is answered with a page, not an error');
  const html = await get.text();
  assert.match(html, /<form[^>]*method="post"[^>]*action="\/signout"/, 'the page offers the POST');
  const still = await fetch(base + '/', { headers: { cookie }, redirect: 'manual' });
  assert.equal(still.status, 200, 'the session survives a GET');
});

test('a POST to /signout ends the session and the old cookie stops working', async () => {
  const out = await fetch(base + '/signout', form({}, cookie));
  assert.equal(out.status, 302);
  // Out means back to the public site. It used to land on /signin, which had no way home.
  assert.equal(out.headers.get('location'), '/landing');
  assert.match(out.headers.get('set-cookie') || '', /qayd_session=;.*Max-Age=0/);
  const after = await fetch(base + '/items', { headers: { cookie }, redirect: 'manual' });
  assert.equal(after.status, 302, 'the revoked cookie no longer opens the app');
  assert.equal(after.headers.get('location'), '/signin?next=%2Fitems');
  const live = await mod.db.prepare('SELECT count(*) AS n FROM sessions WHERE revoked_at IS NULL').get();
  assert.equal(Number(live.n), 0, 'the session row is revoked on the server, not only dropped from the cookie');
});

test('a signed-in page is never stored by the browser, so back cannot repaint it', async () => {
  const again = await fetch(base + '/signin', form({ email: 'owner@nile.example', password: 'a-long-password' }));
  assert.equal(again.status, 302);
  const cookie2 = cookieOf(again);
  const home = await fetch(base + '/', { headers: { cookie: cookie2 } });
  assert.equal(home.status, 200);
  assert.match(home.headers.get('cache-control') || '', /no-store/, 'the page carries no-store');
  const signinPage = await fetch(base + '/signin');
  assert.match(signinPage.headers.get('cache-control') || '', /no-store/, 'the sign-in page too');
});

test('the favicon the browser asks for by itself is served', async () => {
  const ico = await fetch(base + '/favicon.ico');
  assert.equal(ico.status, 200);
  assert.equal(ico.headers.get('content-type'), 'image/x-icon');
  const bytes = Buffer.from(await ico.arrayBuffer());
  assert.ok(bytes.length > 100, 'a real icon, not an empty body');
});
