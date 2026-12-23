// The schema the code expects has to exist before the first request, not after the first 500.
//
// Three pieces, one idea:
//   expectedObjects()  what src/db/schema.pg.sql says should be there, read from the file itself;
//   applySchema()      run that file at boot on Postgres (it is written with IF NOT EXISTS, so a
//                      second boot changes nothing), and refuse to start if it fails;
//   checkDrift()       compare the file with what the database actually has, so a deployment that
//                      skipped a migration is visible in the log and on /api/health, not on
//                      whichever page happened to touch the missing object.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const SCHEMA_FILE = fileURLToPath(new URL('./db/schema.pg.sql', import.meta.url));

// Tables, views and functions, in the order a person would look for them.
export function expectedObjects(schemaText = fs.readFileSync(SCHEMA_FILE, 'utf8')) {
  const tables = new Set();
  const views = new Set();
  const functions = new Set();
  // A name has to be followed by the syntax that defines it: the schema builds some views with
  // format('CREATE OR REPLACE VIEW v_%I …'), and a looser pattern reads that template as a view
  // called "v_" that no database will ever have.
  for (const m of schemaText.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi)) {
    tables.add(m[1].toLowerCase());
  }
  for (const m of schemaText.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+(?:WITH|AS|\()/gi)) {
    views.add(m[1].toLowerCase());
  }
  // Some views are made by a loop over a list of tables: format('CREATE OR REPLACE VIEW v_%I …').
  // A name built that way never appears as literal CREATE VIEW text, so reading only the literals
  // reported "no drift" while six views were missing on production and the pages that read them
  // answered 500. The list is read too, so a loop-made view is expected like any other.
  for (const m of schemaText.matchAll(/ARRAY\s*\[([^\]]*)\][\s\S]{0,400}?CREATE\s+OR\s+REPLACE\s+VIEW\s+v_%I/gi)) {
    for (const q of m[1].matchAll(/'([a-z_][a-z0-9_]*)'/gi)) views.add(`v_${q[1].toLowerCase()}`);
  }
  for (const m of schemaText.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi)) {
    functions.add(m[1].toLowerCase());
  }
  return { tables: [...tables].sort(), views: [...views].sort(), functions: [...functions].sort() };
}

// What the database has, as the same three lists.
export async function presentObjects(query) {
  const rows = await query(`SELECT 'table' AS kind, c.relname AS name FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
    UNION ALL
   SELECT 'view', c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('v','m')
    UNION ALL
   SELECT 'function', p.proname FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'`);
  const out = { tables: [], views: [], functions: [] };
  for (const r of rows) {
    const kind = String(r.kind);
    if (kind === 'table') out.tables.push(String(r.name));
    else if (kind === 'view') out.views.push(String(r.name));
    else out.functions.push(String(r.name));
  }
  return out;
}

// The comparison, with no database in it, so a test can hold it to account.
export function drift(expected, present) {
  const missing = [];
  for (const kind of ['tables', 'views', 'functions']) {
    const have = new Set((present[kind] || []).map((x) => String(x).toLowerCase()));
    for (const name of expected[kind] || []) if (!have.has(name.toLowerCase())) missing.push(`${kind.slice(0, -1)} ${name}`);
  }
  return missing;
}

// Apply the schema file at boot. Postgres only: SQLite builds its tables in code.
export async function applySchema(databaseUrl) {
  if (!databaseUrl) throw new Error('schema-boot: DATABASE_URL is not set');
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: databaseUrl, application_name: 'qayd-boot-migrate', connectionTimeoutMillis: 8000, statement_timeout: 30000, lock_timeout: 10000 });
  await client.connect();
  try {
    await client.query(fs.readFileSync(SCHEMA_FILE, 'utf8'));
    return true;
  } finally {
    await client.end();
  }
}

// The whole check against a live Postgres, used at boot and by `npm run schema-drift`.
export async function checkDrift(databaseUrl, { query } = {}) {
  const expected = expectedObjects();
  if (!query) {
    const { default: pg } = await import('pg');
    const client = new pg.Client({ connectionString: databaseUrl, application_name: 'qayd-schema-drift', connectionTimeoutMillis: 8000, statement_timeout: 15000 });
    await client.connect();
    try {
      const present = await presentObjects(async (sql) => (await client.query(sql)).rows);
      return { expected, present, missing: drift(expected, present) };
    } finally {
      await client.end();
    }
  }
  const present = await presentObjects(query);
  return { expected, present, missing: drift(expected, present) };
}

