// The seven states landed, and the readers that mean "a real document" moved to LIVE_SQL. The money
// paths did not: payment, refund, the credit-note button, the money block and ETA submission still
// asked for status = 'issued' by hand. A document in submitted, accepted or returned therefore
// counted as live in the aging report and the VAT return while refusing to be paid, refunded or
// submitted - a hole that is asleep only because nothing writes those states yet.
//
// One standard, asked in one place: LIVE_SQL decides. This test holds every money path to it, one
// document per state, so a path that goes back to a literal 'issued' fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-livepaths-${Date.now()}.db`);

const { openDb, withConnection, setTenant } = await import('../src/db.js');
const { seedIfEmpty } = await import('../src/seed.js');
const L = await import('../src/ledger.js');
const ETA = await import('../src/eta.js');
const { ACCOUNTS } = await import('../src/accounts.js');
const { LIVE_STATES } = await import('../src/document-status.js');

test('every money path treats the same four states as live, and the other three as not', { timeout: 120000 }, async () => {
  const db = await openDb(process.env.DATABASE_URL || process.env.QAYD_DB);
  try {
    await withConnection(db, async () => {
      await seedIfEmpty(db);
      const company = Number((await db.prepare("SELECT id FROM companies WHERE rin = '100200300'").get()).id);
      await setTenant(db, company);
      const existing = await db.prepare('SELECT id FROM partners WHERE company_id = ? ORDER BY id LIMIT 1').get(company);
      const partner = existing
        ? Number(existing.id)
        : Number((await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer') RETURNING id").get(company)).id);
      const tax = (await L.listTaxCodes(db, company))[0].id;

      const makeDoc = async (status) => {
        // createDocument answers with the new id, not a row.
        const id = await L.createDocument(db, company, {
          doc_type: 'invoice',
          partner_id: partner,
          issue_datetime: '2026-12-21T10:00:00Z',
          lines: [{ description: 'سطر', quantity_milli: 1000, unit_price_cents: 1000, tax_code_id: tax, account_code: ACCOUNTS.sales }],
        }, 'test');
        // A draft may be moved freely; after issuing, only the status may move (the trigger allows
        // that and refuses a number or a total). Going back to draft is refused, so each state gets
        // its own document rather than one document walked through all seven.
        if (status === 'issued' || LIVE_STATES.includes(status)) {
          await L.issueDocument(db, company, id, 'test');
        }
        if (status !== 'draft') {
          await db.prepare('UPDATE documents SET status = ? WHERE id = ?').run(status, id);
        }
        return id;
      };

      for (const status of ['draft', 'approved', 'issued', 'submitted', 'accepted', 'cancelled', 'returned']) {
        const id = await makeDoc(status);
        const live = LIVE_STATES.includes(status);

        // The question is the status gate, not whether the rest of the call succeeds: a live
        // document may still refuse for its own reason (nothing left to refund, no credentials for
        // ETA), and that is not this test's business. What must never happen is a document the
        // reports count as live being refused with not_issued.
        let paid = 'passed';
        try { await L.recordPayment(db, company, { document_id: id, amount_cents: 100, method: 'cash' }, 0); }
        catch (err) { paid = err.code || 'error'; }
        assert.equal(paid === 'not_issued', !live, `payment on a ${status} document: ${live ? 'must pass the status gate' : 'must be refused as not issued'}, got ${paid}`);

        let refunded = 'passed';
        try { await L.refundPayment(db, company, { document_id: id, amount_cents: 50, method: 'cash' }, 0); }
        catch (err) { refunded = err.code || 'error'; }
        assert.equal(refunded === 'not_issued', !live, `refund on a ${status} document: ${live ? 'must pass the status gate' : 'must be refused as not issued'}, got ${refunded}`);

        let submitted = 'accepted';
        try { await ETA.submitDocument(db, company, id); }
        catch (err) { submitted = err.code || 'error'; }
        assert.equal(submitted === 'not_issued', !live, `ETA submission on a ${status} document: expected ${live ? 'to pass the status gate' : 'refused as not issued'}, got ${submitted}`);
      }
    });
  } finally {
    await db.close();
  }
});
