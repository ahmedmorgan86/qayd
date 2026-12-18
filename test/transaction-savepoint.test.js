// A request owns one transaction. A step inside it that fails and is caught used to abort that
// transaction on Postgres, and every later write in the same request answered 25P02 — which is how
// a backup failed after writing its file, with nothing but a code to show for it. A savepoint
// around each nested step keeps the failure local.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dbjs = fs.readFileSync(new URL('../src/db.js', import.meta.url), 'utf8');

test('a nested step runs inside a savepoint on Postgres', () => {
  assert.match(dbjs, /SAVEPOINT qayd_nested/, 'a nested step opens a savepoint');
  assert.match(dbjs, /ROLLBACK TO SAVEPOINT qayd_nested/, 'and rolls back to it when it fails');
  assert.match(dbjs, /RELEASE SAVEPOINT qayd_nested/, 'and releases it when it succeeds');
  assert.match(dbjs, /a nested step failed inside a request and was rolled back to a savepoint/,
    'a swallowed failure is logged with its reason instead of disappearing');
});

test('the savepoint path is driven by a real failure, not only by reading the source', async () => {
  const file = path.join(os.tmpdir(), `qayd-nested-${Date.now()}.db`);
  process.env.QAYD_DB = file;
  const { openDb, withConnection, setTenant } = await import('../src/db.js');
  const db = await openDb(file);
  await db.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY, note TEXT)');
  // A step that fails and is caught, then a write in the same request: the write must land.
  const out = await withConnection(db, async () => {
    let caught = null;
    try {
      await withConnection(db, async () => { throw new Error('the optional step failed'); });
    } catch (e) { caught = e.message; }
    await db.prepare('INSERT INTO probe (note) VALUES (?)').run('after the failure');
    return { caught, rows: await db.prepare('SELECT count(*) AS n FROM probe').get() };
  });
  assert.equal(out.caught, 'the optional step failed', 'the failure was caught by the caller');
  assert.equal(Number(out.rows.n), 1, 'and the write after it still landed');
  await db.close();
  fs.rmSync(file, { force: true });
});
