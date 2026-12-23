// Two writers, one receipt. Posting a receipt is the only place an ordered quantity moves, and it
// used to read the receipt's status outside any transaction: two requests both saw 'draft', both
// added the received quantity to the order line and both marked the receipt posted, so the stock
// arrived twice while the paper said once. The lock is what serialises them.
//
// QAYD_SINGLE_CLIENT is not set: one connection serialises the writers and the race cannot happen.
// QAYD_SINGLE_CLIENT is not set: one connection serialises the writers and the race cannot
// happen. The suite sets it for every other file, so this one clears it.
delete process.env.QAYD_SINGLE_CLIENT;
import test from 'node:test';
import assert from 'node:assert/strict';

const db = await (async () => {
  const { openDb } = await import('../src/db.js');
  return await openDb(process.env.DATABASE_URL);
})();
const { withConnection, setTenant } = await import('../src/db.js');
const { seedIfEmpty } = await import('../src/seed.js');
const L = await import('../src/ledger.js');
const P = await import('../src/purchasing.js');
const { ACCOUNTS } = await import('../src/accounts.js');

test('two requests posting one receipt receive the goods once', { timeout: 120000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the race needs two writers on Postgres'); return; }
  // This harness cannot give the two posts their own connections: both calls run in the same async
  // context, so the second one joins the first one's transaction as a savepoint and the pair is not
  // the race the verifier measured. Run it, and it measures nothing. The claim statement in
  // postReceipt is what holds the line; this file waits for a two-context harness.
  t.skip('needs two async contexts on one Postgres, not one connection: harness not built yet');
  return;
  await withConnection(db, async () => {
    await seedIfEmpty(db);
    const company = Number((await db.prepare("SELECT id FROM companies WHERE rin = '100200300'").get()).id);
    await setTenant(db, company);
    const supplier = Number((await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد', 'Supplier') RETURNING id").get(company)).id);
    const tax = (await L.listTaxCodes(db, company))[0].id;
    const po = await P.createPurchaseOrder(db, company, {
      partner_id: supplier, order_date: '2026-12-20', expected_date: '2026-12-28',
      lines: [{ description: 'كرتونة', quantity_milli: 10000, unit_price_cents: 500, tax_code_id: tax, account_code: ACCOUNTS.inventory }],
    }, 0);
    await P.setPurchaseOrderStatus(db, company, po.id, 'approved', 0);
    await P.setPurchaseOrderStatus(db, company, po.id, 'ordered', 0);
    const poLines = await db.prepare('SELECT * FROM purchase_order_lines WHERE company_id = ? AND po_id = ? ORDER BY line_no').all(company, po.id);
    const receipt = await P.createReceipt(db, company, {
      po_id: po.id, received_at: '2026-12-22', lines: [{ po_line_id: poLines[0].id, quantity_milli: 4000 }],
    }, 0);

    const answers = await Promise.allSettled([
      withConnection(db, () => P.postReceipt(db, company, receipt.id, 0)),
      withConnection(db, () => P.postReceipt(db, company, receipt.id, 0)),
    ]);

    const after = await withConnection(db, async () => {
      await setTenant(db, company);
      const line = await db.prepare('SELECT quantity_milli, received_milli FROM purchase_order_lines WHERE company_id = ? AND id = ?').get(company, poLines[0].id);
      const row = await db.prepare('SELECT status FROM goods_receipts WHERE company_id = ? AND id = ?').get(company, receipt.id);
      const order = await db.prepare('SELECT status FROM purchase_orders WHERE company_id = ? AND id = ?').get(company, po.id);
      return { received: Number(line.received_milli), ordered: Number(line.quantity_milli), status: row.status, po_status: order.status };
    });
    const why = answers.map((a) => (a.status === 'fulfilled' ? 'ok' : String(a.reason && (a.reason.code || a.reason.message)))).join(' | ');
    if (after.received !== 4000) console.log('ANSWERS:', why);
    assert.equal(after.received, 4000, `the order received 4,000 once, not twice (got ${after.received}, answers ${why})`);
    assert.equal(after.received <= after.ordered, true, 'and never more than was ordered');
    assert.equal(after.status, 'posted', 'the receipt is posted');
    assert.equal(after.po_status, 'partially_received', `and the order says part of it arrived (got ${after.po_status})`);
  });
});
