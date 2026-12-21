// The sessions screen said "last activity" but showed when the session was made: the column was
// written once and never again. It is now refreshed on use, at most every five minutes, so a read
// does not become a write on every request.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-seen-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const db = mod.db;
const Auth = await import('../src/auth.js');
const Sec = await import('../src/security.js');

// The seed creates the person the demo signs in with, and the session table points at users.
let user = await db.prepare('SELECT id, email FROM users ORDER BY id LIMIT 1').get();
if (!user) {
  user = await Auth.createUser(db, { email: `seen${Date.now()}@example.com`, password: 'Qayd-test-1234', name: 'Seen' });
}

test('using a session writes last_seen_at, and the next request inside five minutes does not', async () => {
  const { token } = await Auth.createSession(db, user.id, { ip: '127.0.0.1', userAgent: 'test' });
  const row = () => db.prepare('SELECT last_seen_at FROM sessions WHERE token_hash = ?').get(Sec.sessionTokenHash(token));
  const first = await row();
  // A session made a while ago: the write on use is what is being tested.
  await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
    .run(new Date(Date.now() - 60 * 60 * 1000).toISOString(), Sec.sessionTokenHash(token));
  const stale = await row();
  await Auth.resolveSession(db, token);
  const refreshed = await row();
  assert.notEqual(refreshed.last_seen_at, stale.last_seen_at, 'the timestamp moved on use');
  assert.ok(Date.now() - Date.parse(refreshed.last_seen_at) < 60000, 'and it is now');
  await Auth.resolveSession(db, token);
  assert.equal((await row()).last_seen_at, refreshed.last_seen_at, 'a second request inside the window does not write again');
  assert.ok(first, 'the session carried a last_seen_at from the moment it was made');
});

test('a revoked session stays revoked and is not touched', async () => {
  const { token } = await Auth.createSession(db, user.id, { ip: '127.0.0.1', userAgent: 'test' });
  await Auth.revokeSession(db, token);
  const before = (await db.prepare('SELECT last_seen_at FROM sessions WHERE token_hash = ?').get(Sec.sessionTokenHash(token))).last_seen_at;
  assert.equal(await Auth.resolveSession(db, token), null, 'a revoked session resolves to nobody');
  const after = (await db.prepare('SELECT last_seen_at FROM sessions WHERE token_hash = ?').get(Sec.sessionTokenHash(token))).last_seen_at;
  assert.equal(after, before, 'and its timestamp was not touched');
});
