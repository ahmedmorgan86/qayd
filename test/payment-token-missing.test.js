// Production once answered every payment with 500 'column "token" of relation "payments" does not
// exist' because the column never reached the database, and nothing but /api/health noticed. The
// guard moved to its own table. This drops that table out from under a real database and pays an
// invoice: the answer is a named refusal and no payment, not a payment with a weaker check.
// Decided 23 Dec 2026 - docs/decisions/payments-fail-closed.md.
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
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('a payment is refused, not weakened, when the guard table is not there', { timeout: 30000 }, async () => {
  const res = await fetch(`${'http://127.0.0.1:'}${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة بلا جدول', email: 'notoken@qayd.example', password: 'notoken-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const companyId = await companyIdOf(db, 'notoken@qayd.example');
  await setTenant(db, companyId);
  const customerId = await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner');
  const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
  const docId = Number(await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: Number(customerId), issue_datetime: '2027-12-14T10:00:00',
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner'));
  await L.issueDocument(db, companyId, docId, 'owner');

  // The table is taken away the way a database that refused the guard migration has it: gone on
  // SQLite, and on Postgres the driver's answer is staged as 42P01 because the database belongs to
  // another role and DROP is not this test's to run.
  let tripped = true;
  let restore = () => {};
  if (db.driver === 'postgres') {
    const realPrepare = db.prepare.bind(db);
    tripped = false;
    db.prepare = (sql) => {
      if (!tripped && /INSERT INTO payment_tokens/.test(String(sql))) {
        tripped = true;
        return { run: async () => { const e = new Error('relation "payment_tokens" does not exist'); e.code = '42P01'; throw e; } };
      }
      return realPrepare(sql);
    };
    restore = () => { db.prepare = realPrepare; };
  } else {
    await db.exec('DROP TABLE payment_tokens');
  }
  let refused = null;
  try {
    await L.recordPayment(db, companyId, { document_id: docId, amount_cents: 57000, method: 'cash', paid_on: '2027-12-14', token: 'tok-no-table' }, 'owner');
  } catch (error) {
    refused = error;
  } finally {
    restore();
  }
  assert.equal(tripped, true, 'the guard insert was never attempted');
  assert.ok(refused, 'the payment was recorded on a database with no guard table');
  assert.equal(refused.code, 'payment_guard_missing', `the refusal was ${refused.code || refused.message}`);
  assert.equal(refused.status, 503, 'the refusal does not tell the caller this is a database problem');
  const n = Number((await db.prepare('SELECT count(*) AS n FROM payments WHERE document_id = ?').get(docId)).n);
  assert.equal(n, 0, 'a payment row survived a refusal that happened before it');
  assert.equal(L.paymentTokenMissing(), true, 'the missing guard was not recorded for /api/health');
});
