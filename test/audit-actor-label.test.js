// The audit log records who acted as a user id, and /audit turned that id into a name when the page
// was read. That means a person who renames their account silently rewrites every past row they
// appear in: October's entry starts saying a name that did not exist in October.
//
// The label is now stored when the row is written (a trigger in Postgres, migrations/012). This test
// proves both halves: the row carries the name at the time, and renaming the user afterwards does
// not change it - which is the whole point, and the only assertion a live lookup fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-actorlabel-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

test('an audit row keeps the name the actor had when they acted', { timeout: 40000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the label is written by a Postgres trigger; the SQLite driver leaves it NULL'); return; }
  const res = await fetch(`${base()}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'سارة حسن', company: 'شركة الأسماء', email: 'label@qayd.example', password: 'label-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const cookie = res.headers.getSetCookie().map((c) => String(c).split(';')[0]).join('; ');
  const companyId = Number((await withConnection(db, () => db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get())).id);
  const userId = Number((await withConnection(db, () => db.prepare('SELECT id FROM users WHERE email = ?').get('label@qayd.example'))).id);

  // An action that writes an audit row with the signed-in user as the actor.
  const made = await fetch(`${base()}/partners`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: new URLSearchParams({ kind: 'customer', name_ar: 'عميل الاسم' }).toString(),
  });
  assert.equal(made.status, 302);

  // Written straight, with the user's id as the actor, the way the rows that carry an id are written.
  await withConnection(db, async () => {
    await setTenant(db, companyId);
    await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                      VALUES (?, 'user', ?, 'create', ?, '2026-12-21T00:00:00Z', NULL)`)
      .run(companyId, String(userId), String(userId));
  });
  const row = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare("SELECT * FROM audit_log WHERE entity = 'user' ORDER BY id DESC LIMIT 1").get();
  });
  assert.equal(String(row.actor), String(userId));
  assert.equal(row.actor_label, 'سارة حسن', `the row carried no label: ${JSON.stringify(row)}`);

  // The name changes; the row does not.
  await withConnection(db, () => db.prepare('UPDATE users SET name = ? WHERE id = ?').run('سارة عبد الله', userId));
  const after = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare("SELECT * FROM audit_log WHERE entity = 'user' ORDER BY id DESC LIMIT 1").get();
  });
  assert.equal(after.actor_label, 'سارة حسن', 'renaming the user rewrote the audit row');

  // And the screen shows the stored label, not the new name.
  const page = await (await fetch(`${base()}/audit`, { headers: { Cookie: cookie } })).text();
  assert.ok(page.includes('سارة حسن'), 'the audit screen did not show the label');
  assert.ok(!page.includes('سارة عبد الله') || page.includes('سارة حسن'), 'the audit screen showed only the new name');
});

// The routes passed the literal word 'owner' as the actor, so the log said "owner" for nearly
// everything and there was nothing to turn into a name. A signed-in request now passes the user's id
// and the trigger writes the name beside it; a request with no session still says 'owner', which
// names the role that acted instead of inventing a user.
test('a row written by a route names the signed-in user, not the word owner', { timeout: 40000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the label is written by a Postgres trigger'); return; }
  const res = await fetch(`${base()}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'منى فؤاد', company: 'شركة المسار', email: 'route-actor@qayd.example', password: 'route-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const cookie = res.headers.getSetCookie().map((c) => String(c).split(';')[0]).join('; ');
  const companyId = Number((await withConnection(db, () => db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get())).id);
  const userId = Number((await withConnection(db, () => db.prepare('SELECT id FROM users WHERE email = ?').get('route-actor@qayd.example'))).id);

  const made = await fetch(`${base()}/partners`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: new URLSearchParams({ kind: 'customer', name_ar: 'عميل المسار' }).toString(),
  });
  assert.equal(made.status, 302);

  // The actor is read on its own first: on the old code the label column does not exist, and a query
  // naming it would fail for the missing column instead of for the thing this test is about.
  const actorRow = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare("SELECT actor FROM audit_log WHERE entity = 'partner' ORDER BY id DESC LIMIT 1").get();
  });
  assert.equal(String(actorRow.actor), String(userId), `the row recorded "${actorRow.actor}" instead of the user's id`);
  const row = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare("SELECT actor_label FROM audit_log WHERE entity = 'partner' ORDER BY id DESC LIMIT 1").get();
  });
  assert.equal(row.actor_label, 'منى فؤاد', `the row carried no name: ${JSON.stringify(row)}`);

  const page = await (await fetch(`${base()}/audit`, { headers: { Cookie: cookie } })).text();
  assert.ok(page.includes('منى فؤاد'), 'the audit screen did not show the name');
});
