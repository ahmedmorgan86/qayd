// On SQLite the audit row kept "3.0" where Postgres kept "3": node:sqlite binds a JS number as a
// double, and entity_id and actor are TEXT columns, so the demo printed "#3.0" on the audit screen.
// Production was unaffected, and the demo is what gets looked at.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-auditids-${Date.now()}.db`);
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = `http://127.0.0.1:${mod.server.address().port}`;
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});
const get = (p, cookie) => fetch(base + p, { headers: cookie ? { cookie } : {}, redirect: 'manual' });

test('an audit row stores ids as whole numbers, not as doubles', async () => {
  const owner = await post('/signup', { name: 'أحمد', company: 'شركة السجل', email: 'audit@qayd.example', password: 'audit-password-1' });
  assert.equal(owner.status, 302);
  const session = cookieOf(owner);
  const changed = await post('/account/password', { current: 'audit-password-1', password: 'audit-password-2', confirm: 'audit-password-2' }, session);
  assert.equal(changed.status, 302, `the change answered ${changed.status}`);
  const cookie = cookieOf(changed) || session;

  // audit_log carries the tenant policy on Postgres, so the row is read with the company set - the
  // same door every other read of that table goes through.
  const company = await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get();
  await setTenant(db, Number(company.id));
  const row = await db.prepare("SELECT entity_id, actor FROM audit_log WHERE action = 'password_change' ORDER BY id DESC LIMIT 1").get();
  assert.ok(row, 'the change left no audit row');
  assert.doesNotMatch(String(row.entity_id), /\./, `entity_id is ${row.entity_id}`);
  assert.doesNotMatch(String(row.actor), /\./, `actor is ${row.actor}`);

  const page = await get('/audit', cookie);
  assert.equal(page.status, 200, `the audit page answered ${page.status}`);
  const html = await page.text();
  assert.doesNotMatch(html, /#\d+\.0\b/, 'the audit page still prints an id as a double');
});
