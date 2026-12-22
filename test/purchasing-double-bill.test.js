// Two supplier bills on one receipt is the same goods billed twice, paid twice and stocked twice.
// Measured on 22 Dec on a database built from the code: two bills of 1,000.00 each, both linked to
// receipt 1, both accepted, and the gate answered {linked:true, awaiting_receipt:false} for both -
// the same "the goods are here" for one delivery.
//
// This test walks past the gate to the posting: the second bill must be refused by name, and one
// entry only may exist for the receipt.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-dblbill-${Date.now()}.db`);

const { openDb, withConnection, setTenant } = await import('../src/db.js');
const { seedIfEmpty } = await import('../src/seed.js');
const L = await import('../src/ledger.js');
const P = await import('../src/purchasing.js');
const { ACCOUNTS } = await import('../src/accounts.js');

test('a second bill on the same receipt is refused, and names the first', { timeout: 120000 }, async () => {
  const db = await openDb(process.env.DATABASE_URL || process.env.QAYD_DB);
  try {
    await withConnection(db, async () => {
      await seedIfEmpty(db);
      const company = Number((await db.prepare("SELECT id FROM companies WHERE rin = '100200300'").get()).id);
      await setTenant(db, company);
      const supplier = Number((await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد', 'Supplier') RETURNING id").get(company)).id);
      const tax = (await L.listTaxCodes(db, company))[0].id;
      const bill = async (cents) => L.createDocument(db, company, {
        doc_type: 'purchase_invoice', partner_id: supplier, issue_datetime: '2026-12-22T10:00:00Z',
        lines: [{ description: 'بضاعة', quantity_milli: 1000, unit_price_cents: cents, tax_code_id: tax, account_code: ACCOUNTS.inventory }],
      }, 'test');

      const po = await P.createPurchaseOrder(db, company, {
        partner_id: supplier, order_date: '2026-12-20',
        lines: [{ description: 'بضاعة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax, account_code: ACCOUNTS.inventory }],
      }, 0);
      await P.setPurchaseOrderStatus(db, company, po.id, 'approved', 0);
      await P.setPurchaseOrderStatus(db, company, po.id, 'ordered', 0);
      const poLine = await db.prepare('SELECT id FROM purchase_order_lines WHERE company_id = ? AND po_id = ?').get(company, po.id);
      const receipt = await P.createReceipt(db, company, { po_id: po.id, received_at: '2026-12-22', lines: [{ po_line_id: poLine.id, quantity_milli: 1000 }] }, 0);
      await P.postReceipt(db, company, receipt.id, 0);

      const first = await bill(100000);
      const second = await bill(100000);

      await P.linkBill(db, company, { document_id: first, po_id: po.id, receipt_id: receipt.id }, 0);
      await L.issueDocument(db, company, first, 'test');

      // The second bill may not take the same receipt, and the refusal carries the first one's number.
      const firstDoc = await db.prepare('SELECT doc_no FROM documents WHERE company_id = ? AND id = ?').get(company, first);
      await assert.rejects(
        () => P.linkBill(db, company, { document_id: second, po_id: po.id, receipt_id: receipt.id }, 0),
        (err) => {
          assert.equal(err.code, 'receipt_already_billed');
          assert.ok(String(err.en).includes(firstDoc.doc_no), `the refusal names the first bill: ${err.en}`);
          return true;
        },
      );

      // And the database carries the rule itself, for any caller that forgets to ask. Read from the
      // catalog rather than attempted: a refused INSERT aborts the transaction it runs in, and the
      // statements after it then fail as 25P02 - which reads like a refusal nobody measured.
      const indexName = 'ux_supplier_bill_links_receipt';
      const has = db.driver === 'postgres'
        ? (await db.prepare('SELECT indexname FROM pg_indexes WHERE schemaname = ? AND indexname = ?').all('public', indexName)).length
        : (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").all(indexName)).length;
      assert.equal(Number(has), 1, 'the unique index on (company_id, receipt_id) exists');

      const links = await db.prepare('SELECT COUNT(*) AS n FROM supplier_bill_links WHERE company_id = ? AND receipt_id = ?').get(company, receipt.id);
      assert.equal(Number(links.n), 1, 'one receipt, one bill');
      // One entry for the goods, not two.
      const entries = await db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ? AND source_id = ?").get(company, first);
      assert.equal(Number(entries.n), 1, 'the bill posted exactly one entry');
    });
  } finally {
    await db.close();
  }
});
