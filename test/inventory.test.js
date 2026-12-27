// Inventory: every movement posts its own entry, the balance is the signed sum, stock is kept
// per branch, and issuing a sales invoice takes the goods out and posts the cost of goods sold.
import test from 'node:test';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-inventory-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const Inv = await import('../src/inventory.js');

// Postgres keeps the tenant on the connection, so the test names it before reading tables. The
// company comes from companies, which carries no policies: an item read before the tenant is set
// comes back as nothing at all.
const { setTenant, flag } = await import('../src/db.js');
import { allCompanyIds } from './support/tenant.js';
const COMPANY = Number((await allCompanyIds(db))[0]);
await setTenant(db, COMPANY);
const seeded = await db.prepare('SELECT * FROM items ORDER BY id LIMIT 1').get();

const stockOf = async (itemId, branchId = null) => {
  const rows = await Inv.stockOnHand(db, COMPANY, { itemId, branchId });
  return rows.reduce((s, r) => s + Number(r.quantity_milli), 0);
};

test('a company gets a default branch and the standard units', async () => {
  const branches = await Inv.ensureInventory(db, COMPANY);
  assert.equal(branches.length, 1, 'one default branch');
  assert.equal(branches[0].code, 'MAIN');
  assert.equal(branches[0].is_default ? 1 : Number(branches[0].is_default), 1);
  const units = await Inv.listUnits(db, COMPANY);
  assert.ok(units.length >= 6, 'the standard units exist');
  assert.ok(units.some((u) => u.code === 'EA'), 'piece is one of them');
});

