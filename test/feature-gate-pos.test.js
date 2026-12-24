// Phase one of the plan gate, over HTTP: the till and the assistant belong to Pro, so a company past
// its trial on Starter is refused them - and refused with a page that names the module and the plan
// that sells it, not with a bare 403. The same company on Pro, or with no plan at all (every company
// created before plans were enforced), keeps both.
//
// The refusal has to happen before anything is written: a till sale that was never going to be
// recorded must not touch stock, a document or the drawer on its way to the refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-gate-pos-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const Sub = await import('../src/subscription.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const company = Number((await allCompanyIds(db))[0]);

const onPlan = async (code, { trial = false } = {}) => withConnection(db, async () => {
  await setTenant(db, company);
  await L.setSetting(db, company, 'plan', code);
  await L.setSetting(db, company, 'trial_ends_at', trial ? Sub.addDays(Sub.todayCairo(), 5) : Sub.addDays(Sub.todayCairo(), -1));
});

const counts = () => withConnection(db, async () => {
  await setTenant(db, company);
  return {
    docs: Number((await db.prepare('SELECT count(*) AS n FROM documents').get()).n),
    entries: Number((await db.prepare('SELECT count(*) AS n FROM journal_entries').get()).n),
  };
});

test('a Starter company past its trial is refused the till and the assistant, and nothing is written', { timeout: 40000 }, async () => {
  await onPlan('starter');
  const before = await counts();

  const till = await fetch(`${base()}/pos`, { redirect: 'manual' });
  const tillBody = await till.text();
  assert.equal(till.status, 403, 'Starter opened the till');
  assert.match(tillBody, /نقطة البيع/, 'the refusal does not name the module');
  assert.match(tillBody, /الاحترافي/, 'the refusal does not name the plan that sells it');
  assert.match(tillBody, /الترقية بتتم بالتواصل معنا/, 'the refusal promises a payment button the product does not have');

  const assistant = await fetch(`${base()}/assistant`, { redirect: 'manual' });
  const assistantBody = await assistant.text();
  assert.equal(assistant.status, 403, 'Starter opened the assistant');
  assert.match(assistantBody, /المساعد/, 'the refusal does not name the assistant');

  const sale = await fetch(`${base()}/pos/sell`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'partner_id=1&item_id=1&qty=1&token=t-1',
  });
  assert.equal(sale.status, 403, 'a sale went through on Starter');
  const after = await counts();
  assert.deepEqual(after, before, `the refused sale wrote something: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
});

test('the same company on Pro keeps both, and a trial opens them whatever the plan says', { timeout: 40000 }, async () => {
  await onPlan('pro');
  const till = await fetch(`${base()}/pos`, { redirect: 'manual' });
  assert.equal(till.status, 200, 'Pro could not open the till');
  const assistant = await fetch(`${base()}/assistant`, { redirect: 'manual' });
  assert.equal(assistant.status, 200, 'Pro could not open the assistant');

  await onPlan('starter', { trial: true });
  const trialTill = await fetch(`${base()}/pos`, { redirect: 'manual' });
  assert.equal(trialTill.status, 200, 'a trial on Starter closed the till, and a trial is meant to try the product');
});

test('a company with no plan at all keeps everything', { timeout: 40000 }, async () => {
  await withConnection(db, async () => {
    await setTenant(db, company);
    await db.prepare("DELETE FROM company_settings WHERE company_id = ? AND key = 'plan'").run(company);
  });
  const till = await fetch(`${base()}/pos`, { redirect: 'manual' });
  assert.equal(till.status, 200, 'a company with no plan lost the till');
});

// A locked screen with no way out is a dead end, and the product sells by conversation. The button
// opens a message to the platform owner with the module and the plan already written; with no owner
// to write to it goes to the plans page rather than opening nothing.
test('a locked screen offers one clear way to ask for the upgrade', { timeout: 40000 }, async () => {
  const Auth = await import('../src/auth.js');
  const owner = await Auth.createUser(db, { email: 'owner-of-the-platform@qayd.example', password: 'Platform-owner-1', name: 'صاحب المنصة' });
  await db.prepare('UPDATE users SET is_platform_owner = 1 WHERE id = ?').run(owner.id);
  await onPlan('starter');

  const res = await fetch(`${base()}/pos`, { redirect: 'manual' });
  const html = await res.text();
  assert.equal(res.status, 403);
  assert.match(html, /mailto:owner-of-the-platform@qayd\.example/, 'the locked screen offers no way to ask');
  assert.match(html, /اطلب الترقية/, 'the button does not say what it does');
  const asked = html.replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  assert.match(asked, /نقطة البيع/, 'the message does not name the module');
  assert.match(asked, /الاحترافي/, 'the message does not name the plan');
});
