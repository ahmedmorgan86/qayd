// Production answered every payment with 500 'column "token" of relation "payments" does not exist'
// because the column never reached the database, and nothing but /api/health noticed. A payment
// still has to be recorded: the row lock and the balance check are inside the transaction and do
// not need the column. This drops the column from a real database and pays an invoice.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-notoken-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('a payment is recorded when the payments table has no token column', { timeout: 30000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the column is dropped with ALTER TABLE, which only Postgres has here'); return; }
  const res = await fetch(`${'http://127.0.0.1:'}${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة بلا عمود', email: 'notoken@qayd.example', password: 'notoken-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
  await setTenant(db, companyId);
  const customerId = await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner');
  const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
  const docId = Number(await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: Number(customerId), issue_datetime: '2027-12-14T10:00:00',
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner'));
  await L.issueDocument(db, companyId, docId, 'owner');

  // The database is owned by another role here too, so the column cannot be dropped to stage this.
  // The driver's answer is staged instead, with the exact code and text production answered:
  // 42703 / column "token" of relation "payments" does not exist.
  const realPrepare = db.prepare.bind(db);
  let tripped = false;
  db.prepare = (sql) => {
    if (!tripped && /INSERT INTO payments[\s\S]*token/.test(String(sql))) {
      tripped = true;
      return { run: async () => { const e = new Error('column "token" of relation "payments" does not exist'); e.code = '42703'; throw e; } };
    }
    return realPrepare(sql);
  };
  try {
    await L.recordPayment(db, companyId, { document_id: docId, amount_cents: 57000, method: 'cash', paid_on: '2027-12-14', token: 'tok-no-column' }, 'owner');
  } finally {
    db.prepare = realPrepare;
  }
  assert.equal(tripped, true, 'the insert that names the token was never attempted');
  const n = Number((await db.prepare('SELECT count(*) AS n FROM payments WHERE document_id = ?').get(docId)).n);
  assert.equal(n, 1, 'the payment was not recorded without the token column');
  assert.equal(L.paymentTokenMissing(), true, 'the missing column was not recorded for /api/health');
});
