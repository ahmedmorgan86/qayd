// The health answer is read by a monitor. A monitor that nobody configured is not a person being
// told, and until now that is exactly what a red site and a stale backup had in common: /api/health
// computed both numbers, printed them, and stopped there. This is the step that turns the number
// into a message someone receives.
//
// Two rules shape it:
//   * a check that runs every minute must not send every minute, so each kind of alert has a
//     cooldown and the row that proves it was sent is the same row that enforces the cooldown;
//   * a mail that cannot be sent must say why in the log, once per boot, instead of pretending it
//     was sent. An alerting system that silently does nothing is worse than none, because it is
//     believed.
import { mailConfig, mailReady, mailMissing, sendMail } from './mail.js';

// Long enough that a red site does not become a mailbox full of red, short enough that a real
// outage is heard about while it is happening.
export const ALERT_COOLDOWN_MINUTES = 60;

// What the payload says, in the words a person needs at 3am: what is wrong, what it affects, and
// where to look. `null` when there is nothing to say.
export function alertFor(payload) {
  if (!payload) return null;
  const backup = payload.backup || {};
  const blocking = String(payload.blocking || 'none');
  const red = payload.ok === false || blocking !== 'none';
  const backupBad = backup.problem || backup.stale === true;
  if (!red && !backupBad) return null;
  const reasons = payload.reasons || {};
  const lines = [];
  for (const [group, list] of Object.entries(reasons)) {
    if (Array.isArray(list) && list.length) lines.push(`${group}: ${list.slice(0, 5).join('; ')}`);
  }
  if (backupBad) lines.push(`backup: ${backup.problem || 'stale'}${backup.last_ok_at ? ` (last good ${backup.last_ok_at})` : ''}`);
  const kind = red ? 'health' : 'backup';
  const head = red
    ? `Qayd health is red (blocking: ${blocking})`
    : `Qayd backup has a problem (${backup.problem || 'stale'})`;
  return {
    kind,
    subject: `${head} — ${payload.commit || 'unknown build'}`,
    body: [
      head,
      '',
      `commit: ${payload.commit || 'unknown'}`,
      `checked_at: ${payload.checked_at || ''}`,
      `uptime_s: ${payload.uptime_s || ''}, memory_mb: ${payload.memory_mb || ''}`,
      '',
      ...lines,
      '',
      'Read it: /api/health on the service.',
    ].join('\n'),
  };
}

// The last time this kind was sent, or null. Installation-wide: an alert is about the service, not
// about a company's books, so there is no tenant here and no policy to set.
export async function lastAlertAt(db, kind) {
  const row = await db.prepare('SELECT sent_at FROM alerts WHERE kind = ? ORDER BY sent_at DESC LIMIT 1').get(String(kind));
  return row ? String(row.sent_at) : '';
}

function cooling(lastSentAt, now, cooldownMinutes) {
  if (!lastSentAt) return false;
  const since = now.getTime() - Date.parse(lastSentAt);
  return Number.isFinite(since) && since < cooldownMinutes * 60_000;
}

// Send one if it is owed. Returns what happened, so a caller (and a test) can tell "nothing to say"
// from "could not say it".
export async function maybeAlert(db, payload, { now = new Date(), cooldownMinutes = ALERT_COOLDOWN_MINUTES, config = mailConfig(), recipient = process.env.QAYD_ALERT_EMAIL || '' } = {}) {
  const alert = alertFor(payload);
  if (!alert) return { sent: false, reason: 'nothing_to_say' };
  const last = await lastAlertAt(db, alert.kind);
  if (cooling(last, now, cooldownMinutes)) return { sent: false, reason: 'cooling', kind: alert.kind, last };
  const record = async (delivered, code) => {
    await db.prepare('INSERT INTO alerts (kind, reason, sent_at, delivered, code) VALUES (?, ?, ?, ?, ?)')
      .run(alert.kind, alert.subject, now.toISOString(), delivered ? 1 : 0, code || null);
  };
  // No recipient or no sender is not a failure of the site: it is a configuration nobody set. It is
  // recorded so the screen and the log can both show it, and said once per process, not per check.
  if (!recipient || !mailReady(config)) {
    await record(false, !recipient ? 'no_recipient' : 'no_mailer');
    if (!saidWhy) {
      saidWhy = true;
      console.error(`alerts: ${alert.subject} — not sent (${!recipient ? 'QAYD_ALERT_EMAIL is not set' : `no mail sender: missing ${mailMissing(config).join(', ')}`})`);
    }
    return { sent: false, reason: 'not_configured', kind: alert.kind };
  }
  const sent = await sendMail({ to: recipient, subject: alert.subject, text: alert.body }, config);
  await record(sent.ok, sent.ok ? null : sent.code);
  if (!sent.ok) console.error(`alerts: sending failed (${sent.code}) — ${alert.subject}`);
  return { sent: sent.ok, kind: alert.kind, code: sent.code };
}

// The log line about a missing recipient belongs to the boot, not to every health check.
let saidWhy = false;
export function resetAlertLog() { saidWhy = false; }
