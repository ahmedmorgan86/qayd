// The two background workers, run the way production runs them: on Postgres, with no dedicated
// connection and no request in scope. That is the shape that broke: both queried outside
// withConnection(), the driver refused every statement ("the tenant would be undefined"), and the
// WhatsApp queue and the scheduled backup failed on every tick for eighteen hours while every test
// stayed green, because the test harness runs with QAYD_SINGLE_CLIENT=1 and the guard never fired.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

// Before anything imports the database: no single connection, so a query outside a connection is
// the error production sees.
delete process.env.QAYD_SINGLE_CLIENT;
process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-workers-${Date.now()}.db`);
process.env.QAYD_BACKUP_KEY = crypto.randomBytes(32).toString('base64');
process.env.QAYD_BACKUP_DIR = path.join(os.tmpdir(), `qayd-workers-backups-${Date.now()}`);
process.env.QAYD_BACKUP_HOUR = '0';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { withConnection } = await import('../src/db.js');
const { startWorker } = await import('../src/whatsapp.js');
const { startBackupScheduler, backupConfig } = await import('../src/backup.js');

const postgres = db.driver === 'postgres';
const quiet = async (fn) => {
  const errors = [];
  const orig = console.error;
  console.error = (...a) => { errors.push(a.map(String).join(' ')); };
  try { await fn(); } finally { console.error = orig; }
  return errors;
};

test('a query outside a connection is refused on Postgres, which is why the workers broke', { skip: !postgres && 'SQLite has no tenant guard to trip' }, async () => {
  await assert.rejects(() => db.prepare('SELECT id FROM companies').all(),
    /outside withConnection/);
});

test('the WhatsApp worker runs a tick without the tenant error', async () => {
  // A provider that is configured, so the tick does not return early and actually reaches the
  // database. Nothing is sent: the queue is empty.
  const worker = startWorker(db, { intervalMs: 3600000, config: { url: 'http://127.0.0.1:1', token: 'x', session: 'probe' } });
  try {
    const errors = await quiet(() => worker.tick());
    assert.deepEqual(errors.filter((e) => /outside withConnection|tenant would be undefined/.test(e)), [],
      `the worker failed: ${errors.join(' | ')}`);
  } finally {
    worker.stop();
  }
});

test('the scheduled backup runs a tick and records a run instead of failing every five minutes', async () => {
  const config = backupConfig();
  assert.ok(config.key, 'the test set an encryption key');
  const scheduler = startBackupScheduler(db, { config, intervalMs: 3600000 });
  assert.ok(scheduler, 'the scheduler starts when a key is set');
  try {
    const errors = await quiet(() => scheduler.tick());
    assert.deepEqual(errors.filter((e) => /outside withConnection|tenant would be undefined/.test(e)), [],
      `the scheduler failed: ${errors.join(' | ')}`);
  } finally {
    scheduler.stop();
  }
  // A run is in the history, and it says what happened: the point is that the tick reached the
  // database and recorded a result rather than dying before it could.
  const runs = await withConnection(db, () => db.prepare('SELECT kind, status, error FROM backup_runs ORDER BY id DESC LIMIT 1').all());
  assert.equal(runs.length, 1, 'the scheduler wrote a history row');
  assert.equal(runs[0].kind, 'scheduled');
  assert.ok(['ok', 'failed'].includes(runs[0].status), `unexpected status ${runs[0].status}`);
  if (runs[0].status === 'failed') {
    assert.ok(!/outside withConnection/.test(String(runs[0].error)), `the run failed on the tenant guard: ${runs[0].error}`);
  }
});
