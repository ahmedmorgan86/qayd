// Which features a company may use, decided in one place and read by every gate.
//
// The rules come from the owner (21 Dec) and each one is a line here:
//   * a trial opens everything - the point of a trial is to try the product, and a trial that hides
//     the modules it is selling sells nothing;
//   * a company with no plan setting keeps everything. Every company that existed before plans were
//     enforced has no `plan` row, and taking a module away from a company that is using it is worse
//     than giving one away. This is why the answer for an unknown plan is "everything", never the
//     default plan: defaultPlan() is the cheapest card, and using it here would close the books of
//     every company already running;
//   * a paid plan opens what its card sells and nothing above it;
//   * what a company already has stays readable. The gate decides what may be *entered*, not what may
//     be seen: the screens that show old documents keep showing them.
import { getSetting } from './ledger.js';
import * as Sub from './subscription.js';
import { FEATURES, featuresFor, planByCode } from './plans.js';

export const ALL = featuresFor('pro');

// The state one company is in, and what that opens. `reason` is for the person reading a log, not for
// a screen: a screen asks `locked()`.
export async function companyFeatures(db, companyId, now = new Date()) {
  const sub = await Sub.state(db, companyId, now);
  const code = String(await getSetting(db, companyId, 'plan', '') || '');
  const plan = planByCode(code);

  // No plan row: a company from before plans were enforced, or a database restored from one.
  if (!plan) {
    return { code: '', plan: null, features: ALL, trial: sub.status === 'trial', reason: 'no_plan' };
  }
  // A trial, and an account that has never paid, open everything: the product is being tried.
  if (sub.status === 'trial') {
    return { code, plan, features: ALL, trial: true, reason: 'trial' };
  }
  // An account that is open but past its trial and not paid (a manual activation) still holds the
  // plan it was given, so a person cannot buy Starter and keep the Pro modules by staying unpaid.
  return { code, plan, features: featuresFor(code), trial: false, reason: sub.status };
}

export const locked = (state, key) => Boolean(state) && !state.features.has(key);

// The sentence a locked screen shows. It names the module and the plan that sells it, and it says how
// to buy it: there is no payment page, so promising a button would be a lie.
export function lockedText(state, key, lang) {
  const f = FEATURES[key] || { ar: key, en: key };
  const plan = planByCode((f.plan) || 'pro');
  const ar = lang !== 'en';
  const name = ar ? f.ar : f.en;
  const planName = plan ? (ar ? plan.nameAr : plan.nameEn) : '';
  return ar
    ? `${name} مش ضمن باقتك الحالية. الباقة اللي فيها ${name} هي «${planName}»، والترقية بتتم بالتواصل معنا — مفيش دفع من الشاشة.`
    : `${name} is not part of your plan. ${name} comes with ${planName}; upgrades go through us — there is no payment from this screen.`;
}

export const featureName = (key, lang) => {
  const f = FEATURES[key];
  if (!f) return key;
  return lang === 'en' ? f.en : f.ar;
};

// How a person asks for the upgrade. There is no payment page, so a locked screen with no way out is a
// dead end, and the owner sells by conversation: one button that opens a message with the module and
// the plan already written, so the person does not have to explain what they want.
export function upgradeMessage(state, key, lang) {
  const f = FEATURES[key] || { ar: key, en: key, plan: 'pro' };
  const plan = planByCode(f.plan || 'pro');
  const ar = lang !== 'en';
  const name = ar ? f.ar : f.en;
  const planName = plan ? (ar ? plan.nameAr : plan.nameEn) : '';
  const monthly = plan && plan.priceConfirmed ? ` (${plan.egpPerMonth.toLocaleString('en-US')} ${ar ? 'جنيه/شهر' : 'EGP/month'})` : '';
  return ar
    ? `مرحبًا، عايز أرقّي باقة قيد بتاعتي عشان أستخدم ${name}. الباقة اللي فيها الميزة دي هي «${planName}»${monthly}.`
    : `Hello, I would like to upgrade my Qayd plan to use ${name}. It comes with ${planName}${monthly}.`;
}

export function upgradeSubject(state, key, lang) {
  const f = FEATURES[key] || { ar: key, en: key, plan: 'pro' };
  const plan = planByCode(f.plan || 'pro');
  const ar = lang !== 'en';
  const planName = plan ? (ar ? plan.nameAr : plan.nameEn) : '';
  return ar ? `ترقية باقة قيد إلى «${planName}»` : `Upgrade Qayd to ${planName}`;
}

// A mailto with the message already written. Empty when there is nobody to write to, and the caller
// falls back to the plans page rather than showing a button that opens nothing.
export function upgradeHref(state, key, lang, ownerEmail) {
  const to = String(ownerEmail || '').trim();
  if (!to) return '';
  const subject = encodeURIComponent(upgradeSubject(state, key, lang));
  const body = encodeURIComponent(upgradeMessage(state, key, lang));
  return `mailto:${to}?subject=${subject}&body=${body}`;
}
