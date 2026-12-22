// When a plan change takes effect, in one place, so nobody reads the plan from two homes.
//
// The owner's rule (22 Dec): a downgrade never deletes data and never locks out what a company
// already has; it takes effect at the end of the period already paid for. So a change is written
// as `plan_pending` plus `plan_pending_at`, and the plan a company is actually on is read through
// here - never from the row directly, or the screens and the gate disagree the moment a change is
// scheduled.
//
// The plan itself is a `settings` row, not a column, so the date lives there too: no migration, no
// second home for the same fact, and no row in any table rewritten.
import { getSetting, setSetting } from './ledger.js';
import { planByCode, featuresFor } from './plans.js';
import * as Sub from './subscription.js';

const isoDay = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));

// The plan in force right now, promoting a scheduled change whose date has arrived.
// A date in the past takes effect at once rather than hanging: a person who types yesterday meant
// "now", and a change that never applies is worse than one that applies early.
export async function currentPlan(db, companyId, now = new Date()) {
  const today = isoDay(now);
  const code = String(await getSetting(db, companyId, 'plan', '') || '');
  const pending = String(await getSetting(db, companyId, 'plan_pending', '') || '');
  const pendingAt = String(await getSetting(db, companyId, 'plan_pending_at', '') || '').slice(0, 10);
  if (!pending || !planByCode(pending)) return { code, pending: '', pendingAt: '', promoted: false };
  // No date means "when the paid period ends": that is the only date the product knows about.
  const due = pendingAt || String(await getSetting(db, companyId, 'paid_until', '') || '').slice(0, 10);
  if (due && due > today) return { code, pending, pendingAt: due, promoted: false };
  // Due (or undated with nothing to wait for): the pending plan is the plan.
  await setSetting(db, companyId, 'plan', pending);
  await setSetting(db, companyId, 'plan_pending', '');
  await setSetting(db, companyId, 'plan_pending_at', '');
  return { code: pending, pending: '', pendingAt: '', promoted: true };
}

// Writing the change. A date that has already passed is applied now, and the rows are left clean
// rather than holding a change that would sit there forever.
export async function schedulePlanChange(db, companyId, code, at = '', now = new Date()) {
  const plan = planByCode(code);
  if (!plan) throw new Error('unknown_plan');
  const today = isoDay(now);
  const day = String(at || '').slice(0, 10);
  if (day && day > today) {
    await setSetting(db, companyId, 'plan_pending', plan.code);
    await setSetting(db, companyId, 'plan_pending_at', day);
    return { code: plan.code, effectiveAt: day, applied: false };
  }
  await setSetting(db, companyId, 'plan', plan.code);
  await setSetting(db, companyId, 'plan_pending', '');
  await setSetting(db, companyId, 'plan_pending_at', '');
  return { code: plan.code, effectiveAt: today, applied: true };
}

// The one decision. Everything that asks "what may this company do" asks here: the module gate, the
// seat limit, the company limit and the branch limit. Two readers that each work it out for
// themselves is how one company ends up on two plans at once.
//
// A company with no plan row is its own case, not the cheapest plan: it reads everything it already
// has - a company whose books are open must never lose sight of them - and it creates nothing new,
// and the screen says why. Calling it Starter would quietly cut a working company down to one seat;
// calling it Pro would give away the product.
export async function planAccess(db, companyId, now = new Date()) {
  const { code, promoted } = await currentPlan(db, companyId, now);
  const sub = await Sub.state(db, companyId, now);
  const plan = planByCode(code) || null;
  const unset = !plan;
  const trial = sub.status === 'trial';
  const features = unset || trial ? featuresFor('pro') : featuresFor(code);
  const limits = unset
    ? { users: 0, companies: 0, branches: 0 }
    : { users: plan.users ?? null, companies: plan.companies ?? null, branches: plan.branches ?? null };
  return { code, plan, unset, trial, features, limits, status: sub.status, promoted };
}

// What a refusal says when there is no plan to name. It is not a limit and must not read like one.
export const UNSET_MESSAGE = {
  ar: 'الباقة مش محددة على الشركة دي، فمفيش إضافة جديدة. اللي موجود شغال ومفتوح زي ما هو — كلّم الدعم لتحديد الباقة.',
  en: 'No plan is set on this company, so nothing new can be added. What is already there works and stays open - talk to us to set the plan.',
};
