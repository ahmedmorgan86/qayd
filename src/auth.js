// Accounts, sessions and company membership.
//
// The rules this module exists to keep:
//   - a password is never stored, only a slow hash of it;
//   - a session is a random token the browser holds and the database hashes, so it can be
//     revoked, and it carries no tenant: the company a request acts on is decided here,
//     from the membership rows, never from a value the browser sends;
//   - every company a person can see is a membership row with a role.
import crypto from 'node:crypto';
import { passwordProblem } from './password-rule.js';
import { setActor, setTenant } from './db.js';

export const ROLES = ['owner', 'manager', 'accountant', 'cashier', 'storekeeper', 'viewer'];

// Roles ranked from most to least allowed. A viewer reads, an accountant keeps the books,
// an owner also decides who is in the company.
// The rank only answers "is this person staff or a reader". What each person may do inside
// an area is decided by src/permissions.js, one switch at a time.
// A rank is a label for ordering people on a screen. It decides no permission: a cashier, a
// storekeeper, an accountant and a manager share one number, so any gate written as "rank at least
// X" would hand a role added later everything the number carries. Permissions live in
// permissions.js as one switch per area and action, and the server asks that module.
export const ROLE_RANK = { viewer: 1, cashier: 2, storekeeper: 2, accountant: 2, manager: 2, owner: 3 };

const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

// ---------- passwords ----------

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltHex, hashHex] = parts;
  const want = Buffer.from(hashHex, 'hex');
  const got = crypto.scryptSync(String(password == null ? '' : password), Buffer.from(saltHex, 'hex'), want.length, {
    N: Number(N), r: Number(r), p: Number(p),
  });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// ---------- users ----------

export const normaliseEmail = (email) => String(email || '').trim().toLowerCase();

export async function countUsers(db) {
  const row = await db.prepare('SELECT count(*) AS n FROM users').get();
  return Number(row.n);
}

export async function createUser(db, { email, password, name }) {
  const clean = normaliseEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new Error('email_invalid');
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const existing = await db.prepare('SELECT id FROM users WHERE email = ?').get(clean);
  if (existing) throw new Error('email_taken');
  const now = new Date().toISOString();
  const res = await db.prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(clean, String(name || '').trim() || clean.split('@')[0], hashPassword(password), now);
  return await db.prepare('SELECT * FROM users WHERE id = ?').get(res.lastInsertRowid);
}

// A password is replaced by a slow hash of the new one and nothing else: the old hash is
// overwritten, so there is never a moment when two passwords open the same account. Sessions are
// revoked by the caller, because a change made by the person and a reset made by an owner differ
// in whose session survives.
export async function setPassword(db, userId, password) {
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), Number(userId));
}

export async function findUserByEmail(db, email) {
  return await db.prepare('SELECT * FROM users WHERE email = ?').get(normaliseEmail(email));
}

export async function getUser(db, id) {
  return await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

// ---------- sessions ----------

const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export async function createSession(db, userId, { ip = '', userAgent = '' } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const expires = new Date(now + SESSION_DAYS * 24 * 3600 * 1000).toISOString();
  // The device is recorded so the person can recognise a session they did not open. It is a
  // description, not an identity: nothing here decides whether a request is allowed.
  await db.prepare(`INSERT INTO sessions (token_hash, user_id, created_at, expires_at, revoked_at, ip, user_agent, last_seen_at)
                    VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`)
    .run(tokenHash(token), userId, new Date(now).toISOString(), expires, String(ip || '').slice(0, 60),
      String(userAgent || '').slice(0, 300), new Date(now).toISOString());
  return { token, expiresAt: expires };
}

// Returns the signed-in user with their memberships, or null. A revoked, expired or
// unknown token is null: there is no other state a session can be in.
// How stale "last seen" is allowed to be before it is written again. Every request writing the
// row would turn a read into a write on the busiest path in the app; never writing it after the
// session was made turns the sessions screen into a list of when people signed in, which is a
// different and less useful fact.
export const LAST_SEEN_EVERY_MS = 5 * 60 * 1000;

export async function resolveSession(db, token) {
  if (!token) return null;
  const row = await db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash(token));
  if (!row) return null;
  if (row.revoked_at) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  // A session nobody has used for a fortnight is closed, so a machine left signed in somewhere does
  // not stay a way in for a month.
  const IDLE_MS = 14 * 24 * 3600 * 1000;
  const seenAt = row.last_seen_at ? Date.parse(row.last_seen_at) : Date.parse(row.created_at);
  if (seenAt && Date.now() - seenAt > IDLE_MS) {
    try {
      await db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
        .run(new Date().toISOString(), row.token_hash);
    } catch { /* the answer is the same whether or not the row was marked */ }
    return null;
  }
  // Best effort: a failed write of a timestamp must never fail the request that carried it.
  const seen = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  if (!seen || Date.now() - seen > LAST_SEEN_EVERY_MS) {
    try {
      await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
        .run(new Date().toISOString(), row.token_hash);
    } catch { /* the session is valid whether or not the clock was written */ }
  }
  const user = await getUser(db, row.user_id);
  if (!user) return null;
  const memberships = await listMemberships(db, user.id);
  return { user, memberships, token_hash: row.token_hash };
}

export async function revokeSession(db, token) {
  if (!token) return 0;
  const res = await db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
    .run(new Date().toISOString(), tokenHash(token));
  return res.changes;
}

