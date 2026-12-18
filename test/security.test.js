// Sign-in security: the door waits after five wrong passwords, a good password clears the
// count, and a person can see and end the sessions their account is open on.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-security-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_BACKUP_SCHEDULE = 'off';
delete process.env.DATABASE_URL;
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const S = await import('../src/security.js');

after(async () => {
  try { await db.close?.(); } catch { /* gone */ }
  mod.server.closeAllConnections?.();
  await new Promise((r) => mod.server.close(r));
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
});
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

const EMAIL = `owner-${Date.now()}@example.com`;
const PASSWORD = 'a-good-password-1';
let ownerCookie = '';

test('a new account can sign in, and the sign-in is recorded with its device', async () => {
  const signup = await post('/signup', { email: EMAIL, password: PASSWORD, name: 'أحمد', company: 'شركة النيل' });
  assert.equal(signup.status, 302);
  ownerCookie = cookieOf(signup);
  assert.match(ownerCookie, /^qayd_session=/);
  const page = await fetch(`${base}/account/sessions`, { headers: { cookie: ownerCookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /هذا الجهاز/, 'the current device is marked');
});

test('five wrong passwords lock the address, and the page says how long', async () => {
  for (let i = 0; i < 5; i += 1) {
    const res = await post('/signin', { email: EMAIL, password: 'wrong' });
    assert.ok([401, 429].includes(res.status));
  }
  const locked = await post('/signin', { email: EMAIL, password: PASSWORD });
  assert.equal(locked.status, 429, 'even the right password waits while the door is locked');
  const html = await locked.text();
  assert.match(html, /الدخول متوقف مؤقتًا/);
  assert.match(html, /\d+ دقيقة/, 'the message carries the number of minutes');
  const state = await S.lockState(db, EMAIL);
  assert.equal(state.locked, true);
});

test('the lock runs out on its own, and a good password clears the count', async () => {
  const later = new Date(Date.now() + 16 * 60000);
  const state = await S.lockState(db, EMAIL, later);
  assert.equal(state.locked, false, 'after the window the door opens again');
  const ok = await post('/signin', { email: EMAIL, password: PASSWORD });
  assert.equal(ok.status, 302);
  const row = await db.prepare('SELECT count FROM login_attempts WHERE email = ?').get(EMAIL);
  assert.equal(row, undefined, 'a good sign-in leaves no counter behind');
});

test('a wrong password on another address does not lock this one', async () => {
  for (let i = 0; i < 6; i += 1) await post('/signin', { email: 'someone-else@example.com', password: 'nope' });
  const res = await post('/signin', { email: EMAIL, password: PASSWORD });
  assert.equal(res.status, 302, 'this account still signs in');
});

test('the sessions screen lists the other device, and ending it signs it out', async () => {
  const second = await post('/signin', { email: EMAIL, password: PASSWORD });
  const secondCookie = cookieOf(second);
  assert.match(secondCookie, /^qayd_session=/);

  const list = await fetch(`${base}/account/sessions`, { headers: { cookie: ownerCookie } });
  const html = await list.text();
  assert.match(html, /الجلسات المفتوحة/);
  const ids = [...html.matchAll(/name="id" value="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 1, 'the other session is listed with its id');

  const ended = await post('/account/sessions/revoke', { id: ids[0] }, ownerCookie);
  assert.equal(ended.status, 302);
  const after = await fetch(`${base}/account/sessions`, { headers: { cookie: secondCookie }, redirect: 'manual' });
  assert.equal(after.status, 302, 'the ended session no longer reaches a signed-in page');
  assert.match(after.headers.get('location') || '', /signin/);
});

test('a device is described, not identified', () => {
  assert.equal(S.describeDevice('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36'), 'Chrome · Windows');
  assert.equal(S.describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/605.1'), 'Safari · iOS');
  assert.equal(S.describeDevice(''), '');
});

// A session that has never been used has no last_seen_at. The screen used to order by
// COALESCE(last_seen_at, created_at), which Postgres refuses because one column is a timestamp
// and the other is text, so the whole page failed for every user. This covers the shape of that
// row and the sentence a failure may show.
test('a session that was never used still lists, and a failure never shows the driver text', async () => {
  const signed = await post('/signup', { name: 'سلمى', company: 'شركة الجلسات', email: 'salma@sessions.example', password: 'a-long-password' });
  const cookie = cookieOf(signed);
  const me = await db.prepare('SELECT id FROM users WHERE email = ?').get('salma@sessions.example');
  // The row the screen broke on: a session with no last_seen_at at all.
  await db.prepare('UPDATE sessions SET last_seen_at = NULL WHERE user_id = ?').run(me.id);
  const page = await fetch(base + '/account/sessions', { headers: { cookie } });
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /الجلسات والأجهزة|Sessions and devices/);
  assert.ok(!/COALESCE|cannot be matched|syntax error|SQLSTATE/.test(html), 'no database sentence reaches the page');
});