// ---- the second class of drift: the code's idea of a table's columns ----
//
// ID_TABLES is the list of tables whose new row id the code reads back, and on Postgres that
// read-back is an appended `RETURNING id`. A table on that list with no id column turns every
// write to it into `column "id" does not exist`, which production answered as a 500 while the
// SQLite suite stayed green: SQLite has no RETURNING in the path, so nothing noticed. The
// reverse mistake is quieter and just as wrong: a table with an id column that is not on the
// list hands back `undefined` and the row it just wrote cannot be referenced.
//
// Both are decided from the schema file, so the check needs no database to be meaningful.
export function tableColumns(schemaText = fs.readFileSync(SCHEMA_FILE, 'utf8')) {
  const out = {};
  for (const m of schemaText.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s*\(([\s\S]*?)\n\);/gi)) {
    const name = m[1].toLowerCase();
    const cols = new Set();
    for (const raw of m[2].split('\n')) {
      const line = raw.replace(/--.*$/, '').trim();
      if (!line) continue;
      if (/^(PRIMARY|UNIQUE|FOREIGN|CONSTRAINT|CHECK)\b/i.test(line)) continue;
      const first = line.split(/\s+/)[0];
      if (/^[a-z_][a-z0-9_]*$/i.test(first)) cols.add(first.toLowerCase());
    }
    out[name] = cols;
  }
  // A column added later arrives as ALTER TABLE ... ADD COLUMN, which CREATE TABLE IF NOT EXISTS
  // can never apply to a table that already exists. Reading only the CREATE blocks made every such
  // column look like one the database had and the file did not: production logged
  // "documents.external_no" as extra while the file defines it three lines further down.
  for (const m of schemaText.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/gi)) {
    const name = m[1].toLowerCase();
    if (!out[name]) out[name] = new Set();
    out[name].add(m[2].toLowerCase());
  }
  return out;
}

// The mismatch, as strings a log line can carry. `columns` maps table -> Set of column names.
export function idTableGaps(columns, idTables) {
  const gaps = [];
  for (const t of [...idTables].sort()) {
    const cols = columns[t];
    if (!cols) gaps.push(`table ${t} is in ID_TABLES but the schema does not define it`);
    else if (!cols.has('id')) gaps.push(`table ${t} is in ID_TABLES but has no id column (every INSERT would ask for RETURNING id)`);
  }
  for (const [t, cols] of Object.entries(columns)) {
    if (cols.has('id') && !idTables.has(t)) {
      gaps.push(`table ${t} has an id column but is not in ID_TABLES (a new row's id would come back undefined)`);
    }
  }
  return gaps;
}

// ---- the third class of drift: a view older than the table it mirrors ----
//
// A Postgres view keeps the column list it was born with. `CREATE OR REPLACE VIEW v_documents AS
// SELECT * FROM documents` written in November lists November's columns, and a column added to
// documents in December is invisible through the view: the dashboard answered 500 with
// `column d.withheld_cents does not exist` while /api/health reported blocking=none, because the
// column check above reads base tables only and a view is not one. Every v_<table> view in this
// schema is the whole table behind the tenant policy, so a view missing a column of its table is a
// view built before that column existed.
export function viewColumnGaps(views, columns) {
  const gaps = [];
  for (const v of views) {
    const name = String(v.name || '').toLowerCase();
    if (!name.startsWith('v_')) continue;
    const base = name.slice(2);
    const table = columns[base];
    // Not the shape this rule is about: a view whose name is not v_<table>, or a table the schema
    // file does not define (a table made by hand has no list to compare against).
    if (!table) continue;
    const def = String(v.def || '').toLowerCase();
    // A view that filters, joins or aggregates is not a mirror of its table and has every right to
    // a shorter column list. Only the plain projection is held to "every column of the table".
    if (/\bwhere\b|\bgroup\s+by\b|\bjoin\b|\bunion\b|\blimit\b|\bhaving\b|\bdistinct\b/.test(def)) continue;
    const have = new Set((v.cols || []).map((c) => String(c).toLowerCase()));
    const missing = [...table].filter((c) => !have.has(c)).sort();
    const extra = [...have].filter((c) => !table.has(c)).sort();
    if (missing.length) gaps.push(`${name} is missing ${missing.map((c) => `${base}.${c}`).join(', ')}`);
    if (extra.length) gaps.push(`${name} has ${extra.join(', ')} which ${base} does not`);
  }
  return gaps.sort();
}

