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

test('stock on the shelf worth nothing is not priced by guesswork, and never goes negative', { timeout: 60000 }, async () => {
  const companyId = await company();
  const out = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
    const itemId = await L.createItem(db, companyId, {
      code: 'SKU-ZERO', name_ar: 'صنف بلا قيمة', item_type: 'goods',
      unit_price_cents: 25000, unit_cost_cents: 20000, track_stock: true, tax_code_id: tax && tax.id,
    }, 'owner');
    const partnerId = Number(await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner'));
    // Five units in at no cost: the shelf holds stock and the books say it is worth nothing.
    await Inv.recordMovement(db, companyId, {
      item_id: itemId, kind: 'in', quantity: 5, unit_cost_cents: 0, moved_on: '2026-12-10',
    }, 'owner');
    const doc = await L.createDocument(db, companyId, {
      doc_type: 'invoice', partner_id: partnerId, issue_datetime: '2026-12-12T10:00:00',
      lines: [{ item_id: itemId, description: 'بيع', quantity_milli: 1000, unit_price_cents: 25000, tax_code_id: tax && tax.id }],
    }, 'owner');
    await L.issueDocument(db, companyId, Number(doc), 'owner');
    const bal = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS v,
        COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS q
      FROM v_stock_movements WHERE item_id = ?`).get(itemId);
    return { value: Number(bal.v), qty: Number(bal.q) };
  });
  // The balance cannot price a unit, so the cost is the balance's own answer - zero - and never the
  // item's stored 200.00, which would withdraw value the shelf does not hold. This one fails on
  // efdd816 with -20000: on 0107a8d the sale already took the item's cost, so there was nothing to
  // fall back to.
  assert.equal(out.qty, 4000, 'four units are still on the shelf');
  assert.equal(out.value, 0, 'and the balance is not driven below zero');
});

// Coverage, not proof: the note must carry the invoice's price, so the document price and the book
// cost agree here and this would pass either way. The proof is the dollar case below.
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

test('a supplier credit note at another rate leaves the supplier with the difference', { timeout: 60000 }, async () => {
  const companyId = await company();
  const Fx = await import('../src/fx.js');
  const out = await withConnection(db, async () => {
    await setTenant(db, companyId);
    await Fx.addCurrency(db, companyId, { code: 'USD', name_ar: 'دولار', name_en: 'Dollar' }, 'owner');
    await Fx.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-01', rate_to_egp: '48' }, 'owner');
    await Fx.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-08', rate_to_egp: '50' }, 'owner');
    const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
    const itemId = await L.createItem(db, companyId, {
      code: 'SKU-FX', name_ar: 'صنف بالدولار', item_type: 'goods',
      unit_price_cents: 25000, unit_cost_cents: 0, track_stock: true, tax_code_id: tax && tax.id,
    }, 'owner');
    const supplierId = Number(await L.createPartner(db, companyId, { kind: 'supplier', name_ar: 'مورد' }, 'owner'));
    const bill = Number(await L.createDocument(db, companyId, {
      doc_type: 'purchase_invoice', partner_id: supplierId, currency: 'USD', issue_datetime: '2026-12-05T10:00:00',
      lines: [{ item_id: itemId, description: 'شراء', quantity_milli: 5000, unit_price_cents: 10000, tax_code_id: tax && tax.id }],
    }, 'owner'));
    await L.issueDocument(db, companyId, bill, 'owner');
    const note = Number(await L.createDocument(db, companyId, {
      doc_type: 'purchase_credit_note', partner_id: supplierId, currency: 'USD', reference_document_id: bill,
      issue_datetime: '2026-12-08T10:00:00',
      lines: [{ item_id: itemId, description: 'مرتجع', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: tax && tax.id }],
    }, 'owner'));
    await L.issueDocument(db, companyId, note, 'owner');
    const d = await db.prepare('SELECT journal_entry_id, total_cents FROM documents WHERE id = ?').get(note);
    const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM journal_lines WHERE company_id = ? AND entry_id = ?').all(companyId, d.journal_entry_id);
    const movement = await db.prepare("SELECT unit_cost_cents, value_cents FROM stock_movements WHERE company_id = ? AND item_id = ? AND kind = 'out' ORDER BY id DESC LIMIT 1").get(companyId, itemId);
    return { lines, movement, total: Number(d.total_cents) };
  });
  const inv = out.lines.find((l) => l.account_code === ACCOUNTS.inventory);
  assert.equal(Number(out.movement.value_cents), 480000, 'the return leaves at the 4,800.00 the goods cost');
  assert.equal(Number(inv.credit_cents), Number(out.movement.value_cents),
    'the inventory line and the movement are the same number');
  const dr = out.lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const cr = out.lines.reduce((s, l) => s + Number(l.credit_cents), 0);
  assert.equal(dr, cr, 'the entry still balances');
  const pay = out.lines.find((l) => l.account_code === ACCOUNTS.payable);
  // The note is 114.00 dollars at 50 - 5,700.00 EGP - and the stock took 4,800.00 of it, so the
  // supplier is relieved of 5,500.00 and the 200.00 the rate moved stays on their balance.
  assert.equal(Number(pay.debit_cents), 550000, 'the supplier keeps the 200.00 the rate moved');
});

test('a manual issue at no named cost takes the balance, not the item cost', { timeout: 60000 }, async () => {
  const companyId = await company();
  const out = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const itemId = await L.createItem(db, companyId, {
      code: 'SKU-MAN', name_ar: 'صنف يدوي', item_type: 'goods', unit_cost_cents: 20000, track_stock: true,
    }, 'owner');
    // Five in at no cost: the shelf is worth nothing, and the item still says 200.00.
    await Inv.recordMovement(db, companyId, { item_id: itemId, kind: 'in', quantity: 5, unit_cost_cents: 0, moved_on: '2026-12-10' }, 'owner');
    // A manual issue that names no cost - the stock screen's own path.
    const mv = await Inv.recordMovement(db, companyId, { item_id: itemId, kind: 'out', quantity: 1, moved_on: '2026-12-11' }, 'owner');
    const bal = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS v,
        COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS q
      FROM v_stock_movements WHERE item_id = ?`).get(itemId);
    return { value: Number(mv.value_cents), balValue: Number(bal.v), balQty: Number(bal.q) };
  });
  assert.equal(out.value, 0, 'the issue takes the balance cost, which is nothing');
  assert.equal(out.balQty, 4000, 'four units are still on the shelf');
  assert.equal(out.balValue, 0, 'and the balance is not driven below zero');
});

