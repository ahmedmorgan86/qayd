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
// The body comparison lives in schema-boot, next to the health check that reports a stale body, so a
// migration and the drift alarm agree on what "the same function" means.
import { functionDefinitions, functionBodyGaps } from './schema-boot.js';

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

// What a migration expects to exist afterwards, so a failure that is only about privilege can be
// judged against the database instead of assumed. A role that may not CREATE can still be looking at
// a database the owner has already brought up to date, and that must not fail forever: CREATE TABLE
// IF NOT EXISTS checks the schema privilege before it checks whether the table exists, so the
// statement can never succeed as the app role even when the table is already there.
//
// Comments are stripped first: the word "CREATE TABLE IF NOT EXISTS" inside a comment is not a table,
// and reading it as one is how the first version of this probe reported a table called "if".
export function migrationExpectations(sql) {
  const text = String(sql).replace(/--[^\n]*/g, ' ');
  const out = { tables: [], columns: [], views: [] };
  for (const m of text.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi)) out.tables.push(m[1].toLowerCase());
  for (const m of text.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi)) out.views.push(m[1].toLowerCase());
  for (const m of text.matchAll(/ALTER\s+TABLE\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/gi)) {
    out.columns.push({ table: m[1].toLowerCase(), column: m[2].toLowerCase() });
  }
  // Functions and triggers count too: a migration that only installs a fence creates neither a table
  // nor a column, and judging it by tables alone said "not there" about a trigger that was.
  out.functions = [...text.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi)].map((m) => m[1].toLowerCase());
  // Objects the migration replaces rather than creates. Their names are always present, so they cannot
  // be used as evidence that the migration ran - only running it can be.
  out.replaces = [
    ...text.matchAll(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi),
    ...text.matchAll(/CREATE\s+OR\s+REPLACE\s+VIEW\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi),
  ].map((m) => m[1].toLowerCase());
  // A trigger name is not unique across the database, so it is read with the table it is on: a check
  // for the name alone would count tenant_guard on some other table as this table's trigger.
  out.triggers = [...text.matchAll(/CREATE\s+TRIGGER\s+([a-z_][a-z0-9_]*)[\s\S]{0,200}?\sON\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi)]
    .map((m) => ({ name: m[1].toLowerCase(), table: m[2].toLowerCase() }));
  // A fence is a table flag, a policy and a trigger, and the table can work with none of them while
  // every other check passes: RLS enabled and forced with zero policies is a table nothing can read
  // or write, and a green health answer on it is worse than a red one.
  out.policies = [...text.matchAll(/CREATE\s+POLICY\s+([a-z_][a-z0-9_]*)\s+ON\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi)]
    .map((m) => ({ name: m[1].toLowerCase(), table: m[2].toLowerCase() }));
  out.rls = [...text.matchAll(/ALTER\s+TABLE\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+(?:ENABLE|FORCE)\s+ROW\s+LEVEL\s+SECURITY/gi)]
    .map((m) => m[1].toLowerCase());
  // A revoke is a change with no object to look for: the table is there either way, and the only
  // evidence that the migration ran is that the role no longer holds the privilege. Read the same way
  // as everything else here - as something to check in the database, not as a reason to assume.
  // The bodies the file replaces. A replacement cannot be proved by a name - the object is there
  // either way - so the boot compares the body in the database with the body in the file. That is what
  // lets a function replacement be recorded after the owner has run it instead of stopping the deploy.
  out.functionBodies = functionDefinitions(String(sql));
  out.revokes = [...text.matchAll(/REVOKE\s+([A-Z][A-Z ,]*?)\s+ON\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+FROM\s+([a-z_][a-z0-9_]*)/gi)]
    .filter((m) => !/^(all|function|table|schema|sequence|database)$/i.test(m[2]))
    .filter((m) => !/^public$/i.test(m[3]))
    .map((m) => ({
      privileges: m[1].split(',').map((x) => x.trim().toUpperCase()).filter((x) => x && x !== 'ALL'),
      table: m[2].toLowerCase(),
      role: m[3].toLowerCase(),
    }));
  // An index-only migration has no expectation here on purpose: alreadyPresent answers false and the
  // app role cannot record it, so the run stops and says to run npm run migrate as the owner. That is
  // the safe direction. Do not add a half-check for indexes to "fix" it.
  return out;
}

