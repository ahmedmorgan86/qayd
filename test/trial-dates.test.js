// A trial was stored as an end date and nothing else, so the console could say "trial ends 2 January"
// and could not answer "when did this company start". A trial is a period: both dates are written
// now, and a company whose start predates that rule still answers, because an end and the product's
// own trial length are the start.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-trial-dates-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const Sub = await import('../src/subscription.js');
const { TRIAL_DAYS } = await import('../src/plans.js');
const { withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const signup = (email, company) => fetch(`${base}/signup`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
  body: new URLSearchParams({ name: 'أحمد', company, email, password: 'trial-pass-1' }).toString(),
});
// Reading the newest company is an installation-wide read: under the companies policy it needs the
// same grant the platform owner's list does, so the test asks for it the way the app does.
const { setPlatformListing } = await import('../src/db.js');
const lastCompanyId = async () => Number((await withConnection(db, async () => {
  await setPlatformListing(db);
  return db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get();
})).id);

test('a new company stores both ends of its trial, and they are the trial length apart', { timeout: 30000 }, async () => {
  assert.equal((await signup('trial1@qayd.example', 'شركة التجربة')).status, 302);
  const companyId = await lastCompanyId();
  const start = await L.getSetting(db, companyId, 'trial_starts_at', '');
  const end = await L.getSetting(db, companyId, 'trial_ends_at', '');
  assert.match(start, /^\d{4}-\d{2}-\d{2}$/, `trial_starts_at was ${JSON.stringify(start)}`);
  assert.match(end, /^\d{4}-\d{2}-\d{2}$/, `trial_ends_at was ${JSON.stringify(end)}`);
  assert.equal(Sub.daysBetween(start, end), TRIAL_DAYS, 'the two dates are not a trial apart');
  const st = await Sub.state(db, companyId);
  assert.equal(st.status, 'trial');
  assert.equal(st.startsAt, start);
  assert.equal(st.startStored, true);
});

test('a company whose start was never stored still answers, from its end and the trial length', { timeout: 30000 }, async () => {
  assert.equal((await signup('trial2@qayd.example', 'شركة قديمة')).status, 302);
  const companyId = await lastCompanyId();
  const end = await L.getSetting(db, companyId, 'trial_ends_at', '');
  // The shape every company had before this rule: an end, and no start.
  await L.setSetting(db, companyId, 'trial_starts_at', '');
  const st = await Sub.state(db, companyId);
  assert.equal(st.status, 'trial');
  assert.equal(st.startStored, false, 'a blank start was reported as stored');
  assert.equal(st.startsAt, Sub.addDays(end, -TRIAL_DAYS), 'the start was not derived from the end');
});
