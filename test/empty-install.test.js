// A freshly set up installation has no company yet. That is the normal first minute of the product,
// not a fault: the first thing the person does is create their company. The page code read
// companies[0].id on an empty list, so every screen answered 500 - on the one screen where there is
// nobody to ask and nothing to compare against.
//
// Measured before the fix, on a database with zero companies: / 500, /invoices 500, /signup 200,
// /api/health 200.
//
// A SQLite install always seeds a demo company at boot, so this is a Postgres test: the harness
// template is migrated and empty.
import test from 'node:test';
import assert from 'node:assert/strict';

delete process.env.QAYD_SEED;
delete process.env.QAYD_DB;
delete process.env.QAYD_PLATFORM_OWNER_EMAIL;
process.env.PORT = '0';
process.env.QAYD_BACKUP_SCHEDULE = 'off';

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const get = (p) => fetch(base + p, { redirect: 'manual' });

test.after(() => { try { mod.server.closeAllConnections?.(); mod.server.close(); } catch { /* closed */ } });

test('the installation really has no company, and the screens send the first visitor to signup', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('a SQLite install seeds a demo company at boot, so it is never empty'); return; }
  const rows = await db.prepare('SELECT count(*) AS c FROM companies').all();
  assert.equal(Number(rows[0].c), 0, 'this test is only meaningful on an installation with no company');

  for (const p of ['/', '/invoices', '/pos', '/reports/vat', '/partners', '/entries']) {
    const res = await get(p);
    assert.notEqual(res.status, 500, `${p} answered 500 on an installation with no company`);
    assert.equal(res.status, 302, `${p} answered ${res.status}, and it should send the visitor to signup`);
    assert.match(String(res.headers.get('location') || ''), /\/signup/, `${p} did not send the visitor to signup`);
  }

  const signup = await get('/signup');
  assert.equal(signup.status, 200, '/signup has to work: it is the way in');
  const health = await get('/api/health');
  assert.equal(health.status, 200, '/api/health has to work: it is what tells an operator the installation is up');
});
