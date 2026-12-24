#!/usr/bin/env node
// Is the database the code is pointed at carrying everything schema.pg.sql promises?
//
//   DATABASE_URL=postgres://... npm run schema-drift
//
// Exit 0 when nothing is missing, 1 with the list when something is. The server runs the same
// check at boot; this is the one to run after a deploy, from the runbook.
import { checkDrift } from '../src/schema-boot.js';

const { databaseUrlFor } = await import('../src/db.js');
const url = databaseUrlFor(process.env);
if (!url) {
  console.error('schema-drift: DATABASE_URL is not set');
  process.exit(1);
}
const { expected, missing } = await checkDrift(url);
console.log(`schema-drift: ${expected.tables.length} tables, ${expected.views.length} views, ${expected.functions.length} functions expected`);
if (missing.length) {
  console.error(`schema-drift: ${missing.length} missing:`);
  for (const m of missing) console.error(`  - ${m}`);
  process.exit(1);
}
console.log('schema-drift: nothing missing');
