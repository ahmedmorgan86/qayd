// The platform card says where a company stands, and it is the only screen the owner reads before he
// activates anybody. It used to be possible to read "Trial ends" on a company that had just paid,
// because the sentence was chosen without asking the subscription state first. The card now reads
// the state: active says paid until, trial says trial ends, and the two never mix.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-platform-card-${Date.now()}.db`);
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
import { allCompanyIds } from './support/tenant.js';

const company = Number((await allCompanyIds(db))[0]);
const card = async () => {
  await setTenant(db, company);
  const row = await L.getCompany(db, company);
  return platformBody({ lang: 'en', companies: [{ ...row, members: 1, sub: await Sub.state(db, company), planName: 'Starter' }], claims: [] });
};

test('a paid company reads as paid, and a trial reads as a trial', { timeout: 30000 }, async () => {
  const today = Sub.todayCairo();
  // Paid: the date is in the future and the status says so. This is the row the owner looked at.
  await L.setSetting(db, company, 'subscription_status', 'active');
  await L.setSetting(db, company, 'paid_until', Sub.addDays(today, 12));
  await L.setSetting(db, company, 'trial_ends_at', Sub.addDays(today, 11));
  // The pill, not the page: the activate form has a "Paid until" field on every card, so a page
  // that contains the words proves nothing. The pill carries the state it was drawn from.
  const paid = await card();
  assert.match(paid, /data-sub-state="active">Paid until/, 'a paid company is not labelled paid');
  assert.ok(!/data-sub-state="active">Trial ends/.test(paid), 'a paid company is labelled "Trial ends"');
  assert.ok(!/data-sub-state="trial"/.test(paid), 'a paid company is drawn as a trial');
  assert.match(paid, /12 days left/, 'the days left on a paid company are not counted from what it paid');

  // A trial: no paid date, and the trial date is what the card shows.
  await L.setSetting(db, company, 'subscription_status', '');
  await L.setSetting(db, company, 'paid_until', '');
  await L.setSetting(db, company, 'trial_ends_at', Sub.addDays(today, 5));
  const trial = await card();
  // Both ends of the trial are still on the card, but on a line of their own: inside a pill that may
  // not wrap they ran past the card edge at 1440 and the end date was cut off.
  assert.match(trial, /data-sub-state="trial">Trial</, 'the pill says what state the company is in');
  assert.match(trial, /class="small muted co-trial"><span>started <bdi dir="ltr">[\d/]+<\/bdi><\/span><span>ends <bdi dir="ltr">[\d/]+<\/bdi><\/span>/,
    'and both dates are on their own lines, each with its own verb');
  assert.ok(!/data-sub-state="active"/.test(trial), 'a trial company is drawn as paid');
});
