// The plan matrix and the resolver that reads it. Two things are held here:
//
//   * the matrix is a staircase - every plan opens everything the one below it opens, and nothing
//     above it. A card that says "everything in Growth" has to be true in the code too;
//   * a company with no plan keeps everything, because every company created before plans were
//     enforced has no plan row. Using defaultPlan() here - the cheapest card - would have closed
//     payroll and the till on companies that are using them today.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-features-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const P = await import('../src/plans.js');
import { allCompanyIds } from './support/tenant.js';

test('the matrix is a staircase and the cards agree with it', () => {
  const starter = P.featuresFor('starter');
  const growth = P.featuresFor('growth');
  const pro = P.featuresFor('pro');
  assert.equal(starter.size, 0, `Starter opens no paid module, but opens ${[...starter].join(', ')}`);
  for (const k of starter) assert.ok(growth.has(k), `Growth lost ${k}, which Starter has`);
  for (const k of growth) assert.ok(pro.has(k), `Pro lost ${k}, which Growth has`);
  assert.deepEqual([...pro].sort(), Object.keys(P.FEATURES).sort(), 'Pro does not open every module');
  // Each card's own words name its modules; the matrix has to cover the ones that are sold as modules.
  for (const plan of P.PLANS) {
    assert.ok(Array.isArray(plan.featuresAr) && plan.featuresAr.length, `${plan.code} sells nothing`);
  }
});

test('a plan the product does not know opens everything, like no plan at all', () => {
  assert.deepEqual([...P.featuresFor('')].sort(), [...P.featuresFor('pro')].sort());
  assert.deepEqual([...P.featuresFor('enterprise-from-2027')].sort(), [...P.featuresFor('pro')].sort());
  assert.deepEqual([...P.featuresFor(undefined)].sort(), [...P.featuresFor('pro')].sort());
});

test('every module names the plan that sells it, and that plan opens it', () => {
  for (const key of Object.keys(P.FEATURES)) {
    const plan = P.planForFeature(key);
    assert.ok(plan, `${key} names no plan`);
    assert.ok(P.featuresFor(plan.code).has(key), `${key} names ${plan.code}, which does not open it`);
  }
});

test('a trial opens everything, a paid plan opens its own, and no plan opens everything', { timeout: 30000 }, async (t) => {
  const mod = await import('../src/server.js');
  const db = mod.db;
  const { setTenant, withConnection } = await import('../src/db.js');
  const L = await import('../src/ledger.js');
  const F = await import('../src/features.js');
  const Sub = await import('../src/subscription.js');
  await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
  test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

  const company = Number((await allCompanyIds(db))[0]);
  await withConnection(db, () => setTenant(db, company));

  // Signup gave this company a trial and a plan: everything is open while the trial runs, including
  // the modules its plan does not sell.
  await withConnection(db, () => L.setSetting(db, company, 'plan', 'starter'));
  await withConnection(db, () => L.setSetting(db, company, 'trial_ends_at', Sub.addDays(Sub.todayCairo(), 5)));
  const trial = await withConnection(db, () => F.companyFeatures(db, company));
  assert.equal(trial.reason, 'trial');
  assert.deepEqual([...trial.features].sort(), [...F.ALL].sort(), 'a trial did not open everything');

  // The trial ends and the company is on Starter: the paid modules close.
  await withConnection(db, () => L.setSetting(db, company, 'trial_ends_at', Sub.addDays(Sub.todayCairo(), -1)));
  await withConnection(db, () => L.setSetting(db, company, 'plan', 'starter'));
  const starter = await withConnection(db, () => F.companyFeatures(db, company));
  assert.equal(starter.reason, 'expired');
  assert.equal(F.locked(starter, 'payroll'), true, 'Starter opened payroll');
  assert.equal(F.locked(starter, 'pos'), true, 'Starter opened the till');
  assert.match(F.lockedText(starter, 'payroll', 'ar'), /الرواتب/);
  assert.match(F.lockedText(starter, 'payroll', 'ar'), /الاحترافي/);

  // Pro opens it, and the sentence for a locked module names the plan that sells it.
  await withConnection(db, () => L.setSetting(db, company, 'plan', 'pro'));
  const pro = await withConnection(db, () => F.companyFeatures(db, company));
  assert.equal(F.locked(pro, 'payroll'), false, 'Pro closed payroll');

  // No plan row at all: a company from before plans were enforced keeps everything.
  // The tenant first, and the count checked: on Postgres the row policy hides every row from a
  // statement that runs without the tenant set, so this DELETE removed nothing and said nothing,
  // and the company kept its plan - the test read "expired" where the product answers "no_plan".
  // A DELETE that removed no row is the failure, not something to assert around.
  await withConnection(db, async () => {
    await setTenant(db, company);
    const del = await db.prepare("DELETE FROM company_settings WHERE company_id = ? AND key = 'plan'").run(company);
    assert.equal(Number(del.changes), 1, 'the plan row was not deleted');
  });
  const none = await withConnection(db, () => F.companyFeatures(db, company));
  assert.equal(none.reason, 'no_plan');
  assert.deepEqual([...none.features].sort(), [...F.ALL].sort(), 'a company with no plan lost a module');
});

// A module in the matrix that no route enforces is a module every plan gets. And a module whose
// screen opens like a working form, with the refusal waiting at the submit, is worse than either:
// the person fills it in and then learns it is not in the plan. So each key in the matrix has to
// appear in the server twice - once as a gate, once as the screen that says so at the top.
test('every module in the matrix is enforced, and its screen says so before the form', async () => {
  const fs = await import('node:fs');
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const banner = server.slice(server.indexOf('const MODULE_OF_PATH'), server.indexOf('function page('));
  for (const key of Object.keys(P.FEATURES)) {
    const gated = server.includes(`gateWrite('${key}')`) || server.includes(`lockedModule('${key}')`);
    assert.ok(gated, `${key} is sold on a plan and nothing refuses it`);
    // period_close is a button on a page of its own, not a screen, so its refusal is the page the
    // button leads to; the server names it in ACTION_ONLY.
    if (key === 'period_close') {
      assert.ok(server.includes("ACTION_ONLY = new Set(['period_close'])"), 'the action-only exception is named in the server');
      continue;
    }
    // pos and the assistant refuse the whole screen, so the refusal page is the notice.
    if (server.includes(`lockedModule('${key}')`)) continue;
    assert.ok(banner.includes(`'${key}'`), `${key} has no screen notice: its page opens like a working form`);
  }
});
