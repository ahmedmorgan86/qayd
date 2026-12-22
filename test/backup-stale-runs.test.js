// A backup writes its history row as 'running' and finishes it in a catch. A row that stays
// 'running' therefore means the process ended before any catch could run - not a swallowed
// exception. Production carried one from 2026-12-18T17:20:55Z for three days, and every later
// reader of the history had to explain it. The rule: a run older than an hour that never recorded
// a finish is failed, with the reason written down, the next time a backup starts.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-staleruns-${Date.now()}.db`);

const { openDb } = await import('../src/db.js');
const { failStaleRuns, STALE_RUN_AFTER_MS } = await import('../src/backup.js');

test('a run that never recorded a finish is failed, and a run still inside the hour is left alone', { timeout: 60000 }, async () => {
  const db = await openDb(process.env.DATABASE_URL || process.env.QAYD_DB);
  try {
    const now = new Date('2026-12-22T09:30:00.000Z');
    const old = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const fresh = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
    const insert = db.prepare("INSERT INTO backup_runs (started_at, kind, status, engine) VALUES (?, 'manual', 'running', ?)");
    await insert.run(old, db.driver);
    await insert.run(fresh, db.driver);
    const done = db.prepare("INSERT INTO backup_runs (started_at, kind, status, engine) VALUES (?, 'manual', 'ok', ?)");
    // A distinct, older start: two rows sharing a timestamp come back in either order, and a test
    // that reads them positionally would then fail on one engine and pass on the other.
    await done.run(new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000).toISOString(), db.driver);

    const swept = await failStaleRuns(db, { now });
    assert.equal(swept, 1, 'exactly the run older than the hour is swept');

    const rows = await db.prepare('SELECT started_at, status, finished_at, error FROM backup_runs ORDER BY started_at').all();
    const [finished, stale, stillRunning] = rows;
    assert.equal(stale.status, 'failed');
    assert.ok(stale.finished_at, 'a failed run carries the time it was swept');
    assert.match(String(stale.error), /never recorded a finish/, 'and says why, not just that it failed');
    assert.equal(finished.status, 'ok', 'a finished run is not touched');
    assert.equal(stillRunning.status, 'running', 'a run inside the hour may still be working');
    assert.equal(STALE_RUN_AFTER_MS, 60 * 60 * 1000, 'the hour is the rule, not a number in the caller');
  } finally {
    await db.close();
  }
});
