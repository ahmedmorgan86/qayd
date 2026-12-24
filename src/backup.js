// Backups: a copy of the whole installation, encrypted, written on a schedule, and
// restorable from inside the app.
//
// Three decisions worth stating, because each one is a promise to the person who owns
// the books:
//
//  · A backup is never written unencrypted. Without a passphrase the run fails and says
//    so, rather than leaving somebody's ledger in a folder as plain text.
//  · A restore always writes a rescue snapshot of the current data first. Restoring the
//    wrong file is a mistake a person makes once; it must not be the end of the books.
//  · The format is portable: tables and rows as JSON, not a copy of one engine's file.
//    A backup taken on SQLite can be read by the Postgres restore script and the other
//    way round, which is what makes it a backup and not a snapshot of a host.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { put as putRemote, verify as verifyRemote, pruneRemote, remoteConfig } from './backup-remote.js';
import { scryptSync } from 'node:crypto';
import zlib from 'node:zlib';
import { tx, toPg, TENANT_TABLES, withConnection, setPlatformListing } from './db.js';

export const BACKUP_FORMAT = 'qayd-backup-v1';
const MAGIC = Buffer.from('QAYDBK1\n', 'utf8');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
// The index lives with the installation, not with a company: a backup is the whole
// database, and every company in it is in the same file.
export const BACKUP_TABLE = 'backup_runs';
// Sessions are left out on purpose: a backup file that carried live session tokens would
// let whoever holds it sign in as anybody, and a restore has no business reviving them.
// A queue is not a book: a restored backup would carry jobs that were already run, and the worker
// would run them again on the restored data. The queue starts empty after a restore, like sessions.
// The copies themselves are skipped too, and this one is not housekeeping: the copy lives in a
// table now, so a dump that included it would carry every earlier copy inside the new one. The
// second backup would be twice the size of the first, the third twice that again, and a run that
// took a second would take minutes - which is exactly how it was found.
const SKIP_TABLES = new Set([BACKUP_TABLE, 'backup_blobs', 'sessions', 'jobs']);

export class BackupError extends Error {
  constructor(code, messageAr, messageEn) {
    super(messageEn || code);
    this.code = code;
    this.messageAr = messageAr || code;
    this.messageEn = messageEn || code;
  }
}

const clamp = (value, low, high) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return low;
  return Math.min(high, Math.max(low, Math.trunc(n)));
};

// Everything the backup needs to know comes from the environment, so an operator changes
// the schedule by changing a variable and nothing else has to be rebuilt.
export function backupConfig(env = process.env) {
  return {
    dir: env.QAYD_BACKUP_DIR || path.join('data', 'backups'),
    key: env.QAYD_BACKUP_KEY || '',
    hour: clamp(env.QAYD_BACKUP_HOUR ?? 2, 0, 23),
    keep: clamp(env.QAYD_BACKUP_KEEP ?? 7, 1, 90),
    rescueKeep: clamp(env.QAYD_BACKUP_RESCUE_KEEP ?? 3, 1, 30),
    // The parts count as much as the whole: an installation that names its database by PGHOST and
    // PGPASSWORD is on Postgres, and a backup that believed otherwise would describe the wrong engine.
    engine: (env.DATABASE_URL || (env.PGHOST && env.PGDATABASE)) ? 'postgres' : 'sqlite',
  };
}

// ---------- encryption ----------
// scrypt so a weak passphrase still costs an attacker real time, AES-256-GCM so a file
// that was altered on disk is refused instead of restored.
function keyFrom(passphrase, salt) {
  return scryptSync(String(passphrase), salt, 32);
}

export function encryptBuffer(plain, passphrase) {
  if (!passphrase) throw new BackupError('backup_key_missing',
    'لا يوجد مفتاح تشفير، فلا تُكتب نسخة غير مشفرة', 'No encryption key is set, so no unencrypted backup is written');
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(passphrase, salt), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function decryptBuffer(payload, passphrase) {
  if (!passphrase) throw new BackupError('backup_key_missing',
    'اكتب مفتاح التشفير الخاص بالنسخة', 'Type the passphrase this backup was written with');
  if (payload.length < MAGIC.length + SALT_BYTES + IV_BYTES + TAG_BYTES || !payload.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new BackupError('backup_not_a_file', 'هذا ليس ملف نسخة احتياطية من قيد', 'That is not a Qayd backup file');
  }
  let at = MAGIC.length;
  const salt = payload.subarray(at, at += SALT_BYTES);
  const iv = payload.subarray(at, at += IV_BYTES);
  const tag = payload.subarray(at, at += TAG_BYTES);
  const body = payload.subarray(at);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyFrom(passphrase, salt), iv, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    // Wrong passphrase and a tampered file are the same answer to the person: this file
    // cannot be opened with what was typed.
    throw new BackupError('backup_bad_key',
      'المفتاح غير صحيح أو الملف تغيّر بعد كتابته', 'The passphrase is wrong, or the file changed after it was written');
  }
}

