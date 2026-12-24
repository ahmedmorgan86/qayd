// One decision for four companies: none, Starter, Growth, Pro. What is already recorded is readable
// in all four - a company never loses sight of its own books - and only creation is held to the plan.
// A company with no plan row is not Starter and not Pro: it reads everything and creates nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-access-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const Sub = await import('../src/subscription.js');
const PC = await import('../src/plan-change.js');
const PL = await import('../src/plan-limits.js');
const Feat = await import('../src/features.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const company = Number((await allCompanyIds(db))[0]);
const setPlan = (code) => withConnection(db, async () => {
  await setTenant(db, company);
  await L.setSetting(db, company, 'plan', code);
  await L.setSetting(db, company, 'trial_ends_at', code ? Sub.addDays(Sub.todayCairo(), -1) : '');
  await L.setSetting(db, company, 'plan_pending', '');
  await L.setSetting(db, company, 'plan_pending_at', '');
});
const get = (p) => fetch(`${base()}${p}`, { redirect: 'manual' });
const post = (p, fields = {}) => fetch(`${base()}${p}`, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
});

test('a company with no plan row reads everything and creates nothing, and says why', { timeout: 60000 }, async () => {
  await setPlan('');
  const access = await PC.planAccess(db, company);
  assert.equal(access.unset, true, 'no plan row is its own case');
  // The name and the behaviour agree: mayCreate is true only when the write is allowed.
  assert.equal(Feat.mayCreate(access, 'payroll'), false, 'mayCreate says no for a company with no plan');
  assert.equal(Feat.mayCreate(access, 'pos'), false, 'in every module, not just the one');
  assert.equal(access.features.size, Feat.ALL.size, 'it keeps every module it already has');
  assert.deepEqual(access.limits, { users: 0, companies: 0, branches: 0 }, 'and may add nothing');
  // The screens are open: this is a company whose books may be live.
  for (const p of ['/payroll', '/stocktake', '/cost-centers', '/inventory']) {
    const res = await get(p);
    assert.equal(res.status, 200, `${p} closed on a company with no plan`);
  }
  // Creating is refused, in the words that name the real cause - not a limit and not Starter.
  const employee = await post('/payroll/employee', { code: 'E1', name_ar: 'موظف', gross: '9000' });
  assert.notEqual(employee.status, 302, 'a new employee went through with no plan');
  const page = await employee.text();
  assert.match(page, /الباقة مش محددة|No plan is set/, 'the refusal names the real cause');
  assert.doesNotMatch(page, /مش ضمن باقتك|not part of your plan/, 'and does not pretend there is a plan it is outside of');
  const member = await PL.canAddMember(db, company);
  assert.equal(member.ok, false);
  assert.equal(member.unset, true);
  assert.match(member.messageAr, /الباقة مش محددة/, 'the seat refusal says the same thing');
  const branch = await PL.canAddBranch(db, company);
  assert.equal(branch.ok, false, 'and so does the branch refusal');
  assert.match(branch.messageAr, /الباقة مش محددة/);
});

test('starter, growth and pro: readable everywhere, creation per plan', { timeout: 60000 }, async () => {
  for (const code of ['starter', 'growth', 'pro']) {
    await setPlan(code);
    const access = await PC.planAccess(db, company);
    assert.equal(access.unset, false);
    assert.equal(access.code, code);
    // A real plan allows a write inside a module it sells, and refuses one outside it. Stock is
    // Growth and above, so it is the module that separates the three.
    assert.equal(Feat.mayCreate(access, 'stock'), code !== 'starter', `${code}: mayCreate on stock`);
    for (const p of ['/payroll', '/stocktake', '/cost-centers', '/inventory']) {
      const res = await get(p);
      assert.equal(res.status, 200, `${p} closed on ${code}`);
    }
    const seats = await PL.canAddMember(db, company);
    assert.equal(seats.ok, code === 'pro' || seats.count < (seats.limit || 0), `${code} seat answer`);
    assert.equal(seats.unset, undefined, 'a real plan never reports itself unset');
    const branches = await PL.canAddBranch(db, company);
    assert.equal(branches.unset, undefined);
    assert.equal(branches.ok, code === 'pro' || branches.count < (branches.limit || 0), `${code} branch answer`);
  }
});
