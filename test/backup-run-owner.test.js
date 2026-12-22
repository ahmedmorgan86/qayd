// "POST /settings/backup/run answers 403" is a finding about WHO is refused. A backup is one
// encrypted dump of every company's books, not one company's, so the screen belongs to the platform
// owner and a company owner typing the address is refused on purpose - with a page that says so.
// What must never happen is the platform owner being refused his own button, which is what the
// deployed build did before 44e5ebe. Both halves are measured here, so neither can drift silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-backup-run-owner-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
delete process.env.QAYD_BACKUP_KEY;
const mod = await import('../src/server.js');
const { withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

async function signup(email, company) {
  const res = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company, email, password: 'backup-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const cookie = String(res.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.includes('='), `signup set no session cookie: ${cookie}`);
  return cookie;
}

const press = (cookie) => fetch(`${base}/settings/backup/run`, {
  method: 'POST', headers: { Cookie: cookie }, redirect: 'manual', body: '',
});

test('a company owner is refused the installation backup, and told why', { timeout: 30000 }, async () => {
  const cookie = await signup('companyowner@qayd.example', 'شركة النسخة');
  const res = await press(cookie);
  assert.equal(res.status, 403, 'a company owner was allowed to dump every company\'s books');
  const body = await res.text();
  assert.match(body, /مالك المنصّة وحده|platform owner alone/, 'the refusal does not say who the screen belongs to');
});

test('the platform owner presses Take a backup now and gets an answer, not a 403', { timeout: 30000 }, async () => {
  const cookie = await signup('platformowner@qayd.example', 'شركة المنصة');
  await withConnection(mod.db, () => mod.db.prepare('UPDATE users SET is_platform_owner = 1 WHERE email = ?').run('platformowner@qayd.example'));
  const res = await press(cookie);
  assert.notEqual(res.status, 403, 'the platform owner was refused his own backup button');
  // 302 to the screen with either a written copy or a named refusal (no key here): both are the
  // route answering, which is the thing this test is about.
  assert.equal(res.status, 302, `the run answered ${res.status}`);
  assert.match(String(res.headers.get('location') || ''), /^\/settings\/backup\?/, 'the run did not come back to its own screen');
});
