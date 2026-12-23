// The subscription, from the outside: a trial that counts down, a warning in its last week, an
// account that turns read only when the date passes, and a person who can turn it back on.
// Everything here is read over HTTP or out of the database, not from the function's own return.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-sub-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
const Sub = await import('../src/subscription.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const day = (offset) => {
  const d = new Date(Date.now() + offset * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
};

// --- the pure part: a day is a day, whatever hour it is
test('the subscription clock counts calendar days in Cairo', () => {
  assert.equal(Sub.daysBetween('2026-12-18', '2026-12-25'), 7);
  assert.equal(Sub.daysBetween('2026-12-18', '2026-12-18'), 0);
  // 23:30 UTC on the 17th is already the 18th in Cairo, so a trial cannot end three hours early.
  assert.equal(Sub.todayCairo(new Date('2026-12-17T23:30:00Z')), '2026-12-18');
});

const signup = await fetch(base + '/signup', form({
  name: 'سارة', company: 'شركة الدلتا', email: 'owner@delta.example', password: 'a-long-password',
}));
assert.equal(signup.status, 302, 'sign up redirects into the app');
const session = cookieOf(signup);
// The company this person signed up with, found through their own account rather than by
// guessing an id: the database may already hold other companies.
const me = await db.prepare(`SELECT m.user_id, m.company_id FROM memberships m JOIN users u ON u.id = m.user_id
  WHERE u.email = ? ORDER BY m.company_id DESC LIMIT 1`).get('owner@delta.example');
const companyId = Number(me.company_id);
// The cookie names the company the person is working in, which is what the app writes when a
// membership is picked; without it the session has to choose, and this test is not about that.
const cookie = `${session}; qayd_company=${companyId}`;

test('a fresh trial runs its course without a warning on the page', async () => {
  const sub = await Sub.state(db, companyId);
  assert.equal(sub.status, 'trial');
  // The length comes from TRIAL_DAYS, never typed here: a test that repeats the number would keep
  // passing after somebody changed the term.
  const { TRIAL_DAYS } = await import('../src/plans.js');
  assert.equal(sub.daysLeft, TRIAL_DAYS, 'the trial runs for the length the terms name');
  assert.equal(sub.readOnly, false);
  assert.equal(sub.warning, false, 'no banner on day one');
  const html = await (await fetch(base + '/', { headers: { cookie } })).text();
  assert.doesNotMatch(html, /data-sub-banner/, 'the dashboard is quiet');
});

test('the last week says so, in days a person can count', async () => {
  // The trial is a row of dates now, and this is the row a person's trial actually lives in.
  await db.prepare('UPDATE trials SET ends_at = ? WHERE company_id = ?')
    .run(day(3), companyId);
  const html = await (await fetch(base + '/', { headers: { cookie } })).text();
  assert.match(html, /data-sub-banner/);
  assert.match(html, /data-sub-state="trial"/);
  assert.match(html, /باقي 3 أيام/, 'the banner counts the days it has left');
});

test('past the end the books stay readable and stop taking work', async () => {
  await db.prepare('UPDATE trials SET ends_at = ? WHERE company_id = ?')
    .run(day(-1), companyId);
  const sub = await Sub.state(db, companyId);
  assert.equal(sub.status, 'expired');
  assert.equal(sub.readOnly, true);

  const read = await fetch(base + '/accounts', { headers: { cookie } });
  assert.equal(read.status, 200, 'every screen still opens');
  assert.match(await read.text(), /data-sub-state="expired"/, 'and says why');

  const write = await fetch(base + '/accounts', { ...form({ code: newCode, name_ar: 'حساب تجربة', type: 'asset', parent_code: header.code }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(write.status, 403, 'a write is refused');
  assert.match(await write.text(), /للقراءة فقط/, 'with the reason in the page, not a bare 403');
  const row = await db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id = ? AND code = ?').get(companyId, newCode);
  assert.equal(Number(row.n), 0, 'and nothing reached the chart');
});

// A real parent header from this company's own chart, so the write is a write the books would
// accept, not one that fails for a reason unrelated to the subscription.
const header = await db.prepare('SELECT code FROM accounts WHERE company_id = ? AND postable = 0 ORDER BY code LIMIT 1').get(companyId);
const newCode = `${header.code}-99`;

test('a person activates the account, and writing works again', async () => {
  // The operator flag lives on the user row, which every request re-reads.
  await db.prepare('UPDATE users SET is_platform_owner = 1 WHERE id = ?').run(Number(me.user_id));
  const page = await fetch(base + '/platform', { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /\/platform\/subscribe/, 'the platform page carries the activation form');

  const until = day(30);
  const act = await fetch(base + '/platform/subscribe', { ...form({ company_id: companyId, paid_until: until }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(act.status, 302);

  const after = await Sub.state(db, companyId);
  assert.equal(after.status, 'active');
  assert.equal(after.endsAt, until);
  assert.equal(after.readOnly, false);

  const audit = await db.prepare("SELECT action, actor, details FROM audit_log WHERE company_id = ? AND entity = 'subscription'").all(companyId);
  assert.equal(audit.length, 1, 'the activation is on the record');
  assert.equal(audit[0].action, 'activate');
  assert.match(String(audit[0].details), /paid_until/, 'with the date it was given');

  const write = await fetch(base + '/accounts', { ...form({ code: newCode, name_ar: 'حساب تجربة', type: 'asset', parent_code: header.code }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(write.status, 302, 'the write goes through');
  assert.match(decodeURIComponent(write.headers.get('location') || ''), /ok=/, 'and it is accepted, not bounced with an error');
  const row = await db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id = ? AND code = ?').get(companyId, newCode);
  const all = await db.prepare('SELECT company_id, code FROM accounts WHERE code = ?').all(newCode);
  assert.equal(Number(row.n), 1, `and it is in the chart (company ${companyId}, code ${newCode}, found ${JSON.stringify(all)})`);
});

test.after(async () => {
  await new Promise((r) => mod.server.close(r));
  await db.close();
  for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) { try { fs.unlinkSync(f); } catch { /* gone */ } }
});

// The trial is counted in the person's own calendar. Signing up at 01:38 in Cairo is 22:38 the
// previous day in UTC, and a trial counted from the UTC instant showed thirteen days on the first
// screen instead of fourteen. This is that hour, held still.
test('a trial that starts after midnight in Cairo still has its full fourteen days', async () => {
  const S = await import('../src/subscription.js');
  const lateNight = new Date('2026-12-18T23:38:00Z'); // 01:38 on 19 December in Cairo
  assert.equal(S.todayCairo(lateNight), '2026-12-19', 'the local day is the nineteenth');
  const end = S.trialEndFor(lateNight);
  assert.equal(end, '2027-01-02', 'fourteen days after the local day');
  assert.equal(S.daysBetween(S.todayCairo(lateNight), end), 14, 'and it reads as fourteen, not thirteen');
  // The same instant through the old arithmetic, to show what the test is holding.
  const utcEnd = new Date(lateNight.getTime() + 14 * 86400000).toISOString().slice(0, 10);
  assert.equal(S.daysBetween(S.todayCairo(lateNight), utcEnd), 13, 'the UTC count was one short');
});