// True when everything the migration would create is already there, which is the only honest reason
// to record a migration as applied without running it.
export async function alreadyPresent(q, expectations) {
  // A CREATE OR REPLACE is never "already there": the object it replaces exists by definition, so a
  // check for the name answers yes and the body never changes. That is how 018 was recorded as applied
  // without running: the application role cannot create functions, the old report function was there,
  // and the database kept the old body while the log said "nothing to apply". A migration that
  // replaces something has to run, which means the owner runs it before the deploy.
  let replacedOk = false;
  if (expectations.replaces && expectations.replaces.length) {
    // A CREATE OR REPLACE is never "already there" by name. It is there when the body the file
    // describes is the body the database holds - compared with the same normalisation the health
    // check uses (comments, whitespace, case), so a reformatted copy of a running function is not
    // reported as a change. Without this, a replacement migration stops every boot until somebody
    // runs it by hand, which is how a message fix nearly blocked a deploy on 22 Dec.
    const bodies = expectations.functionBodies || [];
    if (!bodies.length) return false;
    const names = [...new Set(bodies.map((b) => b.name))];
    let rows;
    try {
      rows = await q(`SELECT p.proname AS name, pg_get_functiondef(p.oid) AS def
                        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                       WHERE n.nspname = 'public' AND p.proname = ANY($1)`, [names]);
    } catch {
      return false;
    }
    // A body that cannot be read is not a body that matches: functionBodyGaps skips a name it did
    // not find, which is right for the health report (a missing function is drift there) and wrong
    // here, where the question is whether this file has already been applied.
    const seen = new Set(rows.map((r) => String(r.name).toLowerCase()));
    if (names.some((n) => !seen.has(String(n).toLowerCase()))) return false;
    if (functionBodyGaps(bodies, rows).length) return false;
    replacedOk = true;
  }
  // A caller may hand in only the kinds it cares about; a missing list means "nothing of that kind",
  // not a crash in the middle of a boot.
  const tables = expectations.tables || [];
  const columns = expectations.columns || [];
  const views = expectations.views || [];
  const functions = expectations.functions || [];
  const triggers = expectations.triggers || [];
  const policies = expectations.policies || [];
  const rls = expectations.rls || [];
  const revokes = expectations.revokes || [];
  if (!replacedOk && !tables.length && !columns.length && !views.length && !functions.length
      && !triggers.length && !policies.length && !rls.length && !revokes.length) return false;
  const names = [...new Set([...tables, ...views, ...columns.map((c) => c.table)])];
  const rows = await q(`SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                         WHERE n.nspname = 'public' AND c.relname = ANY($1)`, [names]);
  const rel = new Map(rows.map((r) => [String(r.relname), String(r.relkind)]));
  for (const t of tables) if (rel.get(t) !== 'r' && rel.get(t) !== 'p') return false;
  for (const v of views) if (rel.get(v) !== 'v') return false;
  for (const c of columns) {
    const present = await q(`SELECT 1 AS x FROM information_schema.columns
                              WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`, [c.table, c.column]);
    if (!present.length) return false;
  }
  for (const f of functions) {
    const present = await q(`SELECT 1 AS x FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                              WHERE n.nspname = 'public' AND p.proname = $1`, [f]);
    if (!present.length) return false;
  }
  for (const t of triggers) {
    const present = await q(`SELECT 1 AS x FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
                              JOIN pg_namespace n ON n.oid = c.relnamespace
                             WHERE g.tgname = $1 AND c.relname = $2 AND n.nspname = 'public'
                               AND NOT g.tgisinternal`, [t.name, t.table]);
    if (!present.length) return false;
  }
  for (const p of policies) {
    const present = await q(`SELECT 1 AS x FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
                              JOIN pg_namespace n ON n.oid = c.relnamespace
                             WHERE p.polname = $1 AND c.relname = $2 AND n.nspname = 'public'`, [p.name, p.table]);
    if (!present.length) return false;
  }
  for (const t of rls) {
    const present = await q(`SELECT 1 AS x FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                              WHERE c.relname = $1 AND n.nspname = 'public'
                                AND c.relrowsecurity AND c.relforcerowsecurity`, [t]);
    if (!present.length) return false;
  }
  for (const r of revokes) {
    // The privilege still held is the migration not done. A role that cannot even be asked about is
    // also not evidence: this returns false and the run stops saying which migration to run as owner.
    let still = [];
    try {
      still = await q('SELECT has_table_privilege($1, $2, $3) AS held', [r.role, r.table, r.privileges.join(',')]);
    } catch {
      return false;
    }
    if (!still.length) return false;
    if (still[0].held === true || still[0].held === 't') return false;
  }
  return true;
}

// The order the two halves of the schema run in, decided with no database in it so a test can hold
// it to account.
//
// An empty database needs the baseline first: the numbered files change tables the baseline creates.
// A database that already has a schema needs the opposite. The baseline is written with CREATE TABLE
// IF NOT EXISTS, which is right for a fresh database and does nothing at all to a table that is
// already there, so it cannot add the column a numbered migration introduced; and its indexes over
// those columns fail outright on the old table. On 21 Dec that made npm run migrate fail on
// production with `column "client_token" does not exist` before a single numbered file ran, which is
// a command that can only ever work once per database. The numbered files go first there, they add
// the columns, and the baseline then confirms a schema that is already complete.
export function migrateSteps({ existing }) {
  return existing ? ['numbered', 'schema', 'roles'] : ['schema', 'roles', 'numbered'];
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
        const why = String((err && err.message) || err);
        // A privilege refusal is judged against the database, not assumed: if every table the file
        // creates is already there, the migration has nothing left to do and is recorded as applied.
        // If any is missing, the database really is behind and the run stops with that reason.
        if (/permission denied|must be owner/i.test(why)) {
          const expectations = migrationExpectations(m.sql);
          if (await alreadyPresent(q, expectations)) {
            await q('INSERT INTO schema_migrations (version, applied_at, checksum) VALUES ($1, $2, $3) ON CONFLICT (version) DO NOTHING',
              [m.version, new Date().toISOString(), m.checksum]);
            log(`migrations: ${m.version} is already in the database; recorded as applied without running it `
              + '(this role may not change the schema)');
            done.push(m.version);
            continue;
          }
          throw new Error(`migration ${m.version} cannot run as this role (${why}) and its objects are not in `
            + 'the database yet. Run npm run migrate as the role that owns the tables.');
        }
        throw new Error(`migration ${m.version} failed: ${why}`);
      }
      done.push(m.version);
      log(`migrations: applied ${m.version}`);
    }
    return { applied: done, pending: plan.pending.length };
  } finally {
    try { await q('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]); } catch { /* connection gone */ }
  }
}
