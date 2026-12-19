// Sign-in security: how many times a password may be wrong before the door waits, and the
// list of sessions a person is signed in on.
//
// Both are records, not counters in memory: a restart must not hand an attacker a fresh five
// tries, and a person must be able to see a session they do not recognise.
import crypto from 'node:crypto';
import { generateSecret, otpauthUrl, verifyCode } from './totp.js';
import { DomainError, nowIso } from './ledger.js';

export const MAX_FAILURES = 5;
export const WINDOW_MINUTES = 15;
export const LOCK_MINUTES = 15;

const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
export const sessionTokenHash = tokenHash;

const minutes = (ms) => Math.max(1, Math.ceil(ms / 60000));

// One table, several doors. A sign-in lock, a sign-up flood and a run of wrong invitation tokens
// are the same question asked about different keys, so each door names its own scope and the
// counter is kept apart by the prefix. Without it, a burst of sign-ups would lock a person out of
// signing in, which is a denial of service dressed as a guard.
export const SCOPES = ['signin', 'signup', 'invite'];
const keyFor = (email, scope) => `${scope}:${String(email || '').trim().toLowerCase()}`;

// ---------- failed sign-ins ----------
export async function lockState(db, email, now = new Date(), scope = 'signin') {
  const key = keyFor(email, scope);
  if (!key) return { locked: false, failures: 0 };
  const row = await db.prepare('SELECT count, first_at, locked_until FROM login_attempts WHERE email = ?').get(key);
  if (!row) return { locked: false, failures: 0 };
  if (row.locked_until) {
    const until = Date.parse(row.locked_until);
    if (until > now.getTime()) return { locked: true, minutesLeft: minutes(until - now.getTime()), failures: Number(row.count) };
    // The lock ran out: the count starts again rather than continuing to climb.
    await db.prepare('DELETE FROM login_attempts WHERE email = ?').run(key);
    return { locked: false, failures: 0 };
  }
  const first = Date.parse(row.first_at);
  if (now.getTime() - first > WINDOW_MINUTES * 60000) {
    await db.prepare('DELETE FROM login_attempts WHERE email = ?').run(key);
    return { locked: false, failures: 0 };
  }
  return { locked: false, failures: Number(row.count) };
}

export async function recordFailure(db, email, now = new Date(), scope = 'signin') {
  const key = keyFor(email, scope);
  if (!key) return { locked: false, failures: 0 };
  const state = await lockState(db, email, now, scope);
  const count = state.failures + 1;
  const lockedUntil = count >= MAX_FAILURES ? new Date(now.getTime() + LOCK_MINUTES * 60000).toISOString() : null;
  if (!state.failures) {
    await db.prepare(`INSERT INTO login_attempts (email, count, first_at, locked_until) VALUES (?, ?, ?, ?)
                      ON CONFLICT (email) DO UPDATE SET count = excluded.count,
                        first_at = excluded.first_at, locked_until = excluded.locked_until`)
      .run(key, count, now.toISOString(), lockedUntil);
  } else {
    await db.prepare('UPDATE login_attempts SET count = ?, locked_until = ? WHERE email = ?').run(count, lockedUntil, key);
  }
  return { locked: Boolean(lockedUntil), failures: count, minutesLeft: lockedUntil ? LOCK_MINUTES : 0 };
}

export async function clearFailures(db, email, scope = 'signin') {
  await db.prepare('DELETE FROM login_attempts WHERE email = ?').run(keyFor(email, scope));
}

