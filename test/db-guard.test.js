// The platform runs on Postgres. If DATABASE_URL is missing there, the service must refuse to
// start instead of quietly writing to a SQLite file that disappears with the next deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { tempDb } from './support/tmp.js';

process.env.QAYD_DB = tempDb('guard');
delete process.env.DATABASE_URL;

const { openDb } = await import('../src/db.js');

test('a platform start without DATABASE_URL is refused, and the reason names the variable', async () => {
  process.env.RENDER = 'true';
  try {
    await assert.rejects(() => openDb(process.env.QAYD_DB), /DATABASE_URL is not set on the platform/);
  } finally {
    delete process.env.RENDER;
  }
});

test('the same missing variable on a laptop is still allowed: local work uses SQLite', async () => {
  const db = await openDb(process.env.QAYD_DB);
  assert.equal(db.driver, 'sqlite');
});
