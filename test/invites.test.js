// Invitations: a person with no account gets a link, sets a password, and lands inside the
// company with the role and switches the owner already chose. No "go and sign up first".
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-invite-${Date.now()}.db`);
process.env.QAYD_SEED = '1';

const { setTenant } = await import('../src/db.js');
process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
const port = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const Invites = await import('../src/invites.js');
const Auth = await import('../src/auth.js');
const Perm = await import('../src/permissions.js');
import { allCompanyIds } from './support/tenant.js';

const companyId = Number((await allCompanyIds(db))[0]);
// On Postgres the tenant is part of the connection's state, so a test that reads the tables
// directly has to say whose rows it means, exactly as a request does before it reads anything.
await setTenant(db, Number(companyId));
const url = (p) => `http://127.0.0.1:${port}${p}`;

test('an invitation for an unknown email lands that person in the company with the role set', async () => {
  const made = await Invites.createInvite(db, companyId, { email: 'newhire@qayd.test', role: 'cashier' }, 0);
  assert.match(made.path, /^\/invite\//);
  assert.equal(await Auth.findUserByEmail(db, 'newhire@qayd.test'), undefined, 'no account yet');

  const out = await Invites.acceptInvite(db, made.token, { password: 'invite-pass-2026', name: 'موظف جديد' });
  assert.ok(out.user.id > 0, 'the account was created');
  assert.equal(out.role, 'cashier');
  assert.ok(Perm.can(out.perms, 'pos', 'create'), 'the cashier set is applied');
  assert.ok(!Perm.can(out.perms, 'settings', 'view'), 'and it stops where a cashier stops');

  const member = await db.prepare('SELECT role, perms FROM memberships WHERE user_id = ? AND company_id = ?')
    .get(out.user.id, companyId);
  assert.equal(member.role, 'cashier');
  assert.ok(member.perms, 'the switches are stored on the membership');
});

test('a link works once, and not after it is used', async () => {
  const made = await Invites.createInvite(db, companyId, { email: 'second@qayd.test', role: 'viewer' }, 0);
  await Invites.acceptInvite(db, made.token, { password: 'invite-pass-2026', name: 'ثانٍ' });
  await assert.rejects(
    () => Invites.acceptInvite(db, made.token, { password: 'invite-pass-2026', name: 'ثانٍ' }),
    /invite_used/,
  );
});

test('a made-up token is refused, and an expired one is refused', async () => {
  await assert.rejects(() => Invites.acceptInvite(db, 'not-a-real-token', { password: 'invite-pass-2026' }), /invite_not_found/);
  const made = await Invites.createInvite(db, companyId, { email: 'late@qayd.test', role: 'viewer' }, 0);
  await db.prepare('UPDATE invitations SET expires_at = ? WHERE email = ?').run('2020-01-01T00:00:00.000Z', 'late@qayd.test');
  await assert.rejects(() => Invites.acceptInvite(db, made.token, { password: 'invite-pass-2026' }), /invite_expired/);
});

test('the link opens a page with the company and the role, without a session', async () => {
  const made = await Invites.createInvite(db, companyId, { email: 'page@qayd.test', role: 'storekeeper' }, 0);
  const res = await fetch(url(made.path), { redirect: 'manual' });
  assert.equal(res.status, 200, 'the page opens for someone who is not signed in');
  const html = await res.text();
  assert.match(html, /الانضمام إلى/, 'the page says what they are joining');
  assert.match(html, /page@qayd\.test/, 'and shows the invited email');
  assert.match(html, /أمين مخزن/, 'and the role the owner chose');

  const bad = await fetch(url('/invite/nonsense'), { redirect: 'manual' });
  assert.equal(bad.status, 404, 'a made-up link is refused');
});

test('a weak password is refused at the link, and nothing is created', async () => {
  const made = await Invites.createInvite(db, companyId, { email: 'weak@qayd.test', role: 'viewer' }, 0);
  const res = await fetch(url(made.path), {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password: '123', name: 'ضعيف' }), redirect: 'manual',
  });
  assert.equal(res.status, 400, 'refused');
  assert.equal(await Auth.findUserByEmail(db, 'weak@qayd.test'), undefined, 'no account was made');
});
