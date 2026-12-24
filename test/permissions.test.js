// Permissions: the switches themselves, the plain summary the owner reads, and proof that a
// person without a permission is refused when they call the API directly, not only when the
// button is hidden.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-perm-${Date.now()}.db`);
process.env.QAYD_SEED = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
const base = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const Perm = await import('../src/permissions.js');
const Auth = await import('../src/auth.js');
import { allCompanyIds } from './support/tenant.js';

const companyId = Number((await allCompanyIds(db))[0]);

async function makeUser(email, role, perms) {
  const user = await Auth.createUser(db, { email, password: 'perm-test-pass-1', name: email });
  await Auth.addMember(db, { userId: user.id, companyId, role });
  if (perms) await Perm.setPerms(db, { userId: user.id, companyId, role, perms });
  return user;
}

async function signIn(email, password = 'perm-test-pass-1') {
  const res = await fetch(`${mod.baseUrl || `http://127.0.0.1:${base}`}/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password }),
    redirect: 'manual',
  });
  const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')])
    .filter(Boolean).map((c) => c.split(';')[0]).join('; ');
  return cookie;
}

const url = (p) => `http://127.0.0.1:${base}${p}`;

test('the five roles the owner can pick each start from a sensible set', () => {
  assert.deepEqual(Perm.ROLES, ['owner', 'manager', 'accountant', 'cashier', 'storekeeper', 'viewer']);
  const owner = Perm.defaultPerms('owner');
  assert.ok(Perm.AREA_CODES.every((a) => Perm.can(owner, a, 'delete')), 'the owner has everything');
  const cashier = Perm.defaultPerms('cashier');
  assert.ok(Perm.can(cashier, 'pos', 'create'), 'a cashier can sell');
  assert.ok(!Perm.can(cashier, 'settings', 'view'), 'and cannot touch settings');
  assert.ok(!Perm.can(cashier, 'stock', 'delete'), 'and cannot delete stock');
  const keeper = Perm.defaultPerms('storekeeper');
  assert.ok(Perm.can(keeper, 'stock', 'edit'), 'a storekeeper keeps stock');
  assert.ok(!Perm.can(keeper, 'invoices', 'create'), 'and does not invoice');
  const viewer = Perm.defaultPerms('viewer');
  assert.ok(Perm.can(viewer, 'reports', 'view'), 'a viewer reads reports');
  assert.ok(!Perm.can(viewer, 'reports', 'create'), 'and writes nothing');
});

test('one switch can be turned on or off for one person without touching the rest', () => {
  const role = 'cashier';
  const tweaked = Perm.resolvePerms(role, JSON.stringify({ invoices: { delete: true }, pos: { create: false } }));
  assert.ok(Perm.can(tweaked, 'invoices', 'delete'), 'the one switch the owner turned on');
  assert.ok(!Perm.can(tweaked, 'pos', 'create'), 'the one switch the owner turned off');
  assert.ok(Perm.can(tweaked, 'invoices', 'view'), 'the rest of the role is untouched');
});

test('the owner is never reduced, whatever is stored', () => {
  const owner = Perm.resolvePerms('owner', JSON.stringify({ settings: { view: false, delete: false }, pos: { create: false } }));
  assert.ok(Perm.can(owner, 'settings', 'delete'), 'an owner keeps settings');
  assert.ok(Perm.can(owner, 'pos', 'create'), 'and keeps selling');
});

test('a route maps to its area and its action', () => {
  assert.equal(Perm.areaFor('/invoices/12/pay'), 'invoices');
  assert.equal(Perm.areaFor('/pos'), 'pos');
  assert.equal(Perm.areaFor('/items'), 'stock');
  assert.equal(Perm.areaFor('/reports/vat'), 'reports');
  assert.equal(Perm.areaFor('/people'), 'people');
  assert.equal(Perm.areaFor('/nothing-here'), null);
  assert.equal(Perm.actionFor('GET', '/invoices'), 'view');
  assert.equal(Perm.actionFor('POST', '/invoices'), 'create');
  assert.equal(Perm.actionFor('POST', '/invoices/9/delete'), 'delete');
});

test('the summary line says what the person can actually do', () => {
  const line = Perm.summarise(Perm.defaultPerms('cashier'), 'cashier', 'ar');
  assert.match(line, /نقطة البيع/);
  assert.ok(!/الإعدادات/.test(line), 'an area a cashier has nothing in is left out');
  const full = Perm.summarise(Perm.defaultPerms('owner'), 'owner', 'en');
  assert.match(full, /People and permissions: full/);
});

