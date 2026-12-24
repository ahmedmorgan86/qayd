// Does production carry every migration this commit ships? Read-only, and it refuses the deploy.
//
// Migrations are applied by hand, as the owner connection (docs/deploy-runbook.md). That is
// deliberate: an automatic apply from CI would put a migration nobody read straight into the
// database, and the role that cannot alter the tables is the same guard that keeps a bad one out.
// The gap that guard leaves is this one: code that needs a migration can deploy before the
// migration is applied. On 22 Dec exactly that happened - the app booted, found 026 pending, could
// not run it as its own role, and refused every write until someone applied it by hand.
//
// So the deploy job asks the database what it has. Pending or changed migrations fail the run.
//   DATABASE_URL=postgres://... node scripts/migrate-preflight.mjs
import pg from 'pg';
import { listMigrations, planMigrations } from '../src/migrations.js';

const { databaseUrlFor } = await import('../src/db.js');
const url = databaseUrlFor(process.env);
if (!url) {
  console.error('migrate-preflight: DATABASE_URL is not set, so nothing was measured and this run does not claim the migrations are applied');
  process.exit(1);
}
const client = new pg.Client({ connectionString: url, ssl: /sslmode=require/.test(url) ? { rejectUnauthorized: false } : undefined });
await client.connect();
try {
  const who = await client.query('SELECT current_user AS role');
  console.log(`migrate-preflight: connected as ${who.rows[0].role}`);
  // Readable from the run's annotations, so a person can see which role the secret holds without
  // anyone printing a connection string.
  console.log(`::notice::DATABASE_URL connects as ${who.rows[0].role}`);
  const there = await client.query("SELECT to_regclass('public.schema_migrations') IS NOT NULL AS has");
  if (!there.rows[0].has) {
    console.error('migrate-preflight: this database has no schema_migrations table, so no migration is recorded as applied');
    process.exit(1);
  }
  const rows = await client.query('SELECT version, checksum FROM schema_migrations');
  const applied = new Map(rows.rows.map((r) => [String(r.version), String(r.checksum)]));
  const plan = planMigrations(listMigrations(), applied);
  if (plan.changed.length) {
    console.error(`migrate-preflight: these migrations changed after being applied: ${plan.changed.join(', ')}`);
    process.exit(1);
  }
  if (plan.pending.length) {
    console.error(`migrate-preflight: ${plan.pending.length} migration(s) in this commit are not applied to production: `
      + `${plan.pending.map((m) => m.version).join(', ')}. Apply them with the owner connection before deploying: `
      + 'DATABASE_URL=<owner connection> npm run migrate');
    process.exit(1);
  }
  console.log(`migrate-preflight: every migration in this commit is applied (${applied.size} recorded)`);
} finally {
  await client.end();
}
