#!/usr/bin/env node
// Write the two demo companies into whatever DATABASE_URL points at. Only for a demo or
// a first look; a real deployment starts empty and gets its own company.
//
//   DATABASE_URL=postgres://... node scripts/seed.mjs
import { openDb, withConnection } from '../src/db.js';
import { seedIfEmpty } from '../src/seed.js';

const db = await openDb();
await withConnection(db, () => seedIfEmpty(db));
const row = await withConnection(db, () => db.prepare('SELECT COUNT(*) AS n FROM companies').get());
console.log(`companies in the database: ${row.n}`);
await db.close();
