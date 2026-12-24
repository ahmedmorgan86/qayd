// A recorded payment is a book entry, not a draft. The ledger refuses to change a posted entry; the
// payment row that explains it has to refuse too, or the books keep an entry saying the money arrived
// while the row behind it is edited or deleted. The fence guards the money and the identity; linking
// the row to the entry it posted is allowed, because recordPayment does that in the same transaction.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-payfence-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { setTenant, withConnection } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('the money on a recorded payment cannot be changed or deleted', { timeout: 30000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the fence is a Postgres trigger'); return; }
  const res = await fetch(`http://127.0.0.1:${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'fence@qayd.example', password: 'fence-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const companyId = await withConnection(db, () => companyIdOf(db, 'fence@qayd.example'));
  await withConnection(db, async () => {
    await setTenant(db, companyId);
    const customerId = await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner');
    const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
    const docId = Number(await L.createDocument(db, companyId, {
      doc_type: 'invoice', partner_id: Number(customerId), issue_datetime: '2027-12-15T10:00:00',
      lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
    }, 'owner'));
    await L.issueDocument(db, companyId, docId, 'owner');
    await L.recordPayment(db, companyId, { document_id: docId, amount_cents: 57000, method: 'cash', paid_on: '2027-12-15', token: 'fence-1' }, 'owner');
    const paid = await db.prepare('SELECT id, journal_entry_id FROM payments WHERE document_id = ?').get(docId);
    assert.ok(paid && paid.journal_entry_id, 'the payment was recorded and linked to its entry');

    // Each refusal in its own transaction: the first one aborts the transaction it runs in, and a
    // second statement in the same one would fail with 25P02 instead of testing the fence.
    await assert.rejects(
      () => withConnection(db, async () => {
        await setTenant(db, companyId);
        await db.prepare('UPDATE payments SET amount_cents = 1 WHERE id = ?').run(paid.id);
      }),
      (err) => { assert.match(String(err.message), /IMMUTABLE/, `amount change answered: ${err.message}`); return true; },
      'the money was changed on a recorded payment',
    );
    await assert.rejects(
      () => withConnection(db, async () => {
        await setTenant(db, companyId);
        await db.prepare('DELETE FROM payments WHERE id = ?').run(paid.id);
      }),
      (err) => { assert.match(String(err.message), /IMMUTABLE/, `delete answered: ${err.message}`); return true; },
      'a recorded payment was deleted',
    );
  });
});
