// Restore a Qayd backup into a PostgreSQL database, as the owner.
//
// The app restores SQLite itself. Postgres is different on purpose: the ledger triggers
// refuse a delete of a posted entry, and row level security is FORCED, so the app role
// cannot replace the books. The owner can, with both switched off for the length of one
// transaction - which is exactly what this script does, and nothing else does.
//
//   DATABASE_URL='postgres://owner@host/db?sslmode=require' \
//   QAYD_BACKUP_KEY='the passphrase' \
//   node scripts/restore.mjs --file data/backups/qayd-20261218T020000-scheduled-ab12cd.qayd
//
// A rescue snapshot of what is in the database right now is written beside the file before
// anything is changed, so the restore itself can be undone.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { openDb } from '../src/db.js';
import { BACKUP_FORMAT, acquireRestoreLock, chunkRows, decryptBuffer, dumpDatabase, encryptBuffer, orderTablesByForeignKeys, readDump, releaseRestoreLock } from '../src/backup.js';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : '';
};

const file = arg('file');
if (!file) {
  console.error('usage: node scripts/restore.mjs --file <backup.qayd>');
  process.exit(2);
}
// The owner's connection, from one variable or from its parts: a host that names its database by
// PGHOST and PGPASSWORD is the same database, and a restore that refused there would be refusing on
// a technicality at the moment somebody needs it.
const { resolveDatabaseUrl } = await import('../src/db.js');
const ownerUrl = resolveDatabaseUrl(process.env);
if (!ownerUrl) {
  console.error('DATABASE_URL (or PGHOST/PGUSER/PGPASSWORD/PGDATABASE) must point at the database, as its owner.');
  process.exit(2);
}
process.env.DATABASE_URL = ownerUrl;
const key = process.env.QAYD_BACKUP_KEY || '';
if (!key) {
  console.error('QAYD_BACKUP_KEY must hold the passphrase the file was written with.');
  process.exit(2);
}
if (!fs.existsSync(file)) {
  console.error(`no such file: ${file}`);
  process.exit(2);
}

// The same marker the app's restore writes: one restore at a time per backup directory, whoever
// starts it. This script runs as the owner and commits its own transaction, so two of these at once
// is not the "half loaded" case - it is one COMMIT landing on top of another, which no rollback
// undoes. The marker is released on exit, including the exits below that leave with a code.
let lock;
try {
  lock = acquireRestoreLock({ dir: path.dirname(file) }, new Date());
} catch (error) {
  console.error(error && error.message || error);
  process.exit(2);
}
process.on('exit', () => { try { releaseRestoreLock(lock); } catch { /* nothing left to do */ } });

// A restore is one connection from start to end, which is the case QAYD_SINGLE_CLIENT exists
// for: the app's Postgres handle otherwise refuses a statement made outside withConnection(),
// and this script cannot run its work inside a tenant-scoped transaction.
process.env.QAYD_SINGLE_CLIENT = '1';
const db = await openDb();
if (db.driver !== 'postgres') {
  console.error('this script is for PostgreSQL; on SQLite the app restores from its own screen.');
  process.exit(2);
}

const dump = readDump(zlib.gunzipSync(decryptBuffer(fs.readFileSync(file), key)));

// Rescue first. The snapshot carries the same passphrase, so it opens the same way.
const now = new Date();
const rescueName = `qayd-${now.toISOString().replaceAll(':', '').replaceAll('-', '').slice(0, 15)}-rescue-${Math.random().toString(16).slice(2, 8)}.qayd`;
const rescuePath = path.join(path.dirname(file), rescueName);
// The rescue read needs a transaction of its own: the dump opens a savepoint per table, and a
// savepoint outside a transaction is refused with 25P01. Read only and repeatable, so the copy
// is one consistent moment.
await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
let current;
try { current = await dumpDatabase(db, now, { allowEmpty: true }); } finally { await db.exec('COMMIT'); }
fs.writeFileSync(rescuePath, encryptBuffer(zlib.gzipSync(Buffer.from(JSON.stringify(current), 'utf8')), key), { mode: 0o600 });
console.log(`rescue snapshot: ${rescuePath}`);

const quoteIdent = (name) => `"${String(name).replaceAll('"', '""')}"`;
const bindable = (value) => (value === null || value === undefined ? null : (typeof value === 'object' ? JSON.stringify(value) : value));

const existing = new Set((await db.prepare(`SELECT table_name AS name FROM information_schema.tables
                                             WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`).all())
  .map((r) => r.name));

// A dump carries rows, not the schema. So a database that has not been migrated yet has nowhere to
// put them, and the old code answered that by loading the tables it could find - none of them on an
// empty database - printing "restored 0 rows" and committing. That is a false success at the worst
// possible moment: somebody restoring after a disaster reads "restored" and stops, on an empty
// database. A restore either puts the whole file back or does nothing at all.
const dumpTables = Object.keys(dump.tables).filter((name) => name !== 'sessions');
const missing = dumpTables.filter((name) => !existing.has(name));
if (!dumpTables.length) {
  console.error('this file has no tables in it, so there is nothing to restore: it is not a Qayd backup, or it was written by a version that could not read the database.');
  process.exit(1);
}
if (missing.length) {
  console.error(`refusing to restore: the file has ${dumpTables.length} tables and this database is missing ${missing.length} of them.`);
  console.error(`missing: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? `, and ${missing.length - 20} more` : ''}`);
  console.error('run the migrations first (node scripts/migrate.mjs as the owner), then restore. Nothing was changed.');
  process.exit(1);
}
const tables = dumpTables;

