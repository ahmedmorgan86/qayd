#!/usr/bin/env node
// Set (or change) the app password. No redeploy: the hash lives in the database, and the
// running app reads it per request.
//
//   DATABASE_URL=postgres://... QAYD_GATE_PASSWORD_FILE=/tmp/pw node scripts/set-gate-password.mjs
//   DATABASE_URL=postgres://... QAYD_GATE_PASSWORD='...' node scripts/set-gate-password.mjs
//
// The password itself is never printed and never written to the repo.
import fs from 'node:fs';
import crypto from 'node:crypto';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('set-gate-password: DATABASE_URL is not set');
  process.exit(1);
}
const file = process.env.QAYD_GATE_PASSWORD_FILE;
const password = file ? fs.readFileSync(file, 'utf8').trim() : String(process.env.QAYD_GATE_PASSWORD || '');
if (!password) {
  console.error('set-gate-password: give QAYD_GATE_PASSWORD_FILE or QAYD_GATE_PASSWORD');
  process.exit(1);
}
if (password.length < 12) {
  console.error('set-gate-password: use at least 12 characters');
  process.exit(1);
}

const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(password, salt, 32);
const stored = `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;

const { default: pg } = await import('pg');
const client = new pg.Client({ connectionString: url, application_name: 'qayd-set-gate' });
await client.connect();
await client.query(
  `INSERT INTO app_access (id, password_hash, updated_at) VALUES (1, $1, now())
   ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash, updated_at = now()`,
  [stored],
);
const { rows } = await client.query('SELECT updated_at FROM app_access WHERE id = 1');
console.log(`gate password set at ${rows[0].updated_at.toISOString()}; existing sessions are now invalid`);
await client.end();
