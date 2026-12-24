// A company that has set nothing must read nothing. The platform card is built from one
// getSetting call per field, and each one sets the tenant itself; if that scoping ever slipped, the
// card for a company with no plan would show another company's plan and another company's trial date
// - a screen that is wrong, and a read that crossed a tenant boundary to be wrong.
//
// Measured here as a read, not as a screenshot: the values themselves are compared, on both engines,
// and the card is checked as the place a person would notice it.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-settings-isolation-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const { setTenant } = await import('../src/db.js');
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const Sub = await import('../src/subscription.js');
const { platformBody } = await import('../src/ui.js');
import { allCompanyIds, createCompany } from './support/tenant.js';

test('a company with no settings of its own reads nothing from another company', { timeout: 30000 }, async () => {
  const companies = (await allCompanyIds(db)).map((id) => ({ id }));
  const rich = Number(companies[0].id);
  await setTenant(db, rich);
  await L.setSetting(db, rich, 'plan', 'pro');
  await L.setSetting(db, rich, 'trial_ends_at', '2027-01-04');
  await L.setSetting(db, rich, 'subscription_status', 'active');
  await L.setSetting(db, rich, 'paid_until', '2027-02-04');

  // A second company, created the way signup creates one, with no settings rows at all.
  const ts = new Date().toISOString();
  // Created the way signup creates one, through the signup window: a bare INSERT into a
  // row-level secured table is refused, and a test that forced it would not be testing signup.
  const createdId = await createCompany(db, { name_ar: 'شركة ب', name_en: 'Company B', rin: '000', activity_code: '0000', created_at: ts });
  const empty = Number(createdId);

  const plan = await L.getSetting(db, empty, 'plan', '');
  const trial = await L.getSetting(db, empty, 'trial_ends_at', '');
  const status = await L.getSetting(db, empty, 'subscription_status', '');
  const paid = await L.getSetting(db, empty, 'paid_until', '');
  assert.equal(plan, '', `a company with no plan read "${plan}" (${db.driver})`);
  assert.equal(trial, '', `a company with no trial read "${trial}" (${db.driver})`);
  assert.equal(status, '', `a company with no status read "${status}" (${db.driver})`);
  assert.equal(paid, '', `a company with no paid date read "${paid}" (${db.driver})`);

  const state = await Sub.state(db, empty);
  assert.equal(state.status, 'untracked', `a company with no record reads as ${state.status} (${db.driver})`);

  // And the screen a person would read: no plan name, no trial sentence borrowed from the other one.
  const row = await L.getCompany(db, empty);
  const html = platformBody({ lang: 'en', companies: [{ ...row, members: 1, sub: state, planName: '' }], claims: [] });
  assert.ok(!/data-sub-state="trial"/.test(html), `the empty company's card is drawn as a trial (${db.driver})`);
  assert.ok(!/data-sub-state="active"/.test(html), `the empty company's card is drawn as paid (${db.driver})`);
  assert.ok(!/Trial ends/.test(html), `the empty company's card shows a trial date (${db.driver})`);
  assert.ok(!/Pro plan/.test(html), `the empty company's card shows another company's plan (${db.driver})`);
  assert.match(html, /No subscription record/, `the empty company's card does not say it has no record (${db.driver})`);
});
