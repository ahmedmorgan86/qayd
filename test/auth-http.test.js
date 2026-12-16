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
  name: 'أحمد', company: 'شركة النيل', email: 'owner@nile.example', password: 'a-long-password',
}));
assert.equal(signup.status, 302, 'sign up redirects into the app');
const ownerCookie = cookieOf(signup);
assert.match(ownerCookie, /^qayd_session=/);

const ownerHome = await fetch(base + '/', { headers: { cookie: ownerCookie } });
assert.equal(ownerHome.status, 200);
const ownerHtml = await ownerHome.text();
assert.match(ownerHtml, /شركة النيل/);

test('once an account exists, the app asks for a session', async () => {
  const anon = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.get('location'), '/signin');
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
  const companies = await db.prepare('SELECT id, name_ar FROM companies ORDER BY id').all();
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
  const after = await fetch(base + '/', { headers: { cookie: ownerCookie }, redirect: 'manual' });
  assert.equal(after.status, 302);
  assert.equal(after.headers.get('location'), '/signin');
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
  const company = await db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  const res = await db.prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run('viewer@nile.example', 'Viewer', hashPassword('viewer-long-password'), new Date().toISOString());
  const viewerId = Number(res.lastInsertRowid);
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
  const existing = await db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  const before = Number((await db.prepare('SELECT count(*) AS n FROM companies').get()).n);
  const res = await fetch(base + '/signup', form({
    name: 'طرف ثالث', company: 'شركة ثالثة', company_id: String(existing.id), companyId: String(existing.id),
    email: 'third@example.com', password: 'third-long-password',
  }));
  assert.equal(res.status, 302, 'sign-up succeeds');
  const after = Number((await db.prepare('SELECT count(*) AS n FROM companies').get()).n);
  assert.equal(after, before + 1, 'exactly one company was created, none was joined');
  const user = await db.prepare('SELECT id FROM users WHERE email = ?').get('third@example.com');
  const mems = await db.prepare('SELECT company_id, role FROM memberships WHERE user_id = ?').all(user.id);
  assert.equal(mems.length, 1, 'one membership only');
  assert.notEqual(Number(mems[0].company_id), Number(existing.id), 'and it is not the existing company');
  assert.equal(mems[0].role, 'owner');
});

test('the lock is stored, so emptying the users table does not open the app', async () => {
  const flag = await db.prepare("SELECT value FROM app_state WHERE name = 'auth_required'").get();
  assert.equal(flag && flag.value, '1', 'the first sign-up set the lock');
  await db.prepare('DELETE FROM memberships').run();
  await db.prepare('DELETE FROM sessions').run();
  await db.prepare('DELETE FROM users').run();
  const users = await db.prepare('SELECT count(*) AS n FROM users').get();
  assert.equal(Number(users.n), 0, 'no accounts left');
  const anon = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.get('location'), '/signin', 'and it is still locked');
});

test.after(async () => {
  await new Promise((r) => mod.server.close(r));
  await db.close();
  for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) { try { fs.unlinkSync(f); } catch { /* gone */ } }
});
