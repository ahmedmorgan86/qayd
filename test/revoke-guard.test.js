// A REVOKE that a role is not allowed to perform does not fail: Postgres warns "no privileges could be
// revoked" and exits successfully. A migration that only revoked would therefore be recorded as
// applied while the privilege stayed where it was, which is the failure 018 taught us to look for -
// the log says done and the database never changed.
//
// So migration 021 asserts the end state, and this holds that assertion to the engine rather than to
// its own comment. The tables are the real ones: journal_lines is the revoked case, and a table the
// application legitimately updates is the case the guard has to refuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-revoke-guard-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

// The guard block out of the migration itself, pointed at a named table.
function guardFor(table) {
  const sql = fs.readFileSync(new URL('../migrations/021_revoke_journal_lines.sql', import.meta.url), 'utf8');
  const start = sql.indexOf('DO $$');
  assert.ok(start > 0, 'the migration has no guard block');
  return sql.slice(start).replaceAll('public.journal_lines', `public.${table}`);
}

const held = (table, privilege) => withConnection(db, () => db.prepare(
  `SELECT has_table_privilege('qayd_app', $1, $2) AS held`).get(`public.${table}`, privilege))
  .then((r) => r.held === true || r.held === 't');

test('the guard refuses a table whose privilege is still held, and passes the one that was revoked', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('REVOKE and has_table_privilege are Postgres questions'); return; }

  // The application updates partners every day, so the guard must refuse this one.
  assert.equal(await held('partners', 'UPDATE'), true, 'partners is not granted to the app role, so this probe proves nothing');
  await assert.rejects(
    () => withConnection(db, () => db.prepare(guardFor('partners')).run()),
    (err) => {
      assert.match(String(err.message), /REVOKE DID NOT TAKE/, `the guard let a held privilege through: ${err.message}`);
      return true;
    },
    'the guard passed on a table whose UPDATE was still granted',
  );

  // And the table the migration is about: UPDATE is gone, so the guard is silent. DELETE stays
  // granted on purpose - a whole-company delete issues a DELETE against every tenant table, and the
  // trigger is what refuses the rows - so the guard must not demand it.
  assert.equal(await held('journal_lines', 'UPDATE'), false, 'journal_lines still carries UPDATE, so 021 has not run here');
  assert.equal(await held('journal_lines', 'DELETE'), true, 'DELETE on journal_lines is granted on purpose; a guard that demanded it would break company deletion');
  await withConnection(db, () => db.prepare(guardFor('journal_lines')).run());
});

test('the revoke statement alone would have been a silent no-op', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('REVOKE is a Postgres question'); return; }
  // The measurement the comment in the migration is based on. The app role did not grant UPDATE on
  // partners, so its REVOKE succeeds, says nothing useful, and changes nothing. If this ever starts
  // failing, the guard can be simplified; until then it is why the guard exists.
  await withConnection(db, () => db.prepare('REVOKE UPDATE ON partners FROM qayd_app').run());
  assert.equal(await held('partners', 'UPDATE'), true,
    'the app role took back a grant it did not make, so the silent no-op is gone and the guard can be revisited');
});
