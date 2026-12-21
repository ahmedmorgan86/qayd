// The sign-in lock was the only door with a limit. A script could create accounts, or walk the
// space of invitation tokens, as fast as the network allowed. These tests drive the real routes
// over HTTP and check that both doors now wait after five tries, that the two counters do not
// share a key, and that a success clears the count.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-throttle-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_AUTH;

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = `http://127.0.0.1:${mod.server.address().port}`;
const S = await import('../src/security.js');

const post = (route, body, ip) => fetch(base + route, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip },
  body: new URLSearchParams(body).toString(),
  redirect: 'manual',
});

test('five refused sign-ups from one host and the sixth is turned away with 429', async () => {
  const ip = '203.0.113.41';
  const codes = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await post('/signup', { email: `flood${i}@example.com`, password: 'weak', name: 'x', company: '' }, ip);
    codes.push(res.status);
  }
  assert.deepEqual(codes.slice(0, 4), [400, 400, 400, 400], 'the first four are refused for their own reason');
  assert.equal(codes[4], 429, 'the fifth refusal is the lock, as it is on the sign-in door');
  assert.equal(codes[5], 429, 'and the door stays shut after it');
  const page = await (await post('/signup', { email: 'flood9@example.com', password: 'weak', name: 'x', company: '' }, ip)).text();
  assert.match(page, /الدخول متوقف|Sign-in is paused/, 'and the person is told to wait rather than to fix the form');
});

test('a different host is not affected by another host\'s flood', async () => {
  const res = await post('/signup', { email: 'someone@example.com', password: 'weak', name: 'x', company: '' }, '203.0.113.42');
  assert.equal(res.status, 400, 'a fresh caller gets its own five tries');
});

test('a run of wrong invitation tokens is turned away with 429', async () => {
  const ip = '203.0.113.51';
  const codes = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await post(`/invite/not-a-real-token-${i}`, { password: 'x', name: 'x' }, ip);
    codes.push(res.status);
  }
  assert.ok(codes.slice(0, 4).every((c) => c === 400 || c === 404), `the first four answer on their own merits, got ${codes}`);
  assert.equal(codes[4], 429, 'the fifth wrong token locks the door');
  assert.equal(codes[5], 429, 'and it stays locked');
});

test('the sign-up and the sign-in counters are kept apart', async () => {
  const key = '203.0.113.61';
  await S.recordFailure(mod.db, key, new Date(), 'signup');
  const signup = await S.lockState(mod.db, key, new Date(), 'signup');
  const signin = await S.lockState(mod.db, key, new Date(), 'signin');
  assert.equal(signup.failures, 1, 'the sign-up door counted one');
  assert.equal(signin.failures, 0, 'the sign-in door counted nothing: one door cannot close another');
  await S.clearFailures(mod.db, key, 'signup');
  assert.equal((await S.lockState(mod.db, key, new Date(), 'signup')).failures, 0, 'a success clears only its own count');
});

test('the door opens again once the lock has run out', async () => {
  const key = '203.0.113.71';
  const now = new Date('2026-12-18T10:00:00Z');
  for (let i = 0; i < S.MAX_FAILURES; i += 1) await S.recordFailure(mod.db, key, now, 'signup');
  assert.equal((await S.lockState(mod.db, key, now, 'signup')).locked, true);
  const later = new Date(now.getTime() + (S.LOCK_MINUTES + 1) * 60000);
  assert.equal((await S.lockState(mod.db, key, later, 'signup')).locked, false, 'the wait is a wait, not a ban');
});
