// Invitations. The owner adds someone by email even when that person has no account yet:
// the row holds the company, the role and the switches, and the link carries a random token
// whose hash is all that is stored. Accepting the link sets a password, creates the account
// if it is new, and lands the person inside the company with the permissions already set.
//
// The link is the whole mechanism, so it works with any way of delivering it: the owner can
// copy it, and a mail sender can be plugged in later without touching this.
import crypto from 'node:crypto';
import { setTenant } from './db.js';
import * as Auth from './auth.js';
import { passwordProblem } from './password-rule.js';
import { resolvePerms, ROLES } from './permissions.js';

const DAYS = 14;

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export class InviteError extends Error {
  constructor(code, ar, en) {
    super(code);
    this.code = code;
    this.ar = ar;
    this.en = en;
  }
}

export async function createInvite(db, companyId, { email, role, perms }, invitedBy) {
  await setTenant(db, companyId);
  const clean = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) {
    throw new InviteError('email_invalid', 'البريد غير صحيح', 'That email address is not valid');
  }
  const nextRole = ROLES.includes(role) ? role : 'viewer';
  const resolved = resolvePerms(nextRole, perms);
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expires = new Date(now.getTime() + DAYS * 24 * 3600 * 1000).toISOString();
  await db.prepare(`INSERT INTO invitations (company_id, email, role, perms, token_hash, expires_at, invited_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, clean, nextRole, nextRole === 'owner' ? null : JSON.stringify(resolved),
         hash(token), expires, invitedBy || null, now.toISOString());
  return { token, email: clean, role: nextRole, expires_at: expires, path: `/invite/${token}` };
}

export async function pendingInvites(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare(`SELECT id, email, role, expires_at, created_at FROM invitations
                           WHERE accepted_at IS NULL ORDER BY created_at DESC LIMIT 20`).all();
}

// Look an invitation up by its token, without knowing the company: the token is the key, and
// the company is set from the row so the membership write lands in the right tenant.
export async function inviteByToken(db, token) {
  // The row has to be found before the company is known, and the tenant policy hides rows
  // from a statement that runs without a company. On Postgres the lookup goes through a
  // function that is allowed to read just this one row by its hash; SQLite has no such
  // policy to work around.
  const h = hash(token);
  const row = db.driver === 'postgres'
    ? await db.prepare('SELECT * FROM qayd_invite_by_token(?)').get(h)
    : await db.prepare('SELECT * FROM invitations WHERE token_hash = ?').get(h);
  if (!row) return null;
  if (row.accepted_at) return { ...row, used: true };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ...row, expired: true };
  return row;
}

export async function acceptInvite(db, token, { password, name }) {
  const row = await inviteByToken(db, token);
  if (!row) throw new InviteError('invite_not_found', 'الرابط غير صحيح', 'That link is not valid');
  if (row.used) throw new InviteError('invite_used', 'الرابط استُخدم من قبل', 'That link has already been used');
  if (row.expired) throw new InviteError('invite_expired', 'الرابط انتهت صلاحيته', 'That link has expired');

  await setTenant(db, row.company_id);
  const problem = passwordProblem(password);
  if (problem) throw new InviteError(problem, 'كلمة المرور قصيرة أو ضعيفة', 'That password is too short or too weak');

  let user = await Auth.findUserByEmail(db, row.email);
  if (!user) {
    user = await Auth.createUser(db, { email: row.email, password, name: name || row.email.split('@')[0] });
  } else {
    // An existing account keeps its own password; the invitation only adds the membership.
    // The person proves they hold the mailbox by using the link, so nothing else changes.
  }
  const role = ROLES.includes(row.role) ? row.role : 'viewer';
  const perms = resolvePerms(role, row.perms);
  await Auth.addMember(db, { userId: user.id, companyId: row.company_id, role });
  await db.prepare('UPDATE memberships SET perms = ? WHERE user_id = ? AND company_id = ?')
    .run(role === 'owner' ? null : JSON.stringify(perms), user.id, row.company_id);
  await db.prepare('UPDATE invitations SET accepted_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
  return { user, companyId: row.company_id, role, perms };
}
