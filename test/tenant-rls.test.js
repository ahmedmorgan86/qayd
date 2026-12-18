// Every table that carries a company_id is isolated by the database, not by the query.
//
// This exists because one table was not: eta_callbacks had a company_id, no row level
// security and no policy, so the app role could read every company's callback token - the
// thing that names a company to the tax authority. Nothing in a green test run noticed,
// because the table was written and read by code that happened to pass a company id.
//
// The check is static: it reads the Postgres schema and the one list the SQLite driver uses,
// and fails when a tenant table is missing from either. A behaviour test cannot catch this,
// because the hole is in the schema, and the schema is what gets applied to a live database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TENANT_TABLES } from '../src/db.js';

const pg = readFileSync(new URL('../src/db/schema.pg.sql', import.meta.url), 'utf8');
const sqlite = readFileSync(new URL('../src/db.js', import.meta.url), 'utf8');

// The tables the Postgres schema declares with a company_id column.
function tablesWithCompanyId() {
  const found = [];
  const re = /CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g;
  for (const m of pg.matchAll(re)) {
    if (/\bcompany_id\b/.test(m[2])) found.push(m[1]);
  }
  return found;
}

// A table that carries a company_id and is deliberately not tenant-scoped, with the reason.
// Anything else that appears in the schema with a company_id and no isolation fails the test.
const EXEMPT = new Map([
  ['memberships', 'read before a tenant exists: the sign-in has to find which companies a person '
    + 'belongs to, so its policy has to allow the row by user as well as by company. Open finding.'],
]);

test('every table with a company_id is in the tenant list', () => {
  const declared = tablesWithCompanyId();
  assert.ok(declared.length >= 15, `only ${declared.length} tenant tables found in the schema`);
  const missing = declared.filter((t) => !TENANT_TABLES.includes(t) && !EXEMPT.has(t));
  assert.deepEqual(missing, [], `these tables carry a company_id and are not isolated: ${missing.join(', ')}`);
});

test('every tenant table is in the Postgres row level security pass', () => {
  // The schema applies RLS with DO blocks that loop over arrays of table names; a later block
  // covers the tables that arrived with the till, payroll and stock. Every block counts.
  const blocks = [...pg.matchAll(/FOREACH t IN ARRAY ARRAY\[([\s\S]*?)\]/g)];
  assert.ok(blocks.length >= 3, `found ${blocks.length} row level security blocks, expected the schema's own passes`);
  const looped = new Set(blocks.flatMap((b) => [...b[1].matchAll(/'(\w+)'/g)].map((m) => m[1])));
  // The tables added one at a time are written out instead of looped, and count the same.
  const explicit = new Set([...pg.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY;/g)].map((m) => m[1]));
  const forced = new Set([...pg.matchAll(/ALTER TABLE (\w+) FORCE ROW LEVEL SECURITY;/g)].map((m) => m[1]));
  const listed = new Set([...looped, ...explicit]);
  const missing = TENANT_TABLES.filter((t) => !listed.has(t));
  assert.deepEqual(missing, [], `these tenant tables are never given row level security: ${missing.join(', ')}`);
  // ENABLE alone leaves the owner exempt, and the app connects as the owner on providers that
  // will not let it create a role. FORCE is what makes the policy apply to every session.
  const unforced = TENANT_TABLES.filter((t) => !looped.has(t) && !forced.has(t));
  assert.deepEqual(unforced, [], `these tenant tables are not FORCEd: ${unforced.join(', ')}`);
});

test('the SQLite driver isolates the same tables', () => {
  // The SQLite build has no policies; it isolates with a view and three triggers per table,
  // created from TENANT_TABLES. The list itself is the isolation, so it is read here.
  const list = sqlite.match(/export const TENANT_TABLES = \[([\s\S]*?)\];/);
  assert.ok(list, 'TENANT_TABLES is gone from db.js');
  const names = new Set([...list[1].matchAll(/'(\w+)'/g)].map((m) => m[1]));
  const declared = tablesWithCompanyId();
  const missing = declared.filter((t) => !names.has(t) && !EXEMPT.has(t));
  assert.deepEqual(missing, [], `these tables are isolated on Postgres and not on SQLite: ${missing.join(', ')}`);
});

test('a callback token is the one lookup that crosses tenants, and it returns an id only', () => {
  // A callback arrives with no session, so the token itself has to name the company. That one
  // read is a SECURITY DEFINER function; if it is missing the callbacks stop working, and if it
  // returned the row it would hand back the token it was given.
  const fn = pg.match(/CREATE OR REPLACE FUNCTION qayd_company_by_callback_token[\s\S]*?\$\$;/);
  assert.ok(fn, 'the callback token function is gone from the schema');
  assert.match(fn[0], /SECURITY DEFINER/, 'the function no longer reads past the tenant policy');
  assert.match(fn[0], /SELECT company_id FROM eta_callbacks WHERE token = p_token/,
    'the function must return the company id and nothing else');
  assert.match(pg, /GRANT EXECUTE ON FUNCTION qayd_company_by_callback_token\(text\) TO qayd_app/,
    'the app role cannot call the function');
});
