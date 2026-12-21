// A password that cannot be changed and cannot be reset is a support wall: the lockout screen told
// people to ask the company owner, and there was nothing for the owner to press. This holds both
// halves shut: the person changes their own password, the owner sets one for a member, and in both
// cases the old password stops working and the other devices sign out.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-pw-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
const Auth = await import('../src/auth.js');
const { setTenant } = await import('../src/db.js');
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
const signIn = (email, password) => post('/signin', { email, password });

// The owner of the company, signed in on two devices.
const owner = await post('/signup', { name: 'أحمد', company: 'شركة النيل', email: 'owner@nile.example', password: 'first-password-1' });
assert.equal(owner.status, 302);
const deviceOne = cookieOf(owner);
const deviceTwo = cookieOf(await signIn('owner@nile.example', 'first-password-1'));
assert.ok(deviceOne && deviceTwo, 'two sessions were not opened');

test('the screen exists for a signed-in person', async () => {
  const res = await get('/account/password', deviceOne);
  assert.equal(res.status, 200, `the change-password screen answered ${res.status}`);
  const body = await res.text();
  assert.match(body, /name="current"/, 'the screen does not ask for the current password');
  assert.match(body, /name="password"/, 'the screen does not ask for a new password');
});

test('the current password is required, and a wrong one changes nothing', async () => {
  const res = await post('/account/password', { current: 'not-my-password', password: 'second-password-2', confirm: 'second-password-2' }, deviceOne);
  assert.equal(res.status, 302, 'a wrong current password was not refused');
  assert.match(String(res.headers.get('location')), /err=/, 'the refusal carries no message');
  const still = await signIn('owner@nile.example', 'first-password-1');
  assert.equal(still.status, 302, 'the old password stopped working after a refused change');
});

test('a short new password is refused with the rule\'s own sentence', async () => {
  const res = await post('/account/password', { current: 'first-password-1', password: 'short', confirm: 'short' }, deviceOne);
  assert.match(String(res.headers.get('location')), /err=/, 'a short password was accepted');
  const still = await signIn('owner@nile.example', 'first-password-1');
  assert.equal(still.status, 302, 'a short password replaced the old one anyway');
});

test('a real change: the old password stops working, the other device signs out, this one stays', async () => {
  const res = await post('/account/password', { current: 'first-password-1', password: 'second-password-2', confirm: 'second-password-2' }, deviceOne);
  assert.equal(res.status, 302, `the change answered ${res.status}`);
  assert.match(String(res.headers.get('location')), /ok=/, 'the change did not report success');
  const fresh = cookieOf(res);
  assert.ok(fresh, 'the device that changed the password was not given a fresh session');

  const old = await signIn('owner@nile.example', 'first-password-1');
  assert.equal(old.status, 401, 'the old password still signs in');
  const next = await signIn('owner@nile.example', 'second-password-2');
  assert.equal(next.status, 302, 'the new password does not sign in');

  const otherDevice = await get('/account/password', deviceTwo);
  assert.equal(otherDevice.status, 302, 'the other device stayed signed in after the change');
  assert.match(String(otherDevice.headers.get('location')), /signin/, 'the other device was not sent to sign in');
  const thisDevice = await get('/account/password', fresh);
  assert.equal(thisDevice.status, 200, 'the device that changed the password was signed out too');

  // audit_log carries the tenant policy on Postgres, so the row is read with the company set -
  // the same door every other read of that table goes through.
  await setTenant(db, Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id));
  const audit = await db.prepare("SELECT action FROM audit_log WHERE action = 'password_change'").all();
  assert.equal(audit.length, 1, 'the change left no audit row');
});

