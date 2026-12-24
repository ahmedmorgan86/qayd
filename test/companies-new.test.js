// A customer adding a second set of books. The card prints 1 / 3 / 10 companies, and until this
// existed the only way to make one was the platform owner's screen - so the number promised
// something no customer could do. Two things matter: the plan limit is real, and the refusal says
// the number and the way out instead of failing quietly.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { withPlatform } from './support/tenant.js';
import { setActor, setTenant, withConnection } from '../src/db.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-conew-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = `http://127.0.0.1:${mod.server.address().port}`;

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

const signup = await fetch(base + '/signup', form({
  name: 'سارة', company: 'شركة النور', email: 'sara@noor.example', password: 'a-long-password', plan: 'starter',
}));
assert.equal(signup.status, 302);
const starterCookie = cookieOf(signup);

const proSignup = await fetch(base + '/signup', form({
  name: 'منى', company: 'شركة الدلتا', email: 'mona@delta.example', password: 'a-long-password', plan: 'pro',
}));
assert.equal(proSignup.status, 302);
const proCookie = cookieOf(proSignup);

// Memberships are the one tenant table whose read policy names the person as well as the company,
// because sign-in asks "which companies do I belong to" before a company is chosen. So the count
// is read under that person's own grant; a bare read returns nothing and the assertion would pass
// on an empty set.
const companyCount = async (email) => withConnection(db, async () => {
  const user = await db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  await setActor(db, user.id);
  const row = await db.prepare('SELECT count(*) AS n FROM memberships WHERE user_id = ?').get(user.id);
  return Number(row.n);
});

// A company's own rows, read inside that company: the tenant the request would be in.
const inCompany = (id, fn) => withConnection(db, async () => { await setTenant(db, id); return fn(); });

test('the entry is on the page for an owner, and not for a stranger', async () => {
  const page = await fetch(base + '/', { headers: { cookie: proCookie } });
  const html = await page.text();
  assert.match(html, /href="\/companies\/new"/, 'an owner sees the way to a second company');
  const anon = await fetch(base + '/companies/new', { redirect: 'manual' });
  assert.equal(anon.status, 302);
  assert.match(anon.headers.get('location'), /signin/);
});

test('a Starter owner is refused, in words that name the number and the way out', async () => {
  const before = await companyCount('sara@noor.example');
  // The page itself says it: the number the plan covers, and where to ask for more. No redirect,
  // because a person who followed the menu entry deserves the answer on the page they asked for.
  const res = await fetch(base + '/companies/new', { headers: { cookie: starterCookie }, redirect: 'manual' });
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /الباقة الحالية مابتغطيش شركة تانية/);
  assert.match(page, /بتغطي 1 شركة/);
  assert.doesNotMatch(page, /action="\/companies\/new"/, 'and there is no form to fill');
  const post = await fetch(base + '/companies/new', {
    ...form({ name_ar: 'شركة تانية', rin: '123456789' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: starterCookie },
  });
  assert.equal(post.status, 302, 'nothing is created, the person is sent back with the reason');
  const where = decodeURIComponent(post.headers.get('location'));
  assert.match(where, /\/companies\/new\?err=/);
  assert.match(where, /1/, 'the plan covers one company');
  assert.equal(await companyCount('sara@noor.example'), before, 'and no company was made');
});

test('a Pro owner gets a second company, on the same plan, with its own books', async () => {
  const before = await companyCount('mona@delta.example');
  const post = await fetch(base + '/companies/new', {
    ...form({ name_ar: 'شركة الدلتا الثانية', name_en: 'Delta Two', rin: '987654321', activity_code: '4669' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: proCookie },
  });
  assert.equal(post.status, 302);
  const where = post.headers.get('location');
  assert.match(where, /^\/switch\?company=\d+$/, 'it opens the new company through the one switch path');
  assert.equal(await companyCount('mona@delta.example'), before + 1);

  const id = Number(where.split('=')[1]);
  const company = await inCompany(id, () => db.prepare('SELECT name_ar, rin FROM companies WHERE id = ?').get(id));
  assert.equal(company.name_ar, 'شركة الدلتا الثانية');
  assert.equal(company.rin, '987654321');

  // The plan travels with the person, not with the company: the new books sit on Pro, so its own
  // limits are Pro's, and it does not start a second trial.
  const plan = await inCompany(id, () => db.prepare("SELECT value FROM company_settings WHERE company_id = ? AND key = 'plan'").get(id));
  assert.equal(plan.value, 'pro');
  const trial = await inCompany(id, () => db.prepare('SELECT count(*) AS n FROM trials WHERE company_id = ?').get(id));
  assert.equal(Number(trial.n), 0, 'a second company is not a second trial');
  // Its own books, not the first company's: the chart was mounted for it.
  const accounts = await inCompany(id, () => db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id = ?').get(id));
  assert.ok(Number(accounts.n) > 0, 'the new company has its own chart of accounts');
  const membership = await inCompany(id, () => db.prepare("SELECT role FROM memberships WHERE company_id = ? AND user_id = (SELECT id FROM users WHERE email = 'mona@delta.example')").get(id));
  assert.equal(membership.role, 'owner');
});

test('the Pro owner is refused at the tenth company, not before', async () => {
  const made = [];
  for (let i = 0; i < 9; i += 1) {
    const res = await fetch(base + '/companies/new', {
      ...form({ name_ar: `شركة ${i}`, rin: String(100000000 + i) }),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: proCookie },
    });
    made.push(res.headers.get('location'));
  }
  assert.equal(await companyCount('mona@delta.example'), 10, 'nine more made the ten the card sells');
  const over = await fetch(base + '/companies/new', {
    ...form({ name_ar: 'الحادية عشر', rin: '111111111' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: proCookie },
  });
  const where = decodeURIComponent(over.headers.get('location'));
  assert.match(where, /\/companies\/new\?err=/);
  assert.match(where, /10/, 'the refusal names the ten the plan covers');
  assert.equal(await companyCount('mona@delta.example'), 10, 'and the eleventh was not made');
});