test('a cashier is refused a settings write and an accounts write when calling the API directly', async () => {
  await makeUser('cashier@qayd.test', 'cashier');
  const cookie = await signIn('cashier@qayd.test');
  assert.ok(cookie, 'signed in');

  const settings = await fetch(url('/settings/company'), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name_ar: 'اختراق' }), redirect: 'manual',
  });
  assert.equal(settings.status, 403, 'settings write refused');
  const refusal = await settings.text();
  assert.match(refusal, /لا تملك صلاحية لهذا/, 'the refusal is the app\'s own page');
  assert.match(refusal, /الإعدادات/, 'and it names the area in Arabic');
  assert.ok(!/settings · |settings ·/.test(refusal), 'no internal area codes on the page');

  const entry = await fetch(url('/entries'), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ memo: 'x' }), redirect: 'manual',
  });
  assert.equal(entry.status, 403, 'journal write refused');

  const people = await fetch(url('/people/add'), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: 'someone@qayd.test', role: 'owner' }), redirect: 'manual',
  });
  assert.equal(people.status, 403, 'a cashier cannot add an owner');
});

test('a viewer can read the reports and is refused every write', async () => {
  await makeUser('viewer@qayd.test', 'viewer');
  const cookie = await signIn('viewer@qayd.test');
  const read = await fetch(url('/reports/trial-balance'), { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(read.status, 200, 'reports open');
  for (const [p, body] of [['/items', { code: 'X', name_ar: 'x' }], ['/inventory/move', { item_id: '1' }], ['/partners', { name_ar: 'x' }]]) {
    const res = await fetch(url(p), {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body), redirect: 'manual',
    });
    assert.equal(res.status, 403, `POST ${p} refused`);
  }
});

test('a storekeeper may move stock and may not invoice', async () => {
  await makeUser('keeper@qayd.test', 'storekeeper');
  const cookie = await signIn('keeper@qayd.test');
  const invoice = await fetch(url('/invoices'), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ partner_id: '1' }), redirect: 'manual',
  });
  assert.equal(invoice.status, 403, 'invoicing refused');
  const items = await fetch(url('/items'), { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(items.status, 200, 'the stock screen opens');
});

test('the owner keeps everything and the last owner cannot be demoted', async () => {
  const owner = await makeUser('owner-perm@qayd.test', 'owner');
  const cookie = await signIn('owner-perm@qayd.test');
  const settings = await fetch(url('/people'), { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(settings.status, 200, 'the owner opens the people screen');

  // The seeded owner plus this one: demoting this one is allowed, demoting the last is not.
  await db.prepare("UPDATE memberships SET role = 'owner' WHERE company_id = ?").run(companyId);
  const owners = await db.prepare("SELECT count(*) AS n FROM memberships WHERE company_id = ? AND role = 'owner'").get(companyId);
  assert.ok(Number(owners.n) >= 2);
  const last = await db.prepare("SELECT user_id FROM memberships WHERE company_id = ? AND role = 'owner' LIMIT 1").get(companyId);
  await db.prepare("UPDATE memberships SET role = 'viewer' WHERE company_id = ? AND user_id <> ?").run(companyId, last.user_id);
  await assert.rejects(() => Auth.removeMember(db, { userId: last.user_id, companyId }), /last_owner/);
  assert.equal(owner.id > 0, true);
});

test('turning a switch on for one person lets them through the same route', async () => {
  const user = await makeUser('keeper2@qayd.test', 'storekeeper');
  const cookie = await signIn('keeper2@qayd.test');
  const before = await fetch(url('/partners'), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name_ar: 'عميل' }), redirect: 'manual',
  });
  assert.equal(before.status, 403, 'refused before the switch');
  await Perm.setPerms(db, { userId: user.id, companyId, role: 'storekeeper', perms: { partners: { view: true, create: true } } });
  const after = await fetch(url('/partners'), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name_ar: 'عميل' }), redirect: 'manual',
  });
  assert.notEqual(after.status, 403, 'allowed after the owner turns it on');
});

// The owner's decision, 2026-12-18: an accountant keeps the books and does not manage people.
// Settings stays readable, because the chart and the tax setup have to be visible to whoever
// posts entries, and it stays unwritable, because changing them is not their job either.
test('an accountant cannot open people, and can read settings without saving', () => {
  const perms = Perm.defaultPerms('accountant');
  assert.equal(Perm.check(perms, '/people', 'GET').allowed, false, 'people must be closed');
  assert.equal(Perm.check(perms, '/people/invite', 'POST').allowed, false, 'and its invite form');
  assert.equal(Perm.check(perms, '/people/perm', 'POST').allowed, false, 'and its switches');
  assert.equal(Perm.check(perms, '/settings', 'GET').allowed, true, 'settings is readable');
  assert.equal(Perm.check(perms, '/settings', 'POST').allowed, false, 'and cannot be saved');
  assert.equal(Perm.check(perms, '/entries/new', 'POST').allowed, true, 'the books are the job');
});

test('a cashier and a storekeeper are unchanged by that decision', () => {
  for (const role of ['cashier', 'storekeeper']) {
    const perms = Perm.defaultPerms(role);
    assert.equal(Perm.check(perms, '/people', 'GET').allowed, false, `${role}: people stays closed`);
    assert.equal(Perm.check(perms, '/settings', 'GET').allowed, false, `${role}: settings stays closed`);
    assert.equal(Perm.check(perms, '/entries/new', 'POST').allowed, false, `${role}: no journal entries`);
  }
  assert.equal(Perm.check(Perm.defaultPerms('cashier'), '/pos', 'GET').allowed, true, 'a cashier still sells');
});
