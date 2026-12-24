// A downgrade takes effect at the end of the period already paid for, and until then nothing changes.
// The date lives next to the plan (both are settings rows), so there is one home for the fact and no
// migration: no column is added and no existing row is rewritten.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-plan-change-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const PC = await import('../src/plan-change.js');
const PL = await import('../src/plan-limits.js');
const Feat = await import('../src/features.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const company = Number((await allCompanyIds(db))[0]);
const on = (code, extra = {}) => withConnection(db, async () => {
  await setTenant(db, company);
  await L.setSetting(db, company, 'plan', code);
  for (const [k, v] of Object.entries(extra)) await L.setSetting(db, company, k, v);
});
const read = (k) => withConnection(db, async () => { await setTenant(db, company); return L.getSetting(db, company, k, ''); });

test('a scheduled downgrade waits for its date, and both readers agree until then', async () => {
  await on('pro', { paid_until: '2027-01-31' });
  const out = await PC.schedulePlanChange(db, company, 'starter', '2027-01-31', new Date('2026-12-22T10:00:00Z'));
  assert.equal(out.applied, false, 'a future date is not applied now');
  assert.equal(out.effectiveAt, '2027-01-31');

  const today = new Date('2026-12-22T10:00:00Z');
  assert.equal(await read('plan'), 'pro', 'the company is still on the plan it paid for');
  const limits = await PL.planOf(db, company, today);
  assert.equal(limits.code, 'pro', 'the limit reader sees the plan in force');
  const features = await Feat.companyFeatures(db, company, today);
  assert.equal(features.code, 'pro', 'and so does the module gate - one home, not two');
});

test('when the date arrives the pending plan is promoted, once, and every reader follows', async () => {
  const after = new Date('2027-02-01T10:00:00Z');
  const state = await PC.currentPlan(db, company, after);
  assert.equal(state.promoted, true, 'the change was applied on the first read after the date');
  assert.equal(state.code, 'starter');
  assert.equal(await read('plan'), 'starter');
  assert.equal(await read('plan_pending'), '', 'and the pending rows are cleared, not left to fire again');
  assert.equal((await PL.planOf(db, company, after)).code, 'starter');
  assert.equal((await Feat.companyFeatures(db, company, after)).code, 'starter');
  // Reading again is quiet: nothing is promoted twice.
  assert.equal((await PC.currentPlan(db, company, after)).promoted, false);
});

test('a date already in the past applies at once instead of hanging forever', async () => {
  await on('pro', { paid_until: '2027-01-31' });
  const out = await PC.schedulePlanChange(db, company, 'starter', '2020-01-01', new Date('2026-12-22T10:00:00Z'));
  assert.equal(out.applied, true, 'yesterday means now');
  assert.equal(await read('plan'), 'starter');
  assert.equal(await read('plan_pending'), '', 'and nothing is left waiting for a date that has gone');
});

test('no date means the end of the paid period, which is the only date the product knows', async () => {
  await on('pro', { paid_until: '2027-03-31', plan_pending: '', plan_pending_at: '' });
  await withConnection(db, async () => {
    await setTenant(db, company);
    await L.setSetting(db, company, 'plan_pending', 'starter');
    await L.setSetting(db, company, 'plan_pending_at', '');
  });
  const early = await PC.currentPlan(db, company, new Date('2027-01-05T10:00:00Z'));
  assert.equal(early.code, 'pro', 'still paid up, still Pro');
  assert.equal(early.pendingAt, '2027-03-31', 'and the date it will take effect is the paid-until date');
  const late = await PC.currentPlan(db, company, new Date('2027-04-01T10:00:00Z'));
  assert.equal(late.code, 'starter', 'the day after the period ends, the change is in force');
});

test('nothing in this needs a migration: the plan and its date are settings rows', async () => {
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(new URL('../migrations/', import.meta.url)).filter((f) => f.endsWith('.sql'));
  assert.ok(!files.some((f) => /plan_effective|plan_pending/i.test(f)), 'no migration was added for this');
});