test('the owner sets a member\'s password, and the member signs in with it', async () => {
  const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
  const member = await Auth.createUser(db, { email: 'member@nile.example', password: 'member-password-1', name: 'سمير' });
  await Auth.addMember(db, { userId: member.id, companyId, role: 'accountant' });
  const memberSession = cookieOf(await signIn('member@nile.example', 'member-password-1'));
  assert.ok(memberSession, 'the member could not sign in to begin with');

  const res = await post('/people/password', { user_id: String(member.id), password: 'temporary-pass-9' }, cookieOf(await signIn('owner@nile.example', 'second-password-2')));
  assert.equal(res.status, 302, `the owner's reset answered ${res.status}`);
  assert.match(String(res.headers.get('location')), /ok=/, 'the reset did not report success');

  const byNew = await signIn('member@nile.example', 'temporary-pass-9');
  assert.equal(byNew.status, 302, 'the member cannot sign in with the password the owner set');
  const byOld = await signIn('member@nile.example', 'member-password-1');
  assert.equal(byOld.status, 401, 'the member\'s old password still works after a reset');
  const kicked = await get('/account/password', memberSession);
  assert.equal(kicked.status, 302, 'the member stayed signed in on the device they lost');

  await setTenant(db, companyId);
  const audit = await db.prepare("SELECT action FROM audit_log WHERE action = 'password_reset_by_owner'").all();
  assert.equal(audit.length, 1, 'the reset left no audit row');
});

test('a member who is not the owner cannot reset anyone', async () => {
  const target = await Auth.createUser(db, { email: 'other@nile.example', password: 'other-password-1', name: 'هالة' });
  const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
  await Auth.addMember(db, { userId: target.id, companyId, role: 'viewer' });
  const memberSession = cookieOf(await signIn('member@nile.example', 'temporary-pass-9'));
  const res = await post('/people/password', { user_id: String(target.id), password: 'hijack-password-1' }, memberSession);
  assert.ok(res.status === 403 || /err=/.test(String(res.headers.get('location'))), 'a non-owner reset was not refused: ' + res.status);
  const unchanged = await signIn('other@nile.example', 'other-password-1');
  assert.equal(unchanged.status, 302, 'the target\'s password was changed by a non-owner');
});

// Nothing in the suite posted a user_id that was not a number, which is how a comment claiming the
// value "never reaches the driver" survived review. On SQLite NaN binds as NULL and the query
// answers "no such member", so the suite was green; on Postgres the same NaN is 22P02 and a 500.
// The refusal has to be the stranger's sentence, before any query, on both engines - and the
// removal route binds the same id into a DELETE, so it is held to it too.
test('a user_id that is not an id is refused like a stranger, not answered with a 500', async () => {
  const ownerSession = cookieOf(await signIn('owner@nile.example', 'second-password-2'));
  assert.ok(ownerSession, 'the owner could not sign in');
  for (const value of ['abc', '', '12abc', '0', '-3', '1.5', '1e3', '99999999999999999999']) {
    const res = await post('/people/password', { user_id: value, password: 'whatever-pass-1' }, ownerSession);
    assert.equal(res.status, 302, `user_id "${value}" answered ${res.status}, not the refusal`);
    const location = String(res.headers.get('location'));
    assert.match(location, /err=/, `user_id "${value}" was not refused with a message`);
    assert.doesNotMatch(location, /ok=/, `user_id "${value}" was reported as a reset`);
  }
  for (const value of ['abc', '0', '12abc']) {
    const res = await post('/people/remove', { user_id: value }, ownerSession);
    assert.equal(res.status, 302, `removing with user_id "${value}" answered ${res.status}`);
    assert.match(String(res.headers.get('location')), /err=/, `removing with user_id "${value}" was not refused`);
  }
  // The durable half: the function every membership question goes through answers "no member" for
  // anything that is not a positive whole number, so the next caller cannot crash either.
  const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
  for (const value of [NaN, null, 0, -1, 1.5, 'abc', '5']) {
    assert.equal(await Auth.memberRole(db, value, companyId), null, `memberRole answered for ${String(value)}`);
  }
});
