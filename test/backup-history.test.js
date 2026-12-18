// The history row is the first thing a backup writes, and it is the thing that failed on
// production twice: once because the statement was not converted for Postgres (42601), and once
// because the id of the row just inserted was never returned (22P02). Both are checked here on
// stubs that answer the way each engine does, so neither can come back unnoticed.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { recordStart, recordFinish } = await import('../src/backup.js');

const now = new Date('2026-12-18T17:00:00.000Z');

test('on Postgres the new row id comes back from RETURNING, not from a missing lastInsertRowid', async () => {
  const seen = [];
  const db = {
    driver: 'postgres',
    prepare: (sql) => ({
      // A Postgres INSERT without RETURNING yields no rows at all; this stub answers the same way.
      get: async (...p) => {
        seen.push({ sql, params: p });
        return /RETURNING\s+id/i.test(sql) ? { id: '7' } : undefined;
      },
      run: async () => { throw new Error('run() is not how Postgres returns an id'); },
    }),
  };
  const id = await recordStart(db, { kind: 'manual', now });
  assert.equal(id, 7, 'the id is the number the database returned');
  assert.match(seen[0].sql, /RETURNING\s+id/i, 'the statement asks for the id');
  assert.deepEqual(seen[0].params, [now.toISOString(), 'manual', 'postgres']);
});

test('a Postgres insert that returns no id fails loudly instead of writing NaN into the next statement', async () => {
  const db = { driver: 'postgres', prepare: () => ({ get: async () => undefined }) };
  await assert.rejects(() => recordStart(db, { kind: 'manual', now }), (e) => e.code === 'backup_history_unwritable');
});

test('on SQLite the id still comes from lastInsertRowid', async () => {
  const db = { driver: 'sqlite', prepare: () => ({ run: async () => ({ changes: 1, lastInsertRowid: 9 }) }) };
  assert.equal(await recordStart(db, { kind: 'manual', now }), 9);
});

test('the finish statement carries every column a run has, and null for what a failed run lacks', async () => {
  const calls = [];
  const db = { driver: 'postgres', prepare: (sql) => ({ run: async (...p) => { calls.push({ sql, p }); return { changes: 1 }; } }) };
  await recordFinish(db, 7, { finished_at: now.toISOString(), status: 'failed', error: '22P02' });
  assert.match(calls[0].sql, /UPDATE backup_runs/);
  assert.equal(calls[0].p.length, 8, 'seven values and the id');
  assert.equal(calls[0].p[2], null, 'a failed run has no file');
  assert.equal(calls[0].p[7], 7, 'the row it updates');
});
