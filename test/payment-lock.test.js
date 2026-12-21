// The balance check used to sit outside the transaction, so two requests could both read the same
// "remaining" and both write. The fix takes a row lock on the document before reading. This proves
// the read is inside the transaction the only way that does not depend on a race being won: another
// connection takes the lock first, the payment request starts, and while the lock is held nothing is
// recorded - then the lock is released and the payment lands. Without the lock the payment would
// complete while the row was held, which is what the assertion catches.
//
// documents carries a row policy, so any connection that takes a lock on it must set the tenant
// inside its transaction first, or the lock silently matches nothing.
//
// Postgres only. On SQLite there is no SELECT ... FOR UPDATE and BEGIN IMMEDIATE already serialises
// the writers on one connection, so the same test there would pass for the wrong reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-paylock-${Date.now()}.db`);
// No QAYD_SINGLE_CLIENT here on purpose: the lock holder must be a different connection from the
// one the request uses, or the request would run inside the holder's transaction and never block.
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = `http://127.0.0.1:${mod.server.address().port}`;
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('the payment takes the document row before it reads the balance', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the row lock only exists on Postgres; SQLite serialises writers on one connection'); return; }
  const owner = await post('/signup', { name: 'أحمد', company: 'شركة القفل', email: 'lock@qayd.example', password: 'lock-password-1' });
  assert.equal(owner.status, 302);
  const session = cookieOf(owner);
  const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
  await setTenant(db, companyId);
  const customerId = await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل القفل' }, 'owner');
  const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
  const docId = Number(await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: Number(customerId), issue_datetime: '2027-12-11T10:00:00',
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner'));
  await L.issueDocument(db, companyId, docId, 'owner');

  // The statements the payment issues, in order. The lock has to come first and the balance read
  // after it; that ordering is what makes the read and the write one unit. The blocking version is
  // the second test below: the first attempt at it held nothing, because the holding connection had
  // no tenant and the row policy made its SELECT match zero rows (test/pg-lock-control.test.js is
  // the control that caught that).
  const seen = [];
  const realPrepare = db.prepare.bind(db);
  db.prepare = (sql) => { seen.push(String(sql)); return realPrepare(sql); };
  let res;
  try {
    res = await post(`/documents/${docId}/pay`, { amount: '1140.00', method: 'cash', token: 'tok-lock-1' }, session);
  } finally {
    db.prepare = realPrepare;
  }
  assert.ok(res.status === 302 || res.status === 200, `the payment answered ${res.status}`);

  const lockAt = seen.findIndex((q) => /FOR UPDATE/i.test(q) && /documents/i.test(q));
  const balanceAt = seen.findIndex((q) => /SUM\(amount_cents\)/i.test(q));
  const insertAt = seen.findIndex((q) => /INSERT INTO payments/i.test(q));
  assert.ok(lockAt >= 0, `the payment never locked the document row: ${seen.join(' | ').slice(0, 300)}`);
  assert.ok(balanceAt > lockAt, `the balance was read before the lock (lock ${lockAt}, balance ${balanceAt})`);
  assert.ok(insertAt > balanceAt, `the payment was written before the balance was read (balance ${balanceAt}, insert ${insertAt})`);
  const after = Number((await db.prepare('SELECT count(*) AS n FROM payments WHERE document_id = ?').get(docId)).n);
  assert.equal(after, 1, 'the payment did not record');
});

test('a payment really waits on a held document row', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the row lock only exists on Postgres'); return; }
  const owner = await post('/signup', { name: 'أحمد', company: 'شركة الانتظار', email: 'wait@qayd.example', password: 'wait-password-1' });
  assert.equal(owner.status, 302);
  const session = cookieOf(owner);
  const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
  await setTenant(db, companyId);
  const customerId = await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل الانتظار' }, 'owner');
  const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
  const docId = Number(await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: Number(customerId), issue_datetime: '2027-12-13T10:00:00',
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner'));
  await L.issueDocument(db, companyId, docId, 'owner');

  const holder = await db.pool.connect();
  const watcher = await db.pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT set_config($1, $2, true)', ['qayd.company_id', String(companyId)]);
    const held = await holder.query('SELECT id FROM documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [docId, companyId]);
    assert.equal(held.rowCount, 1, 'the holder matched no row, so it holds nothing and this test would measure nothing');
    await watcher.query('SELECT set_config($1, $2, false)', ['qayd.company_id', String(companyId)]);

    let settled = false;
    const paying = post(`/documents/${docId}/pay`, { amount: '1140.00', method: 'cash', token: 'tok-wait-1' }, session)
      .then((r) => { settled = true; return r; }, (e) => { settled = true; throw e; });
    await sleep(700);
    assert.equal(settled, false, 'the payment finished while another transaction held the document row');
    const during = await watcher.query('SELECT count(*)::int AS n FROM payments WHERE document_id = $1', [docId]);
    assert.equal(during.rows[0].n, 0, 'a payment row was written while the document row was held');

    await holder.query('COMMIT');
    const res = await paying;
    assert.ok(res.status === 302 || res.status === 200, `the payment answered ${res.status} after the lock was released`);
    const after = await watcher.query('SELECT count(*)::int AS n FROM payments WHERE document_id = $1', [docId]);
    assert.equal(after.rows[0].n, 1, 'the payment did not land after the lock was released');
  } finally {
    try { await holder.query('ROLLBACK'); } catch { /* committed */ }
    holder.release(); watcher.release();
  }
});
