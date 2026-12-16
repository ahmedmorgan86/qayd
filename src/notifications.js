// Notifications are records, not a number worked out at render time. Every row names the
// event that caused it, so the same event cannot notify a person twice, and the count the
// bell shows is a count of unread rows. Marking one read is a write to that row.
import { setTenant } from './db.js';

export const KINDS = ['invoice', 'partner', 'member', 'tax_deadline'];

export async function companyUserIds(db, companyId) {
  await setTenant(db, companyId);
  const rows = await db.prepare('SELECT user_id FROM memberships WHERE company_id = ?').all(companyId);
  return rows.map((r) => Number(r.user_id));
}

// One event, the people it concerns. A person is never notified of their own action.
export async function notify(db, companyId, { kind, ref, titleAr, titleEn, bodyAr, bodyEn, href, userIds, actorId }) {
  if (!KINDS.includes(kind)) throw new Error('notification_kind_invalid');
  const people = (userIds || []).map(Number).filter((id) => id && id !== Number(actorId || 0));
  if (!people.length) return 0;
  await setTenant(db, companyId);
  const at = new Date().toISOString();
  let made = 0;
  for (const userId of people) {
    const r = await db.prepare(`INSERT OR IGNORE INTO notifications
        (company_id, user_id, kind, ref, title_ar, title_en, body_ar, body_en, href, created_at, read_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`)
      .run(companyId, userId, kind, String(ref), titleAr, titleEn, bodyAr, bodyEn, href || null, at);
    made += Number((r && r.changes) || 0);
  }
  return made;
}

export async function listFor(db, companyId, userId, limit = 50) {
  await setTenant(db, companyId);
  return db.prepare(`SELECT id, kind, ref, title_ar, title_en, body_ar, body_en, href, created_at, read_at
      FROM notifications WHERE company_id = ? AND user_id = ?
      ORDER BY created_at DESC, id DESC LIMIT ?`).all(companyId, Number(userId), Number(limit));
}

export async function unreadCount(db, companyId, userId) {
  if (!userId) return 0;
  await setTenant(db, companyId);
  const row = await db.prepare(`SELECT count(*) AS n FROM notifications
      WHERE company_id = ? AND user_id = ? AND read_at IS NULL`).get(companyId, Number(userId));
  return Number((row && row.n) || 0);
}

// Marking read is scoped to the person: one person cannot clear another's notification,
// and the id alone is never enough.
export async function markRead(db, companyId, userId, id) {
  await setTenant(db, companyId);
  const r = await db.prepare(`UPDATE notifications SET read_at = ?
      WHERE company_id = ? AND user_id = ? AND id = ? AND read_at IS NULL`)
    .run(new Date().toISOString(), companyId, Number(userId), Number(id));
  return Number((r && r.changes) || 0);
}

export async function markAllRead(db, companyId, userId) {
  await setTenant(db, companyId);
  const r = await db.prepare(`UPDATE notifications SET read_at = ?
      WHERE company_id = ? AND user_id = ? AND read_at IS NULL`)
    .run(new Date().toISOString(), companyId, Number(userId));
  return Number((r && r.changes) || 0);
}
