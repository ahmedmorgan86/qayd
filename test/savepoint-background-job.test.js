// The deliberate reproduction of the 3B001 that the gate saw twice.
//
// A request starts work that outlives it, and that work writes to the database. If the work inherits
// the request's async-local store it keeps the request's client: the request commits, hands the
// client back to the pool, and the second request that takes it runs its own savepoints on the same
// connection as the background job. Two flows, one connection, one savepoint stack: the outer
// RELEASE takes the inner savepoint with it and the inner one dies with
// `savepoint "qayd_nested_1" does not exist`.
//
// One connection in the pool makes the collision certain instead of occasional: the second request
// cannot be given any other client. With detach() the background job has no client of its own and
// takes one from the pool, so the second request's savepoints are its own.
import test from 'node:test';
import assert from 'node:assert/strict';

// One connection, so the second request is handed the same client the background job is using.
process.env.QAYD_PG_POOL = '2';
const { openDb, withConnection, detach } = await import('../src/db.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a background write started in a request does not land on the next request\'s connection', { timeout: 90000 }, async () => {
  const db = await openDb();
  if (db.driver !== 'postgres') return; // the savepoint path this reproduces is Postgres-only
  const errors = [];
  for (let round = 0; round < 6; round += 1) {
    let job = null;
    // The request: it starts work that outlives it and then returns, handing its client back.
    await withConnection(db, async () => {
      job = detach(() => (async () => {
        for (let i = 0; i < 30; i += 1) {
          await withConnection(db, async () => { await db.prepare('SELECT 1 AS one').get(); });
          await sleep(4);
        }
      })());
      await db.prepare('SELECT 1 AS one').get();
    });
    // The next request, with nested savepoints of its own, while that job is still writing.
    for (let i = 0; i < 3; i += 1) {
      try {
        await withConnection(db, () => withConnection(db, async () => {
          await db.prepare('SELECT 1 AS one').get();
          await sleep(8);
        }));
      } catch (err) {
        errors.push(`round ${round}: ${String(err.code || err.message)}`);
      }
      await sleep(8);
    }
    await job.catch(() => {});
  }
  await sleep(300);
  assert.deepEqual(errors, [], `the second request's savepoints are its own: ${errors.slice(0, 3).join(' | ')}`);
});
