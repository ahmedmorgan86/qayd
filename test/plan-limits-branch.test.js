// Branches are a plan limit, checked where a branch is created and refused in words. The main branch
// is not a choice, so it is counted: Growth sells three branches and the company already has one.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-branch-limit-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const Sub = await import('../src/subscription.js');
const PL = await import('../src/plan-limits.js');
const { PLANS } = await import('../src/plans.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const company = Number((await allCompanyIds(db))[0]);

const onPlan = (code) => withConnection(db, async () => {
  await setTenant(db, company);
  await L.setSetting(db, company, 'plan', code);
  await L.setSetting(db, company, 'trial_ends_at', Sub.addDays(Sub.todayCairo(), -1));
});
const post = (p, fields = {}) => fetch(`${base()}${p}`, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
});

test('the plan says how many branches it sells, and the main one is counted', () => {
  assert.deepEqual(PLANS.map((p) => [p.code, p.branches]), [['starter', 1], ['growth', 3], ['pro', null]],
    'a plan that sells stock sells a number of branches, and Pro sells no limit');
  // The number on the card is the number the gate enforces, or the card is selling something else.
  const growth = PLANS.find((p) => p.code === 'growth');
  assert.match(growth.featuresAr.join(' '), /ثلاثة فروع/, 'the Growth card names its three branches');
  assert.match(growth.featuresEn.join(' '), /three branches/i);
});

test('growth takes two more branches and refuses the third, in words', { timeout: 60000 }, async () => {
  await onPlan('growth');
  const first = await post('/inventory/branch', { code: 'BR1', name_ar: 'فرع أول' });
  assert.equal(first.status, 302);
  const second = await post('/inventory/branch', { code: 'BR2', name_ar: 'فرع تاني' });
  assert.equal(second.status, 302);
  assert.equal(await PL.branchesIn(db, company), 2, 'two branches beyond the main one');

  const third = await post('/inventory/branch', { code: 'BR3', name_ar: 'فرع تالت' });
  assert.equal(third.status, 302, 'a refusal is a redirect with the reason, like every other refusal here');
  const where = decodeURIComponent(String(third.headers.get('location')));
  assert.match(where, /err=/, `the third branch was not refused: ${where}`);
  assert.match(where, /النمو/, 'the refusal names the plan');
  assert.match(where, /فروع|فرع/, 'and says what the plan allows');
  assert.equal(await PL.branchesIn(db, company), 2, 'and nothing was created');
});

test('pro sells no branch limit, so the next one goes through', { timeout: 60000 }, async () => {
  await onPlan('pro');
  const more = await post('/inventory/branch', { code: 'BR9', name_ar: 'فرع تاسع' });
  assert.equal(more.status, 302);
  const where = decodeURIComponent(String(more.headers.get('location')));
  assert.doesNotMatch(where, /err=/, `Pro was refused a branch: ${where}`);
  assert.equal(await PL.branchesIn(db, company), 3);
});