test('a balance worth one piastre over a thousand units is worth nothing to a sale, and it is named', { timeout: 60000 }, async () => {
  const companyId = await company();
  const flagged = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const itemId = await L.createItem(db, companyId, { code: 'SKU-THIN', name_ar: 'صنف رفيع', name_en: 'Thin', item_type: 'goods', track_stock: true }, 'owner');
    // One unit at one piastre, then a thousand at no cost: the balance is one piastre over 1001
    // units, so the cost of a unit rounds to zero. The raw value is positive, which is why the
    // filter has to ask the cost, not the value.
    await Inv.recordMovement(db, companyId, { item_id: itemId, kind: 'in', quantity: 1, unit_cost_cents: 1, moved_on: '2026-12-11' }, 'owner');
    await Inv.recordMovement(db, companyId, { item_id: itemId, kind: 'in', quantity: 1000, unit_cost_cents: 0, moved_on: '2026-12-11' }, 'owner');
    const { zeroValueStock } = await import('../src/stock-drift.js');
    return await zeroValueStock(db, companyId);
  });
  assert.equal(flagged.length, 1, 'the item whose balance costs nothing is found even though its value is above zero');
  assert.equal(flagged[0].code, 'SKU-THIN');
});

test('the stock screen names the items whose stock is worth nothing', { timeout: 60000 }, async () => {
  const companyId = await company();
  const flagged = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const itemId = await L.createItem(db, companyId, { code: 'SKU-FLAG', name_ar: 'صنف بلا تكلفة', item_type: 'goods', track_stock: true }, 'owner');
    await Inv.recordMovement(db, companyId, { item_id: itemId, kind: 'in', quantity: 3, unit_cost_cents: 0, moved_on: '2026-12-10' }, 'owner');
    const { zeroValueStock } = await import('../src/stock-drift.js');
    return await zeroValueStock(db, companyId);
  });
  assert.equal(flagged.length, 1, 'the item holding stock worth nothing is found');
  assert.equal(flagged[0].code, 'SKU-FLAG');
  // The screen renders it, in both languages, so a reader meets the defect where they look at stock.
  const { inventoryBody } = await import('../src/pages-inventory.js');
  for (const lang of ['ar', 'en']) {
    const html = inventoryBody({ lang, items: [], branches: [], units: [], movements: [], stock: [], branchId: null, today: '2026-12-27', drift: null, values: null, zeroValue: flagged });
    assert.match(html, lang === 'ar' ? /أصناف ليها رصيد وقيمتها صفر/ : /Items holding stock worth nothing/, `the ${lang} screen says it`);
    assert.match(html, /SKU-FLAG/, `and names the item (${lang})`);
  }
});
