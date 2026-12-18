// What a plan allows, checked where the thing is created rather than shown as a promise on a
// page. Two limits matter today: how many people work inside one company, and how many
// companies one person can carry. A limit of null means no limit.
import { setTenant } from './db.js';
import { planByCode, defaultPlan, EXTRA_USER_EGP } from './plans.js';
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
    extraUserEgp: EXTRA_USER_EGP,
    messageAr: `باقة ${plan.nameAr} بتسمح بـ${plan.users} ${plan.users === 1 ? 'مستخدم' : 'مستخدمين'}، وفيه ${count} بالفعل. زوّد مستخدم بـ${EXTRA_USER_EGP} جنيه في الشهر، أو اترقّى لباقة أعلى.`,
    messageEn: `The ${plan.nameEn} plan allows ${plan.users} user${plan.users === 1 ? '' : 's'} and there ${count === 1 ? 'is' : 'are'} ${count}. Add a seat for ${EXTRA_USER_EGP} EGP a month, or move to a higher plan.`,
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
