// The trial is 14 days, decided by the number the code uses rather than by a sentence on a page.
// A company that already has a trial end date keeps it: changing the length of a trial is not a
// reason to cut short a trial somebody is already inside.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-trial14-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const Sub = await import('../src/subscription.js');
const { TRIAL_DAYS, subscriptionTerms } = await import('../src/plans.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const post = (p, f) => fetch(`${base()}${p}`, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(f).toString(),
});

test('the trial is fourteen days, in the number and in the words', () => {
  assert.equal(TRIAL_DAYS, 14, 'the number the server computes from');
  assert.match(subscriptionTerms('en'), /runs 14 days/, 'the English terms say the same number');
  assert.match(subscriptionTerms('ar'), /التجربة 14 يومًا/, 'and so do the Arabic terms');
  for (const text of [subscriptionTerms('ar'), subscriptionTerms('en')]) {
    assert.doesNotMatch(text, /\b30\b|٣٠/, 'no thirty is left in the terms');
    assert.doesNotMatch(text, /شهر|month/i, 'and the trial is not described in months');
  }
});

test('a new company gets fourteen days from today', { timeout: 60000 }, async () => {
  const res = await post('/signup', { name: 'هدى', company: 'شركة التجربة', email: 'trial14@nile.example', password: 'trial-fourteen-1' });
  assert.equal(res.status, 302, `signup answered ${res.status}`);
  const row = await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get();
  const companyId = Number(row.id);
  // The trial is a row of two dates now: the signup writes it, and this reads it.
  const ends = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const row = await db.prepare('SELECT ends_at FROM trials WHERE company_id = ?').get(companyId);
    return row ? row.ends_at : '';
  });
  assert.equal(String(ends).slice(0, 10), Sub.addDays(Sub.todayCairo(), 14), 'fourteen days, not thirty');
});

test('a company already inside a trial keeps the date it was given', { timeout: 60000 }, async () => {
  const row = await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get();
  const companyId = Number(row.id);
  // A trial that started under the old length: 30 days out, written before today's decision.
  const old = Sub.addDays(Sub.todayCairo(), 30);
  await withConnection(db, async () => {
    await setTenant(db, companyId);
    await db.prepare('UPDATE trials SET ends_at = ? WHERE company_id = ?').run(old, companyId);
  });
  // Signing in and reading the company must not rewrite it.
  const signin = await post('/signin', { email: 'trial14@nile.example', password: 'trial-fourteen-1' });
  assert.equal(signin.status, 302);
  const cookie = String(signin.headers.get('set-cookie') || '').split(';')[0];
  await fetch(`${base()}/`, { headers: { cookie } });
  // The trial is a row of two dates now: the signup writes it, and this reads it.
  const ends = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const row = await db.prepare('SELECT ends_at FROM trials WHERE company_id = ?').get(companyId);
    return row ? row.ends_at : '';
  });
  assert.equal(String(ends).slice(0, 10), old, 'the stored end date was left alone');
  const state = await Sub.state(db, companyId);
  assert.equal(state.status, 'trial');
  assert.equal(state.endsAt, old, 'and the company still runs to the date it was promised');
});
