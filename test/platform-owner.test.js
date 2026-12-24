// Who may run a backup by hand. The whole-installation dump holds every company's books, so the screen
// belongs to the platform owner alone - that part was deliberate. What was not deliberate is that
// nothing ever set the flag: it defaults to 0, so on a real installation nobody could open /platform or
// press "make a backup now", and the answer was a 403 with no explanation anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

const dbFile = path.join(os.tmpdir(), `qayd-platform-owner-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
process.env.QAYD_BACKUP_KEY = 'correct horse battery staple';
process.env.QAYD_BACKUP_DIR = path.join(os.tmpdir(), `qayd-platform-backups-${Date.now()}`);
process.env.QAYD_PLATFORM_OWNER_EMAIL = 'runs-the-product@qayd.test';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const port = mod.server.address().port;

const Auth = await import('../src/auth.js');
const { setTenant } = await import('../src/db.js');
import { allCompanyIds } from './support/tenant.js';
const companyId = Number((await allCompanyIds(db))[0]);
await setTenant(db, companyId);

// Two people on the same installation: the one who runs it, and a company owner.
const operator = await Auth.createUser(db, { email: 'runs-the-product@qayd.test', password: 'operator-pass-2026', name: 'المشغّل' });
await Auth.addMember(db, { userId: operator.id, companyId, role: 'owner' });
const companyOwner = await Auth.createUser(db, { email: 'company-owner@qayd.test', password: 'company-pass-2026', name: 'صاحب الشركة' });
await Auth.addMember(db, { userId: companyOwner.id, companyId, role: 'owner' });

const signIn = async (email, password) => {
  const res = await fetch(`http://127.0.0.1:${port}/signin`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password }), redirect: 'manual',
  });
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')];
  return raw.filter(Boolean).map((c) => String(c).split(';')[0]).join('; ');
};

const post = (cookie, p) => fetch(`http://127.0.0.1:${port}${p}`, {
  method: 'POST', headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '', redirect: 'manual',
});

test('nobody holds the flag until the named account signs in', async () => {
  // The boot read the environment before these two accounts existed, so it found nothing and said so.
  // It must not guess: a flag nobody named would be a different installation than the one described.
  const rows = await db.prepare('SELECT email, is_platform_owner FROM users ORDER BY id').all();
  assert.equal(rows.filter((r) => Number(r.is_platform_owner) === 1).length, 0, 'the boot flagged an account without the environment naming it');
});

test('the platform owner can run a backup by hand; a company owner still cannot', { timeout: 60000 }, async () => {
  const opCookie = await signIn('runs-the-product@qayd.test', 'operator-pass-2026');
  const flagged = await db.prepare('SELECT is_platform_owner FROM users WHERE email = ?').get('runs-the-product@qayd.test');
  assert.equal(Number(flagged.is_platform_owner), 1, 'signing in did not pick up QAYD_PLATFORM_OWNER_EMAIL');
  const other = await db.prepare('SELECT is_platform_owner FROM users WHERE email = ?').get('company-owner@qayd.test');
  assert.equal(Number(other.is_platform_owner), 0, 'the named address flagged somebody else');
  const again = await Auth.syncPlatformOwner(db);
  assert.equal(again.state, 'already', 'a second pass over the same address should change nothing');

  const ownerCookie = await signIn('company-owner@qayd.test', 'company-pass-2026');
  const byOperator = await post(opCookie, '/settings/backup/run');
  assert.notEqual(byOperator.status, 403, 'the platform owner was refused the backup button');
  const byCompanyOwner = await post(ownerCookie, '/settings/backup/run');
  assert.equal(byCompanyOwner.status, 403, 'a company owner was allowed to dump every company\'s books');
});

test('an address that matches no account is reported, not silently ignored', async () => {
  const before = Number((await db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_platform_owner = 1').get()).n);
  const res = await Auth.syncPlatformOwner(db, 'nobody@qayd.test');
  assert.equal(res.state, 'no_such_user');
  const after = Number((await db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_platform_owner = 1').get()).n);
  assert.equal(after, before, 'a name that matches no account changed who is the operator');
});