// The history row is written on its own connection too. The request that asked for the backup
// owns a transaction, and anything earlier in that request that failed and was caught leaves it
// aborted; the backup must not inherit that. Its own short transaction commits on its own.
async function onOwnConnection(db, fn) {
  if (db.driver !== 'postgres') return await fn(db);
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const writer = {
      driver: 'postgres',
      prepare: (sql) => ({
        get: async (...p) => (await client.query(toPg(sql), p)).rows[0],
        all: async (...p) => (await client.query(toPg(sql), p)).rows,
        run: async (...p) => {
          const r = await client.query(toPg(sql), p);
          return { changes: r.rowCount, lastInsertRowid: r.rows[0] && r.rows[0].id != null ? Number(r.rows[0].id) : undefined };
        },
      }),
    };
    const out = await fn(writer);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* the connection is gone */ }
    throw error;
  } finally {
    client.release();
  }
}

// A dump reads every table, so it runs on its own connection and its own read-only snapshot. Run
// inside the request's transaction it had two faults: a long read held the request's transaction
// open, and one failed statement aborted that transaction so the row written at the end answered
// 25P02. A REPEATABLE READ snapshot also makes the copy consistent: a payment landing halfway
// through cannot appear in one table and miss its entry in another.
async function dumpOnOwnConnection(db, now) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const reader = {
      driver: 'postgres',
      prepare: (sql) => ({ all: async () => (await client.query(sql)).rows }),
      exec: async (sql) => { await client.query(sql); },
    };
    const out = await dumpDatabase(reader, now);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* the connection is gone */ }
    throw error;
  } finally {
    client.release();
  }
}

// ---------- dump / load ----------
const quoteIdent = (name) => `"${String(name).replaceAll('"', '""')}"`;

async function tableNames(db) {
  const rows = db.driver === 'postgres'
    ? await db.prepare(`SELECT table_name AS name FROM information_schema.tables
                         WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`).all()
    : await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all();
  return rows.map((r) => r.name).filter((name) => !SKIP_TABLES.has(name)).sort();
}

// Every table is read inside its own savepoint. Postgres aborts the whole transaction on the first
// failed statement and then answers 25P02 to everything after it, so one unreadable table used to
// turn a backup into "the backup could not be written: 25P02" with no table named. A savepoint per
// table means the failure says which table and why, and the rest of the dump still runs.
export async function dumpDatabase(db, now = new Date(), { allowEmpty = false } = {}) {
  const tables = {};
  let rows = 0;
  const stage = (what, error) => {
    const code = String((error && (error.code || error.message)) || error).slice(0, 120);
    return new BackupError('backup_table_unreadable',
      `تعذرت قراءة ${what} (${code})، فالنسخة ما كانتش هتبقى كاملة`,
      `${what} could not be read (${code}), so the copy would not be complete`);
  };
  let names;
  try {
    names = await tableNames(db);
  } catch (error) {
    throw stage('the list of tables', error);
  }
  // On Postgres every tenant table is behind forced row level security: a read with no
  // `qayd.company_id` set sees nothing, which is how a "successful" backup came out holding
  // 9 rows while one company's chart alone is 220. So the read walks the companies and sets the
  // tenant for each one inside the same read-only snapshot. RLS stays forced and no role with
  // BYPASSRLS is involved.
  const tenantTables = db.driver === 'postgres' ? new Set(TENANT_TABLES) : null;
  let companies = [];
  if (tenantTables) {
    try {
      // The list of companies is the platform owner's read, and it is the whole copy's spine: with
      // row level security on companies and no grant, this returns nothing and the dump is empty
      // while every stage reports success. The grant is transaction-local on this connection.
      companies = (await (async () => {
        await setPlatformListing(db);
        return db.prepare('SELECT id FROM companies ORDER BY id').all();
      })()).map((r) => Number(r.id));
    } catch (error) {
      throw stage('the list of companies', error);
    }
    // A rescue snapshot taken before restoring into an empty database is the one legitimate
    // empty read: refusing it would make the restore impossible on a fresh installation.
    if (!companies.length && !allowEmpty) {
      throw new BackupError('backup_no_companies',
        'لا توجد شركة تُقرأ، فالنسخة ما كانتش هتبقى كاملة',
        'No company could be read, so the copy would not be complete');
    }
  }
  for (const name of names) {
    if (db.driver === 'postgres') {
      // The savepoint is opened inside the guard too: if the transaction was already aborted by
      // something earlier, the refusal has to say so instead of surfacing a bare 25P02.
      try {
        await db.exec('SAVEPOINT qayd_backup_table');
        if (tenantTables && tenantTables.has(name)) {
          const collected = [];
          for (const id of companies) {
            await db.exec(`SET LOCAL qayd.company_id = '${Number(id)}'`);
            collected.push(...await db.prepare(`SELECT * FROM ${quoteIdent(name)} WHERE company_id = ${Number(id)}`).all());
          }
          tables[name] = collected;
          rows += collected.length;
        } else {
          const data = await db.prepare(`SELECT * FROM ${quoteIdent(name)}`).all();
          tables[name] = data;
          rows += data.length;
        }
        await db.exec('RELEASE SAVEPOINT qayd_backup_table');
      } catch (error) {
        try { await db.exec('ROLLBACK TO SAVEPOINT qayd_backup_table'); } catch { /* the transaction is gone */ }
        throw stage(`the table ${name}`, error);
      }
    } else {
      try {
        const data = await db.prepare(`SELECT * FROM ${quoteIdent(name)}`).all();
        tables[name] = data;
        rows += data.length;
      } catch (error) {
        throw stage(`the table ${name}`, error);
      }
    }
  }
  return {
    format: BACKUP_FORMAT,
    at: now.toISOString(),
    engine: db.driver,
    tables,
    rows,
  };
}

