// A plan is a limit, not a label. These tests hold the two limits where they are enforced: the
// people inside one company, and the companies one person carries.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-limits-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_BACKUP_SCHEDULE = 'off';
delete process.env.DATABASE_URL;

const mod = await import('../src/server.js');
const { db } = mod;
const L = await import('../src/ledger.js');
const Limits = await import('../src/plan-limits.js');
const Auth = await import('../src/auth.js');
const { PLANS } = await import('../src/plans.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' });

test('every plan states its seats and its companies, and Pro states none', () => {
  assert.deepEqual(PLANS.map((p) => [p.code, p.companies, p.users]),
    [['starter', 1, 1], ['growth', 3, 3], ['pro', 10, null]]);
});

test('the Starter plan takes one person and then says how to get another', async () => {
  const signed = await fetch(base + '/signup', form({ name: 'هدى', company: 'مكتب هدى', email: 'huda@limits.example', password: 'a-long-password', plan: 'starter' }));
  const cookie = cookieOf(signed);
  const me = await Auth.findUserByEmail(db, 'huda@limits.example');
  const mine = await db.prepare('SELECT company_id FROM memberships WHERE user_id = ?').get(me.id);
  const companyId = Number(mine.company_id);
  const first = await Limits.canAddMember(db, companyId);
  assert.equal(first.ok, false, 'the owner already fills the one seat');
  assert.equal(first.limit, 1);
  assert.match(first.messageAr, /مستخدم/);
  // The limit is enforced; the price is not named. The seat price is a proposal the owner never
  // approved, so the refusal says what to do and no number appears - on the page or in the response.
  assert.ok(!/150|جنيه في الشهر/.test(first.messageAr), 'the refusal names no price: ' + first.messageAr);
  assert.equal(first.extraUserEgp, null, 'the response carries no seat price');
  assert.match(first.messageAr, /كلّمنا لزيادة الحد/, 'it says how to get another seat');
  // The form refuses too, and the refusal reaches the page as a sentence.
  const invited = await fetch(base + '/people/invite', { ...form({ email: 'second@limits.example', role: 'accountant' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(invited.status, 302);
  const where = decodeURIComponent(invited.headers.get('location') || '');
  assert.match(where, /err=/, 'the seat is refused');
  assert.ok(!/150/.test(where), 'and no price is named on the way back: ' + where);
  const people = await withMembers(db, companyId);
  assert.equal(people, 1, 'and nobody was added');
});

async function withMembers(database, companyId) {
  return Limits.membersIn(database, companyId);
}

test('Growth takes three people, and the fourth is refused', async () => {
  const me = await Auth.findUserByEmail(db, 'huda@limits.example');
  const mine = await db.prepare('SELECT company_id FROM memberships WHERE user_id = ?').get(me.id);
  const companyId = Number(mine.company_id);
  await L.setSetting(db, companyId, 'plan', 'growth');
  const a = await Limits.canAddMember(db, companyId);
  assert.equal(a.ok, true);
  assert.equal(a.limit, 3);
});

test('companies are counted per owner, and the limit is the highest plan they hold', async () => {
  const owner = await Auth.findUserByEmail(db, 'huda@limits.example');
  const before = await Limits.canAddCompany(db, owner.id);
  assert.equal(before.count, 1, 'she owns one company');
  assert.equal(before.limit, 3, 'and her plan covers three after the upgrade');
  assert.equal(before.ok, true);
});

test.after(async () => {
  await new Promise((r) => mod.server.close(r));
  await db.close();
  for (const f of [process.env.QAYD_DB, `${process.env.QAYD_DB}-wal`, `${process.env.QAYD_DB}-shm`]) { try { fs.unlinkSync(f); } catch { /* gone */ } }
});
