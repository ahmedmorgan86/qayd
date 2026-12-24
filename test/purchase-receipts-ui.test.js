// The receipt and the bill link are the two steps that make purchasing more than a list: what
// arrived, and which delivery a supplier bill settles. The module could do both and no screen asked
// for either, so this walks the product the way a person does - order, send it, record the receipt,
// then link the bill - and checks that the second bill on one receipt is refused by name on the
// screen, not only inside the module.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-poui2-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
const { withConnection, setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const form = (fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach((one) => body.append(k, one));
    else body.append(k, v);
  }
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body: body.toString(), redirect: 'manual' };
};

test('a receipt is recorded from the screen, and a second bill on it is refused by name', { timeout: 180000 }, async () => {
  const signup = await fetch(`${base()}/signup`, form({ name: 'سلمى', company: 'شركة الاستلام', email: 'gr@qayd.example', password: 'goods-receipt-pass-1' }));
  assert.equal(signup.status, 302);
  const cookie = String(signup.headers.getSetCookie()[0] || '').split(';')[0];

  const { company, supplier } = await withConnection(db, async () => {
    const c = await withConnection(db, () => companyIdOf(db, 'gr@qayd.example'));
    await setTenant(db, c);
    await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد الاستلام', 'Receipt supplier')").run(c);
    const s = Number((await db.prepare("SELECT id FROM partners WHERE company_id = ? AND kind = 'supplier' LIMIT 1").get(c)).id);
    return { company: c, supplier: s };
  });

  // An order, sent to the supplier: a receipt only exists against an order that was placed.
  const posted = await fetch(`${base()}/purchase-orders`, form({
    partner_id: String(supplier), order_date: '22/12/2026', notes: 'أمر استلام',
    item_id: [''], description: ['كرتونة'], qty: ['10'], price: ['50.00'], tax_code_id: [''],
  }, cookie));
  assert.equal(posted.status, 302);
  const poId = await withConnection(db, async () => {
    await setTenant(db, company);
    return Number((await db.prepare('SELECT id FROM purchase_orders WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company)).id);
  });
  for (const status of ['approved', 'ordered']) {
    const moved = await fetch(`${base()}/purchase-orders/${poId}/status`, form({ status }, cookie));
    assert.equal(moved.status, 302);
  }

  // The receipt screen asks for what arrived, line by line.
  const receiptPage = await (await fetch(`${base()}/purchase-orders/${poId}/receipts/new`, { headers: { Cookie: cookie } })).text();
  assert.match(receiptPage, new RegExp(`action="/purchase-orders/${poId}/receipts"`), 'the form posts to the receipt route');
  assert.match(receiptPage, /name="po_line_id"/, 'each line carries its own id');

  const poLine = await withConnection(db, async () => {
    await setTenant(db, company);
    return Number((await db.prepare('SELECT id FROM purchase_order_lines WHERE company_id = ? AND po_id = ?').get(company, poId)).id);
  });

  // More than the order asked for is refused in words on the screen it was typed into.
  const over = await fetch(`${base()}/purchase-orders/${poId}/receipts`, form({
    received_at: '22/12/2026', po_line_id: [String(poLine)], qty: ['40'],
  }, cookie));
  assert.equal(over.status, 302);
  assert.match(decodeURIComponent(String(over.headers.get('location'))), /err=/, 'an over-receipt comes back as a message');
  const noneYet = await withConnection(db, async () => {
    await setTenant(db, company);
    return Number((await db.prepare('SELECT COUNT(*) AS n FROM goods_receipts WHERE company_id = ? AND po_id = ?').get(company, poId)).n);
  });
  assert.equal(noneYet, 0, 'nothing was written for the refused receipt');

  const made = await fetch(`${base()}/purchase-orders/${poId}/receipts`, form({
    received_at: '22/12/2026', notes: 'وصلت', po_line_id: [String(poLine)], qty: ['10'],
  }, cookie));
  assert.equal(made.status, 302);
  const landed = await withConnection(db, async () => {
    await setTenant(db, company);
    return db.prepare('SELECT * FROM goods_receipts WHERE company_id = ? AND po_id = ?').get(company, poId);
  });
  assert.ok(landed, 'the receipt was written');
  assert.equal(landed.status, 'posted', 'the receipt is posted in the same submit, or the bill would wait for it forever');

  const orderPage = await (await fetch(`${base()}/purchase-orders/${poId}`, { headers: { Cookie: cookie } })).text();
  assert.match(orderPage, /GR-\d{4}-0001/, 'the order page lists the receipt it now has');
  assert.match(orderPage, /مُرحّل|Posted/, 'and says it is posted');

  // Two supplier bills against the same delivery.
  const tax = await withConnection(db, async () => { await setTenant(db, company); return (await L.listTaxCodes(db, company))[0].id; });
  const bills = await withConnection(db, async () => {
    await setTenant(db, company);
    const make = () => L.createDocument(db, company, {
      doc_type: 'purchase_invoice', partner_id: supplier, issue_datetime: '2026-12-22T10:00:00Z',
      lines: [{ description: 'كرتونة', quantity_milli: 10000, unit_price_cents: 5000, tax_code_id: tax, account_code: ACCOUNTS.inventory }],
    }, 'test');
    return [await make(), await make()];
  });

  const billPage = await (await fetch(`${base()}/invoices/${bills[0]}`, { headers: { Cookie: cookie } })).text();
  assert.match(billPage, new RegExp(`action="/invoices/${bills[0]}/link-order"`), 'the bill carries the link card');
  assert.match(billPage, /name="receipt_id"/, 'and offers the receipts to link');

  const linked = await fetch(`${base()}/invoices/${bills[0]}/link-order`, form({ po_id: String(poId), receipt_id: String(landed.id) }, cookie));
  assert.equal(linked.status, 302);
  assert.doesNotMatch(decodeURIComponent(String(linked.headers.get('location'))), /err=/, 'the first link is accepted');

  // A bill is linked while it is a draft and issued afterwards, so the refusal has to name it once
  // it has a number.
  await withConnection(db, async () => { await setTenant(db, company); await L.issueDocument(db, company, bills[0], 'test'); });

  const second = await fetch(`${base()}/invoices/${bills[1]}/link-order`, form({ po_id: String(poId), receipt_id: String(landed.id) }, cookie));
  assert.equal(second.status, 302);
  const refusal = decodeURIComponent(String(second.headers.get('location')));
  assert.match(refusal, /err=/, 'the second bill on one receipt is refused on the screen');
  const firstNo = await withConnection(db, async () => {
    await setTenant(db, company);
    return (await db.prepare('SELECT doc_no FROM documents WHERE company_id = ? AND id = ?').get(company, bills[0])).doc_no;
  });
  assert.ok(refusal.includes(firstNo), `the refusal names the first bill (${firstNo}): ${refusal}`);

  const links = await withConnection(db, async () => {
    await setTenant(db, company);
    return Number((await db.prepare('SELECT COUNT(*) AS n FROM supplier_bill_links WHERE company_id = ? AND receipt_id = ?').get(company, landed.id)).n);
  });
  assert.equal(links, 1, 'one receipt, one bill, from the screens');
});
