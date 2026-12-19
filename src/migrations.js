// Numbered migrations, applied once, in order, inside a transaction, and never edited afterwards.
//
// The schema file is written with CREATE TABLE IF NOT EXISTS, which is right for a fresh database
// and useless for one that already exists: it never adds a column to a table that is already there.
// That is how production ended up with a payroll_runs table missing employer_insurance_cents while
// the file and the SQLite schema both had it, and how the payroll screen answered a generic
// "تعذر ترحيل المرتب" for a column that was simply not there. Every schema change from now on is a
// numbered file in migrations/ that runs exactly once.
//
// Rules the runner enforces:
//   * a file that has already been applied is never applied again;
//   * a file whose contents changed after it was applied is a loud failure, not a quiet pass:
//     someone edited history, and the databases that ran the old version and the ones that would
//     run the new one no longer agree;
//   * the whole run holds one advisory lock, so two instances booting at the same moment cannot
//     both apply the same file;
//   * each file runs in its own transaction: a failing migration leaves nothing half-applied.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));
const NAME = /^(\d{3,})_([a-z0-9_]+)\.sql$/i;
const LOCK_KEY = 'qayd:migrations';

export function listMigrations(dir = MIGRATIONS_DIR) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => NAME.test(f)).sort();
  return files.map((f) => {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    return {
      version: f.replace(/\.sql$/i, ''),
      number: Number(f.match(NAME)[1]),
      sql,
      checksum: crypto.createHash('sha256').update(sql).digest('hex'),
    };
  });
}

// What to do, decided with no database in it so a test can hold it to account.
export function planMigrations(migrations, applied) {
  const pending = [];
  const changed = [];
  for (const m of migrations) {
    const was = applied.get(m.version);
    if (was === undefined) pending.push(m);
    else if (String(was) !== m.checksum) changed.push(m.version);
  }
  return { pending, changed };
}

// Runs against a pg Client (one connection for the whole run, because the lock is session-level).
export async function runMigrations(client, { dir = MIGRATIONS_DIR, log = () => {} } = {}) {
  const q = (sql, params) => client.query(sql, params).then((r) => r.rows);
  try {
    await q(`CREATE TABLE IF NOT EXISTS schema_migrations (
               version    TEXT PRIMARY KEY,
               applied_at TEXT NOT NULL,
               checksum   TEXT NOT NULL)`);
  } catch (err) {
    // The app connects as a role that may not own the schema. The history table is created once, by
    // the owner, together with the first migration; after that the app only reads it and appends to
    // it. A permission error here is not a failure if the table is already there, and the SELECT
    // below is what decides that: if it is genuinely absent, the read fails with its own message.
    if (!/permission denied|must be owner/i.test(String(err && err.message))) throw err;
  }
  const migrations = listMigrations(dir);
  if (!migrations.length) return { applied: [], pending: 0 };

  // One lock for the whole run. pg_advisory_lock waits rather than failing, so a second instance
  // booting at the same time simply waits for the first to finish and then finds nothing to do.
  await q('SELECT pg_advisory_lock(hashtext($1))', [LOCK_KEY]);
  try {
    const rows = await q('SELECT version, checksum FROM schema_migrations');
    const applied = new Map(rows.map((r) => [String(r.version), String(r.checksum)]));
    const plan = planMigrations(migrations, applied);
    if (plan.changed.length) {
      throw new Error(`migrations: ${plan.changed.join(', ')} changed after being applied. `
        + 'A migration is append-only: restore the file and add a new numbered migration instead.');
    }
    const done = [];
    for (const m of plan.pending) {
      await q('BEGIN');
      try {
        await q(m.sql);
        await q('INSERT INTO schema_migrations (version, applied_at, checksum) VALUES ($1, $2, $3)',
          [m.version, new Date().toISOString(), m.checksum]);
        await q('COMMIT');
      } catch (err) {
        try { await q('ROLLBACK'); } catch { /* the transaction is already gone */ }
        throw new Error(`migration ${m.version} failed: ${err && err.message ? err.message : err}`);
      }
      done.push(m.version);
      log(`migrations: applied ${m.version}`);
    }
    return { applied: done, pending: plan.pending.length };
  } finally {
    try { await q('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]); } catch { /* connection gone */ }
  }
}
