// Where a company stands with Qayd: inside its trial, paid up, or past the end. One rule, read by
// the write lock, the banner and the platform page, so the number a person is shown is the number
// that decides whether the app takes their work.
//
// Nothing here invents a price or a plan name. A trial has a date, a paid subscription has a date,
// and an account with no date left is readable and closed to new writing until a person turns it
// back on. That is the whole state machine.
import { getSetting } from './ledger.js';
import { setTenant } from './db.js';
import { TRIAL_DAYS } from './plans.js';

// How many days before the end the account starts saying so, on every page, in its own banner.
export const WARN_DAYS = 7;

// The calendar day at the office, as YYYY-MM-DD. A trial ends at the end of its day in Cairo,
// not at midnight UTC, which would end it at two or three in the morning local time.
export function todayCairo(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

// Whole days from one YYYY-MM-DD to another. Both are read as calendar days, so no hour of the
// day can move the answer by one.
export function daysBetween(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

// Adding days to a calendar day, not to an instant. Signing up at half past one in the morning in
// Cairo is still 18 December in UTC, and a trial counted from the UTC instant ended a day early in
// the person's own calendar: fourteen days read as thirteen on the very first screen.
export function addDays(dateStr, days) {
  return new Date(Date.parse(`${dateStr}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

export function trialEndFor(now = new Date(), days = TRIAL_DAYS) {
  return addDays(todayCairo(now), days);
}

// A trial is a pair of dates, not an end. The end alone answers "when does it stop" and nothing
// else: the platform screen could say a trial ends on 2 January and could not say it began on 19
// December, so "11 days left" was the only shape of the fact anyone could read. The start is the
// day the company was made, in the office's calendar, and it is stored with the end from now on.
export function trialStartFor(now = new Date()) {
  return todayCairo(now);
}

// The trial as a row: the day it began and the day it ends, written once when the company is made.
// The length is TRIAL_DAYS, used here and nowhere else, so a 15-day trial is one number in one file.
export async function startTrial(db, companyId, now = new Date()) {
  const startsAt = trialStartFor(now);
  const endsAt = trialEndFor(now);
  await setTenant(db, Number(companyId));
  await db.prepare(`INSERT INTO trials (company_id, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT (company_id) DO NOTHING`)
    .run(Number(companyId), startsAt, endsAt, now.toISOString());
  return { startsAt, endsAt };
}

// What the row says, in the order a company actually has it: the row first, then the two settings a
// company written before this table may still be living on. Nothing is computed back out of the
// length unless neither exists, which after the backfill is no company at all.
export async function trialDates(db, companyId) {
  await setTenant(db, Number(companyId));
  const row = await db.prepare('SELECT starts_at, ends_at FROM trials WHERE company_id = ?').get(Number(companyId));
  if (row) {
    return { startsAt: asIso(row.starts_at), endsAt: asIso(row.ends_at), stored: true };
  }
  const ends = asIso(await getSetting(db, companyId, 'trial_ends_at', ''));
  const starts = asIso(await getSetting(db, companyId, 'trial_starts_at', ''));
  return {
    startsAt: starts || (ends ? addDays(ends, -TRIAL_DAYS) : ''),
    endsAt: ends,
    stored: Boolean(starts),
  };
}

// trial | active | expired. `readOnly` is the single field the write lock reads.
// A date stored as a setting is compared as text, so the one shape that compares correctly is
// YYYY-MM-DD. A row written day first ("02/01/2027") compares as smaller than any ISO date, which
// read as "the subscription ended" on a company that had just paid. Both shapes are read here, and
// anything else is treated as no date at all rather than as a date in the past.
export function asIso(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return '';
}

export async function state(db, companyId, now = new Date()) {
  const today = todayCairo(now);
  const status = await getSetting(db, companyId, 'subscription_status', '');
  const paidUntil = asIso(await getSetting(db, companyId, 'paid_until', ''));
  // The trial is one row of two dates now. A company written before that table keeps answering from
  // its two settings until the backfill reaches it, and the fallback is in trialDates, not here.
  const trial = await trialDates(db, companyId);
  const trialEnds = trial.endsAt;
  const trialStartsStored = trial.startsAt;
  const trialStarts = trial.startsAt;

  if (paidUntil && paidUntil >= today) {
    const daysLeft = daysBetween(today, paidUntil);
    return { status: 'active', today, endsAt: paidUntil, daysLeft, readOnly: false, warning: false, source: 'paid_until' };
  }
  // Activated by a person with no end date: paid up, open-ended, and the banner stays quiet.
  if (status === 'active' && !paidUntil) {
    return { status: 'active', today, endsAt: '', daysLeft: null, readOnly: false, warning: false, source: 'manual' };
  }
  if (trialEnds && trialEnds >= today) {
    const daysLeft = daysBetween(today, trialEnds);
    return { status: 'trial', today, startsAt: trialStarts, startStored: Boolean(trialStartsStored), endsAt: trialEnds, daysLeft, readOnly: false, warning: daysLeft <= WARN_DAYS, source: 'trial' };
  }
  // A company with no date at all has no subscription record: it predates this rule, or it was
  // made by hand on the platform. Nothing here may lock books it never agreed to a date for, so
  // it stays writable and the platform page says there is no record to show.
  if (!trialEnds && !paidUntil) {
    return { status: 'untracked', today, endsAt: '', daysLeft: null, readOnly: false, warning: false, source: 'none' };
  }
  return {
    status: 'expired',
    today,
    startsAt: trialStarts,
    startStored: Boolean(trialStartsStored),
    endsAt: trialEnds || '',
    daysLeft: trialEnds ? daysBetween(today, trialEnds) : null,
    readOnly: true,
    warning: true,
    source: trialEnds ? 'trial' : 'none',
  };
}