// ---------- sessions ----------
// What a person sees on the sessions screen: the device they are on, marked, and the rest
// with enough detail to recognise one they did not open.
export async function listSessions(db, userId, currentToken, now = new Date()) {
  const current = currentToken ? tokenHash(currentToken) : '';
  // No COALESCE across the two columns: created_at is a timestamp and last_seen_at is text, so
  // Postgres refuses to coalesce them and the whole screen fails. The order is decided here, in
  // one place, on values both engines return the same way.
  const rows = await db.prepare(`SELECT token_hash, created_at, expires_at, last_seen_at, ip, user_agent
                                   FROM sessions
                                  WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`)
    .all(userId, now.toISOString());
  rows.sort((a, b) => String(b.last_seen_at || b.created_at).localeCompare(String(a.last_seen_at || a.created_at)));
  return rows.map((r) => ({
    id: String(r.token_hash).slice(0, 12),
    tokenHash: r.token_hash,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at || r.created_at,
    expiresAt: r.expires_at,
    ip: r.ip || '',
    userAgent: r.user_agent || '',
    current: current ? r.token_hash === current : false,
  }));
}

export async function revokeSession(db, userId, tokenHashValue, now = new Date()) {
  const info = await db.prepare(`UPDATE sessions SET revoked_at = ?
                                  WHERE user_id = ? AND token_hash = ? AND revoked_at IS NULL`)
    .run(now.toISOString(), userId, tokenHashValue);
  return Number(info.changes || 0);
}

export async function revokeOtherSessions(db, userId, currentToken, now = new Date()) {
  const keep = currentToken ? tokenHash(currentToken) : '';
  const info = await db.prepare(`UPDATE sessions SET revoked_at = ?
                                  WHERE user_id = ? AND revoked_at IS NULL AND token_hash <> ?`)
    .run(now.toISOString(), userId, keep);
  return Number(info.changes || 0);
}

// A readable device line, without pretending to identify the person.
export function describeDevice(userAgent) {
  const ua = String(userAgent || '');
  if (!ua) return '';
  const os = /Windows/i.test(ua) ? 'Windows' : /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iOS'
    : /Mac OS X/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : '';
  const browser = /Edg\//i.test(ua) ? 'Edge' : /Chrome\//i.test(ua) ? 'Chrome' : /Firefox\//i.test(ua) ? 'Firefox'
    : /Safari\//i.test(ua) ? 'Safari' : '';
  return [browser, os].filter(Boolean).join(' · ') || ua.slice(0, 40);
}

// ---------------------------------------------------------------------------------------------
// The second factor. A TOTP secret per person, kept outside the company boundary because it guards
// the door, not the books. Nothing switches on until the person proves their app produces the code:
// an unconfirmed secret that nobody checked must never be able to lock someone out.
export const IDLE_DAYS = 14;

export async function totpState(db, userId) {
  const row = await db.prepare('SELECT * FROM user_totp WHERE user_id = ?').get(Number(userId));
  if (!row) return { enabled: false, pending: false };
  return { enabled: Boolean(row.confirmed_at), pending: !row.confirmed_at };
}

export async function beginTotp(db, userId, account) {
  const state = await totpState(db, userId);
  if (state.enabled) throw new DomainError('totp_enabled', 'التحقق بخطوتين مفعّل بالفعل', 'Two-factor is already on');
  const secret = generateSecret();
  const ts = await nowIso();
  await db.prepare(`INSERT INTO user_totp (user_id, secret, confirmed_at, created_at) VALUES (?, ?, NULL, ?)
                    ON CONFLICT (user_id) DO UPDATE SET secret = excluded.secret, confirmed_at = NULL, created_at = excluded.created_at`)
    .run(Number(userId), secret, ts);
  return { secret, otpauth: otpauthUrl(secret, String(account || `user-${userId}`)) };
}

export async function confirmTotp(db, userId, code, atMs = Date.now()) {
  const row = await db.prepare('SELECT * FROM user_totp WHERE user_id = ?').get(Number(userId));
  if (!row) throw new DomainError('totp_not_started', 'مفيش إعداد للتحقق بخطوتين', 'Two-factor was not started');
  if (row.confirmed_at) throw new DomainError('totp_enabled', 'التحقق بخطوتين مفعّل بالفعل', 'Two-factor is already on');
  if (!verifyCode(row.secret, code, { atMs })) throw new DomainError('totp_code_invalid', 'الكود غير صحيح', 'That code is not right');
  await db.prepare('UPDATE user_totp SET confirmed_at = ? WHERE user_id = ?').run(await nowIso(), Number(userId));
  return { enabled: true };
}

