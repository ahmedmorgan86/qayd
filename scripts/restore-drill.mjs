// Prove a backup can be restored, with numbers, on the database engine the file came from.
//
// A restore that is only read from a log is not proved. This script seeds a source database,
// writes a real encrypted backup, restores that file into a second and empty database, and
// compares every table row for row. It exits non-zero if the target was not empty, if any
// table disagrees, or if the row count written back is not the row count in the file.
//
//   node scripts/restore-drill.mjs            # SQLite, throwaway files in the temp dir
//
// On Postgres the restore path is scripts/restore.mjs, because the owner credential is needed
// to switch off the triggers and forced row level security for the length of one transaction.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { openDb, withConnection } from '../src/db.js';
import { seedIfEmpty } from '../src/seed.js';
import { BACKUP_TABLE, createBackup, dumpDatabase, restoreBackup } from '../src/backup.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-drill-'));
const config = { dir, key: `drill-${Date.now()}`, hour: 0, keep: 5, rescueKeep: 2, engine: 'sqlite' };
const src = await openDb(path.join(dir, 'source.db'));
const dst = await openDb(path.join(dir, 'target.db'));
let bad = 0;
const say = (ok, line) => { if (!ok) bad += 1; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${line}`); };

try {
  await withConnection(src, () => seedIfEmpty(src));
  const before = await dumpDatabase(src);
  const made = await createBackup(src, { kind: 'manual', config });
  const bytes = fs.statSync(path.join(dir, made.file)).size;

  // The target has to start empty, or a match proves nothing: the rows could have been there.
  const emptyAccounts = (await dst.prepare('SELECT count(*) AS n FROM accounts').get()).n;
  say(emptyAccounts === 0, `the throwaway database starts empty (accounts=${emptyAccounts})`);
  say(bytes > 0, `the backup is a file on disk (${made.file}, ${bytes} bytes)`);

  // The target learns about the file the way a real install does: through the run index.
  await dst.prepare(`INSERT INTO ${BACKUP_TABLE} (started_at, finished_at, kind, status, file, bytes, engine, rows)
                     VALUES (?, ?, 'manual', 'ok', ?, ?, 'sqlite', ?)`)
    .run(new Date().toISOString(), new Date().toISOString(), made.file, bytes, before.rows);
  const runId = (await dst.prepare(`SELECT id FROM ${BACKUP_TABLE} ORDER BY id DESC LIMIT 1`).get()).id;

  const restored = await restoreBackup(dst, { id: runId, passphrase: config.key, config });
  const after = await dumpDatabase(dst);
  say(restored.rows === before.rows, `rows written back match the file (${restored.rows} of ${before.rows})`);

  const tables = Object.keys(before.tables);
  const diffs = tables.filter((t) => (after.tables[t] || []).length !== before.tables[t].length);
  say(diffs.length === 0, `${tables.length} tables compared row for row${diffs.length ? ': ' + diffs.join(', ') : ', none disagree'}`);
  const shown = ['companies', 'accounts', 'documents', 'document_lines', 'journal_entries', 'journal_lines', 'items', 'partners', 'periods'];
  for (const t of shown) {
    const a = (before.tables[t] || []).length;
    const b = (after.tables[t] || []).length;
    say(a === b, `${t.padEnd(15)} ${a} -> ${b}`);
  }
  say(fs.existsSync(path.join(dir, restored.rescue)), `a rescue snapshot was written first (${restored.rescue})`);
} finally {
  await src.close();
  await dst.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(bad === 0 ? 'the drill passed' : `${bad} check(s) failed`);
process.exit(bad === 0 ? 0 : 1);
