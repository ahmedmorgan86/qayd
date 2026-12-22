// Ending the other sessions is a security act. The flash message tells the person what happened and
// is gone by the next page; the audit row is what anyone reads months later when the question is
// "who signed this account out, and when". On the deployed build the sessions were revoked
// correctly and the audit log held no row for it at all.
//
// The test asks a protected page, not the landing page: a revoked session still gets 200 from the
// front page, so a test that stops there passes whether or not the session was really ended.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-revoke-audit-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
const { withConnection, setTenant } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});
const get = (p, cookie) => fetch(base + p, { headers: cookie ? { cookie } : {}, redirect: 'manual' });

test('revoking the other sessions writes who did it, how many, and when', async () => {
  const email = 'revoke@nile.example';
  const password = 'revoke-password-1';
  const signup = await post('/signup', { name: 'هالة', company: 'شركة الإنهاء', email, password });
  assert.equal(signup.status, 302);
  const first = cookieOf(signup);
  const second = cookieOf(await post('/signin', { email, password }));
  const third = cookieOf(await post('/signin', { email, password }));
  assert.ok(first && second && third, 'three sessions were not opened');

  // Every read on Postgres goes through a connection with the tenant set: a bare db.prepare() in a
  // test is refused there and green on SQLite, which is how this file passed locally and failed the
  // Postgres job.
  const user = await withConnection(db, () => db.prepare('SELECT id FROM users WHERE email = ?').get(email));
  // The company the sign-up just made, read the way the other tests read it: memberships are
  // behind the tenant policy, so asking them before a tenant is set answers nothing.
  const company = await withConnection(db, () => db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get());
  const before = Number((await withConnection(db, async () => {
    await setTenant(db, Number(company.id));
    return await db.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'revoke_others'").get();
  })).n);

  // The press happens on the session that stays.
  const res = await post('/account/sessions/revoke-others', {}, second);
  assert.equal(res.status, 302, `the press answered ${res.status}`);

  const after = await withConnection(db, async () => {
    await setTenant(db, Number(company.id));
    return await db.prepare("SELECT * FROM audit_log WHERE action = 'revoke_others' ORDER BY id DESC LIMIT 1").get();
  });
  assert.ok(after, 'no audit row was written for ending the sessions');
  assert.equal(Number(after.company_id), Number(company.id), 'the row is on the company the person belongs to');
  assert.equal(String(after.entity), 'session');
  assert.equal(String(after.entity_id), String(user.id), 'the row names whose sessions ended');
  assert.equal(String(after.actor), String(user.id), 'and who ended them');
  assert.ok(after.at, 'with the time');
  assert.equal(JSON.parse(after.details).revoked, 2, 'and how many: the two other devices, not the one that pressed');
  const rows = Number((await withConnection(db, async () => {
    await setTenant(db, Number(company.id));
    return await db.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'revoke_others'").get();
  })).n);
  assert.equal(rows, before + 1, 'exactly one row');

  // The session that pressed still reads a protected page; the two it ended do not.
  assert.equal((await get('/invoices', second)).status, 200, 'the session that pressed was signed out too');
  const ended = await get('/invoices', first);
  assert.equal(ended.status, 302, `a revoked session still reads the books: ${ended.status}`);
});
