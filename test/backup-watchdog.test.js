// A backup that dies in the middle leaves a row saying 'running' and nothing else. failStaleRuns
// existed for exactly that and nothing called it: a manual run started 2026-12-18T17:20Z was still
// 'running' three days later, and the only place it showed was the screen - a person had to open a
// page to learn the installation had no fresh backup. This measures the thing that calls it.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-backup-watchdog-${Date.now()}.db`);
const { openDb, withConnection } = await import('../src/db.js');
const B = await import('../src/backup.js');

const db = await openDb(process.env.DATABASE_URL || process.env.QAYD_DB);

const insertRun = async (startedAt, status = 'running') => await withConnection(db, async () => {
  const info = await db.prepare(`INSERT INTO backup_runs (started_at, kind, status, engine) VALUES (?, 'manual', ?, ?)`)
    .run(startedAt, status, db.driver);
  return Number(info.lastInsertRowid);
});
const readRun = async (id) => await withConnection(db, () => db.prepare('SELECT * FROM backup_runs WHERE id = ?').get(id));

test('a run that never finished is failed by the watchdog, with the reason', async () => {
  const now = new Date('2026-12-23T00:00:00.000Z');
  const stuck = await insertRun(new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString());
  const fresh = await insertRun(new Date(now.getTime() - 5 * 60 * 1000).toISOString());

  const watchdog = B.startBackupWatchdog(db, { now: () => now, intervalMs: 60 * 60 * 1000 });
  const failed = await watchdog.ready;
  watchdog.stop();

  assert.equal(failed, 1, `the watchdog failed ${failed} runs`);
  const stuckAfter = await readRun(stuck);
  assert.equal(stuckAfter.status, 'failed', 'the run that never finished is still running');
  assert.equal(String(stuckAfter.error), B.STALE_RUN_REASON, 'and it says why');
  assert.ok(stuckAfter.finished_at, 'with the time it was given up on');
  const freshAfter = await readRun(fresh);
  assert.equal(freshAfter.status, 'running', 'a run that started five minutes ago was failed too early');
});

test('a run that finished is not touched', async () => {
  const now = new Date('2026-12-23T01:00:00.000Z');
  const done = await insertRun(new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(), 'ok');
  const watchdog = B.startBackupWatchdog(db, { now: () => now, intervalMs: 60 * 60 * 1000 });
  await watchdog.ready;
  watchdog.stop();
  const after = await readRun(done);
  assert.equal(after.status, 'ok', 'a finished run was rewritten by the watchdog');
});

test.after(async () => { try { await db.close(); } catch { /* already closed */ } });
