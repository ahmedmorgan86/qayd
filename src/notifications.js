// Notifications are records, not a number worked out at render time. Every row names the
// event that caused it, so the same event cannot notify a person twice, and the count the
// bell shows is a count of unread rows. Marking one read is a write to that row.
import { setTenant } from './db.js';

export const KINDS = ['invoice', 'partner', 'member', 'tax_deadline'];

// Which kinds a person has switched off. A missing row is on: a kind added tomorrow reaches
// everyone until they say otherwise, and nobody has to be asked a question they did not ask.
export async function prefsFor(db, companyId, userId) {
  await setTenant(db, companyId);
  const rows = await db.prepare('SELECT kind, enabled FROM v_notification_prefs WHERE user_id = ?').all(Number(userId));
  const map = {};
  for (const k of KINDS) map[k] = true;
  for (const r of rows) {
    if (KINDS.includes(String(r.kind))) map[String(r.kind)] = Boolean(Number(r.enabled));
  }
  return map;
}

export async function setPref(db, companyId, userId, kind, enabled) {
  if (!KINDS.includes(String(kind))) throw new Error('notification_kind_invalid');
  await setTenant(db, companyId);
  const at = new Date().toISOString();
  const existing = await db.prepare('SELECT id FROM v_notification_prefs WHERE user_id = ? AND kind = ?')
    .get(Number(userId), String(kind));
  if (existing) {
    await db.prepare('UPDATE notification_prefs SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, at, existing.id);
  } else {
    await db.prepare('INSERT INTO notification_prefs (company_id, user_id, kind, enabled, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(companyId, Number(userId), String(kind), enabled ? 1 : 0, at);
  }
  return prefsFor(db, companyId, userId);
}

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
    // A person who switched this kind off is not told. The audit trail is written elsewhere and is
    // untouched by this: a preference is about the bell, not about the record of what happened.
    const pref = await db.prepare('SELECT enabled FROM v_notification_prefs WHERE user_id = ? AND kind = ?')
      .get(Number(userId), String(kind));
    if (pref && !Number(pref.enabled)) continue;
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

// upToId clears everything the list actually showed, so opening the list cannot swallow a record
// that arrived between reading it and clearing it.
export async function markAllRead(db, companyId, userId, upToId = null) {
  await setTenant(db, companyId);
  const at = new Date().toISOString();
  const r = upToId
    ? await db.prepare(`UPDATE notifications SET read_at = ?
        WHERE company_id = ? AND user_id = ? AND read_at IS NULL AND id <= ?`)
      .run(at, companyId, Number(userId), Number(upToId))
    : await db.prepare(`UPDATE notifications SET read_at = ?
        WHERE company_id = ? AND user_id = ? AND read_at IS NULL`)
      .run(at, companyId, Number(userId));
  return Number((r && r.changes) || 0);
}

// The VAT return's deadline, from the Tax Authority's own published rule: the return is
// filed monthly on form 10, and the deadline is during the month that follows the tax
// period - in practice the last day of that month, moved to the next working day when it
// falls on an official holiday.
// Source: eta.gov.eg, "إقرار الضريبة على القيمة المضافة يقدم شهريًا على نموذج رقم (10)"
// (25-02-2022) and the extension notice for September 2025, which states the deadline was
// 31 October 2025 before the holiday moved it to 2 November.
export function deadlineFor(period) {
  const [y, m] = String(period).split('-').map(Number);
  if (!y || !m) return null;
  // Day 0 of the month after next is the last day of the month after the period.
  return new Date(Date.UTC(y, m + 1, 0));
}

export function daysUntil(date, now = new Date()) {
  if (!date) return null;
  const a = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const b = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((a - b) / 86400000);
}

// A deadline becomes a notification inside the last two weeks before it is due, and stays
// one record per person per period: the same filing never notifies twice.
export const DEADLINE_WINDOW_DAYS = 14;

export async function syncDeadlines(db, companyId, userIds, period, now = new Date()) {
  const due = deadlineFor(period);
  const left = daysUntil(due, now);
  if (left === null || left > DEADLINE_WINDOW_DAYS) return 0;
  const iso = due.toISOString().slice(0, 10);
  const overdue = left < 0;
  return notify(db, companyId, {
    kind: 'tax_deadline',
    ref: `vat:${period}`,
    titleAr: overdue ? 'فات موعد إقرار الضريبة' : 'موعد إقرار الضريبة يقترب',
    titleEn: overdue ? 'The VAT return is overdue' : 'The VAT return is due soon',
    bodyAr: `إقرار ${period} مستحق في ${iso}${overdue ? '' : ` · باقي ${left} يوم`}`,
    bodyEn: `The ${period} return is due on ${iso}${overdue ? '' : ` · ${left} days left`}`,
    href: '/reports/vat',
    userIds,
  });
}
