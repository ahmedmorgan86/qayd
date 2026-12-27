// What a plan allows, checked where the thing is created rather than shown as a promise on a
// page. Two limits matter today: how many people work inside one company, and how many
// companies one person can carry. A limit of null means no limit.
import { setTenant, setActor, boolFlag } from './db.js';
import { planByCode, defaultPlan } from './plans.js';
import { getSetting } from './ledger.js';
import { planAccess, UNSET_MESSAGE } from './plan-change.js';

// The plan a company is on, for screens that want its name. A company with no plan row gets a
// placeholder that says so - never the cheapest plan, which would read as a real subscription.
export async function planOf(db, companyId, now = new Date()) {
  const access = await planAccess(db, companyId, now);
  if (access.unset) {
    return { code: '', nameAr: 'الباقة مش محددة', nameEn: 'No plan set', companies: 0, users: 0, branches: 0, unset: true };
  }
  return access.plan;
}

export async function membersIn(db, companyId) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE company_id = ?').get(companyId);
  return Number(row && row.n) || 0;
}

// Branches are the same shape as seats: counted where a branch is created, refused in words, and
// never a number on a page nobody approved. The main branch is not a choice, so the count starts
// from the branches the company actually made.
export async function branchesIn(db, companyId) {
  await setTenant(db, companyId);
  // is_default is a BOOLEAN on Postgres and 0/1 in SQLite: boolFlag writes the value each driver
  // accepts, because COALESCE(is_default, 0) is a type error on Postgres and green on SQLite.
  const row = await db.prepare('SELECT COUNT(*) AS n FROM branches WHERE company_id = ? AND is_default = ?').get(companyId, boolFlag(db, false));
  return Number(row && row.n) || 0;
}

export async function canAddBranch(db, companyId, now = new Date()) {
  const access = await planAccess(db, companyId, now);
  const count = await branchesIn(db, companyId);
  if (access.unset) {
    return { ok: false, plan: null, limit: 0, count, unset: true,
      messageAr: UNSET_MESSAGE.ar, messageEn: UNSET_MESSAGE.en };
  }
  const plan = access.plan;
  if (plan.branches === null || plan.branches === undefined) return { ok: true, plan, limit: null, count };
  // One branch is the main one, so the allowance for extra branches is the plan's number less one.
  const limit = Math.max(0, Number(plan.branches) - 1);
  if (count < limit) return { ok: true, plan, limit, count };
  return {
    ok: false,
    plan,
    limit,
    count,
    messageAr: `باقة ${plan.nameAr} بتسمح بـ${plan.branches} ${plan.branches === 1 ? 'فرع' : 'فروع'}، والفرع الأساسي واحد منهم وعندك ${count} ${count === 1 ? 'فرع زيادة' : 'فروع زيادة'} بالفعل — اترقّى لباقة أعلى لإضافة فرع.`,
    messageEn: `The ${plan.nameEn} plan covers ${plan.branches} branch${plan.branches === 1 ? '' : 'es'}, the main one among them, and you already have ${count} more - move to a higher plan to add another.`,
  };
}

// A seat beyond the plan is a thing the owner buys, not something the product silently allows.
export async function canAddMember(db, companyId, now = new Date()) {
  const access = await planAccess(db, companyId, now);
  if (access.unset) {
    return { ok: false, plan: null, limit: 0, count: await membersIn(db, companyId), unset: true,
      messageAr: UNSET_MESSAGE.ar, messageEn: UNSET_MESSAGE.en };
  }
  const plan = access.plan;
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
  // The companies policy allows a row by person as well as by company, and this read happens
  // before any company is chosen: the person is named here, on this connection, before the query -
  // the same grant listMemberships takes at sign-in. Without it the join answers nothing under the
  // policy and every plan would look like it had room for another company.
  await setActor(db, userId);
  const rows = await db.prepare(`SELECT c.id FROM companies c JOIN memberships m ON m.company_id = c.id
    WHERE m.user_id = ? AND m.role = 'owner'`).all(userId);
  const owned = rows.length;
  // A person whose companies all have no plan row has nothing to measure against, and inventing
  // Starter for them would hand out a plan nobody chose. The same refusal as everywhere else.
  let best = null;
  let anyPlanned = false;
  for (const row of rows) {
    const access = await planAccess(db, Number(row.id));
    if (access.unset) continue;
    anyPlanned = true;
    const plan = access.plan;
    if (!best || (plan.companies || 0) > (best.companies || 0)) best = plan;
  }
  if (!anyPlanned) {
    return { ok: false, plan: null, limit: 0, count: owned, unset: true,
      messageAr: UNSET_MESSAGE.ar, messageEn: UNSET_MESSAGE.en };
  }
  best = best || defaultPlan();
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
