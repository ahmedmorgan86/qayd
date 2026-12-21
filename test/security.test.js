// The security extras: a TOTP that matches the published RFC 6238 vectors, a second factor that only
// switches on after the person proves their app works, an idle session that closes itself, and a
// login record that says who signed in from where.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-security-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const T = await import('../src/totp.js');
const S = await import('../src/security.js');
const A = await import('../src/auth.js');

const created = await A.createUser(db, { email: `sec-${Date.now()}@example.com`, password: "Passw0rd!123", name: "حارس" });
const user = created && created.id ? created.id : created;

test('the code generator reproduces the RFC 6238 vectors exactly', () => {
  const secret = T.base32Encode(Buffer.from('12345678901234567890'));
  const vectors = [[59, '94287082'], [1111111109, '07081804'], [1234567890, '89005924'],
    [2000000000, '69279037'], [20000000000, '65353130']];
  for (const [seconds, expected] of vectors) {
    assert.equal(T.hotp(secret, Math.floor(seconds / 30), 8), expected, `vector at ${seconds}`);
  }
  assert.equal(T.codeAt(secret, 59 * 1000).length, 6);
  assert.equal(T.codeAt(secret, 59 * 1000), '287082', 'six digits are the tail of the eight');
});

test('base32 survives a round trip, and a bad character is refused', () => {
  const bytes = Buffer.from('a secret worth keeping');
  assert.deepEqual(T.base32Decode(T.base32Encode(bytes)), bytes);
  assert.throws(() => T.base32Decode('ABC1'), /base32_invalid/);
});

test('a code is accepted inside one step and refused outside it', () => {
  const secret = T.generateSecret();
  const at = 1_800_000_000_000;
  const code = T.codeAt(secret, at);
  assert.equal(T.verifyCode(secret, code, { atMs: at }), true);
  assert.equal(T.verifyCode(secret, code, { atMs: at + 30_000 }), true, 'one step of drift is allowed');
  assert.equal(T.verifyCode(secret, code, { atMs: at + 120_000 }), false, 'four steps is not');
  assert.equal(T.verifyCode(secret, '000000', { atMs: at }), false);
});

test('two-factor only switches on after the person proves their app works', async () => {
  assert.deepEqual(await S.totpState(db, user), { enabled: false, pending: false });
  const started = await S.beginTotp(db, user, 'owner@qayd');
  assert.match(started.otpauth, /^otpauth:\/\/totp\//);
  assert.deepEqual(await S.totpState(db, user), { enabled: false, pending: true });
  await assert.rejects(() => S.confirmTotp(db, user, '000000'), /totp_code_invalid/);
  assert.equal(await S.secondFactorOk(db, user, 'anything'), true, 'an unconfirmed factor lets the person in');
  const at = Date.now();
  await S.confirmTotp(db, user, T.codeAt(started.secret, at), at);
  assert.deepEqual(await S.totpState(db, user), { enabled: true, pending: false });
  assert.equal(await S.secondFactorOk(db, user, T.codeAt(started.secret, at), at), true);
  assert.equal(await S.secondFactorOk(db, user, '123456', at), false);
  await assert.rejects(() => S.beginTotp(db, user, 'owner@qayd'), /totp_enabled/);
});

test('turning the second factor off puts the sign-in back to one step', async () => {
  await S.disableTotp(db, user);
  assert.deepEqual(await S.totpState(db, user), { enabled: false, pending: false });
  assert.equal(await S.secondFactorOk(db, user, '', Date.now()), true);
});

test('the login record says which device and when, and an idle session closes itself', async () => {
  const session = await A.createSession(db, user, { ip: '41.33.1.2', userAgent: 'Mozilla/5.0 test' });
  const record = await S.listSessions(db, user, session.token);
  assert.ok(record.length >= 1);
  assert.equal(record[0].ip, '41.33.1.2');
  assert.match(record[0].userAgent, /Mozilla/);
  assert.equal(record[0].current, true, 'the screen knows which row is this device');
  assert.equal(S.describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/120'), 'Chrome · macOS');
  assert.ok(await A.resolveSession(db, session.token), 'a fresh session resolves');

  const stale = new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString();
  await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
    .run(stale, record[0].tokenHash);
  assert.equal(await A.resolveSession(db, session.token), null, 'fifteen days idle is closed');
  const after = await db.prepare('SELECT revoked_at FROM sessions WHERE token_hash = ?').get(record[0].tokenHash);
  assert.ok(after.revoked_at, 'and it is marked revoked, not just ignored');
});

test('signing out everywhere else revokes every other open session and keeps this one', async () => {
  const mine = await A.createSession(db, user, {});
  const other = await A.createSession(db, user, {});
  const revoked = await S.revokeOtherSessions(db, user, mine.token);
  assert.ok(revoked >= 1);
  assert.equal(await A.resolveSession(db, other.token), null);
  assert.ok(await A.resolveSession(db, mine.token), 'the device you are using stays signed in');
});