// The views, their definitions and their columns, as Postgres reports them. `temp` reads the
// session's own temp schema instead, which is the only place a test may create objects: the app's
// role has no CREATE on public in production or in the sweep database.
export async function viewColumns(query, { temp = false } = {}) {
  const scope = temp ? 'c.relnamespace = pg_my_temp_schema()' : "n.nspname = 'public'";
  const rows = await query(`SELECT c.relname AS name, pg_get_viewdef(c.oid) AS def,
      (SELECT array_agg(a.attname ORDER BY a.attnum)
         FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE ${scope} AND c.relkind IN ('v','m')`);
  return rows.map((r) => ({
    name: String(r.name),
    def: String(r.def || ''),
    cols: Array.isArray(r.cols) ? r.cols.map(String)
      : String(r.cols || '').replace(/[{}]/g, '').split(',').filter(Boolean),
  }));
}

// What the app's own role may write, per table. A table the product writes with no INSERT or
// UPDATE grant answers 500 on every save, and the only trace is in the log. This reads the
// privileges of the role the process is actually connected as, so it cannot disagree with the
// failures it is meant to predict.
export const WRITE_PRIVS = ['INSERT', 'UPDATE', 'DELETE'];

export async function writeGrants(query) {
  const rows = await query(`SELECT c.relname AS name,
      has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
      has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update,
      has_table_privilege(current_user, c.oid, 'DELETE') AS can_delete,
      pg_get_userbyid(c.relowner) AS owner,
      current_user AS connected_as
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r','p')`);
  return rows;
}

// Tables whose row the product creates, updates or deletes, missing a privilege. A table that is
// only ever read (a log the app appends to is still written, so this is rare) is listed by the
// caller as read-only instead of being silently forgiven here.
// Tables the product never updates or deletes on purpose, so a missing grant is the fence and not a
// defect: the audit log is append-only, and migrations/008 revokes UPDATE and DELETE on it while the
// application only ever INSERTs and SELECTs. The grant check called it a gap and /api/health answered
// 500 with blocking "work" on a database that was completely healthy - an alarm that fires on the
// design teaches everyone to ignore the alarm.
//
// The list is explicit rather than guessed from triggers, because a trigger that refuses UPDATE is not
// the same as a table that needs none: journal_entries carries one and the product does update it, to
// flip a draft to posted. test/health-grants.test.js holds this list against the REVOKE lines in the
// schema, so a second append-only table cannot be added without landing here too.
// Tables the product appends to and never changes. Each one is REVOKEd from the application role in
// roles.pg.sql and, for a database that already exists, in a numbered migration; the test below holds
// this list to the REVOKE lines, so a third append-only table cannot be added without landing here.
//
// journal_lines belongs here even though its DELETE grant stays: the product never deletes a line, and
// the grant is only there because a whole-company delete issues a DELETE statement against every
// tenant table and the privilege is checked before any row is read. The trigger refuses the rows.
export const READ_ONLY_FOR_APP = new Set(['audit_log', 'journal_lines']);

// The storage layer can be the fence itself. journal_lines carries a BEFORE UPDATE and a BEFORE DELETE
// trigger that raise for every role, so a missing grant there changes nothing the product could do:
// both states are the same database. On 21 Dec the owner revoked the privilege before the code that
// knew it was deliberate had deployed, and /api/health went red on a database that was correct - the
// alarm fired on a change arriving one deploy early, which is the ordering nobody can control.
//
// So a missing privilege is forgiven when the table itself refuses that operation unconditionally, and
// the check reads that from the engine rather than from a list in the code: a trigger for that event
// with no WHEN clause, on a function that raises. journal_entries is the case that keeps this honest -
// its UPDATE trigger has a WHEN clause (the posting transition) and its DELETE trigger does not, so a
// missing DELETE is forgiven there and a missing UPDATE is still a defect.
export async function guardedWrites(query) {
  const rows = await query(`SELECT c.relname AS name,
      bool_or(g.tgtype & 16 <> 0) AS guards_update,
      bool_or(g.tgtype & 8 <> 0) AS guards_delete
    FROM pg_trigger g
    JOIN pg_class c ON c.oid = g.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_proc p ON p.oid = g.tgfoid
   WHERE n.nspname = 'public' AND NOT g.tgisinternal AND g.tgqual IS NULL
     AND pg_get_functiondef(p.oid) ~* 'RAISE'
   GROUP BY c.relname`);
  const out = new Map();
  for (const r of rows) {
    const ops = new Set();
    if (r.guards_update === true || r.guards_update === 't') ops.add('UPDATE');
    if (r.guards_delete === true || r.guards_delete === 't') ops.add('DELETE');
    if (ops.size) out.set(String(r.name), ops);
  }
  return out;
}