// A restore on Postgres checks each foreign key as the row lands, unlike SQLite where the app
// switches the check off for the load. So the tables are put in an order where a parent comes
// before its children. A cycle cannot be ordered, and the rest keeps the file's own order.
export function orderTablesByForeignKeys(tables, fks) {
  const parents = new Map(tables.map((t) => [t, new Set()]));
  for (const { child, parent } of fks) {
    if (child !== parent && parents.has(child) && parents.has(parent)) parents.get(child).add(parent);
  }
  const order = [];
  const placed = new Set();
  const pending = [...tables];
  while (pending.length) {
    const ready = pending.filter((t) => [...parents.get(t)].every((p) => placed.has(p) || p === t));
    if (!ready.length) { order.push(...pending); break; }
    for (const t of ready) { order.push(t); placed.add(t); pending.splice(pending.indexOf(t), 1); }
  }
  return order;
}

// A restore used to write one INSERT per row: 2197 rows meant 2197 round trips, and on a hosted
// database that is minutes, not seconds - at the moment somebody is restoring after a disaster.
// The same rows go in as one statement per chunk instead. Postgres refuses more than 65535 bound
// parameters in a statement, so the chunk is chosen by column count rather than row count.
export const MAX_BOUND_PARAMETERS = 60000;

export function chunkRows(rows, columnCount, maxParameters = MAX_BOUND_PARAMETERS) {
  const perChunk = Math.max(1, Math.floor(maxParameters / Math.max(1, columnCount)));
  const chunks = [];
  for (let i = 0; i < rows.length; i += perChunk) chunks.push(rows.slice(i, i + perChunk));
  return chunks;
}

export function readDump(payload) {
  let parsed;
  try {
    parsed = JSON.parse(payload.toString('utf8'));
  } catch {
    throw new BackupError('backup_corrupt', 'الملف تالف ولا يمكن قراءته', 'The file is damaged and cannot be read');
  }
  if (!parsed || parsed.format !== BACKUP_FORMAT || typeof parsed.tables !== 'object' || parsed.tables === null) {
    throw new BackupError('backup_corrupt', 'محتوى الملف ليس نسخة قيد صحيحة', 'The file does not hold a Qayd backup');
  }
  return parsed;
}

