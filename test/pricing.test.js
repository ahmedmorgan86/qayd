// The pricing page is public and the signup starts a real trial: a plan record, a trial end
// date, and no card. The prices live in one file, and this holds the page to them.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

const dbFile = path.join(os.tmpdir(), `qayd-pricing-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { PLANS, TRIAL_DAYS } = await import('../src/plans.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

test('the prices are three plans in one place, at the agreed numbers', () => {
  assert.deepEqual(PLANS.map((p) => p.egpPerMonth), [450, 950, 1900]);
  assert.equal(TRIAL_DAYS, 30);
  for (const p of PLANS) {
    assert.ok(p.nameAr && p.nameEn, `${p.code} has both names`);
    assert.ok(p.featuresAr.length >= 3, `${p.code} says what it is for`);
  }
});

test('the pricing page is public and shows every plan and price', async () => {
  const res = await fetch(base + '/pricing', { redirect: 'manual' });
  assert.equal(res.status, 200, 'pricing is readable without a session');
  const html = await res.text();
  for (const p of PLANS) {
    assert.ok(html.includes(p.nameAr), `${p.code} is on the page`);
    assert.ok(html.includes(p.egpPerMonth.toLocaleString('en-US')), `${p.code} shows its price`);
    assert.ok(html.includes(`/signup?plan=${p.code}`), `${p.code} links to its own signup`);
  }
  assert.match(html, /30/, 'the trial length is on the page');
});

test('the signup carries the chosen plan, and starting one writes the trial', async () => {
  const signup = await fetch(base + '/signup?plan=growth');
  const html = await signup.text();
  assert.match(html, /name="plan" value="growth"/, 'the form carries the plan');

  const out = await fetch(base + '/signup?auth=1', form({
    name: 'سارة', company: 'شركة النور', email: 'sara@noor.example', password: 'a-long-password', plan: 'growth',
  }));
  assert.equal(out.status, 302);
  assert.match(cookieOf(out), /^qayd_session=/);
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النور'").get();
  const settings = Object.fromEntries((await mod.db.prepare('SELECT key, value FROM company_settings WHERE company_id = ?').all(company.id)).map((r) => [r.key, r.value]));
  assert.equal(settings.plan, 'growth', 'the chosen plan is recorded');
  const days = Math.round((new Date(settings.trial_ends_at).getTime() - Date.now()) / 86400000);
  assert.ok(days >= 29 && days <= 30, `the trial ends in ${days} days`);
  // no card is taken at signup: nothing in the form or the record asks for one
  assert.doesNotMatch(html, /card number|cvv/i);
});

test('a signup with no plan still starts a trial on the first plan', async () => {
  const out = await fetch(base + '/signup?auth=1', form({
    name: 'كريم', company: 'شركة الفجر', email: 'karim@fajr.example', password: 'a-long-password',
  }));
  assert.equal(out.status, 302);
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة الفجر'").get();
  const plan = await mod.db.prepare("SELECT value FROM company_settings WHERE company_id = ? AND key = 'plan'").get(company.id);
  assert.equal(plan.value, PLANS[0].code);
});