// Tables where the application role must not hold UPDATE at all, whatever the trigger says. This is
// the loud half of the revoke, and it lives here rather than in the boot's migration path on purpose:
// a manual privilege change in the database must never be able to stop a deploy, but it must be
// visible in the periodic health answer until it is done.
export const UPDATE_MUST_BE_REVOKED = new Set(['journal_lines']);

// Reported, not blocking: /api/health carries this list so a monitor sees it, and `ok` stays true -
// between the deploy and the moment the owner runs the REVOKE there is a real window, and turning the
// site red inside it would page someone about a change that is already scheduled.
export function updateStillGranted(rows) {
  const out = [];
  for (const r of rows) {
    const name = String(r.name);
    if (UPDATE_MUST_BE_REVOKED.has(name) && r.can_update) {
      out.push(`table ${name}: the connected role can still UPDATE an append-only table`);
    }
    // The other direction, and it matters as much: without DELETE a whole-company delete fails at the
    // statement, before any row is read. Reported here so a database where the grant was taken too far
    // says so in the health answer instead of waiting for someone to try deleting a company.
    if (UPDATE_MUST_BE_REVOKED.has(name) && !r.can_delete) {
      out.push(`table ${name}: the connected role cannot DELETE, so deleting a company will fail`);
    }
  }
  return out.sort();
}

export function grantGaps(rows, { readOnly = new Set(), guarded = new Map() } = {}) {
  const gaps = [];
  for (const r of rows) {
    const name = String(r.name);
    if (readOnly.has(name)) {
      // A read-only table is one the product never updates or deletes. It still has to accept the
      // rows the product appends to it: an audit log the application cannot INSERT into is a gap,
      // and forgiving the whole row would have hidden it.
      if (!r.can_insert) gaps.push(`table ${name}: the connected role has no INSERT`);
      continue;
    }
    const fenced = guarded.get(name) || new Set();
    const missing = [];
    if (!r.can_insert) missing.push('INSERT');
    if (!r.can_update && !fenced.has('UPDATE')) missing.push('UPDATE');
    if (!r.can_delete && !fenced.has('DELETE')) missing.push('DELETE');
    if (missing.length) gaps.push(`table ${name}: the connected role has no ${missing.join(', ')}`);
  }
  return gaps.sort();
}

// ---- function bodies
// A function's name says nothing about its body. 018 was recorded as applied without running, the name
// was there, and the database kept the old body all evening. The runner no longer allows that, but a
// hand-run session can still leave a body behind, so the health answer compares what is in the database
// with what the migration files say it should be.
export function functionDefinitions(sqlText) {
  const out = [];
  const text = String(sqlText).replace(/--[^\n]*/g, ' ');
  const re = /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\([^)]*\)[\s\S]*?AS\s+\$([a-z_]*)\$([\s\S]*?)\$\2\$/gi;
  for (const m of text.matchAll(re)) out.push({ name: m[1].toLowerCase(), body: normalizeBody(m[3]) });
  return out;
}

// Whitespace, comments and case are not the function. What it does is.
export function normalizeBody(text) {
  return String(text)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// The names whose body in the database is not the body the files describe.
export function functionBodyGaps(definitions, rows) {
  const inDb = new Map(rows.map((r) => [String(r.name).toLowerCase(), String(r.def || '')]));
  // The last definition wins: a later migration replaces an earlier one on purpose (014 gave the audit
  // fence its one exception), and comparing the database against the older body would report every
  // replaced function as stale for ever.
  const latest = new Map();
  for (const d of definitions) latest.set(d.name, d);
  const gaps = [];
  for (const d of latest.values()) {
    const def = inDb.get(d.name);
    if (!def) continue; // a missing function is already drift
    const m = def.match(/AS\s+\$([a-z_]*)\$([\s\S]*?)\$\1\$/i);
    const body = m ? normalizeBody(m[2]) : normalizeBody(def);
    if (body !== d.body) gaps.push(`${d.name}: the body in the database is not the one in the migration file`);
  }
  return gaps;
}
