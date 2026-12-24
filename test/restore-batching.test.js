// A restore writes its rows in batches, not one INSERT per row. The number of statements is what
// a restore costs on a hosted database, where every statement is a round trip: 2197 rows one at a
// time was over a hundred seconds. These tests hold the batch shape, because a restore that quietly
// went back to one statement per row would still restore correctly - just far too slowly to use.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { chunkRows, MAX_BOUND_PARAMETERS } = await import('../src/backup.js');

test('every row lands in exactly one chunk, in order', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i }));
  const chunks = chunkRows(rows, 3, 60);
  assert.equal(chunks.flat().length, rows.length);
  assert.deepEqual(chunks.flat().map((r) => r.id), rows.map((r) => r.id));
});

test('no chunk asks for more bound parameters than the database accepts', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: i }));
  for (const columns of [1, 3, 17, 60]) {
    for (const chunk of chunkRows(rows, columns, 100)) {
      assert.ok(chunk.length * columns <= 100, `${chunk.length} rows x ${columns} columns`);
    }
  }
});

test('a row wider than the budget still gets its own chunk rather than none', () => {
  const rows = [{ a: 1 }, { a: 2 }];
  const chunks = chunkRows(rows, 200, 100);
  assert.equal(chunks.length, 2);
  assert.equal(chunks.flat().length, 2);
});

test('a production-sized dump is a handful of statements, not thousands', () => {
  // 2197 rows over a wide table is the shape of the 24 Dec production backup.
  const rows = Array.from({ length: 2197 }, (_, i) => ({ id: i }));
  const chunks = chunkRows(rows, 12);
  assert.ok(chunks.length <= 5, `${chunks.length} statements for 2197 rows`);
  assert.ok(chunks[0].length * 12 <= MAX_BOUND_PARAMETERS);
});

test('an empty table produces no statement at all', () => {
  assert.deepEqual(chunkRows([], 5), []);
});
