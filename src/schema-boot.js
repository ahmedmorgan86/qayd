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
  const client = new pg.Client({ connectionString: databaseUrl, application_name: 'qayd-boot-migrate' });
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
    const client = new pg.Client({ connectionString: databaseUrl, application_name: 'qayd-schema-drift' });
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
