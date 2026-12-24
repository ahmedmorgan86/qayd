// The control for any lock test: does a holder actually hold? Two connections, one BEGINs and takes
// the row, the other asks for it with NOWAIT and must be told the lock is not available (55P03). If
// the second one succeeds, the holder was holding nothing - autocommit, or a WHERE that matched no
// row - and any conclusion drawn from it measured the harness, not the code.
// documents carries a row policy, so any connection that takes a lock on it must set the tenant
// inside its transaction first, or the lock silently matches nothing.
//
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-lockctl-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('a holder with BEGIN really holds the row, and NOWAIT says so', { timeout: 30000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('row locks are a Postgres question'); return; }
  const owner = await fetch(`${'http://127.0.0.1:'}${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة القفل', email: 'lockctl@qayd.example', password: 'lockctl-pass-1' }).toString(),
  });
  assert.equal(owner.status, 302);
  const companyId = await companyIdOf(db, 'lockctl@qayd.example');
  await setTenant(db, companyId);
  const customerId = await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner');
  const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
  const docId = Number(await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: Number(customerId), issue_datetime: '2027-12-12T10:00:00',
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner'));

  const a = await db.pool.connect();
  const b = await db.pool.connect();
  try {
    await a.query('BEGIN');
    // The holder's own connection has no tenant, and documents carries the tenant policy: without
    // this the lock matched zero rows and held nothing, which is exactly the trap this control
    // exists to catch - it caught it here first.
    await a.query('SELECT set_config($1, $2, true)', ['qayd.company_id', String(companyId)]);
    const held = await a.query('SELECT id FROM documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [docId, companyId]);
    assert.equal(held.rowCount, 1, 'the holder matched no row, so it holds nothing');
    const pids = await a.query('SELECT pg_backend_pid() AS p');
    const pidb = await b.query('SELECT pg_backend_pid() AS p');
    assert.notEqual(pids.rows[0].p, pidb.rows[0].p, 'both connections are the same backend');
    // The waiter needs the tenant too, or its WHERE matches nothing and it "wins" by doing no work.
    await b.query('SELECT set_config($1, $2, false)', ['qayd.company_id', String(companyId)]);
    await assert.rejects(
      () => b.query('SELECT id FROM documents WHERE id = $1 AND company_id = $2 FOR UPDATE NOWAIT', [docId, companyId]),
      (err) => { assert.equal(err.code, '55P03', `NOWAIT answered ${err.code}: ${err.message}`); return true; },
      'the second connection took a row the first one had locked',
    );
    await a.query('COMMIT');
    const after = await b.query('SELECT id FROM documents WHERE id = $1 AND company_id = $2 FOR UPDATE NOWAIT', [docId, companyId]);
    assert.equal(after.rowCount, 1, 'the row was still locked after the holder committed');
  } finally {
    try { await a.query('ROLLBACK'); } catch { /* committed */ }
    a.release(); b.release();
  }
});