test('opening stock posts inventory against retained earnings and shows on hand', async () => {
  await db.prepare('UPDATE items SET unit_cost_cents = ? WHERE id = ?').run(4000, seeded.id);
  const before = await stockOf(seeded.id);
  // A sale is costed at the balance's own cost - what the stock is worth over how much of it there
  // is - not at the item's stored cost, which only the purchase path writes and can stand stale.
  const bal = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS v, COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS q FROM v_stock_movements WHERE item_id = ?`).get(seeded.id);
  const unit = Math.round((Number(bal.v) * 1000) / Number(bal.q));
  const expected = Math.round((3000 * unit) / 1000);
  const mv = await Inv.recordMovement(db, COMPANY, {
    item_id: seeded.id, kind: 'in', quantity: 10, unit_cost_cents: 4000, ref_type: 'opening', moved_on: '2026-12-01',
  }, 'test');
  assert.ok(mv.journal_entry_id, 'the movement posted an entry');
  assert.equal(mv.value_cents, 40000, 'ten at 40.00 is 400.00');
  assert.equal(await stockOf(seeded.id), before + 10000, 'stock went up by ten');

  const entry = await L.getEntry(db, COMPANY, mv.journal_entry_id);
  const lines = entry.lines.map((l) => `${l.account_code}:${l.debit_cents}/${l.credit_cents}`).sort();
  assert.deepEqual(lines, [`${ACCOUNTS.inventory}:40000/0`, `${ACCOUNTS.openingEquity}:0/40000`], 'inventory debited, retained earnings credited');
});

test('stock lost posts cost of goods sold against inventory', async () => {
  const mv = await Inv.recordMovement(db, COMPANY, {
    item_id: seeded.id, kind: 'out', quantity: 2, unit_cost_cents: 4000, ref_type: 'adjustment', moved_on: '2026-12-02',
  }, 'test');
  const entry = await L.getEntry(db, COMPANY, mv.journal_entry_id);
  const lines = entry.lines.map((l) => `${l.account_code}:${l.debit_cents}/${l.credit_cents}`).sort();
  assert.deepEqual(lines, [`${ACCOUNTS.inventory}:0/8000`, `${ACCOUNTS.cogs}:8000/0`], 'cost of goods sold debited, inventory credited');
});

test('stock is kept per branch, and a branch of its own can be added', async () => {
  const other = await Inv.addBranch(db, COMPANY, { code: 'ALX', name_ar: 'فرع الإسكندرية', name_en: 'Alexandria' });
  const main = (await Inv.listBranches(db, COMPANY)).find((b) => b.code === 'MAIN');
  const mainBefore = await stockOf(seeded.id, main.id);
  await Inv.recordMovement(db, COMPANY, {
    item_id: seeded.id, kind: 'in', quantity: 5, unit_cost_cents: 4000, ref_type: 'opening', moved_on: '2026-12-03', branch_id: other,
  }, 'test');
  assert.equal(await stockOf(seeded.id, other), 5000, 'the new branch holds five');
  assert.equal(await stockOf(seeded.id, main.id), mainBefore, 'the main branch did not change');
});

test('a quantity of zero or less is refused, and so is an unknown item', async () => {
  await assert.rejects(
    () => Inv.recordMovement(db, COMPANY, { item_id: seeded.id, kind: 'in', quantity: 0, moved_on: '2026-12-04' }, 'test'),
    /bad_qty/,
  );
  await assert.rejects(
    () => Inv.recordMovement(db, COMPANY, { item_id: 999999, kind: 'in', quantity: 1, moved_on: '2026-12-04' }, 'test'),
    /no_item/,
  );
});

test('issuing a sales invoice takes the goods out and posts cost of goods sold', async () => {
  await db.prepare('UPDATE items SET unit_cost_cents = ? WHERE id = ?').run(4000, seeded.id);
  const before = await stockOf(seeded.id);
  // A sale is costed at the balance's own cost - what the stock is worth over how much of it there
  // is - not at the item's stored cost, which only the purchase path writes and can stand stale.
  const bal = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS v, COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS q FROM v_stock_movements WHERE item_id = ?`).get(seeded.id);
  const unit = Math.round((Number(bal.v) * 1000) / Number(bal.q));
  const expected = Math.round((3000 * unit) / 1000);
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const id = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice',
    partner_id: partner.id,
    issue_datetime: '2026-12-11',
    lines: [{
      item_id: seeded.id, description: seeded.name_ar, quantity_milli: 3000,
      unit_price_cents: 9000, tax_code_id: seeded.tax_code_id, account_code: ACCOUNTS.sales,
    }],
  }, 'test');
  const issued = await L.issueDocument(db, COMPANY, id, 'test');

  assert.equal(await stockOf(seeded.id), before - 3000, 'three units left the shelf');

  const entry = await L.getEntry(db, COMPANY, issued.journal_entry_id);
  const cogs = entry.lines.filter((l) => l.account_code === ACCOUNTS.cogs || l.account_code === ACCOUNTS.inventory);
  const debit = cogs.reduce((s, l) => s + l.debit_cents, 0);
  const credit = cogs.reduce((s, l) => s + l.credit_cents, 0);
  assert.equal(debit, expected, 'three units at the balance\'s cost go to cost of goods sold');
  assert.equal(credit, expected, 'and the same out of inventory');

  const movements = await db.prepare("SELECT * FROM v_stock_movements WHERE ref_type = 'invoice' AND ref_id = ?").all(issued.id || id);
  const out = movements.filter((m) => m.kind === 'out');
  assert.equal(out.length, 1, 'the invoice wrote one movement out');
  assert.equal(Number(out[0].quantity_milli), 3000);
  assert.equal(Number(out[0].journal_entry_id), issued.journal_entry_id, 'the movement carries the entry it belongs to');
});

test('a document names its branch, and the stock moves there', async () => {
  const branches = await Inv.listBranches(db, COMPANY);
  const main = branches.find((b) => b.code === 'MAIN');
  const alex = branches.find((b) => b.code === 'ALX') || { id: await Inv.addBranch(db, COMPANY, { code: 'ALX2', name_ar: 'فرع ثانٍ', name_en: 'Second branch' }) };
  // Put five in the second branch so the invoice there has something to take.
  await Inv.recordMovement(db, COMPANY, {
    item_id: seeded.id, kind: 'in', quantity: 5, unit_cost_cents: 4000, ref_type: 'opening', moved_on: '2026-12-06', branch_id: alex.id,
  }, 'test');
  const alexBefore = await stockOf(seeded.id, alex.id);
  const mainBefore = await stockOf(seeded.id, main.id);

  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const id = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice',
    partner_id: partner.id,
    issue_datetime: '2026-12-12',
    branch_id: alex.id,
    lines: [{ item_id: seeded.id, description: seeded.name_ar, quantity_milli: 2000, unit_price_cents: 9000, tax_code_id: seeded.tax_code_id, account_code: ACCOUNTS.sales }],
  }, 'test');
  await L.issueDocument(db, COMPANY, id, 'test');

  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(id);
  assert.equal(Number(doc.branch_id), Number(alex.id), 'the document keeps the branch it was made for');
  assert.equal(await stockOf(seeded.id, alex.id), alexBefore - 2000, 'the second branch lost the goods');
  assert.equal(await stockOf(seeded.id, main.id), mainBefore, 'the main branch did not move');
});

