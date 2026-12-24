// The auth slice, driven over HTTP the way a person would: sign up, sign in, ask for
// another company's books, sign out, come back with a revoked cookie.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-auth-http-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED; // no demo companies: the sign-up creates the first one

import { allCompanies, allCompanyIds, withPlatform } from './support/tenant.js';
const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;

const cookieOf = (res) => {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
};
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

// --- a first person signs up, which creates their company
const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة النيل', email: 'owner@nile.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302, 'sign up redirects into the app');
const ownerCookie = cookieOf(signup);
assert.match(ownerCookie, /^qayd_session=/);

const ownerHome = await fetch(base + '/', { headers: { cookie: ownerCookie } });
assert.equal(ownerHome.status, 200);
const ownerHtml = await ownerHome.text();
assert.match(ownerHtml, /شركة النيل/);

test('once an account exists, the app asks for a session', async () => {
  // '/' is the public front door now: it answers a stranger with the landing page. Every screen
  // behind it still asks for a session, which is what this checks.
  const anon = await fetch(base + '/items', { redirect: 'manual' });
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.get('location'), '/signin?next=%2Fitems');
  const page = await fetch(base + '/signin');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /name="password"/);
});

test('the password is not stored anywhere in the clear', async () => {
  const row = await db.prepare('SELECT password_hash FROM users WHERE email = ?').get('owner@nile.example');
  assert.ok(row);
  assert.match(row.password_hash, /^scrypt\$/);
  assert.ok(!row.password_hash.includes('a-long-password'));
});

test('a second company is created by a second person, and the first cannot reach it', async () => {
  const second = await fetch(base + '/signup', form({
    name: 'سارة', company: 'شركة دلتا', email: 'owner@delta.example', password: 'another-long-one',
  }));
  assert.equal(second.status, 302);
  const secondCookie = cookieOf(second);

  const deltaHome = await fetch(base + '/', { headers: { cookie: secondCookie } });
  assert.match(await deltaHome.text(), /شركة دلتا/);

  // The SQLite demo also seeds its two demo companies, so count by name, not by total.
  const companies = await allCompanies(db, 'id, name_ar');
  assert.ok(companies.some((c) => c.name_ar === 'شركة النيل'));
  assert.ok(companies.some((c) => c.name_ar === 'شركة دلتا'));
  const deltaId = Number(companies.find((c) => c.name_ar === 'شركة دلتا').id);
  const nileId = Number(companies.find((c) => c.name_ar === 'شركة النيل').id);

  // The browser asks for the other company by id. The membership decides.
  const peek = await fetch(base + `/?company=${deltaId}`, { headers: { cookie: ownerCookie } });
  const peekHtml = await peek.text();
  assert.equal(peek.status, 200);
  assert.match(peekHtml, /شركة النيل/, 'still their own company');
  assert.ok(!peekHtml.includes('شركة دلتا'), 'the other company is not even named');

  // The same attempt on a write: post an invoice naming the other company.
  const write = await fetch(base + '/invoices', {
    ...form({ company: String(deltaId), doc_date: '2026-12-16', description: 'x', qty: '1', price: '100' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: ownerCookie },
  });
  assert.ok([302, 400, 422].includes(write.status), `write did not act on the other company (${write.status})`);
  const deltaRows = await db.prepare('SELECT count(*) AS n FROM documents WHERE company_id = ?').get(deltaId);
  assert.equal(Number(deltaRows.n), 0, 'nothing was written into the other company');
  assert.ok(nileId > 0);
});

test('a signed-in person can sign out, and the old cookie stops working', async () => {
  const out = await fetch(base + '/signout', { ...form({}), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: ownerCookie } });
  assert.equal(out.status, 302);
  const after = await fetch(base + '/items', { headers: { cookie: ownerCookie }, redirect: 'manual' });
  assert.equal(after.status, 302);
  assert.equal(after.headers.get('location'), '/signin?next=%2Fitems');
});