export async function disableTotp(db, userId) {
  await db.prepare('DELETE FROM user_totp WHERE user_id = ?').run(Number(userId));
  return { enabled: false };
}

// The check a sign-in runs. A person with no second factor passes, so the caller never has to know
// whether the factor is on before asking for a code.
export async function secondFactorOk(db, userId, code, atMs = Date.now()) {
  const row = await db.prepare('SELECT * FROM user_totp WHERE user_id = ?').get(Number(userId));
  if (!row || !row.confirmed_at) return true;
  return verifyCode(row.secret, code, { atMs });
}

// ---------------------------------------------------------------------------------------------
// The minutes between a correct password and a correct code, and the codes that stand in for a lost
// phone. A pending row can be spent once and expires in ten minutes; a recovery code is single-use.
export const PENDING_2FA_MINUTES = 10;
export const RECOVERY_CODE_COUNT = 8;

export async function createPending2fa(db, userId, { ip = '', userAgent = '' } = {}, now = new Date()) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + PENDING_2FA_MINUTES * 60 * 1000).toISOString();
  await db.prepare(`INSERT INTO pending_2fa (token_hash, user_id, ip, user_agent, created_at, expires_at)
                    VALUES (?, ?, ?, ?, ?, ?)`)
    .run(tokenHash(token), Number(userId), String(ip || '').slice(0, 60), String(userAgent || '').slice(0, 300),
      now.toISOString(), expires);
  return { token, expiresAt: expires };
}

// Returns the person the pending row belongs to, or null. An expired row is removed on the way out.
export async function resolvePending2fa(db, token, now = new Date()) {
  if (!token) return null;
  const row = await db.prepare('SELECT * FROM pending_2fa WHERE token_hash = ?').get(tokenHash(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= now.getTime()) {
    await db.prepare('DELETE FROM pending_2fa WHERE token_hash = ?').run(row.token_hash);
    return null;
  }
  return row;
}

export async function spendPending2fa(db, token) {
  if (!token) return 0;
  const info = await db.prepare('DELETE FROM pending_2fa WHERE token_hash = ?').run(tokenHash(token));
  return Number(info.changes || 0);
}

// Eight codes, shown once. Only their hashes are kept, so losing the list means making a new one,
// which is the same rule as a password.
export async function issueRecoveryCodes(db, userId, count = RECOVERY_CODE_COUNT, now = new Date()) {
  await db.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').run(Number(userId));
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    const pretty = `${raw.slice(0, 5)}-${raw.slice(5)}`;
    codes.push(pretty);
    await db.prepare('INSERT INTO user_recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)')
      .run(Number(userId), crypto.createHash('sha256').update(pretty.replace(/-/g, '')).digest('hex'), now.toISOString());
  }
  return codes;
}

// A recovery code stands in for the six digits, once. A used or unknown code is simply false.
export async function redeemRecoveryCode(db, userId, code, now = new Date()) {
  const clean = String(code || '').toUpperCase().replace(/[^0-9A-F]/g, '');
  if (clean.length !== 10) return false;
  const hash = crypto.createHash('sha256').update(clean).digest('hex');
  const row = await db.prepare('SELECT * FROM user_recovery_codes WHERE user_id = ? AND code_hash = ?')
    .get(Number(userId), hash);
  if (!row || row.used_at) return false;
  await db.prepare('UPDATE user_recovery_codes SET used_at = ? WHERE code_hash = ?').run(now.toISOString(), hash);
  return true;
}

export async function recoveryCodesLeft(db, userId) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL')
    .get(Number(userId));
  return Number(row.n);
}
