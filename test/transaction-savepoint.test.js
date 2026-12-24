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
  // The name carries the nesting depth: with one fixed name an inner RELEASE took the outer
  // savepoint with it and the request died with 3B001 after its work was done.
  assert.match(dbjs, /SAVEPOINT \$\{sp\}/, 'a nested step opens a savepoint');
  assert.match(dbjs, /qayd_nested_\$\{/, 'and the savepoint name carries its depth');
  assert.match(dbjs, /ROLLBACK TO SAVEPOINT \$\{sp\}/, 'and rolls back to it when it fails');
  assert.match(dbjs, /RELEASE SAVEPOINT \$\{sp\}/, 'and releases it when it succeeds');
  assert.match(dbjs, /a nested step failed inside a request and was rolled back to a savepoint/,
    'a swallowed failure is logged with its reason instead of disappearing');
});

test('the savepoint path is driven by a real failure, not only by reading the source', async () => {
  const file = path.join(os.tmpdir(), `qayd-nested-${Date.now()}.db`);
  process.env.QAYD_DB = file;
  const { openDb, withConnection, setTenant, setSignupWindow } = await import('../src/db.js');
  const pg = Boolean(process.env.DATABASE_URL);
  // On Postgres the same question is asked against the real database: a statement that really fails
  // inside a nested step, then a statement after it. Postgres aborts the whole transaction on the
  // first error and answers 25P02 to everything after it, so "the write after it still landed" is
  // the property that matters there. The app role may not create a table, so the failure is a
  // constraint violation rather than a missing one.
  const db = await openDb(file);
  if (!pg) await db.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY, note TEXT)');
  const out = await withConnection(db, async () => {
    let caught = null;
    // The company INSERT has to reach its own constraint, not the tenant policy: the signup window
    // is the grant the product opens for that one statement. It is opened outside the nested step
    // and closed after it, because a close inside an aborted transaction is 25P02 and would hide
    // the failure the test is asking about.
    if (pg) await setSignupWindow(db, true);
    try {
      await withConnection(db, async () => {
        if (pg) await db.prepare("INSERT INTO companies (name_ar) VALUES ('بلا اسم إنجليزي')").run();
        else throw new Error('the optional step failed');
      });
    } catch (e) { caught = e.message; }
    if (pg) await setSignupWindow(db, false);
    if (pg) return { caught, rows: await db.prepare('SELECT 1 AS n').get() };
    await db.prepare('INSERT INTO probe (note) VALUES (?)').run('after the failure');
    return { caught, rows: await db.prepare('SELECT count(*) AS n FROM probe').get() };
  });
  if (pg) {
    assert.match(out.caught || '', /null value|not-null|name_en/, `the failure was a real one, got: ${out.caught}`);
    assert.equal(Number(out.rows.n), 1, 'and the next statement in the same request still ran');
  } else {
    assert.equal(out.caught, 'the optional step failed', 'the failure was caught by the caller');
    assert.equal(Number(out.rows.n), 1, 'and the write after it still landed');
  }
  await db.close();
  fs.rmSync(file, { force: true });
});
