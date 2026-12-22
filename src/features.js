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
import { planAccess } from './plan-change.js';
import * as Sub from './subscription.js';
import { FEATURES, featuresFor, planByCode } from './plans.js';

export const ALL = featuresFor('pro');

// The state one company is in, and what that opens. `reason` is for the person reading a log, not for
// a screen: a screen asks `locked()`.
export async function companyFeatures(db, companyId, now = new Date()) {
  // One decision, taken in plan-change.js: the module gate and the limits read the same answer.
  const access = await planAccess(db, companyId, now);
  if (access.unset) return { code: '', plan: null, features: ALL, trial: false, unset: true, reason: 'no_plan' };
  if (access.trial) return { code: access.code, plan: access.plan, features: ALL, trial: true, unset: false, reason: 'trial' };
  return { code: access.code, plan: access.plan, features: access.features, trial: false, unset: false, reason: access.status };
}

// Reading: a module outside the plan is closed to the screen, but a company with no plan row keeps
// every module it already has.
export const locked = (state, key) => Boolean(state) && !state.features.has(key);

// Writing. The name says what the answer means, because the last version of this did not: it was
// called mayCreate and returned true when the write was refused, so a caller who trusted the name
// would have let a company with no plan write everything. mayCreate is true only when the module is
// in the plan and the company has one at all.
export const mayCreate = (state, key) => Boolean(state) && state.unset !== true && state.features.has(key);

// The sentence a company with no plan row reads when it tries to create something. Same words as
// the limits use, so a person sees one explanation rather than three.
export const UNSET_TEXT = {
  ar: 'الباقة مش محددة على الشركة دي، فمفيش إضافة جديدة. اللي موجود شغال ومفتوح زي ما هو — كلّم الدعم لتحديد الباقة.',
  en: 'No plan is set on this company, so nothing new can be added. What is already there works and stays open - talk to us to set the plan.',
};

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