test('a sale at a branch that does not hold the goods is refused with the quantity', async () => {
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const empty = await Inv.addBranch(db, COMPANY, { code: 'EMPTY', name_ar: 'فرع بلا رصيد', name_en: 'Empty branch' });
  const id = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice',
    partner_id: partner.id,
    issue_datetime: '2026-12-13',
    branch_id: empty,
    lines: [{ item_id: seeded.id, description: seeded.name_ar, quantity_milli: 1000, unit_price_cents: 9000, tax_code_id: seeded.tax_code_id, account_code: ACCOUNTS.sales }],
  }, 'test');
  await assert.rejects(() => L.issueDocument(db, COMPANY, id, 'test'), /no_stock/);
});

test('a branch can be added, and a duplicate code is refused', async () => {
  const id = await Inv.addBranch(db, COMPANY, { code: 'TANTA', name_ar: 'فرع طنطا', name_en: 'Tanta' });
  assert.ok(id > 0);
  const list = await Inv.listBranches(db, COMPANY);
  assert.ok(list.some((b) => b.code === 'TANTA' && !b.is_default), 'the new branch is there and is not the default');
  await assert.rejects(() => Inv.addBranch(db, COMPANY, { code: 'TANTA', name_ar: 'مكرر' }), /branch_exists/);
  await assert.rejects(() => Inv.addBranch(db, COMPANY, { code: '!', name_ar: 'كود غلط' }), /bad_code/);
});

// ---------- payments and the point of sale ----------

