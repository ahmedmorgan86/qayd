// A backup is one encrypted dump of the whole installation, not a company's own books. So the run
// list, a new run, a restore and the download belong to the platform owner, and a company owner who
// types the address is refused before a single row of it is read. This is the test the audit asked
// for: the second company sees nothing of the installation's runs, and an id belonging to them is
// refused with the exact response recorded.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-bkscope-'));
process.env.QAYD_DB = path.join(dir, 'db.sqlite');
process.env.QAYD_BACKUP_DIR = path.join(dir, 'backups');
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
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

// Two companies, two owners. Neither is the platform owner yet.
const a = await post('/signup', { name: 'أحمد', company: 'شركة النيل', email: 'a@nile.example', password: 'a-long-password' });
const cookieA = cookieOf(a);
const b = await post('/signup', { name: 'سمير', company: 'شركة دلتا', email: 'b@delta.example', password: 'b-long-password' });
const cookieB = cookieOf(b);
assert.equal(a.status, 302);
assert.equal(b.status, 302);

// One real backup run with a file behind it: on the old code the second owner could list it and
// stream it, which is the exposure this test exists to hold shut.
fs.mkdirSync(process.env.QAYD_BACKUP_DIR, { recursive: true });
const fileName = 'qayd-20261221-test.qayd';
fs.writeFileSync(path.join(process.env.QAYD_BACKUP_DIR, fileName), 'not-a-real-backup');
await db.prepare(`INSERT INTO backup_runs (started_at, finished_at, kind, status, file, bytes, rows)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`)
  .run('2026-12-21T09:00:00.000Z', '2026-12-21T09:00:05.000Z', 'scheduled', 'ok', fileName, 1234, 1558);
const runId = Number((await db.prepare('SELECT id FROM backup_runs ORDER BY id DESC LIMIT 1').get()).id);

test('a company owner cannot see the installation backup list', async () => {
  const res = await get('/settings/backup', cookieB);
  const body = await res.text();
  assert.equal(res.status, 403, `the second company got ${res.status} on the backup list`);
  assert.ok(!/1558/.test(body), 'the refusal page carries the row count of an installation backup');
  assert.ok(!/qayd-20261221-test/.test(body), 'the refusal page names a backup file');
});

test('a company owner cannot download a backup, even with the id in their hand', async () => {
  const res = await get(`/settings/backup/download?id=${runId}`, cookieB);
  assert.equal(res.status, 403, `the download answered ${res.status} for an installation id`);
  const body = await res.text();
  assert.ok(!/not-a-real-backup/.test(body), 'the file was streamed to a company owner');
});

test('a company owner cannot start a run or a restore', async () => {
  const run = await post('/settings/backup/run', {}, cookieB);
  assert.equal(run.status, 403, `starting a run answered ${run.status}`);
  const restore = await post('/settings/backup/restore', { id: String(runId), passphrase: 'x' }, cookieB);
  assert.equal(restore.status, 403, `a restore answered ${restore.status}`);
});

test('the platform owner still opens the same screen', async () => {
  await db.prepare('UPDATE users SET is_platform_owner = 1 WHERE email = ?').run('a@nile.example');
  const res = await get('/settings/backup', cookieA);
  const body = await res.text();
  assert.equal(res.status, 200, `the platform owner got ${res.status}`);
  assert.match(body, /1558/, 'the platform owner does not see the run');
});

// The button that makes a backup by hand belongs to the platform owner, and it answered 403 to
// him: the guard asked for the company role, and his row in the company he had entered was not
// 'owner'. A backup is one dump of the whole installation, so the question is who he is, not what
// rank he holds inside one company's books.
test('the platform owner can start a run by hand', async () => {
  await db.prepare('UPDATE users SET is_platform_owner = 1 WHERE email = ?').run('a@nile.example');
  const run = await post('/settings/backup/run', {}, cookieA);
  assert.notEqual(run.status, 403, 'the platform owner was refused his own backup button');
  assert.equal(run.status, 302, `the run answered ${run.status}`);
  const where = decodeURIComponent(String(run.headers.get('location') || ''));
  assert.match(where, /^\/settings\/backup\?/, `it landed on ${where}`);
  // Either it wrote the file or it says why not - a refusal with a reason is not the 403 that was
  // the defect. What must not happen is the guard turning him away before the attempt.
  assert.match(where, /[?&](ok|err)=/, `the attempt reported nothing: ${where}`);
});