test('signing in again works, and a wrong password does not', async () => {
  const bad = await fetch(base + '/signin', form({ email: 'owner@nile.example', password: 'not-the-password' }));
  assert.equal(bad.status, 401);
  const good = await fetch(base + '/signin', form({ email: 'OWNER@nile.example', password: 'a-long-password' }));
  assert.equal(good.status, 302);
  const home = await fetch(base + '/', { headers: { cookie: cookieOf(good) } });
  assert.equal(home.status, 200);
});

test('a viewer may read but may not write', async () => {
  const { hashPassword } = await import('../src/auth.js');
  const company = await withPlatform(db, () => db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get());
  const res = await db.prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run('viewer@nile.example', 'Viewer', hashPassword('viewer-long-password'), new Date().toISOString());
  const viewerId = Number(res.lastInsertRowid);
  // memberships is tenant scoped: without the company on the connection the insert is refused.
  const { setTenant: setTenantHere } = await import('../src/db.js');
  await setTenantHere(db, Number(company.id));
  await db.prepare("INSERT INTO memberships (user_id, company_id, role, created_at) VALUES (?, ?, 'viewer', ?)")
    .run(viewerId, company.id, new Date().toISOString());

  const signin = await fetch(base + '/signin', form({ email: 'viewer@nile.example', password: 'viewer-long-password' }));
  assert.equal(signin.status, 302);
  const cookie = cookieOf(signin);

  const read = await fetch(base + '/reports/vat', { headers: { cookie } });
  assert.equal(read.status, 200, 'a viewer can read the reports');

  const write = await fetch(base + '/invoices', {
    ...form({ doc_date: '2026-12-16', description: 'x', qty: '1', price: '100' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
  });
  assert.equal(write.status, 403, 'a viewer cannot post an invoice');

  const admin = await fetch(base + '/settings/company', {
    ...form({ name_ar: 'x', name_en: 'x', rin: '1' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
  });
  assert.equal(admin.status, 403, 'and cannot change the company');
});

test('a sign-up can only create its own company, never attach to an existing one', async () => {
  const existing = await withPlatform(db, () => db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get());
  const before = Number((await withPlatform(db, () => db.prepare('SELECT count(*) AS n FROM companies').get())).n);
  const res = await fetch(base + '/signup', form({
    name: 'طرف ثالث', company: 'شركة ثالثة', company_id: String(existing.id), companyId: String(existing.id),
    email: 'third@example.com', password: 'third-long-password',
  }));
  assert.equal(res.status, 302, 'sign-up succeeds');
  const after = Number((await withPlatform(db, () => db.prepare('SELECT count(*) AS n FROM companies').get())).n);
  assert.equal(after, before + 1, 'exactly one company was created, none was joined');
  const user = await db.prepare('SELECT id FROM users WHERE email = ?').get('third@example.com');
  // The membership the sign-up just made is only visible under its own company.
  const { setTenant: setTenantThird } = await import('../src/db.js');
  await setTenantThird(db, Number((await allCompanyIds(db)).slice(-1)[0]));
  const mems = await db.prepare('SELECT company_id, role FROM memberships WHERE user_id = ?').all(user.id);
  assert.equal(mems.length, 1, 'one membership only');
  assert.notEqual(Number(mems[0].company_id), Number(existing.id), 'and it is not the existing company');
  assert.equal(mems[0].role, 'owner');
});

test('the people page: an owner adds an accountant, who cannot open the people page at all', async () => {
  const { hashPassword } = await import('../src/auth.js');
  const owner = await fetch(base + '/signin', form({ email: 'owner@nile.example', password: 'a-long-password' }));
  assert.equal(owner.status, 302);
  const ownerCookie2 = cookieOf(owner);

  const people = await fetch(base + '/people', { headers: { cookie: ownerCookie2 } });
  assert.equal(people.status, 200);
  const peopleHtml = await people.text();
  assert.match(peopleHtml, /owner@nile\.example/);

  // The person must already have an account.
  const made = await db.prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run('acc2@nile.example', 'محاسب', hashPassword('accountant-long-pw'), new Date().toISOString());
  assert.ok(made.lastInsertRowid);

  const added = await fetch(base + '/people/add', {
    ...form({ email: 'acc2@nile.example', role: 'accountant' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: ownerCookie2 },
  });
  assert.equal(added.status, 302);

  const signin = await fetch(base + '/signin', form({ email: 'acc2@nile.example', password: 'accountant-long-pw' }));
  assert.equal(signin.status, 302);
  const accCookie = cookieOf(signin);

  const report = await fetch(base + '/reports/vat', { headers: { cookie: accCookie } });
  assert.equal(report.status, 200, 'an accountant reads the books');

  // The owner's decision, 2026-12-18: managing who is in the company is not an accountant's
  // work, so the page is closed to them rather than shown read-only. Settings stays readable and
  // unwritable: the chart and the tax setup have to be visible to whoever posts the entries.
  const manage = await fetch(base + '/people', { headers: { cookie: accCookie } });
  assert.equal(manage.status, 403, 'an accountant cannot open the people page');
  const settingsRead = await fetch(base + '/settings', { headers: { cookie: accCookie } });
  assert.equal(settingsRead.status, 200, 'an accountant can read the settings');
  const settingsSave = await fetch(base + '/settings', {
    ...form({ company_name: 'x' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: accCookie },
  });
  assert.equal(settingsSave.status, 403, 'and cannot save them');

  // The audit trail is the same right as managing people: the owner reads it, an accountant does
  // not. It is also downloadable, because a trail nobody can take out is a trail nobody checks.
  const auditOwner = await fetch(base + '/audit', { headers: { cookie: ownerCookie2 } });
  assert.equal(auditOwner.status, 200, 'the owner reads the audit trail');
  const auditHtml = await auditOwner.text();
  assert.match(auditHtml, /سجل المراجعة/, 'the page names itself');
  const auditCsv = await fetch(base + '/audit.csv', { headers: { cookie: ownerCookie2 } });
  assert.equal(auditCsv.status, 200);
  assert.match(auditCsv.headers.get('content-type') || '', /text\/csv/);
  const csv = await auditCsv.text();
  assert.match(csv, /at,actor,entity,entity_id,action,details/, 'the file says what its columns are');
  assert.ok(csv.trim().split('\n').length >= 1, 'and is a file with rows or at least its header');
  const auditAcc = await fetch(base + '/audit', { headers: { cookie: accCookie } });
  assert.equal(auditAcc.status, 403, 'an accountant does not read the audit trail');

  const addSelf = await fetch(base + '/people/add', {
    ...form({ email: 'acc2@nile.example', role: 'owner' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: accCookie },
  });
  assert.equal(addSelf.status, 403, 'and cannot promote anybody');

  // The owner takes the membership away; the accountant's session survives but sees nothing.
  const row = await db.prepare('SELECT id FROM users WHERE email = ?').get('acc2@nile.example');
  const removed = await fetch(base + '/people/remove', {
    ...form({ user_id: String(row.id) }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: ownerCookie2 },
  });
  assert.equal(removed.status, 302);
  const membership = await db.prepare('SELECT count(*) AS n FROM memberships WHERE user_id = ?').get(row.id);
  assert.equal(Number(membership.n), 0);
  // 21 Dec: a person whose last company is gone used to get a 500 ("no company seeded"). They now
  // get a page that says so and a cleared session. So the assertion is the intent, not the status
  // code: the removed member reads no books, and the next request lands on sign-in.
  const after = await fetch(base + '/reports/vat', { headers: { cookie: accCookie } });
  const afterBody = await after.text();
  assert.ok(!/شركة النيل|Nile Trading/.test(afterBody), 'the removed member still reads the company');
  assert.ok(!/ضريبة المبيعات|Sales VAT|VAT summary|الإقرار الضريبي/.test(afterBody), 'the removed member still reads the VAT return');
  const again = await fetch(base + '/reports/vat', { headers: { cookie: accCookie }, redirect: 'manual' });
  assert.equal(again.status, 302, 'the removed member is still signed in after the company went');
  assert.match(String(again.headers.get('location')), /signin/, 'and is sent to sign in');
});

test('the settings page says what is still missing before anything can be submitted', async () => {
  // Sign in fresh: earlier tests in this file revoke cookies on purpose.
  const signedIn = await fetch(base + '/signin', form({ email: 'owner@nile.example', password: 'a-long-password' }));
  assert.equal(signedIn.status, 302, 'signs in');
  const cookie = cookieOf(signedIn);
  const res = await fetch(base + '/settings', { headers: { cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /الإعدادات والتكامل/);
  // ETA credentials start empty on a new company, and the page must say so itself,
  // not wait for a submission to bounce back with a redirect. This caught an
  // un-awaited missingCredentials(), which made the whole block silently absent.
  assert.match(html, /غير مهيأ للإرسال/, 'the not-configured block is on the page');
  assert.match(html, /Client ID/);
  assert.match(html, /Client Secret/);
  assert.match(html, /عنوان وكيل التوقيع/);
  // and it goes away once the credentials are saved through the page's own form
  const saved = await fetch(base + '/settings/eta', { ...form({
    eta_env: 'preprod', eta_client_id: 'client-1', eta_client_secret: 'secret-1', eta_signer_url: 'http://localhost:7070',
  }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(saved.status, 302, 'the form saves');
  const after = await fetch(base + '/settings', { headers: { cookie } });
  assert.equal(after.status, 200);
  assert.doesNotMatch(await after.text(), /غير مهيأ للإرسال/, 'and the warning is gone');
});

test('no shared password stands in front of the sign-in page', async () => {
  // There used to be one deployment-wide password in front of everything. Real accounts
  // replaced it, so the only door is the sign-in page, and every page behind it needs a
  // session of its own.
  const home = await fetch(base + '/items', { redirect: 'manual' });
  assert.equal(home.status, 302);
  assert.equal(home.headers.get('location'), '/signin?next=%2Fitems');
  const signin = await fetch(base + '/signin');
  assert.equal(signin.status, 200, 'the sign-in page is reachable directly');
  const html = await signin.text();
  assert.doesNotMatch(html, /كلمة مرور مؤقتة/, 'no temporary password page is in front of it');
  assert.match(html, /name="email"/);
  assert.match(html, /name="password"/);
  for (const path of ['/accounts', '/entries', '/settings', '/invoices', '/reports/trial-balance']) {
    const r = await fetch(base + path, { redirect: 'manual' });
    assert.equal(r.status, 302, `${path} without a session`);
    assert.equal(r.headers.get('location'), '/signin?next=' + encodeURIComponent(path));
  }
  const post = await fetch(base + '/settings/eta', { ...form({ eta_client_id: 'x' }), cookie: '' });
  assert.equal(post.status, 401, 'a form post without a session is refused');
});

test('the lock is stored, so emptying the users table does not open the app', async () => {
  const flag = await db.prepare("SELECT value FROM app_state WHERE name = 'auth_required'").get();
  assert.equal(flag && flag.value, '1', 'the first sign-up set the lock');
  // A membership row is only deletable inside its own company now, so the wipe walks the rows
  // one at a time, each under the company it belongs to.
  const { setTenant } = await import('../src/db.js');
  // One company at a time: a tenant table only shows its own company's rows, and Postgres has no
  // rowid to key a delete on, so the company id is the key.
  const companyIds = await allCompanyIds(db);
  for (const c of companyIds) {
    await setTenant(db, c);
    await db.prepare('DELETE FROM memberships WHERE company_id = ?').run(c);
    await db.prepare('DELETE FROM notifications WHERE company_id = ?').run(c);
  }
  const left = await db.prepare('SELECT count(*) AS n FROM memberships').get();
  assert.equal(Number(left.n), 0, `memberships left: ${left.n}`);
  await db.prepare('DELETE FROM sessions').run();
  await db.prepare('DELETE FROM users').run();
  const users = await db.prepare('SELECT count(*) AS n FROM users').get();
  assert.equal(Number(users.n), 0, 'no accounts left');
  const anon = await fetch(base + '/items', { redirect: 'manual' });
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.get('location'), '/signin?next=%2Fitems', 'and it is still locked');
});

test.after(async () => {
  await new Promise((r) => mod.server.close(r));
  await db.close();
  for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) { try { fs.unlinkSync(f); } catch { /* gone */ } }
});
