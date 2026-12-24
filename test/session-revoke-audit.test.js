// Ending a session is a security act. The revoke-others button already writes an audit row; ending
// one session wrote only a flash message, so months later the log could not say who ended it. This
// asks the route the way the screen does and then reads the log.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-sessrev-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const post = (p, f, cookie) => fetch(base + p, { method: 'POST', ...form(f), headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) } });

test('ending one session writes the row an audit reads', async () => {
  const signup = await post('/signup', { name: 'أحمد', company: 'شركة الجلسات', email: 'owner@sessrev.example', password: 'a-long-password', plan: 'growth' });
  assert.equal(signup.status, 302);
  const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie, 'no session cookie');
  const companyId = await companyIdOf(db, 'owner@sessrev.example');

  // A second device signs in, so there is a session other than this one to end.
  const second = await post('/signin', { email: 'owner@sessrev.example', password: 'a-long-password' });
  assert.equal(second.status, 302);
  const S = await import('../src/security.js');
  const userId = Number((await db.prepare('SELECT id FROM users WHERE email = ?').get('owner@sessrev.example')).id);
  const raw = cookie.replace(/^qayd_session=/, '');
  const rows = await S.listSessions(db, userId, raw);
  assert.ok(rows.length >= 2, `expected two live sessions, saw ${rows.length}`);
  const other = rows.find((r) => !r.current);

  const res = await post('/account/sessions/revoke', { id: String(other.id) }, cookie);
  assert.equal(res.status, 302);
  const revoked = await db.prepare('SELECT revoked_at FROM sessions WHERE token_hash = ?').get(other.tokenHash);
  assert.ok(revoked && revoked.revoked_at, 'the session was not ended at all');
  // Read as the company: audit_log carries row level security, so a read with no tenant set sees
  // nothing on Postgres and would report the row missing when it is there.
  const { withConnection, setTenant } = await import('../src/db.js');
  const row = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return await db.prepare("SELECT entity, entity_id, action, details FROM audit_log WHERE company_id = ? AND entity = 'session' AND action = 'revoke' ORDER BY id DESC").get(companyId);
  });
  assert.ok(row, 'no audit row was written for the ended session');
  assert.equal(Number(JSON.parse(row.details).revoked), 1, 'the row does not say one session ended');
});
