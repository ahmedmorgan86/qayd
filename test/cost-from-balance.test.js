// The cost of a sale comes from the balance, not from `items.unit_cost_cents`. That field used to be
// written only when a purchase invoice was posted, so a receipt written any other way left it stale:
// on production company 11 the item stood at 238.46 while its balance was worth 215.15 a unit, and a
// sale would have moved the wrong money. Every movement refreshes the field now (syncItemCost), and
// the sale path reads the balance itself, so a stale field cannot price a sale.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-cost-balance-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const Inv = await import('../src/inventory.js');
const { ACCOUNTS } = await import('../src/accounts.js');
const { withConnection, setTenant, setPlatformListing } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

async function company() {
  const res = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({
      name: 'أحمد', company: 'شركة التكلفة',
      email: `cost-${Date.now()}@qayd.example`, password: 'cost-pass-1',
    }).toString(),
  });
  assert.equal(res.status, 302);
  return await withConnection(db, async () => {
    await setPlatformListing(db);
    const row = await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get();
    return Number(row.id);
  });
}

test('a sale is costed at the balance, not at a stale item cost', { timeout: 60000 }, async () => {
  const companyId = await company();
  const { itemId, partnerId, taxId, docId } = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
    const newItemId = await L.createItem(db, companyId, {
      code: 'SKU-COST', name_ar: 'كرتونة ورق A4', item_type: 'goods',
      unit_price_cents: 25000, unit_cost_cents: 20000, track_stock: true, tax_code_id: tax && tax.id,
    }, 'owner');
    const partnerId = Number(await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner'));
    // A receipt that is not a purchase invoice: exactly the path that leaves the item's stored
    // average behind. Five units at 200.00 - the balance is worth 1,000.00.
    await Inv.recordMovement(db, companyId, {
      item_id: newItemId, kind: 'in', quantity: 5, unit_cost_cents: 20000, moved_on: '2026-12-10', note: 'رصيد افتتاحي',
    }, 'owner');
    // The stale figure production carries, written where the old code read it.
    await db.prepare('UPDATE items SET unit_cost_cents = ? WHERE company_id = ? AND id = ?').run(23846, companyId, newItemId);
    const doc = await L.createDocument(db, companyId, {
      doc_type: 'invoice', partner_id: partnerId, issue_datetime: '2026-12-12T10:00:00',
      lines: [{ item_id: newItemId, description: 'بيع', quantity_milli: 1000, unit_price_cents: 25000, tax_code_id: tax && tax.id }],
    }, 'owner');
    await L.issueDocument(db, companyId, Number(doc), 'owner');
    return { itemId: Number(newItemId), partnerId, taxId: tax && tax.id, docId: Number(doc) };
  });

  const cogs = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare(`SELECT jl.debit_cents FROM journal_lines jl
        JOIN journal_entries je ON je.id = jl.entry_id AND je.company_id = jl.company_id
      WHERE jl.company_id = ? AND jl.account_code = ? AND jl.debit_cents > 0
      ORDER BY jl.id DESC LIMIT 1`).get(companyId, ACCOUNTS.cogs);
  });
  assert.ok(cogs, 'the sale posted a cost of sales line');
  assert.equal(Number(cogs.debit_cents), 20000,
    'one unit sold is costed at 1,000.00 / 5 = 200.00, the balance, not the stale 238.46');


});

test('stock on the shelf worth nothing is not a cost of zero', { timeout: 60000 }, async () => {
  const companyId = await company();
  const out = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
    const itemId = await L.createItem(db, companyId, {
      code: 'SKU-ZERO', name_ar: 'صنف بلا قيمة', item_type: 'goods',
      unit_price_cents: 25000, unit_cost_cents: 20000, track_stock: true, tax_code_id: tax && tax.id,
    }, 'owner');
    const partnerId = Number(await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner'));
    // Five units in at no cost: the shelf holds stock and the balance says it is worth nothing.
    await Inv.recordMovement(db, companyId, {
      item_id: itemId, kind: 'in', quantity: 5, unit_cost_cents: 0, moved_on: '2026-12-10',
    }, 'owner');
    const doc = await L.createDocument(db, companyId, {
      doc_type: 'invoice', partner_id: partnerId, issue_datetime: '2026-12-12T10:00:00',
      lines: [{ item_id: itemId, description: 'بيع', quantity_milli: 1000, unit_price_cents: 25000, tax_code_id: tax && tax.id }],
    }, 'owner');
    await L.issueDocument(db, companyId, Number(doc), 'owner');
    const cogs = await db.prepare(`SELECT jl.debit_cents FROM journal_lines jl
        JOIN journal_entries je ON je.id = jl.entry_id AND je.company_id = jl.company_id
      WHERE jl.company_id = ? AND jl.account_code = ? AND jl.debit_cents > 0
      ORDER BY jl.id DESC LIMIT 1`).get(companyId, ACCOUNTS.cogs);
    return Number(cogs && cogs.debit_cents);
  });
  // A balance that cannot price a unit falls back to the item's own cost (200.00) rather than
  // posting a sale at no cost at all.
  assert.equal(out, 20000, 'a worthless balance falls back to the item cost, it does not cost the sale at zero');
});

test('a supplier credit note brings the goods back at the cost they went in at', { timeout: 60000 }, async () => {
  const companyId = await company();
  const { movementCost, movementValue } = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
    const itemId = await L.createItem(db, companyId, {
      code: 'SKU-RET', name_ar: 'صنف مرتجع', item_type: 'goods',
      unit_price_cents: 25000, unit_cost_cents: 0, track_stock: true, tax_code_id: tax && tax.id,
    }, 'owner');
    const supplierId = Number(await L.createPartner(db, companyId, { kind: 'supplier', name_ar: 'مورد' }, 'owner'));
    const bill = Number(await L.createDocument(db, companyId, {
      doc_type: 'purchase_invoice', partner_id: supplierId, issue_datetime: '2026-12-05T10:00:00',
      lines: [{ item_id: itemId, description: 'شراء', quantity_milli: 5000, unit_price_cents: 10000, tax_code_id: tax && tax.id }],
    }, 'owner'));
    await L.issueDocument(db, companyId, bill, 'owner');
    // The supplier takes one back. A credit note carries the invoice's own price (the product
    // refuses another), so the cost the goods came in at and the note's price agree here; the
    // returned cost is what makes them agree when a rate moves between the two documents.
    const note = Number(await L.createDocument(db, companyId, {
      doc_type: 'purchase_credit_note', partner_id: supplierId, reference_document_id: bill,
      issue_datetime: '2026-12-08T10:00:00',
      lines: [{ item_id: itemId, description: 'مرتجع', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: tax && tax.id }],
    }, 'owner'));
    await L.issueDocument(db, companyId, note, 'owner');
    const row = await db.prepare(`SELECT unit_cost_cents, value_cents FROM stock_movements
      WHERE company_id = ? AND item_id = ? AND kind = 'out' ORDER BY id DESC LIMIT 1`).get(companyId, itemId);
    return { movementCost: Number(row && row.unit_cost_cents), movementValue: Number(row && row.value_cents) };
  });
  assert.equal(movementCost, 10000, 'the return comes back at the cost the goods went in at');
  assert.equal(movementValue, 10000, 'and its value follows the book cost of the goods, not the note total');
});
