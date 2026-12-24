// /api/health answered 500 with blocking "work" on a production database that was healthy, because
// the grant check counted the missing UPDATE and DELETE on audit_log as a defect. Those grants are
// revoked on purpose (migrations/008 and roles.pg.sql): the log is append-only and the application
// only ever INSERTs and SELECTs. An alarm that fires on the design is worse than no alarm, because it
// teaches everyone to read blocking "work" as noise.
//
// Two things are held here: the alarm is gone on a database shaped like production, and the list of
// read-only tables is the same list the schema actually revokes - so a second append-only table
// cannot be added without landing in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const SB = await import('../src/schema-boot.js');

test('the read-only list matches every REVOKE in the schema', () => {
  const files = ['src/db/roles.pg.sql', 'src/db/schema.pg.sql',
    ...fs.readdirSync(path.join(root, 'migrations')).map((f) => `migrations/${f}`)];
  // The list is about write privileges: a table the app only inserts into has no UPDATE or DELETE,
  // and the grant check must not call that a defect. A REVOKE of SELECT is a different shape - the
  // app may read some columns and not others, as backup_blobs does with its sealed bytes - and it is
  // held by test/backup-blob-grants.test.js instead.
  const revoked = new Set();
  for (const f of files) {
    const sql = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of sql.matchAll(/REVOKE\s+([^;]*?)\bON\s+([a-z_]+)\s+FROM\s+qayd_app/gi)) {
      if (!/\b(UPDATE|DELETE)\b/i.test(m[1])) continue;
      revoked.add(m[2]);
    }
  }
  assert.ok(revoked.size > 0, 'no REVOKE found: the scan is broken, not the schema');
  const listed = [...SB.READ_ONLY_FOR_APP].sort();
  assert.deepEqual(listed, [...revoked].sort(),
    `the schema revokes on ${[...revoked].join(', ')} but the grant check forgives ${listed.join(', ')}`);
});

test('a table the schema revokes from is not reported as a gap, and a lost grant still is', () => {
  const rows = [
    { name: 'audit_log', can_insert: true, can_update: false, can_delete: false },
    { name: 'invoices', can_insert: true, can_update: false, can_delete: true },
  ];
  const without = SB.grantGaps(rows);
  assert.equal(without.length, 2, `both tables look broken without the list: ${without.join(' | ')}`);
  assert.match(without.join(' '), /audit_log/, 'the append-only table was not the alarm');
  const withList = SB.grantGaps(rows, { readOnly: SB.READ_ONLY_FOR_APP });
  assert.equal(withList.length, 1, `the real gap disappeared too: ${withList.join(' | ')}`);
  assert.match(withList[0], /invoices/, 'a table that lost UPDATE by accident must still be reported');
  const noInsert = SB.grantGaps([{ name: 'audit_log', can_insert: false, can_update: false, can_delete: false }],
    { readOnly: SB.READ_ONLY_FOR_APP });
  assert.equal(noInsert.length, 1, 'a log the app cannot append to is a gap, whatever the list says');
});

// The same two functions the health route calls, on a real Postgres database as the application role:
// the alarm the production site raised, and the answer after the fix. This is the pair - the unit test
// above holds the list, this one holds the behaviour on a database whose audit_log is really revoked.
test('on a migrated database the grant check reports no gap', { timeout: 40000 }, async (t) => {
  // The guard comes before the import: importing the server opens a database, and on the SQLite run
  // that is a file this test has no business creating.
  if (!/^postgres/.test(String(process.env.DATABASE_URL || ''))) { t.skip('grants are a Postgres question'); return; }
  const mod = await import('../src/server.js');
  const db = mod.db;
  const client = db.client();
  const rows = await SB.writeGrants((sql) => client.query(sql).then((r) => r.rows));
  const before = SB.grantGaps(rows);
  assert.ok(before.some((g) => /audit_log/.test(g)),
    `the audit log is not read-only on this database, so this proves nothing: ${before.join(' | ') || 'no gaps at all'}`);
  const after = SB.grantGaps(rows, { readOnly: SB.READ_ONLY_FOR_APP });
  assert.deepEqual(after, [], `the health answer would still say blocking "work": ${after.join(' | ')}`);
  try { mod.server.close(); } catch { /* already closed */ }
});

// A change in the database that lands one deploy before the code that knows about it must not turn
// the health answer red. On 21 Dec the owner revoked UPDATE and DELETE on journal_lines while the
// deployed code still expected them, and production went red for a database that was correct.
//
// So a missing privilege is forgiven when the table's own trigger refuses that write for every role.
// The engine is asked, not a list in the code - and journal_entries is the case that keeps the rule
// honest: its UPDATE trigger carries a WHEN clause (the posting transition), its DELETE trigger does
// not.
test('a missing privilege is forgiven only where the table itself refuses the write', () => {
  const rows = [
    { name: 'journal_lines', can_insert: true, can_update: false, can_delete: false },
    { name: 'journal_entries', can_insert: true, can_update: true, can_delete: false },
    { name: 'partners', can_insert: true, can_update: false, can_delete: false },
  ];
  // journal_lines: both writes are refused by its own triggers, so no gap.
  // journal_entries: DELETE is refused by a trigger, UPDATE is not - and it has it anyway.
  // partners: the product updates and deletes partners, and nothing refuses it - a real gap.
  const guarded = new Map([['journal_lines', new Set(['UPDATE', 'DELETE'])], ['journal_entries', new Set(['DELETE'])]]);
  const gaps = SB.grantGaps(rows, { readOnly: SB.READ_ONLY_FOR_APP, guarded });
  assert.deepEqual(gaps, ['table partners: the connected role has no UPDATE, DELETE'],
    `the fenced tables were reported as gaps, or the real one was not: ${gaps.join(' | ')}`);

  // And the fence has to be for that operation: a trigger that refuses DELETE says nothing about UPDATE.
  const updateOnly = SB.grantGaps(
    [{ name: 'journal_entries', can_insert: true, can_update: false, can_delete: false }],
    { guarded: new Map([['journal_entries', new Set(['DELETE'])]]) },
  );
  assert.match(updateOnly.join(' '), /no UPDATE/, 'a missing UPDATE on journal_entries was forgiven by a DELETE fence');
});

test('the fence alone keeps the answer green, with the old list and no deploy in between', { timeout: 40000 }, async (t) => {
  if (!/^postgres/.test(String(process.env.DATABASE_URL || ''))) { t.skip('grants and triggers are a Postgres question'); return; }
  const mod = await import('../src/server.js');
  const client = mod.db.client();
  const q = (sql) => client.query(sql).then((r) => r.rows);
  try {
    const guarded = await SB.guardedWrites(q);
    // The list as it was deployed on 0ed9b04: journal_lines is not on it, and the privilege is gone.
    const asDeployed = SB.grantGaps(await SB.writeGrants(q), { readOnly: new Set(['audit_log']), guarded });
    assert.deepEqual(asDeployed, [],
      `the check still reports blocking "work" with the old list, so the fence did not cover the window: ${asDeployed.join(' | ')}`);
    // And the fence has to come from the engine: if journal_lines is not read as fenced, this is luck.
    assert.ok(guarded.get('journal_lines') && guarded.get('journal_lines').has('UPDATE'),
      'journal_lines is not read as fenced on UPDATE, so the green answer above came from somewhere else');
  } finally {
    try { mod.server.close(); } catch { /* already closed */ }
  }
});
