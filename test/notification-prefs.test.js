// The switches on the bell. A person can stop a kind of notification without stopping the record:
// the audit trail is not theirs to switch off, and everyone else in the company keeps being told.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-notif-prefs-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
const N = await import('../src/notifications.js');

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة التنبيهات', email: 'owner@prefs.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = (await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id;
await setTenant(db, companyId);
const owner = (await db.prepare('SELECT id FROM users ORDER BY id DESC LIMIT 1').get()).id;
// A second member of the same company, so "told for one, not the other" can be seen.
const other = (await db.prepare(`INSERT INTO users (name, email, password_hash, created_at)
  VALUES ('سارة', 'other@prefs.example', 'x', '2026-12-01T00:00:00.000Z') RETURNING id`).get()).id;
await db.prepare('INSERT INTO memberships (company_id, user_id, role, perms, created_at) VALUES (?, ?, ?, NULL, ?)')
  .run(companyId, other, 'accountant', '2026-12-01T00:00:00.000Z');

const event = (kind) => ({
  kind, ref: `probe:${kind}:${Math.random()}`, titleAr: 'حدث', titleEn: 'Event',
  bodyAr: 'تفصيل', bodyEn: 'Detail', href: '/invoices', userIds: [owner, other], actorId: 0,
});

test('every kind starts on, with no row stored', async () => {
  const prefs = await N.prefsFor(db, companyId, owner);
  assert.deepEqual(prefs, { invoice: true, partner: true, member: true, tax_deadline: true });
});

test('switching a kind off stops the row for that person and leaves it for the others', async () => {
  await N.setPref(db, companyId, owner, 'invoice', false);
  const made = await N.notify(db, companyId, event('invoice'));
  assert.equal(made, 1, 'the row was written for the person who switched the kind off, or for nobody');
  const mine = await N.listFor(db, companyId, owner, 10);
  const theirs = await N.listFor(db, companyId, other, 10);
  assert.equal(mine.length, 0, 'a switched-off kind still reached the person');
  assert.equal(theirs.length, 1, 'the other member was not told');
});

test('another kind is not affected', async () => {
  await N.notify(db, companyId, event('partner'));
  assert.equal((await N.listFor(db, companyId, owner, 10)).length, 1);
});

test('switching it back on restores the row', async () => {
  await N.setPref(db, companyId, owner, 'invoice', true);
  await N.notify(db, companyId, event('invoice'));
  const mine = await N.listFor(db, companyId, owner, 10);
  assert.equal(mine.length, 2, 'the kind did not come back');
});

test('the screen offers the switches and says what they do', async () => {
  const html = await (await get('/notifications')).text();
  assert.match(html, /أنبّهك على إيه/);
  assert.ok(html.includes('action="/notifications/prefs"'), 'the switches do not post');
  assert.match(html, /فواتير/);
});

test('switching from the screen is stored and the bell respects it', async () => {
  const before = (await N.listFor(db, companyId, owner, 50)).length;
  const res = await post('/notifications/prefs', { kind: 'tax_deadline', enabled: '0' });
  assert.equal(res.status, 302);
  assert.ok(decodeURIComponent(String(res.headers.get('location'))).includes('ok='));
  assert.equal((await N.prefsFor(db, companyId, owner)).tax_deadline, false);
  await N.notify(db, companyId, event('tax_deadline'));
  assert.equal((await N.listFor(db, companyId, owner, 50)).length, before, 'a switched-off deadline still arrived');
});

test('one company\'s preferences never apply to another', async () => {
  const second = await fetch(base + '/signup', form({ name: 'كريم', company: 'شركة تانية', email: 'owner@prefs2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(second.status, 302);
  const otherCompany = (await db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة تانية'").get()).id;
  const otherOwner = (await db.prepare('SELECT id FROM users WHERE email = ?').get('owner@prefs2.example')).id;
  const prefs = await N.prefsFor(db, otherCompany, otherOwner);
  assert.equal(prefs.tax_deadline, true, 'the other company inherited a switched-off kind');
});
