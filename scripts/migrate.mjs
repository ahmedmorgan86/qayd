#!/usr/bin/env node
// Apply the Postgres schema (and, when the provider allows it, the app role) to whatever
// DATABASE_URL points at, then verify that isolation is actually in place.
//
//   DATABASE_URL=postgres://... node scripts/migrate.mjs
//
// Safe to run more than once: the schema is written with IF NOT EXISTS throughout.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const { databaseUrlFor } = await import('../src/db.js');
const url = databaseUrlFor(process.env);
if (!url) {
  console.error('migrate: DATABASE_URL is not set');
  process.exit(1);
}

const { default: pg } = await import('pg');
const client = new pg.Client({ connectionString: url, application_name: 'qayd-migrate' });
await client.connect();

const file = (name) => fileURLToPath(new URL(`../src/db/${name}`, import.meta.url));

const { runMigrations, migrateSteps } = await import('../src/migrations.js');

// Which order this database needs. An empty one is built from the baseline and then the numbered
// files; one that already holds a schema is brought forward by the numbered files first, because the
// baseline cannot add a column to a table that is already there and its index over that column fails
// before a numbered file ever runs (see migrateSteps).
const existing = await (async () => {
  const r = await client.query(`SELECT to_regclass('public.journal_entries') IS NOT NULL AS journal,
                                       to_regclass('public.schema_migrations') IS NOT NULL AS history`);
  const row = r.rows[0];
  if (!row.history) return row.journal === true;
  const n = await client.query('SELECT count(*)::int AS n FROM schema_migrations');
  return n.rows[0].n > 0 || row.journal === true;
})();
const steps = migrateSteps({ existing });
console.log(`database: ${existing ? 'already has a schema' : 'empty'} - order: ${steps.join(', ')}`);

// The baseline grants to qayd_app, so the role has to exist before the baseline runs. It used to be
// created by roles.pg.sql, which comes after the schema - so on a cluster where qayd_app did not
// exist yet the first GRANT failed and the migration stopped, and a restore onto that database never
// began. A managed provider may not let this role create roles at all; then this is skipped and
// roles.pg.sql explains it, and the owner path covers the app.
try {
  await client.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN
      CREATE ROLE qayd_app LOGIN;
    END IF;
  END $$;`);
} catch (err) {
  console.log(`migrate: could not create qayd_app here (${err && err.message ? err.message : err}); roles.pg.sql decides what that means`);
}

for (const step of steps) {
  if (step === 'schema') {
    try {
      await client.query(fs.readFileSync(file('schema.pg.sql'), 'utf8'));
      console.log('applied schema.pg.sql');
    } catch (err) {
      console.error(`migrate: schema.pg.sql failed: ${err && err.message ? err.message : err}`);
      await client.end();
      process.exit(1);
    }
  }

  if (step === 'roles') {
    // The app role is optional. A managed provider may not let the project role create
    // roles; without it the app connects as the owner, which is safe only because every
    // tenant table is FORCE ROW LEVEL SECURITY, so the policies apply to the owner too.
    try {
      await client.query(fs.readFileSync(file('roles.pg.sql'), 'utf8'));
      console.log('applied roles.pg.sql: qayd_app created or updated');
    } catch (err) {
      console.warn(`skipped roles.pg.sql: ${err.message}`);
      console.warn('the app will connect as the database owner; isolation still holds because RLS is FORCED');
    }
  }

  if (step === 'numbered') {
    // The numbered migrations, through the same runner the boot uses. Without this the one command an
    // operator is told to run applies the schema and the roles and leaves the numbered files unapplied,
    // so the database is half up to date and every boot retries them: npm run migrate has to end in the
    // state a successful boot would produce, or it is not a migration command.
    try {
      const out = await runMigrations(client, { log: (m) => console.log(m) });
      console.log(`numbered migrations: ${out.applied.length ? out.applied.join(', ') : 'nothing to apply'}`);
    } catch (err) {
      console.error(`migrate: numbered migrations failed: ${err && err.message ? err.message : err}`);
      await client.end();
      process.exit(1);
    }
  }
}

const stat = async (sql) => (await client.query(sql)).rows[0].n;
const tables = await stat(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r'`);
const forced = await stat(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND c.relforcerowsecurity`);
const views = await stat(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'v' AND 'security_invoker=true' = ANY (coalesce(c.reloptions, '{}'))`);

console.log(`tables: ${tables}, forced RLS: ${forced}, security_invoker views: ${views}`);
await client.end();

if (forced < 13 || views < 13) {
  console.error('migrate: isolation is not fully in place, do not start the app against this database');
  process.exit(1);
}
