// Accounts, sessions and membership, checked rather than assumed.
//
// The two invariants the parent asked to see proven live here as tests, because they are
// the whole point of the slice: a person of one company cannot reach another company's
// data by changing a value in the request, and a revoked session stops working at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, withConnection } from '../src/db.js';
import * as A from '../src/auth.js';

const dbFile = path.join(os.tmpdir(), `qayd-auth-${Date.now()}.db`);
const db = await openDb(dbFile);
const run = (fn) => withConnection(db, fn);

const makeCompany = (nameAr, rin) => run(async () => {
  const res = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                                VALUES (?, ?, ?, ?, ?)`)
    .run(nameAr, nameAr, rin, '6201', new Date().toISOString());
  return Number(res.lastInsertRowid);
});

const c1 = await makeCompany('شركة أولى', '111111111');
const c2 = await makeCompany('شركة ثانية', '222222222');

const owner = await run(() => A.createUser(db, { email: 'Owner@Example.com', password: 'a-long-password', name: 'Owner' }));
await run(() => A.addMember(db, { userId: owner.id, companyId: c1, role: 'owner' }));

test('a password is stored as a slow hash, never as itself', () => {
  assert.match(owner.password_hash, /^scrypt\$\d+\$\d+\$\d+\$[0-9a-f]+\$[0-9a-f]+$/);
  assert.ok(!owner.password_hash.includes('a-long-password'));
  assert.equal(A.verifyPassword('a-long-password', owner.password_hash), true);
  assert.equal(A.verifyPassword('a-long-passwore', owner.password_hash), false);
  assert.equal(A.verifyPassword('', owner.password_hash), false);
});

test('the same password hashes differently every time', () => {
  assert.notEqual(A.hashPassword('a-long-password'), A.hashPassword('a-long-password'));
});

test('email is normalised, duplicates are refused, weak passwords are refused', async () => {
  await run(async () => {
    assert.equal((await A.findUserByEmail(db, 'OWNER@example.com')).id, owner.id);
    await assert.rejects(() => A.createUser(db, { email: 'owner@example.com', password: 'another-long-one' }), /email_taken/);
    // The reason code is the shared rule's own, so the sentence the page shows cannot drift
    // away from what the server actually refused.
    await assert.rejects(() => A.createUser(db, { email: 'short@example.com', password: 'short' }), /password_rule/);
    await assert.rejects(() => A.createUser(db, { email: 'not-an-email', password: 'a-long-password' }), /email_invalid/);
  });
});

test('a session resolves to the user and their memberships', async () => {
  const { token } = await run(() => A.createSession(db, owner.id));
  const session = await run(() => A.resolveSession(db, token));
  assert.equal(session.user.email, 'owner@example.com');
  assert.equal(session.memberships.length, 1);
  assert.equal(session.memberships[0].company_id, c1);
  assert.equal(session.memberships[0].role, 'owner');
});

test('an unknown or empty token resolves to nothing', async () => {
  assert.equal(await run(() => A.resolveSession(db, 'not-a-real-token')), null);
  assert.equal(await run(() => A.resolveSession(db, '')), null);
  assert.equal(await run(() => A.resolveSession(db, null)), null);
});

test('a revoked session stops working immediately', async () => {
  const { token } = await run(() => A.createSession(db, owner.id));
  assert.ok(await run(() => A.resolveSession(db, token)));
  const revoked = await run(() => A.revokeSession(db, token));
  assert.equal(revoked, 1);
  assert.equal(await run(() => A.resolveSession(db, token)), null);
});

test('an expired session does not resolve', async () => {
  const token = 'expired-token-for-the-test';
  const hash = (await import('node:crypto')).createHash('sha256').update(token).digest('hex');
  await run(async () => {
    await db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, NULL)')
      .run(hash, owner.id, new Date(Date.now() - 7200_000).toISOString(), new Date(Date.now() - 3600_000).toISOString());
  });
  assert.equal(await run(() => A.resolveSession(db, token)), null);
});

test('a person of one company cannot act on another by asking for it', async () => {
  const { token } = await run(() => A.createSession(db, owner.id));
  const session = await run(() => A.resolveSession(db, token));
  // The browser asks for company 2; the membership decides, so it stays on company 1.
  assert.equal(A.pickCompany(session, c2), c1);
  assert.equal(A.pickCompany(session, String(c2)), c1);
  assert.equal(A.pickCompany(session, 0), c1);
  assert.equal(A.pickCompany(session, 'nonsense'), c1);
  assert.equal(A.roleIn(session, c2), null);
  assert.equal(A.roleIn(session, c1), 'owner');
});

test('roles are owner, accountant and viewer, and only those', async () => {
  const other = await run(() => A.createUser(db, { email: 'acc@example.com', password: 'another-long-one' }));
  await run(() => A.addMember(db, { userId: other.id, companyId: c1, role: 'accountant' }));
  await run(() => A.addMember(db, { userId: other.id, companyId: c2, role: 'viewer' }));
  const accToken = await run(() => A.createSession(db, other.id));
  const session = await run(() => A.resolveSession(db, accToken.token));
  assert.equal(A.pickCompany(session, c2), c2, 'a member of both may switch');
  assert.equal(A.roleIn(session, c2), 'viewer');
  assert.equal(A.atLeast('viewer', 'viewer'), true);
  assert.equal(A.atLeast('viewer', 'accountant'), false);
  assert.equal(A.atLeast('accountant', 'accountant'), true);
  assert.equal(A.atLeast('accountant', 'owner'), false);
  await run(async () => {
    await assert.rejects(() => A.addMember(db, { userId: other.id, companyId: c1, role: 'admin' }), /role_invalid/);
  });
});

test('the last owner of a company cannot be removed', async () => {
  await run(async () => {
    await assert.rejects(() => A.removeMember(db, { userId: owner.id, companyId: c1 }), /last_owner/);
  });
});

test('a second owner may be removed, and the first stays', async () => {
  const second = await run(() => A.createUser(db, { email: 'second@example.com', password: 'another-long-one' }));
  await run(() => A.addMember(db, { userId: second.id, companyId: c1, role: 'owner' }));
  const removed = await run(() => A.removeMember(db, { userId: second.id, companyId: c1 }));
  assert.equal(removed, 1);
  assert.equal(await run(() => A.memberRole(db, second.id, c1)), null);
  assert.equal(await run(() => A.memberRole(db, owner.id, c1)), 'owner');
});

test('revoking every session of a user leaves no way back in', async () => {
  const user = await run(() => A.createUser(db, { email: 'many@example.com', password: 'another-long-one' }));
  const a = await run(() => A.createSession(db, user.id));
  const b = await run(() => A.createSession(db, user.id));
  const n = await run(() => A.revokeAllSessions(db, user.id));
  assert.equal(n, 2);
  assert.equal(await run(() => A.resolveSession(db, a.token)), null);
  assert.equal(await run(() => A.resolveSession(db, b.token)), null);
});

test.after(async () => {
  await db.close();
  for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) { try { fs.unlinkSync(f); } catch { /* gone */ } }
});
