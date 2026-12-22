// A failed copy used to be a row on a page nobody opened. The alert has to answer three questions
// from the same index the screen reads: is the newest attempt a failure, how old is the last good
// copy, and is there anything to say at all. A monitor reads /api/health's `backup.problem`; this
// measures the function behind it, including the case that must stay quiet.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-backup-alert-${Date.now()}.db`);
const { openDb, withConnection } = await import('../src/db.js');
const B = await import('../src/backup.js');

const db = await openDb(process.env.DATABASE_URL || process.env.QAYD_DB);

const addRun = async ({ started, finished = null, status = 'ok', kind = 'scheduled', error = null }) =>
  await withConnection(db, async () => {
    const info = await db.prepare(`INSERT INTO backup_runs (started_at, finished_at, kind, status, engine, error)
                                   VALUES (?, ?, ?, ?, ?, ?)`)
      .run(started, finished, kind, status, db.driver, error);
    return Number(info.lastInsertRowid);
  });

const NOW = new Date('2026-12-23T00:00:00.000Z');
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600000).toISOString();
const configured = { key: 'test-key', dir: '/tmp', hour: 2, keep: 7, rescueKeep: 3 };

test('a failure newer than the last good copy is what the alert names', async () => {
  await addRun({ started: hoursAgo(20), finished: hoursAgo(20), status: 'ok' });
  await addRun({ started: hoursAgo(4), finished: hoursAgo(4), status: 'failed', error: 'disk full' });
  const alert = await B.backupAlert(db, { now: NOW, config: configured });
  assert.equal(alert.problem, 'failed');
  assert.equal(alert.failed_since_ok, true);
  assert.match(alert.last_failure_error, /disk full/);
  const line = B.backupAlertLine(alert);
  assert.ok(line && /failed/.test(line) && /disk full/.test(line), `the health line was ${line}`);
});

test('a good copy that is a day and a half old is stale, and the age is in hours', async () => {
  await withConnection(db, () => db.prepare('DELETE FROM backup_runs').run());
  await addRun({ started: hoursAgo(41), finished: hoursAgo(41), status: 'ok' });
  const alert = await B.backupAlert(db, { now: NOW, config: configured });
  assert.equal(alert.age_hours, 41);
  assert.equal(alert.problem, 'stale');
  assert.match(B.backupAlertLine(alert), /41 hours old/);
});

test('a copy written five hours ago says nothing at all', async () => {
  await withConnection(db, () => db.prepare('DELETE FROM backup_runs').run());
  await addRun({ started: hoursAgo(5), finished: hoursAgo(5), status: 'ok' });
  const alert = await B.backupAlert(db, { now: NOW, config: configured });
  assert.equal(alert.age_hours, 5);
  assert.equal(alert.problem, null, 'a healthy installation raised an alert');
  assert.equal(B.backupAlertLine(alert), null);
});

test('a failure that the last good copy already answered is not an open question', async () => {
  await withConnection(db, () => db.prepare('DELETE FROM backup_runs').run());
  await addRun({ started: hoursAgo(30), finished: hoursAgo(30), status: 'failed', error: 'old failure' });
  await addRun({ started: hoursAgo(6), finished: hoursAgo(6), status: 'ok' });
  const alert = await B.backupAlert(db, { now: NOW, config: configured });
  assert.equal(alert.failed_since_ok, false);
  assert.equal(alert.problem, null);
});

test('an installation with no key and no runs is a choice, not a failure', async () => {
  await withConnection(db, () => db.prepare('DELETE FROM backup_runs').run());
  const alert = await B.backupAlert(db, { now: NOW, config: { key: null, dir: '/tmp', hour: 2, keep: 7, rescueKeep: 3 } });
  assert.equal(alert.problem, null);
  assert.equal(B.backupAlertLine(alert), null);
});

test('runs that were attempted and none that succeeded is its own problem', async () => {
  await withConnection(db, () => db.prepare('DELETE FROM backup_runs').run());
  await addRun({ started: hoursAgo(3), finished: hoursAgo(3), status: 'failed', error: 'key missing' });
  const alert = await B.backupAlert(db, { now: NOW, config: configured });
  assert.equal(alert.problem, 'failed');
  await withConnection(db, () => db.prepare('DELETE FROM backup_runs').run());
  await addRun({ started: hoursAgo(3), finished: hoursAgo(3), status: 'running' });
  const alert2 = await B.backupAlert(db, { now: NOW, config: configured });
  assert.equal(alert2.problem, 'never', `an installation that never succeeded answered ${alert2.problem}`);
});

test.after(async () => { try { await db.close(); } catch { /* already closed */ } });
