// Scoped API keys: a machine that acts for one company, with the powers the owner wrote down.
//
// Three rules decide this file.
//
// The key belongs to exactly one company. There is no key that reaches two, none that picks a
// company per request, and none that carries a person's role: the scopes name areas and actions, and
// they are turned into the same permission object a person has, so the one gate in the server decides
// for both.
//
// The secret is shown once and never stored. What is stored is sha256 of it, plus a short prefix so a
// list of keys is readable to the person who owns them.
//
// A key is not a person. It cannot delete anything, it cannot move money, it cannot change the plan,
// and it cannot reach the operator's screens. Those are refused by path before a scope is even read,
// because the cost of getting that wrong is somebody's money and the cost of refusing too much is a
// support message.
import crypto from 'node:crypto';
import { setTenant } from './db.js';
import { AREAS } from './permissions.js';

// The areas a key may be given. Deliberately not every area: payroll, cash drawers, the point of
// sale, banks and approvals are where money moves, and a key does not move money.
const AREAS_A_KEY_MAY_HAVE = ['invoices', 'partners', 'accounts', 'reports', 'stock', 'settings'];
export const KEY_AREAS = AREAS.filter((a) => AREAS_A_KEY_MAY_HAVE.includes(a[0])).map((a) => a[0]);

// No delete, ever. A key that can remove a document or an entry is a key that can lose books, and
// nothing a machine does for this product needs that.
export const KEY_ACTIONS = ['view', 'create', 'edit'];

// `admin` is the shorthand the owner asked for: the keys and the company's settings, and nothing
// else. It is expanded here, once, so a screen cannot invent a wider meaning for it.
export const ADMIN = 'admin';

export class KeyError extends Error {
  constructor(code, ar, en) {
    super(code);
    this.code = code;
    this.ar = ar;
    this.en = en;
  }
}

const isPlainScope = (s) => {
  const [area, action, extra] = String(s).split(':');
  return !extra && KEY_AREAS.includes(area) && KEY_ACTIONS.includes(action);
};

// What the owner asked for, checked. A typo is refused with the word that was wrong rather than
// quietly dropped: a key that silently loses a scope is a machine that fails at 3am.
export function parseScopes(input) {
  const list = Array.isArray(input) ? input : String(input || '').split(/[\s,]+/);
  const out = [];
  for (const raw of list) {
    const s = String(raw || '').trim();
    if (!s) continue;
    if (s === ADMIN || isPlainScope(s)) {
      if (!out.includes(s)) out.push(s);
      continue;
    }
    throw new KeyError('bad_scope',
      `النطاق "${s}" مش معروف. المتاح: ${KEY_AREAS.map((a) => `${a}:view|create|edit`).join(' · ')} أو admin.`,
      `"${s}" is not a scope. Available: ${KEY_AREAS.map((a) => `${a}:view|create|edit`).join(' · ')} or admin.`);
  }
  if (!out.length) {
    throw new KeyError('no_scope', 'المفتاح لازم يكون له نطاق واحد على الأقل.', 'A key needs at least one scope.');
  }
  return out;
}

// The permission object a person would have. `admin` becomes settings view/create/edit - which, with
// the path refusals below, reaches the company's settings and the key list and nothing else.
export function permsFor(scopes) {
  const perms = {};
  const grant = (area, action) => {
    if (!perms[area]) perms[area] = { view: false, create: false, edit: false, delete: false };
    perms[area][action] = true;
  };
  for (const s of Array.isArray(scopes) ? scopes : []) {
    if (s === ADMIN) { grant('settings', 'view'); grant('settings', 'create'); grant('settings', 'edit'); continue; }
    const [area, action] = String(s).split(':');
    if (KEY_AREAS.includes(area) && KEY_ACTIONS.includes(action)) grant(area, action);
  }
  return perms;
}

// Where a key may never go, whatever its scopes say. Money, the plan, the operator's screens, the
// people who could be given more power, and the credentials that would let a key become somebody.
const NEVER = [
  /^\/billing/, /^\/platform/, /^\/people/, /^\/account/, /^\/payroll/, /^\/pos/, /^\/banks/,
  /^\/approvals/, /^\/shift/, /^\/settings\/backup/, /^\/settings\/whatsapp/, /^\/settings\/eta/,
  /^\/settings\/company\/archive/, /^\/settings\/company\/delete/,
  /^\/documents\/\d+\/(pay|remove|delete)/,
];