test('a point-of-sale sale issues the invoice, collects the money, and posts both entries', async () => {
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const branches = await Inv.listBranches(db, COMPANY);
  const main = branches.find((b) => b.code === 'MAIN');
  const before = await stockOf(seeded.id, main.id);
  const posBal = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS v, COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS q FROM v_stock_movements WHERE item_id = ?`).get(seeded.id);
  const posUnit = Math.round((Number(posBal.v) * 1000) / Number(posBal.q));

  const sale = await L.posSale(db, COMPANY, {
    partner_id: partner.id,
    branch_id: main.id,
    method: 'cash',
    issue_datetime: '2026-12-14T10:00:00.000Z',
    lines: [{ item_id: seeded.id, description: seeded.name_ar, quantity_milli: 1000, unit_price_cents: 9000, tax_code_id: seeded.tax_code_id, account_code: ACCOUNTS.sales }],
  }, 'test');

  assert.match(sale.doc_no, /^INV-\d{4}-\d{4}$/, 'the sale has a real invoice number');
  // The cart says 9,000 and the item sells for 25,000: the sale is the item's price. The payload
  // below is the one a tampered client sends.
  assert.equal(sale.total_cents, 28500, 'twenty-five thousand plus fourteen percent, not the cart price');
  assert.equal(await stockOf(seeded.id, main.id), before - 1000, 'the shelf lost one');

  const invoice = await L.getEntry(db, COMPANY, sale.invoice_entry_id);
  const inv = Object.fromEntries(invoice.lines.map((l) => [l.account_code, [l.debit_cents, l.credit_cents]]));
  assert.deepEqual(inv[ACCOUNTS.ar], [28500, 0], 'receivable from the customer');
  assert.deepEqual(inv[ACCOUNTS.sales], [0, 25000], 'revenue at the item price');
  assert.deepEqual(inv[ACCOUNTS.vatOutput], [0, 3500], 'VAT out');
  assert.deepEqual(inv[ACCOUNTS.cogs], [posUnit, 0], 'cost of the goods sold, at the balance\'s cost');
  assert.deepEqual(inv[ACCOUNTS.inventory], [0, posUnit], 'out of inventory');

  const pay = await L.getEntry(db, COMPANY, sale.payment_entry_id);
  const pm = Object.fromEntries(pay.lines.map((l) => [l.account_code, [l.debit_cents, l.credit_cents]]));
  assert.deepEqual(pm[ACCOUNTS.cash], [28500, 0], 'cash in the drawer');
  assert.deepEqual(pm[ACCOUNTS.ar], [0, 28500], 'the receivable is cleared');

  const row = await db.prepare('SELECT * FROM v_payments WHERE document_id = ?').get(sale.document_id);
  assert.equal(Number(row.amount_cents), 28500);
  assert.equal(row.method, 'cash');
  assert.equal(Number(row.journal_entry_id), sale.payment_entry_id);
});

test('a payment cannot exceed what is left on the invoice', async () => {
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const branches = await Inv.listBranches(db, COMPANY);
  const main = branches.find((b) => b.code === 'MAIN');
  const id = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice', partner_id: partner.id, issue_datetime: '2026-12-15', branch_id: main.id,
    lines: [{ item_id: seeded.id, description: seeded.name_ar, quantity_milli: 1000, unit_price_cents: 9000, tax_code_id: seeded.tax_code_id, account_code: ACCOUNTS.sales }],
  }, 'test');
  await L.issueDocument(db, COMPANY, id, 'test');
  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(id);
  await L.recordPayment(db, COMPANY, { document_id: id, amount_cents: doc.total_cents - 1000, method: 'card', paid_on: '2026-12-15' }, 'test');
  await assert.rejects(
    () => L.recordPayment(db, COMPANY, { document_id: id, amount_cents: 5000, method: 'card', paid_on: '2026-12-15' }, 'test'),
    /overpaid/,
  );
  // The rest is still payable.
  const rest = await L.recordPayment(db, COMPANY, { document_id: id, amount_cents: 1000, method: 'card', paid_on: '2026-12-15' }, 'test');
  assert.equal(rest.account_code, ACCOUNTS.banks, 'a card payment goes to the bank account');
});

test('a service can be sold at the counter without any stock', async () => {
  const service = await db.prepare('SELECT * FROM v_items WHERE track_stock = ? LIMIT 1').get(flag(db, 0));
  assert.ok(service, 'the seed has a service');
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const before = await stockOf(service.id);
  const sale = await L.posSale(db, COMPANY, {
    partner_id: partner.id, method: 'cash', issue_datetime: '2026-12-16T11:00:00.000Z',
    lines: [{ item_id: service.id, description: service.name_ar, quantity_milli: 1000, unit_price_cents: 80000, tax_code_id: service.tax_code_id, account_code: ACCOUNTS.serviceRevenue }],
  }, 'test');
  assert.ok(sale.doc_no);
  assert.equal(await stockOf(service.id), before, 'no stock moved for a service');
});

test('a counter sale that fails leaves no invoice and no stock movement', async () => {
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const branches = await Inv.listBranches(db, COMPANY);
  const main = branches.find((b) => b.code === 'MAIN');
  const before = await stockOf(seeded.id, main.id);
  const posBal = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS v, COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS q FROM v_stock_movements WHERE item_id = ?`).get(seeded.id);
  const posUnit = Math.round((Number(posBal.v) * 1000) / Number(posBal.q));
  const docsBefore = Number((await db.prepare('SELECT count(*) AS n FROM v_documents').get()).n);

  // More than the shelf holds makes the sale fail after it has started writing: the invoice row
  // exists by then and the issue step is what refuses. The whole sale is one unit of work, so
  // nothing of it may survive. A bad tax code is no longer a late failure, because the tax code
  // comes from the item record and not from the cart.
  await assert.rejects(() => L.posSale(db, COMPANY, {
    partner_id: partner.id, branch_id: main.id, method: 'cash',
    issue_datetime: '2026-12-17T09:00:00.000Z',
    lines: [{ item_id: seeded.id, description: seeded.name_ar, quantity_milli: 999999000, unit_price_cents: 9000, tax_code_id: seeded.tax_code_id, account_code: ACCOUNTS.sales }],
  }, 'test'), /no_stock/);

  const docsAfter = Number((await db.prepare('SELECT count(*) AS n FROM v_documents').get()).n);
  assert.equal(docsAfter, docsBefore, 'no invoice was left behind');
  assert.equal(await stockOf(seeded.id, main.id), before, 'no stock left the shelf');
});

