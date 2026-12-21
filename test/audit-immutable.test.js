// audit_log is the record that explains every other row: who changed what, when. A log the
// application role can rewrite is not evidence. As qayd_app on 21 Dec, inside a transaction that had
// set the tenant (audit_log carries a row policy, so an unset tenant matches nothing), both
// `UPDATE audit_log SET action = 'nothing'` and `DELETE FROM audit_log` succeeded.
//
// Two fences, tested separately because they stop different roles: the trigger refuses every role
// including the owner, and the revoke stops qayd_app before it reaches the table. Testing only the
// second would leave the trigger unproved, and testing only the first would miss a grant that hands
// the application role the write back.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-auditimmut-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection, openDb } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('an audit row cannot be changed or deleted', { timeout: 30000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the fence is a Postgres trigger and a Postgres grant'); return; }
  const res = await fetch(`http://127.0.0.1:${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'audit-immut@qayd.example', password: 'audit-immut-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const companyId = Number((await withConnection(db, () => db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get())).id);
  const at = new Date().toISOString();
  const auditId = Number(await withConnection(db, async () => {
    await setTenant(db, companyId);
    await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                      VALUES (?, 'entry', '1', 'posted', 'owner', ?, 'قيد')`).run(companyId, at);
    const row = await db.prepare('SELECT id FROM audit_log WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(companyId);
    return row.id;
  }));
  assert.ok(auditId, 'an audit row was written');

  // qayd_app: the grant is gone, so the write is refused before the trigger is reached.
  for (const [what, sql] of [
    ['update', 'UPDATE audit_log SET action = ? WHERE id = ?'],
    ['delete', 'DELETE FROM audit_log WHERE id = ?'],
  ]) {
    await assert.rejects(
      () => withConnection(db, async () => {
        await setTenant(db, companyId);
        await db.prepare(sql).run(...(what === 'update' ? ['nothing', auditId] : [auditId]));
      }),
      (err) => {
        assert.match(String(err.message), /permission denied|IMMUTABLE/, `the ${what} answered: ${err.message}`);
        return true;
      },
      `the application role ${what}d an audit row`,
    );
  }

  // The owner: the grant question does not arise, so this is the trigger itself.
  const ownerUrl = new URL(process.env.DATABASE_URL);
  ownerUrl.username = 'postgres';
  if (ownerUrl.password) ownerUrl.password = 'qayd';
  const appUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = ownerUrl.toString();
  let owner;
  try { owner = await openDb(); } finally { process.env.DATABASE_URL = appUrl; }
  try {
    for (const [what, sql, args] of [
      ['update', 'UPDATE audit_log SET action = ? WHERE id = ?', ['nothing', auditId]],
      ['delete', 'DELETE FROM audit_log WHERE id = ?', [auditId]],
    ]) {
      await assert.rejects(
        () => withConnection(owner, async () => {
          await setTenant(owner, companyId);
          await owner.prepare(sql).run(...args);
        }),
        (err) => {
          assert.match(String(err.message), /IMMUTABLE/, `the owner's ${what} answered: ${err.message}`);
          return true;
        },
        `the owner ${what}d an audit row`,
      );
    }
  } finally {
    // close(), not pool.end(): in single-client mode the pool is holding a checked-out client, and
    // ending the pool underneath it waits forever for a release that never comes.
    try { await owner.close(); } catch { /* the pool is already gone */ }
  }

  // And the row is still what it said it was.
  const after = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare('SELECT action, at FROM audit_log WHERE id = ?').get(auditId);
  });
  assert.equal(after.action, 'posted');
  assert.equal(after.at, at);
});
