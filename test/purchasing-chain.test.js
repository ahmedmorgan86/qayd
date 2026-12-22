// The chain a client asks for on the first day: an order to the supplier, a receipt for what
// arrived, and a bill that knows both. The rule that makes it a chain rather than three papers is
// the last assertion in this file: a bill that came from an order is refused at issue until a
// receipt says the goods are here.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-purchasing-${Date.now()}.db`);

const { openDb, withConnection, setTenant } = await import('../src/db.js');
const { seedIfEmpty } = await import('../src/seed.js');
const L = await import('../src/ledger.js');
const P = await import('../src/purchasing.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const expectCode = async (label, promise, code) => {
  try { await promise; } catch (err) { assert.equal(err.code, code, `${label}: expected ${code}, got ${err.code}`); return; }
  assert.fail(`${label}: expected ${code}, the call was accepted`);
};

test('an order, a partial receipt, the rest, and a bill that cannot post before the goods', { timeout: 120000 }, async () => {
  const db = await openDb(process.env.DATABASE_URL || process.env.QAYD_DB);
  try {
    await withConnection(db, async () => {
      await seedIfEmpty(db);
      const company = Number((await db.prepare("SELECT id FROM companies WHERE rin = '100200300'").get()).id);
      await setTenant(db, company);
      const supplier = Number((await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد', 'Supplier') RETURNING id").get(company)).id);
      const tax = (await L.listTaxCodes(db, company))[0].id;

      const po = await P.createPurchaseOrder(db, company, {
        partner_id: supplier, order_date: '2026-12-20', expected_date: '2026-12-28',
        lines: [
          { description: 'كرتونة', quantity_milli: 10000, unit_price_cents: 500, tax_code_id: tax, account_code: ACCOUNTS.inventory },
          { description: 'شريط لاصق', quantity_milli: 5000, unit_price_cents: 100, tax_code_id: tax, account_code: ACCOUNTS.inventory },
        ],
      }, 0);
      assert.equal(po.po_no, 1, 'the first order of the year is PO 1, numbered by the server');
      assert.equal((await P.listPurchaseOrders(db, company)).length, 1);

      // Nothing is received before the order is sent: a draft order is not a promise to anyone.
      const poLines = await db.prepare('SELECT * FROM purchase_order_lines WHERE company_id = ? AND po_id = ? ORDER BY line_no').all(company, po.id);
      await expectCode('a receipt before the order is sent', P.createReceipt(db, company, { po_id: po.id, received_at: '2026-12-21', lines: [{ po_line_id: poLines[0].id, quantity_milli: 1000 }] }, 0), 'po_not_ordered');

      await P.setPurchaseOrderStatus(db, company, po.id, 'approved', 0);
      await P.setPurchaseOrderStatus(db, company, po.id, 'ordered', 0);
      // A transition that is not in the table is refused, not guessed at.
      await expectCode('ordered back to draft', P.setPurchaseOrderStatus(db, company, po.id, 'draft', 0), 'bad_transition');

      const part = await P.createReceipt(db, company, {
        po_id: po.id, received_at: '2026-12-22', lines: [{ po_line_id: poLines[0].id, quantity_milli: 4000 }],
      }, 0);
      assert.equal(part.receipt_no, 1);
      // Over-receipt is refused before anything is written.
      await expectCode('more than the order asked for', P.createReceipt(db, company, {
        po_id: po.id, received_at: '2026-12-22', lines: [{ po_line_id: poLines[0].id, quantity_milli: 11000 }],
      }, 0), 'over_receipt');

      const posted = await P.postReceipt(db, company, part.id, 0);
      assert.equal(posted.po_status, 'partially_received', 'one line of two received is a partial order');

      // The bill for the order, linked but with no receipt: it waits.
      const bill = await L.createDocument(db, company, {
        doc_type: 'purchase_invoice', partner_id: supplier, issue_datetime: '2026-12-22T10:00:00Z',
        lines: [{ description: 'كرتونة', quantity_milli: 4000, unit_price_cents: 500, tax_code_id: tax, account_code: ACCOUNTS.inventory }],
      }, 'test');
      const link = await P.linkBill(db, company, { document_id: bill, po_id: po.id }, 0);
      assert.equal(link.awaiting_receipt, true);
      await expectCode('a bill whose receipt is not posted', L.issueDocument(db, company, bill, 'test'), 'awaiting_receipt');

      // Linking the receipt it actually arrived on lets it post.
      const linked = await P.linkBill(db, company, { document_id: bill, po_id: po.id, receipt_id: part.id }, 0);
      assert.equal(linked.awaiting_receipt, false);
      await L.issueDocument(db, company, bill, 'test');
      const issued = await db.prepare('SELECT status, doc_no FROM documents WHERE company_id = ? AND id = ?').get(company, bill);
      assert.equal(issued.status, 'issued');

      // The rest arrives, and the order closes itself.
      const rest = await P.createReceipt(db, company, {
        po_id: po.id, received_at: '2026-12-27', lines: [
          { po_line_id: poLines[0].id, quantity_milli: 6000 },
          { po_line_id: poLines[1].id, quantity_milli: 5000 },
        ],
      }, 0);
      const done = await P.postReceipt(db, company, rest.id, 0);
      assert.equal(done.po_status, 'received');
      const poRow = await db.prepare('SELECT status FROM purchase_orders WHERE company_id = ? AND id = ?').get(company, po.id);
      assert.equal(poRow.status, 'received');
    });
  } finally {
    await db.close();
  }
});
