// The lock that took a CI job down before its first test.
//
// openSqlite() switched to WAL as its first statement, and a WAL switch needs an exclusive lock for
// a moment. With the whole suite running in parallel on a container filesystem, test/aging.test.js
// hit that moment and died with "database is locked" - a red job on a commit that only added a
// document. The connection now waits for the lock instead of giving up on it, so this holds the
// mechanism: a busy handler is installed before anything else runs, and the database is in WAL.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-busy-${Date.now()}.db`);
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0'; // its own port, and closed below: a server left listening keeps the run open
delete process.env.QAYD_SEED;
delete process.env.DATABASE_URL;

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('the SQLite connection waits for a lock instead of failing on it', async (t) => {
  if (db.driver !== 'sqlite') return t.skip('this holds the SQLite connection only');
  const timeout = await db.prepare('PRAGMA busy_timeout').get();
  assert.equal(Number(timeout.timeout), 5000, 'no busy handler: a second connection fails at once instead of waiting');
  const mode = await db.prepare('PRAGMA journal_mode').get();
  assert.equal(String(mode.journal_mode).toLowerCase(), 'wal', 'the database is not in WAL');
});