await db.exec('BEGIN');
try {
  // The owner may switch both guards off for the length of this transaction. They come
  // back on before the commit, and the rollback restores them if anything throws.
  await db.exec('SET LOCAL row_security = off');
  for (const name of tables) await db.exec(`ALTER TABLE ${quoteIdent(name)} DISABLE TRIGGER USER`);
  // A table with row level security FORCED is subject to its policy even for its own owner, and
  // with row_security switched off Postgres answers that with an error rather than a bypass - so
  // the restore would stop at the first such table. The force comes off for the length of this
  // transaction and goes back on before the commit; a rollback would put it back too, because DDL
  // here is transactional. The revokes the migrations place on audit_log and journal_lines name
  // qayd_app, not the owner, so the owner writes those rows without touching a grant.
  const forced = new Set((await db.prepare(`SELECT c.relname AS name FROM pg_class c
                                              JOIN pg_namespace n ON n.oid = c.relnamespace
                                             WHERE n.nspname = 'public' AND c.relkind = 'r'
                                               AND c.relrowsecurity AND c.relforcerowsecurity`).all()).map((r) => r.name));
  for (const name of tables) if (forced.has(name)) await db.exec(`ALTER TABLE ${quoteIdent(name)} NO FORCE ROW LEVEL SECURITY`);
  for (const name of tables) await db.exec(`DELETE FROM ${quoteIdent(name)}`);
  // A CHECK constraint that is NOT VALID in production allows the rows already there and refuses the
  // same rows when they are inserted again - which is exactly what a restore does. The payroll
  // entries of 30 Nov (source 'payroll', source_id null) sit behind one of those, so the load
  // stopped there. Every check on these tables is dropped for the load and put back afterwards:
  // valid if the rows satisfy it, NOT VALID - and named in the report - if they do not. Re-adding
  // every one as NOT VALID would leave a restored database weaker than production without saying
  // so; re-adding every one as valid would refuse the file.
  const checks = await db.prepare(`SELECT c.conname AS name, n.nspname || '.' || cl.relname AS table_name,
                                          pg_get_constraintdef(c.oid) AS def
                                     FROM pg_constraint c
                                     JOIN pg_class cl ON cl.oid = c.conrelid
                                     JOIN pg_namespace n ON n.oid = cl.relnamespace
                                    WHERE c.contype = 'c' AND n.nspname = 'public'
                                      AND cl.relname = ANY(?)`).all(tables);
  for (const c of checks) await db.exec(`ALTER TABLE ${c.table_name} DROP CONSTRAINT ${quoteIdent(c.name)}`);
  // Rows go in parents first: a foreign key is checked as the row lands here, so the file's own
  // table order is not enough (document_lines arrived before documents and the load stopped).
  const fks = await db.prepare(`SELECT tc.table_name AS child, ccu.table_name AS parent
                                  FROM information_schema.table_constraints tc
                                  JOIN information_schema.constraint_column_usage ccu
                                    ON ccu.constraint_name = tc.constraint_name
                                   AND ccu.constraint_schema = tc.constraint_schema
                                 WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`).all();
  const order = orderTablesByForeignKeys(tables, fks);
  let written = 0;
  for (const name of order) {
    const rows = dump.tables[name];
    if (!rows.length) continue;
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const tuple = `(${columns.map(() => '?').join(', ')})`;
    for (const chunk of chunkRows(rows, columns.length)) {
      const sql = `INSERT INTO ${quoteIdent(name)} (${columns.map(quoteIdent).join(', ')})
                   VALUES ${chunk.map(() => tuple).join(', ')}`;
      await db.prepare(sql).run(...chunk.flatMap((row) => columns.map((c) => bindable(row[c]))));
      written += chunk.length;
    }
  }
  const weakened = [];
  for (const c of checks) {
    // pg_get_constraintdef carries the constraint's own NOT VALID with it, so re-adding it verbatim
    // would put a not-validated constraint back without ever trying to validate it - and a restore
    // would report a clean load while the payroll check sat there unvalidated. The flag is stripped
    // here and added back only when the rows really do break it.
    const def = String(c.def).replace(/\s+NOT\s+VALID\s*$/i, '');
    await db.exec('SAVEPOINT check_back');
    try {
      await db.exec(`ALTER TABLE ${c.table_name} ADD CONSTRAINT ${quoteIdent(c.name)} ${def}`);
      await db.exec('RELEASE SAVEPOINT check_back');
    } catch {
      // The rows in the file break this constraint. It goes back exactly as production has it - not
      // validated - and the restore says which one, because that is a fact about the data.
      await db.exec('ROLLBACK TO SAVEPOINT check_back');
      await db.exec('RELEASE SAVEPOINT check_back');
      await db.exec(`ALTER TABLE ${c.table_name} ADD CONSTRAINT ${quoteIdent(c.name)} ${def} NOT VALID`);
      weakened.push(`${c.table_name}.${c.name}`);
    }
  }
  for (const name of tables) if (forced.has(name)) await db.exec(`ALTER TABLE ${quoteIdent(name)} FORCE ROW LEVEL SECURITY`);
  for (const name of tables) await db.exec(`ALTER TABLE ${quoteIdent(name)} ENABLE TRIGGER USER`);
  await db.exec('COMMIT');
  console.log(`restored ${written} rows from ${path.basename(file)} (written ${dump.at})`);
  if (weakened.length) {
    console.log(`checks put back as NOT VALID, because the file's rows break them: ${weakened.join(', ')}`);
  }
} catch (error) {
  await db.exec('ROLLBACK');
  console.error('restore failed, nothing was changed:', error && error.message || error);
  process.exit(1);
} finally {
  await db.close();
}
if (dump.format !== BACKUP_FORMAT) {
  console.error('unexpected format');
  process.exit(1);
}