// Rows come back from one engine and may be written into the other, so a boolean becomes
// the number SQLite stores and a number that Postgres returned as a string stays one.
function bindable(value, driver) {
  if (value === true || value === false) return driver === 'postgres' ? value : (value ? 1 : 0);
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

async function clearAndLoad(db, dump) {
  const existing = new Set(await tableNames(db));
  const triggers = db.driver === 'sqlite'
    ? await db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL`).all()
    : [];
  // The tenant triggers refuse a row for any company but the active one, and the ledger
  // triggers refuse a delete of a posted entry. A restore is neither: it is the whole
  // database coming back. They are put back exactly as they were before the first write.
  for (const t of triggers) await db.exec(`DROP TRIGGER IF EXISTS ${quoteIdent(t.name)}`);
  try {
    for (const name of existing) await db.exec(`DELETE FROM ${quoteIdent(name)}`);
    let written = 0;
    for (const [name, rows] of Object.entries(dump.tables)) {
      if (!existing.has(name) || !rows.length) continue;
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      const tuple = `(${columns.map(() => '?').join(', ')})`;
      for (const chunk of chunkRows(rows, columns.length)) {
        const sql = `INSERT INTO ${quoteIdent(name)} (${columns.map(quoteIdent).join(', ')})
                     VALUES ${chunk.map(() => tuple).join(', ')}`;
        await db.prepare(sql).run(...chunk.flatMap((row) => columns.map((c) => bindable(row[c], db.driver))));
        written += chunk.length;
      }
    }
    return written;
  } finally {
    for (const t of triggers) {
      if (t.sql) await db.exec(t.sql);
    }
  }
}

// ---------- index ----------
export async function listBackups(db, limit = 7) {
  return db.prepare(`SELECT id, started_at, finished_at, kind, status, file, bytes, sha256, engine, rows, error
                       FROM ${BACKUP_TABLE} ORDER BY id DESC LIMIT ?`).all(clamp(limit, 1, 100));
}

// Exported for test/backup-history.test.js: the id has to come back from Postgres as well as
// from SQLite, and the two engines answer differently.
export async function recordStart(db, { kind, now }) {
  // Postgres has no lastInsertRowid: an INSERT without RETURNING hands back no rows, so the id
  // came through as NaN and the next statement was rejected with 22P02.
  if (db.driver === 'postgres') {
    const row = await db.prepare(`INSERT INTO ${BACKUP_TABLE} (started_at, kind, status, engine)
                                  VALUES (?, ?, 'running', ?) RETURNING id`).get(now.toISOString(), kind, db.driver);
    const id = Number(row && row.id);
    if (!Number.isFinite(id)) {
      throw new BackupError('backup_history_unwritable',
        'تعذر تسجيل النسخة في السجل (لم يرجع رقم الصف)', 'The backup could not be recorded (no row id came back)');
    }
    return id;
  }
  const info = await db.prepare(`INSERT INTO ${BACKUP_TABLE} (started_at, kind, status, engine)
                                 VALUES (?, ?, 'running', ?)`).run(now.toISOString(), kind, db.driver);
  return Number(info.lastInsertRowid);
}

export async function recordFinish(db, id, fields) {
  await db.prepare(`UPDATE ${BACKUP_TABLE}
                       SET finished_at = ?, status = ?, file = ?, bytes = ?, sha256 = ?, rows = ?, error = ?
                     WHERE id = ?`).run(fields.finished_at, fields.status, fields.file ?? null,
    fields.bytes ?? null, fields.sha256 ?? null, fields.rows ?? null, fields.error ?? null, id);
}

// A row that never left 'running' is not a swallowed error: every failing path in createBackup
// records 'failed'. It is a process that ended before the catch - a deploy, a restart, a kill. The
// row then sits in the history for ever, and whoever reads it has to guess. So the rule is written
// here, once: a run older than an hour with no finish is failed, with the reason, the next time a
// backup starts. Found on production on 2026-12-22: a manual run started 2026-12-18T17:20:55Z was
// still 'running' three days later, and a deploy landed eight minutes after it began.
export const STALE_RUN_AFTER_MS = 60 * 60 * 1000;
export const STALE_RUN_REASON = 'stale: the run never recorded a finish (the process ended during the backup)';

export async function failStaleRuns(db, { now = new Date(), olderThanMs = STALE_RUN_AFTER_MS } = {}) {
  const cutoff = new Date(now.getTime() - olderThanMs).toISOString();
  const info = await db.prepare(`UPDATE ${BACKUP_TABLE}
                                    SET status = 'failed', finished_at = ?, error = ?
                                  WHERE status = 'running' AND started_at < ?`)
    .run(now.toISOString(), STALE_RUN_REASON, cutoff);
  return Number(info && info.changes ? info.changes : 0);
}

// Two runs inside the same second are two files, not one overwriting the other: the
// random tail is what keeps a quick second click from erasing the copy just written.
const fileName = (at, kind) => `qayd-${at.replaceAll(':', '').replaceAll('-', '').slice(0, 15)}-${kind}-${crypto.randomBytes(3).toString('hex')}.qayd`;

// ---------- create ----------
export async function createBackup(db, { kind = 'manual', now = new Date(), config = backupConfig() } = {}) {
  if (!config.key) {
    throw new BackupError('backup_key_missing',
      'التشفير غير مهيأ: عيّن QAYD_BACKUP_KEY أولًا، فلن تُكتب نسخة مكشوفة',
      'Encryption is not configured: set QAYD_BACKUP_KEY first; no unprotected backup is written');
  }
  // Before this run writes its own row: anything left running from a process that ended is closed,
  // so the history never grows a row that lies about a backup still being in progress.
  try {
    await onOwnConnection(db, (h) => failStaleRuns(h, { now }));
  } catch { /* the sweep is housekeeping; a backup is not refused because it could not run */ }
  // The history row is written first. If that fails, the whole run fails, and the reason has to be
  // the one Postgres gave: "25P02" on its own is a transaction that was already aborted, and the
  // person reading it learns nothing.
  let id;
  try {
    id = await onOwnConnection(db, (h) => recordStart(h, { kind, now }));
  } catch (error) {
    const why = String((error && (error.code || error.message)) || error).slice(0, 160);
    throw new BackupError('backup_history_unwritable',
      `تعذر تسجيل النسخة في السجل (${why})`, `The backup could not be recorded (${why})`);
  }
  try {
    const dump = db.driver === 'postgres' ? await dumpOnOwnConnection(db, now) : await dumpDatabase(db, now);
    const plain = zlib.gzipSync(Buffer.from(JSON.stringify(dump), 'utf8'), { level: 9 });
    const sealed = encryptBuffer(plain, config.key);
    fs.mkdirSync(config.dir, { recursive: true });
    const name = fileName(now.toISOString(), kind);
    const file = path.join(config.dir, name);
    fs.writeFileSync(file, sealed, { mode: 0o600 });
    const sha256 = crypto.createHash('sha256').update(sealed).digest('hex');
    // The file on disk is not the backup. It is the copy that will be gone on the next deploy, so
    // the run is not finished until the same bytes are on the durable target and read back with the
    // same hash. A target that took the bytes but cannot prove it is a failed run, not a green one:
    // the failure belongs in the index where a monitor reads it, not in a log line.
    const remote = await onOwnConnection(db, (h) => putRemote(h, { runId: id, name, body: sealed, sha256 }, remoteConfig()));
    if (!remote.verified) {
      throw new BackupError('backup_unverified',
        'النسخة اتكتبت بس مش متأكد إنها محفوظة بره الحاوية',
        'The copy was written but the durable target could not confirm it');
    }
    await onOwnConnection(db, (h) => recordFinish(h, id, {
      finished_at: new Date().toISOString(), status: 'ok', file: name,
      bytes: sealed.length, sha256, rows: dump.rows,
    }));
    await onOwnConnection(db, (h) => pruneBackups(h, config));
    await onOwnConnection(db, (h) => pruneRemote(h, remoteConfig()));
    return { id, file: name, path: file, bytes: sealed.length, sha256, rows: dump.rows, kind, remote };
  } catch (error) {
    await onOwnConnection(db, (h) => recordFinish(h, id, {
      finished_at: new Date().toISOString(), status: 'failed',
      error: String(error && error.code ? error.code : error && error.message || error).slice(0, 300),
    }));
    throw error;
  }
}

// Keeps the newest `keep` of the ordinary runs and the newest `rescueKeep` rescue
// snapshots, and removes the files of the ones it drops so the folder does not grow
// without a limit. A failed run has no file and is only history.
export async function pruneBackups(db, config = backupConfig()) {
  const all = await db.prepare(`SELECT id, kind, file, sha256, bytes FROM ${BACKUP_TABLE}
                                 WHERE status = 'ok' ORDER BY id DESC`).all();
  const keep = new Set();
  const ordinary = all.filter((r) => r.kind !== 'rescue').slice(0, config.keep);
  const rescue = all.filter((r) => r.kind === 'rescue').slice(0, config.rescueKeep);
  for (const r of [...ordinary, ...rescue]) keep.add(Number(r.id));
  // Upload, verify, and only then delete. The newest copy that is being kept is the fallback the
  // older ones are being dropped for, so until it is proven on the durable target nothing goes:
  // a folder that grows is a smaller problem than a folder whose files were replaced by a row.
  const newestKept = all.find((r) => keep.has(Number(r.id)));
  // Two installations reach this function. One keeps copies on the durable target, and there the
  // newest kept copy has to be proven before an older one goes. The other has never written a copy
  // there - a database from before this table existed, or a test that seeds the index directly - and
  // refusing to prune on it forever would fill a disk with files that were never durable anyway. So
  // the guard asks the target what it has, not the row: a target with nothing in it has nothing to
  // protect.
  let anyDurable = false;
  try {
    const row = await db.prepare(`SELECT count(*) AS n FROM backup_blobs`).get();
    anyDurable = Number(row && row.n) > 0;
  } catch { anyDurable = false; }
  const durable = !anyDurable || (newestKept && newestKept.sha256
    ? await verifyRemote(db, { runId: newestKept.id, sha256: newestKept.sha256, bytes: newestKept.bytes }, remoteConfig())
    : false);
  let removed = 0;
  for (const r of all) {
    if (keep.has(Number(r.id))) continue;
    if (r.file && durable) {
      try { fs.unlinkSync(path.join(config.dir, r.file)); } catch { /* already gone */ }
    }
    await db.prepare(`DELETE FROM ${BACKUP_TABLE} WHERE id = ?`).run(r.id);
    removed += 1;
  }
  return removed;
}

// ---------- restore ----------
// One restore at a time. A restore clears every table and loads the file, so a second one started
// while the first is running reads a half-loaded database, takes its own rescue snapshot of it, and
// writes its own file on top: two operators pressing the button, or one pressing it twice, leave books
// nobody can explain. The guard is in this function rather than in the route because the scheduler and
// the scripts call it too.
//
// The marker is a file in the backup directory, not a flag in memory. Two reasons, both about the
// process that is not this one. Memory is per process, so a second worker, or the owner's CLI, sees a
// clean flag and restores over a restore that is running. And a process killed in the middle of a
// restore takes its flag with it, so the next request cannot tell a finished restore from one that
// died - the books are rolled back by the transaction, but the rescue snapshot and the index still
// show an attempt that never reported. The file outlives the process and carries an expiry, so a
// killed restore does not close the door for good: the next one takes the stale marker over, and its
// result says the previous restore never finished. It is not a row in the database because the first
// thing a restore does is delete every row, so the lock would delete itself exactly when it is needed.
export const RESTORE_LOCK_TTL_MS = 30 * 60 * 1000;

function restoreLockFile(config) {
  return path.join(config.dir, '.restore.lock');
}

function readLock(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function lockBody(startedAt, expiresAt) {
  return JSON.stringify({ pid: process.pid, host: os.hostname(), started_at: startedAt, expires_at: expiresAt });
}

export function acquireRestoreLock(config, now) {
  fs.mkdirSync(config.dir, { recursive: true });
  const file = restoreLockFile(config);
  const startedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + RESTORE_LOCK_TTL_MS).toISOString();
  let previous = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      // 'wx' is the atomic part: the file is created or the call fails, with no window between
      // looking and taking in which a second restore could slip through.
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, lockBody(startedAt, expiresAt));
      fs.closeSync(fd);
      return { file, startedAt, previous };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const held = readLock(file);
      const expires = held ? Date.parse(held.expires_at) : NaN;
      // A marker with no readable expiry counts as live. Refusing a restore costs somebody a wait;
      // letting one through over books another restore is writing costs the books.
      if (!(Number.isFinite(expires) && expires <= now.getTime())) {
        throw new BackupError('restore_in_progress',
          'فيه استعادة شغالة دلوقتي. استنى لما تخلص، وبعدها جرّب تاني.',
          'A restore is already running. Wait for it to finish, then try again');
      }
      // Stale: the restore that wrote it was killed. Take it over once. If another request gets
      // there first, the retry meets its fresh marker and refuses, so only one of them goes on.
      if (attempt === 0) {
        previous = held;
        try { fs.unlinkSync(file); } catch { /* another request took it */ }
      }
    }
  }
  throw new BackupError('restore_in_progress',
    'فيه استعادة شغالة دلوقتي. استنى لما تخلص، وبعدها جرّب تاني.',
    'A restore is already running. Wait for it to finish, then try again');
}

// A restore of a big book can outlast the expiry, and an expired marker is a door somebody else may
// open. The holder pushes the expiry forward while it is still working.
export function refreshRestoreLock(file, at = new Date()) {
  const held = readLock(file);
  if (!held || held.pid !== process.pid) return;
  fs.writeFileSync(file, lockBody(held.started_at, new Date(at.getTime() + RESTORE_LOCK_TTL_MS).toISOString()));
}

export function releaseRestoreLock(lock) {
  const held = readLock(lock.file);
  // Only remove the marker while it is still ours: if it expired and another restore took it over,
  // deleting it would hand a third one the door while the second is loading.
  if (!held || (held.pid === process.pid && held.started_at === lock.startedAt)) {
    try { fs.unlinkSync(lock.file); } catch { /* already gone */ }
  }
}

export async function restoreBackup(db, options = {}) {
  const config = options.config || backupConfig();
  const now = options.now || new Date();
  const lock = acquireRestoreLock(config, now);
  const beat = setInterval(() => {
    try { refreshRestoreLock(lock.file); } catch { /* the expiry is a backstop, not the guard */ }
  }, Math.floor(RESTORE_LOCK_TTL_MS / 3));
  if (typeof beat.unref === 'function') beat.unref();
  try {
    const result = await restoreBackupNow(db, { ...options, config, now });
    if (lock.previous) result.previous_restore_unfinished = lock.previous;
    return result;
  } finally {
    clearInterval(beat);
    releaseRestoreLock(lock);
  }
}

async function restoreBackupNow(db, { id, passphrase, config = backupConfig(), now = new Date() } = {}) {
  const row = await db.prepare(`SELECT id, file, kind FROM ${BACKUP_TABLE} WHERE id = ?`).get(id);
  if (!row || !row.file) {
    throw new BackupError('backup_not_found', 'النسخة غير موجودة', 'That backup is not in the list');
  }
  // The file name is a column in the database, so it is not trusted to stay inside the backup
  // directory: a name carrying a separator or a '..' would read any file the process can read, and a
  // restore would then try to load it into the books. A backup is one file in one directory.
  const name = path.basename(String(row.file));
  if (name !== String(row.file)) {
    throw new BackupError('backup_bad_name',
      'اسم ملف النسخة غلط: لازم يكون اسم ملف داخل مجلد النسخ',
      'The backup file name is not a plain file name inside the backup directory');
  }
  const file = path.join(config.dir, name);
  if (!fs.existsSync(file)) {
    throw new BackupError('backup_file_missing', 'ملف النسخة غير موجود على القرص', 'The backup file is not on disk');
  }
  const dump = readDump(zlib.gunzipSync(decryptBuffer(fs.readFileSync(file), passphrase || config.key)));

  // The rescue snapshot is written before anything is touched, and it is written with the
  // configured key: a restore must not be able to leave the installation with no way back.
  const rescue = await createBackup(db, { kind: 'rescue', config, now });

  if (db.driver !== 'sqlite') {
    throw new BackupError('restore_owner_required',
      'الاستعادة داخل التطبيق تعمل على SQLite. على Postgres شغّل scripts/restore.mjs بصلاحية المالك، ونسخة الإنقاذ محفوظة الآن.',
      'In-app restore runs on SQLite. On Postgres run scripts/restore.mjs as the owner; the rescue snapshot is saved.');
  }

  // Foreign keys are checked after the load instead of during it: rows arrive in file
  // order, and a child can legitimately come before its parent in a table listing.
  await db.exec('PRAGMA foreign_keys = OFF');
  let written = 0;
  try {
    await tx(db, async () => { written = await clearAndLoad(db, dump); });
    const bad = await db.prepare('PRAGMA foreign_key_check').all();
    if (bad.length) {
      throw new BackupError('backup_references_broken',
        'النسخة تحتوي على مراجع مكسورة، ولم تُستعاد', 'The backup holds broken references and was not restored');
    }
  } finally {
    await db.exec('PRAGMA foreign_keys = ON');
  }
  // A restore is history, not a copy: it has no file of its own, and the row says which
  // file was restored and which rescue snapshot was written before it.
  await db.prepare(`INSERT INTO ${BACKUP_TABLE} (started_at, finished_at, kind, status, file, bytes, engine, rows, error)
                    VALUES (?, ?, 'restore', 'ok', NULL, NULL, ?, ?, ?)`)
    .run(now.toISOString(), new Date().toISOString(), db.driver, written, `restored:${row.file} rescue:${rescue.file}`);
  return { restored: row.file, rows: written, rescue: rescue.file, backupAt: dump.at };
}

// ---------- summary for the screen ----------
export async function backupSummary(db, config = backupConfig()) {
  const runs = await listBackups(db, config.keep + config.rescueKeep + 5);
  const lastOk = runs.find((r) => r.status === 'ok' && r.kind !== 'restore') || null;
  const lastScheduled = runs.find((r) => r.kind === 'scheduled' && r.status === 'ok') || null;
  return {
    configured: Boolean(config.key),
    dir: config.dir,
    hour: config.hour,
    keep: config.keep,
    engine: db.driver,
    lastOk,
    lastScheduled,
    runs,
  };
}

// ---------- what the alert reads ----------
// A failed copy is a fact with a clock on it. The screen used to answer "when was the last backup"
// and leave the reader to subtract: a row from three days ago read as a row. So the age is computed
// here, once, in hours, and the same answer feeds the health check, which is what a monitor reads.
// Thirty-six hours, not twenty-four: a daily copy written at 02:00 is 34 hours old just before the
// next one, and an alert that cries every afternoon is an alert nobody reads.
export const BACKUP_STALE_AFTER_MS = 36 * 60 * 60 * 1000;

export async function backupAlert(db, { now = new Date(), staleAfterMs = BACKUP_STALE_AFTER_MS, config = backupConfig() } = {}) {
  let runs;
  try {
    runs = await listBackups(db, 100);
  } catch (error) {
    // A database that has no index yet is not a backup failure, and /api/health must not turn red
    // because a query it added could not run.
    return { checked: false, problem: null, reason: String((error && (error.code || error.message)) || error).slice(0, 120) };
  }
  const lastOk = runs.find((r) => r.status === 'ok' && r.kind !== 'restore') || null;
  const lastOkAt = lastOk ? String(lastOk.finished_at || lastOk.started_at) : null;
  const lastOkMs = lastOkAt ? new Date(lastOkAt).getTime() : null;
  const ageHours = Number.isFinite(lastOkMs) ? Math.floor((now.getTime() - lastOkMs) / 3600000) : null;
  const lastFailure = runs.find((r) => r.status === 'failed') || null;
  const lastFailureMs = lastFailure ? new Date(String(lastFailure.finished_at || lastFailure.started_at)).getTime() : null;
  // A failure older than the last good copy was answered by that copy; only a failure newer than it
  // is still an open question about whether this installation has a usable backup.
  const failedSinceOk = Boolean(lastFailure && Number.isFinite(lastFailureMs)
    && (!Number.isFinite(lastOkMs) || lastFailureMs > lastOkMs));
  const running = runs.filter((r) => r.status === 'running').length;
  // The row says a copy was made. The bytes are what can be restored, so the newest good row is
  // checked against the durable target before the answer says the installation is covered. A run
  // from before this check existed carries no hash and is reported as unknown, not as fine.
  let durable = null;
  if (lastOk && lastOk.sha256) {
    try {
      durable = await verifyRemote(db, { runId: lastOk.id, sha256: lastOk.sha256, bytes: lastOk.bytes }, config.remote || remoteConfig());
    } catch { durable = false; }
  }
  const stale = Number.isFinite(lastOkMs) ? (now.getTime() - lastOkMs) > staleAfterMs : false;
  // Nothing to alert on when nobody ever asked for a backup: an installation with no key has its
  // own line on the screen, and a monitor does not need to be told about a choice.
  const expected = Boolean(config.key) || runs.length > 0;
  let problem = null;
  if (expected && failedSinceOk) problem = 'failed';
  else if (expected && !lastOk && runs.length) problem = 'never';
  else if (expected && lastOk && durable === false) problem = 'unverified';
  else if (expected && stale) problem = 'stale';
  return {
    checked: true,
    // Whether this installation is supposed to be taking copies at all. A monitor must not read
    // "no durable copy" as a failure on an installation where nobody configured a key.
    expected,
    problem,
    stale,
    age_hours: ageHours,
    last_ok_at: lastOkAt,
    last_ok_kind: lastOk ? String(lastOk.kind) : null,
    last_failure_at: lastFailure ? String(lastFailure.finished_at || lastFailure.started_at) : null,
    last_failure_kind: lastFailure ? String(lastFailure.kind) : null,
    last_failure_error: lastFailure && lastFailure.error ? String(lastFailure.error).slice(0, 200) : null,
    failed_since_ok: failedSinceOk,
    // true: the newest good copy is on the durable target with the same hash. false: it is not, and
    // the light must not be green. null: the run predates the check, so nothing is claimed.
    durable,
    last_ok_sha256: lastOk ? String(lastOk.sha256 || '') || null : null,
    running,
    stale_after_hours: Math.round(staleAfterMs / 3600000),
  };
}

// One line for /api/health's warnings, or null when there is nothing to say. Written here so the
// sentence a monitor reads and the sentence on the screen cannot drift apart.
export function backupAlertLine(alert) {
  if (!alert || !alert.checked || !alert.problem) return null;
  if (alert.problem === 'failed') {
    return `backup: the last copy failed at ${alert.last_failure_at} (${alert.last_failure_error || 'no reason recorded'}) and no good copy is newer`;
  }
  if (alert.problem === 'never') return 'backup: no copy has ever succeeded on this installation';
  if (alert.problem === 'unverified') return 'backup: the newest copy is not on the durable target, so a deploy would take it with the container';
  return `backup: the last good copy is ${alert.age_hours} hours old (alert after ${alert.stale_after_hours})`;
}

// ---------- the watchdog ----------
// failStaleRuns existed and nothing called it. A manual run started on 18 Dec was still 'running'
// three days later, and the row on the screen was the only thing that ever said so - a backup that
// dies in the middle was invisible until somebody opened a page. This is what calls it, on the
// service, every few minutes, whether or not a backup key is configured: it only reads and writes
// the index, so it works on an installation that cannot take a backup at all.
export function startBackupWatchdog(db, { intervalMs = 5 * 60 * 1000, now = () => new Date(), olderThanMs = STALE_RUN_AFTER_MS } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return 0;
    running = true;
    try {
      return await withConnection(db, () => failStaleRuns(db, { now: now(), olderThanMs }));
    } catch (error) {
      // The watchdog is not allowed to be the thing that breaks a boot: it says what it saw and
      // tries again on the next tick.
      console.error('backup watchdog:', (error && (error.code || error.message)) || error);
      return 0;
    } finally {
      running = false;
    }
  };
  // The first pass runs at boot and is awaitable: a service that restarted during a backup should
  // not wait five minutes to say the run it interrupted is dead, and a test should not have to
  // guess whether that first pass has happened.
  const ready = tick().catch(() => 0);
  const timer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return { stop: () => clearInterval(timer), tick, ready };
}

// ---------- schedule ----------
// One check every few minutes rather than a timer set for 02:00: a process that was down
// at two in the morning still writes its backup the moment it is back, which is the case
// a scheduled backup is actually for.
export function startBackupScheduler(db, { config = backupConfig(), intervalMs = 5 * 60 * 1000, now = () => new Date() } = {}) {
  if (!config.key) return null;
  let running = false;
  const tick = async () => {
    if (running) return;
    const at = now();
    if (at.getHours() < config.hour) return;
    const day = at.toISOString().slice(0, 10);
    running = true;
    try {
      // The scheduler is not a request: it has no connection in scope, and on Postgres every query
      // outside withConnection() is refused outright. The whole tick runs on one connection, so the
      // check, the dump's own writes and the pruning all reach the database. Without this the
      // scheduled backup threw on every tick and the installation had no backup at all.
      await withConnection(db, async () => {
        const done = await db.prepare(`SELECT id FROM ${BACKUP_TABLE}
                                        WHERE kind = 'scheduled' AND status = 'ok' AND substr(started_at, 1, 10) = ?`).get(day);
        if (done) return;
        await createBackup(db, { kind: 'scheduled', config, now: at });
      });
    } catch (error) {
      // A failed run is already in the index with its reason; the scheduler keeps going and
      // tries again on the next tick instead of dying on the first bad night.
      console.error('backup failed:', error && error.code || error && error.message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return { stop: () => clearInterval(timer), tick };
}