test('the receipt shows the amount before VAT, the VAT, then the total, and says who the buyer is', async () => {
  const { receiptBody } = await import('../src/pages-pos.js');
  const html = receiptBody({
    lang: 'ar',
    company: { name_ar: 'شركة النيل', name_en: 'Nile', rin: '100200300' },
    doc: { doc_no: 'INV-2026-0006', issue_datetime: '2026-12-16T09:00:00.000Z', net_cents: 50000, tax_cents: 7000, total_cents: 57000, partner_name_ar: 'شركة الأمل', partner_rin: '' },
    lines: [],
    payment: { amount_cents: 57000, method: 'cash' },
  });
  const before = html.indexOf('قبل الضريبة');
  const vat = html.indexOf('>الضريبة<', before);
  const total = html.indexOf('>الإجمالي<', vat);
  assert.ok(before > -1, 'the amount before VAT is on the receipt');
  assert.ok(vat > before, 'the VAT line comes after it');
  assert.ok(total > vat, 'the total comes after the VAT');
  assert.match(html, /عميل غير مسجل بالضريبة/, 'a buyer with no registration is said plainly, not left blank');
  assert.match(html, /نقدي/, 'the payment method is in Arabic');
  assert.doesNotMatch(html, /Paid by cash/, 'and not in English on an Arabic document');
});

test('a registered buyer shows their registration number on the receipt', async () => {
  const { receiptBody } = await import('../src/pages-pos.js');
  const html = receiptBody({
    lang: 'ar',
    company: { name_ar: 'شركة النيل', name_en: 'Nile', rin: '100200300' },
    doc: { doc_no: 'INV-2026-0007', issue_datetime: '2026-12-16T09:00:00.000Z', net_cents: 50000, tax_cents: 7000, total_cents: 57000, partner_name_ar: 'شركة الأمل', partner_rin: '200300400' },
    lines: [],
    payment: { amount_cents: 57000, method: 'card' },
  });
  assert.match(html, /200300400/, 'the buyer RIN is printed');
  assert.match(html, /بطاقة/, 'a card payment reads بطاقة');
});

test('a refused issue leaves nothing behind: no entry, no movement, the document still a draft', async () => {
  // The document, its entry and its stock movement are written in one transaction, so a refusal
  // half way through must leave none of them. Without the transaction the document went to
  // 'issued' and the entry posted, and only the movement was missing: the books said the sale
  // happened and the shelf never moved.
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const empty = await Inv.addBranch(db, COMPANY, { code: 'EMPTY2', name_ar: 'فرع بلا رصيد ٢', name_en: 'Empty branch 2' });
  const id = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice', partner_id: partner.id, issue_datetime: '2026-12-14', branch_id: empty,
    lines: [{ item_id: seeded.id, description: seeded.name_ar, quantity_milli: 1000, unit_price_cents: 9000, tax_code_id: seeded.tax_code_id, account_code: ACCOUNTS.sales }],
  }, 'test');
  const count = async (sql, ...args) => Number((await db.prepare(sql).get(...args)).n);
  const before = {
    entries: await count('SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ?', COMPANY),
    moves: await count('SELECT COUNT(*) AS n FROM stock_movements WHERE company_id = ?', COMPANY),
    lines: await count('SELECT COUNT(*) AS n FROM journal_lines WHERE company_id = ?', COMPANY),
  };
  await assert.rejects(() => L.issueDocument(db, COMPANY, id, 'test'), /no_stock/);
  const after = {
    entries: await count('SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ?', COMPANY),
    moves: await count('SELECT COUNT(*) AS n FROM stock_movements WHERE company_id = ?', COMPANY),
    lines: await count('SELECT COUNT(*) AS n FROM journal_lines WHERE company_id = ?', COMPANY),
  };
  assert.deepEqual(after, before, 'the refused issue wrote something');
  const doc = await db.prepare('SELECT status, doc_no, journal_entry_id FROM documents WHERE id = ?').get(id);
  assert.equal(doc.status, 'draft', 'the refused document was issued');
  assert.equal(doc.doc_no, null, 'the refused document took a number');
  assert.equal(doc.journal_entry_id, null, 'the refused document points at an entry');
});