export function neverAllowed(pathname) {
  const p = String(pathname || '');
  return NEVER.some((re) => re.test(p));
}

export const newSecret = () => `qk_${crypto.randomBytes(32).toString('hex')}`;
export const hashOf = (secret) => crypto.createHash('sha256').update(String(secret)).digest('hex');

// Create a key. The secret comes back in this one answer and nowhere else.
export async function create(db, companyId, { name, scopes, createdBy = null, now = new Date() } = {}) {
  const clean = parseScopes(scopes);
  const label = String(name || '').trim();
  if (!label) throw new KeyError('no_name', 'المفتاح لازم يكون له اسم.', 'A key needs a name.');
  if (label.length > 60) throw new KeyError('long_name', 'الاسم أطول من ٦٠ حرف.', 'The name is longer than 60 characters.');
  const secret = newSecret();
  await setTenant(db, Number(companyId));
  const row = await db.prepare(`INSERT INTO api_keys (company_id, name, prefix, hash, scopes, created_by, created_at)
                                VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(Number(companyId), label, secret.slice(0, 11), hashOf(secret), JSON.stringify(clean),
      createdBy == null ? null : String(createdBy), now.toISOString());
  return { id: Number(row.lastInsertRowid), name: label, prefix: secret.slice(0, 11), scopes: clean, secret };
}

// The list a person reads: no secret, no hash, and the last use so an unused key is visible.
export async function list(db, companyId) {
  await setTenant(db, Number(companyId));
  const rows = await db.prepare('SELECT * FROM api_keys WHERE company_id = ? ORDER BY id DESC').all(Number(companyId));
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name,
    prefix: r.prefix,
    scopes: safeScopes(r.scopes),
    created_at: r.created_at,
    last_used_at: r.last_used_at || null,
    revoked_at: r.revoked_at || null,
  }));
}

function safeScopes(text) {
  try { const v = JSON.parse(text); return Array.isArray(v) ? v : []; } catch { return []; }
}

// Revoking is the only way to take a key away, and it keeps the row: a key that did something is
// part of the record, and deleting it would erase who did what.
export async function revoke(db, companyId, id, { now = new Date() } = {}) {
  await setTenant(db, Number(companyId));
  const res = await db.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND company_id = ? AND revoked_at IS NULL')
    .run(now.toISOString(), Number(id), Number(companyId));
  return Number(res.changes) > 0;
}

// The secret out of a request, or null. Both headers are accepted because both are in the wild.
export function secretFrom(req) {
  const auth = String((req.headers && req.headers.authorization) || '');
  if (/^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, '').trim();
  const header = req.headers && (req.headers['x-api-key'] || req.headers['x-qayd-key']);
  return header ? String(header).trim() : null;
}

// Verify a secret and name the company it belongs to. The read crosses tenants on purpose - it is
// how a key with no session becomes one company's request - so on Postgres it goes through the one
// SECURITY DEFINER function that answers with the row the hash matches.
export async function verify(db, secret, { now = new Date() } = {}) {
  const value = String(secret || '');
  if (!/^qk_[a-f0-9]{64}$/.test(value)) return null;
  const hash = hashOf(value);
  const row = db.driver === 'postgres'
    ? await db.prepare('SELECT * FROM qayd_api_key_by_hash(?)').get(hash)
    : await db.prepare('SELECT * FROM api_keys WHERE hash = ?').get(hash);
  if (!row || row.revoked_at) return null;
  // The last use is written at most once a minute: a busy integration should not turn every request
  // into two writes, and a person only needs to know whether the key is alive.
  const seen = row.last_used_at ? Date.parse(row.last_used_at) : 0;
  if (!seen || (now.getTime() - seen) > 60_000) {
    await setTenant(db, Number(row.company_id));
    await db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(now.toISOString(), Number(row.id));
  }
  return {
    id: Number(row.id),
    companyId: Number(row.company_id),
    name: row.name,
    scopes: safeScopes(row.scopes),
  };
}

export async function fromRequest(db, req) {
  const secret = secretFrom(req);
  if (!secret) return null;
  return verify(db, secret);
}
