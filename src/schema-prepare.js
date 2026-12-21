// Everything that has to happen to a Postgres database before anything asserts its shape: apply
// schema.pg.sql, then run the numbered migrations. It lives here rather than inline in server.js
// because it has to run BEFORE the isolation assert, and it used to run after it: a table added by
// a migration was asserted before it existed, and the boot refused to serve a database that was one
// statement away from being right. That is what killed the deploy on 21 Dec.
export async function prepareSchema(url, { log = console.log, warn = console.error } = {}) {
  const { applySchema } = await import('./schema-boot.js');
  const warnings = [];
  let applied = true;
  try {
    await applySchema(url);
    log('schema: applied schema.pg.sql');
  } catch (err) {
    const why = String(err && err.message ? err.message : err);
    applied = false;
    if (/permission denied for schema|must be owner/i.test(why)) {
      log(`schema: this role cannot change the schema (${why}); the drift check is the gate`);
    } else {
      warn(`schema: applying schema.pg.sql reported: ${why}`);
    }
  }
  try {
    const { runMigrations } = await import('./migrations.js');
    const { default: pg } = await import('pg');
    // A migration that cannot get its lock must say so, not hang: without a statement timeout the boot
    // waits behind whoever holds the view or table it is replacing, and the deploy shows no log at all.
    const client = new pg.Client({ connectionString: url, application_name: 'qayd-migrations', connectionTimeoutMillis: 8000, statement_timeout: 60000 });
    await client.connect();
    try {
      const out = await runMigrations(client, { log });
      if (!out.applied.length) log('migrations: nothing to apply');
    } finally {
      await client.end();
    }
  } catch (err) {
    const why = String(err && err.message ? err.message : err);
    if (/permission denied|must be owner/i.test(why)) {
      warnings.push(`migrations: could not run as this role: ${why.slice(0, 160)}`);
      warn(`migrations: this role cannot change the schema (${why}); the drift check is the gate`);
    } else {
      throw err;
    }
  }
  return { warnings, applied };
}
