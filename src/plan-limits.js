// What a plan allows, checked where the thing is created rather than shown as a promise on a
// page. Two limits matter today: how many people work inside one company, and how many
// companies one person can carry. A limit of null means no limit.
import { setTenant } from './db.js';
import { planByCode, defaultPlan } from './plans.js';
import { getSetting } from './ledger.js';

export async function planOf(db, companyId) {
  const code = await getSetting(db, companyId, 'plan', '');
  return planByCode(code) || defaultPlan();
}

export async function membersIn(db, companyId) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE company_id = ?').get(companyId);
  return Number(row && row.n) || 0;
}

// A seat beyond the plan is a thing the owner buys, not something the product silently allows.
export async function canAddMember(db, companyId) {
  const plan = await planOf(db, companyId);
  if (plan.users === null || plan.users === undefined) return { ok: true, plan, limit: null, count: await membersIn(db, companyId) };
  const count = await membersIn(db, companyId);
  if (count < plan.users) return { ok: true, plan, limit: plan.users, count };
  return {
    ok: false,
    plan,
    limit: plan.users,
    count,
    // The limit is real and stays enforced. The seat price is not the owner's - it appeared in the
    // agent's own message ten seconds after his approval of the three plans - so neither the message
    // nor the response names a number until he sets one. extraUserEgp is null for that reason: a
    // number here would be a price on a page nobody approved.
    extraUserEgp: null,
    messageAr: `وصلت حد المستخدمين في باقة ${plan.nameAr} (${plan.users} ${plan.users === 1 ? 'مستخدم' : 'مستخدمين'}، وفيه ${count} بالفعل) — كلّمنا لزيادة الحد.`,
    messageEn: `You have reached the user limit on the ${plan.nameEn} plan (${plan.users} user${plan.users === 1 ? '' : 's'}, ${count} already) - talk to us to raise it.`,
  };
}

// Companies are counted for the person, not the company: the limit exists for the accountant
// who runs several sets of books, and their own highest plan is what covers them.
export async function canAddCompany(db, userId) {
  const rows = await db.prepare(`SELECT c.id FROM companies c JOIN memberships m ON m.company_id = c.id
    WHERE m.user_id = ? AND m.role = 'owner'`).all(userId);
  const owned = rows.length;
  let best = defaultPlan();
  for (const row of rows) {
    const plan = await planOf(db, Number(row.id));
    if ((plan.companies || 0) > (best.companies || 0)) best = plan;
  }
  const limit = best.companies;
  if (limit === null || limit === undefined) return { ok: true, plan: best, limit: null, count: owned };
  if (owned < limit) return { ok: true, plan: best, limit, count: owned };
  return {
    ok: false,
    plan: best,
    limit,
    count: owned,
    messageAr: `باقة ${best.nameAr} بتسمح بـ${limit} ${limit === 1 ? 'شركة' : 'شركات'}، وعندك ${owned} بالفعل. اترقّى لباقة أعلى لإضافة شركة.`,
    messageEn: `The ${best.nameEn} plan covers ${limit} compan${limit === 1 ? 'y' : 'ies'} and you already have ${owned}. Move to a higher plan to add another.`,
  };
}