export async function revokeAllSessions(db, userId) {
  const res = await db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
    .run(new Date().toISOString(), userId);
  return res.changes;
}

// ---------- the platform ----------

// The one place the flag is read. Everything that decides "is this person above the
// companies" asks this function, so there is a single answer to audit.
export function isPlatformOwner(session) {
  return !!(session && session.user && Number(session.user.is_platform_owner) === 1);
}

// Nothing ever set the flag, and it defaults to 0, so on a fresh installation nobody was the platform
// owner: /platform and /settings/backup answered 403 to the person who runs the product, and the one
// button that makes a backup by hand was unreachable. The name comes from the environment, because
// that is the only place a decision about who runs the installation can live without a migration, and
// the boot says whether it found the account. It never clears the flag on anyone else: two operators
// are a decision for a person, not for a boot.
export async function syncPlatformOwner(db, email = process.env.QAYD_PLATFORM_OWNER_EMAIL || '') {
  const wanted = String(email || '').trim().toLowerCase();
  if (!wanted) return { state: 'unset' };
  const user = await db.prepare('SELECT id, email, is_platform_owner FROM users WHERE lower(email) = ?').get(wanted);
  if (!user) return { state: 'no_such_user', email: wanted };
  if (Number(user.is_platform_owner) === 1) return { state: 'already', email: wanted, userId: Number(user.id) };
  await db.prepare('UPDATE users SET is_platform_owner = 1 WHERE id = ?').run(Number(user.id));
  return { state: 'flagged', email: wanted, userId: Number(user.id) };
}

// ---------- membership ----------

export async function listMemberships(db, userId) {
  // The one read that happens before a company is chosen: the policy allows a row by person as
  // well as by company, and the person is named here, on this connection, before the query.
  await setActor(db, userId);
  return await db.prepare(`SELECT m.company_id, m.role, c.name_ar, c.name_en, c.rin
                             FROM memberships m JOIN companies c ON c.id = m.company_id
                            WHERE m.user_id = ? ORDER BY m.company_id`).all(userId);
}

// An id that is not a positive whole number names nobody. Passing it to the driver is not a miss:
// Postgres answers 22P02 and the person gets a 500, which is both a crash and a way to tell "not an
// id" from "not a member". Every id that reaches a query goes through this first.
export function isId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export async function memberRole(db, userId, companyId) {
  // The guard is here, in the one function every membership question goes through, so a caller
  // that forgets it gets "no such member" instead of a crash.
  if (!isId(userId)) return null;
  // A membership belongs to a company, and the database now says so on every write: the row is
  // written and read inside that company, so the tenant is set here rather than assumed.
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?')
    .get(userId, companyId);
  return row ? row.role : null;
}

export async function addMember(db, { userId, companyId, role }) {
  if (!ROLES.includes(role)) throw new Error('role_invalid');
  await setTenant(db, companyId);
  const existing = await memberRole(db, userId, companyId);
  if (existing) {
    await db.prepare('UPDATE memberships SET role = ? WHERE user_id = ? AND company_id = ?')
      .run(role, userId, companyId);
    return role;
  }
  await db.prepare('INSERT INTO memberships (user_id, company_id, role, created_at) VALUES (?, ?, ?, ?)')
    .run(userId, companyId, role, new Date().toISOString());
  return role;
}

export async function removeMember(db, { userId, companyId }) {
  await setTenant(db, companyId);
  // The DELETE below binds this id too, so the guard has to come before it, not only inside
  // memberRole.
  if (!isId(userId)) return 0;
  const role = await memberRole(db, userId, companyId);
  if (role === 'owner') {
    const owners = await db.prepare("SELECT count(*) AS n FROM memberships WHERE company_id = ? AND role = 'owner'")
      .get(companyId);
    // A company with no owner cannot be administered, so the last one cannot leave.
    if (Number(owners.n) <= 1) throw new Error('last_owner');
  }
  const res = await db.prepare('DELETE FROM memberships WHERE user_id = ? AND company_id = ?').run(userId, companyId);
  return res.changes;
}

// The company a request acts on: the one it asked for if the person is a member of it,
// otherwise their first membership. Never a company they are not a member of.
export function pickCompany(session, wanted) {
  if (!session || !session.memberships.length) return null;
  const id = Number(wanted);
  if (id && session.memberships.some((m) => Number(m.company_id) === id)) return id;
  return Number(session.memberships[0].company_id);
}

export function roleIn(session, companyId) {
  if (!session) return null;
  const m = session.memberships.find((x) => Number(x.company_id) === Number(companyId));
  return m ? m.role : null;
}

// Kept for a display decision that asks "is this person at least a manager", and never for a
// permission: see the note on ROLE_RANK.
export function atLeast(role, needed) {
  return (ROLE_RANK[role] || 0) >= (ROLE_RANK[needed] || 99);
}

// ---------- the lock ----------

// Set once, at the first sign-up, and never cleared. It is a stored fact rather than a
// count of users, so emptying the users table cannot quietly open the app again.
export async function authRequired(db) {
  const row = await db.prepare("SELECT value FROM app_state WHERE name = 'auth_required'").get();
  return !!row && row.value === '1';
}

export async function lockAuth(db) {
  await db.prepare("INSERT INTO app_state (name, value) VALUES ('auth_required', '1') ON CONFLICT (name) DO UPDATE SET value = '1'")
    .run();
}
