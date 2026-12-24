// The platform role: one person above every company, and a company owner who cannot get in
// even with the URL in their hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-platform-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
import { allCompanyIds, withPlatform } from './support/tenant.js';
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const get = (p, cookie) => fetch(base + p, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
const post = (p, fields, cookie) => {
  const f = form(fields);
  if (cookie) f.headers.cookie = cookie;
  return fetch(base + p, f);
};

// two people, two companies
const a = await post('/signup', { name: 'أحمد', company: 'شركة النيل', email: 'a@nile.example', password: 'a-long-password' });
const cookieA = cookieOf(a);
const b = await post('/signup', { name: 'سمير', company: 'شركة دلتا', email: 'b@delta.example', password: 'b-long-password' });
const cookieB = cookieOf(b);
assert.equal(a.status, 302);
assert.equal(b.status, 302);

// memberships carries a tenant policy, so outside a request it answers nothing. The two companies
// the two sign-ups just created are the two newest, in the order they signed up.
const ids = await allCompanyIds(db);
const companyA = ids[ids.length - 2];
const companyB = ids[ids.length - 1];
const { flag } = await import('../src/db.js');
const markPlatform = (email, on) => db.prepare('UPDATE users SET is_platform_owner = ? WHERE email = ?').run(flag(db, on), email);

test('before the flag, the first owner has no platform page', async () => {
  const r = await get('/platform', cookieA);
  assert.equal(r.status, 403);
  assert.match(await r.text(), /لمالك المنصّة وحده/);
});

test('with the flag, the platform page lists every company and offers to open any of them', async () => {
  await markPlatform('a@nile.example', true);
  const r = await get('/platform', cookieA);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /شركة النيل/);
  assert.match(html, /شركة دلتا/, 'a company he is not a member of is listed');
  assert.match(html, /شركة جديدة/);
  assert.match(html, new RegExp(`name="company_id" value="${companyB}"`));
});

test('the platform owner opens another company and works inside it', async () => {
  const enter = await post('/platform/enter', { company_id: String(companyB) }, cookieA);
  assert.equal(enter.status, 302);
  const cookie = cookieOf(enter);
  assert.match(cookie, /^qayd_company=/);
  const dash = await fetch(base + '/', { headers: { cookie: `${cookieA}; ${cookie}` } });
  assert.equal(dash.status, 200);
  const html = await dash.text();
  assert.match(html, /شركة دلتا/);
  // owner rights inside a company he is not a member of, so the books can actually be worked
  const save = await post('/settings/company', { name_ar: 'شركة دلتا', name_en: 'Delta', rin: '100200301' }, `${cookieA}; ${cookie}`);
  assert.equal(save.status, 302, 'not refused as a stranger, got ' + save.status);
});

test('a company owner is refused the platform page, its enter form and its create form', async () => {
  for (const [label, res] of [
    ['list', await get('/platform', cookieB)],
    ['enter', await post('/platform/enter', { company_id: String(companyA) }, cookieB)],
    ['new', await post('/platform/new', { name_ar: 'شركة مسروقة', rin: '999999999' }, cookieB)],
  ]) {
    assert.equal(res.status, 403, `${label} is refused`);
  }
  const rows = await withPlatform(db, () => db.prepare("SELECT count(*) AS n FROM companies WHERE name_ar = 'شركة مسروقة'").get());
  assert.equal(Number(rows.n), 0, 'and the refused form wrote nothing');
});

test('a company owner cannot reach another company by naming it in the URL', async () => {
  const r = await fetch(base + `/?company=${companyA}`, { headers: { cookie: cookieB } });
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /شركة دلتا/);
  assert.doesNotMatch(html, /شركة النيل/);
});

test('the platform owner creates a company and hands it over by invitation, never a password', async () => {
  const made = await post('/platform/new', {
    name_ar: 'شركة الأمل', name_en: 'Amal Co', rin: '300400500', plan: 'growth',
    owner_email: 'new@amal.example', owner_name: 'منى',
  }, cookieA);
  assert.equal(made.status, 302);
  const where = new URL(decodeURIComponent(made.headers.get('location')), base);
  assert.match(where.searchParams.get('ok'), /باقة النمو/, 'the plan he chose is the plan the company is on');
  assert.match(where.searchParams.get('ok'), /تجربتها \d+ يوم لحد [^.]*\d{2}\/\d{2}\/\d{4}/, 'and it starts a trial with its length and its end date');
  const invite = where.searchParams.get('invite') || '';
  assert.match(invite, /\/invite\//, 'the owner gets an invitation link on the page');
  const token = invite.split('/invite/')[1];
  const page = await (await get('/platform?invite=' + encodeURIComponent(invite), cookieA)).text();
  assert.match(page, /رابط دعوة المالك/);

  // the owner sets their own password through the invitation and lands in their own company
  const accepted = await post('/invite/' + token, { password: 'a-long-password', name: 'منى' });
  assert.equal(accepted.status, 302, 'the invitation is accepted');
  const cookieNew = cookieOf(accepted);
  const dash = await fetch(base + '/', { headers: { cookie: cookieNew } });
  const html = await dash.text();
  assert.match(html, /شركة الأمل/);
  // a company made this way is not demo data, so it carries no demo banner
  assert.doesNotMatch(html, /هذه بيانات تجريبية/);
  // and its owner is not the platform owner
  assert.equal((await get('/platform', cookieNew)).status, 403);
  const seen = await fetch(base + '/', { headers: { cookie: cookieNew } });
  assert.doesNotMatch(await seen.text(), /شركة النيل/);
});

test('the flag is the whole switch: clearing it closes the door on the next request', async () => {
  assert.equal((await get('/platform', cookieA)).status, 200);
  await markPlatform('a@nile.example', false);
  const closed = await get('/platform', cookieA);
  assert.equal(closed.status, 403);
  assert.match(await closed.text(), /لمالك المنصّة وحده/);
});

test.after(async () => {
  await new Promise((r) => mod.server.close(r));
  await db.close();
  for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) { try { fs.unlinkSync(f); } catch { /* gone */ } }
});
