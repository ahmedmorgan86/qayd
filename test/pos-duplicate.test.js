// A till click has no token, so the price fix left the duplication in place: the verifier measured 2
// invoices and 2 payments for 2 clicks (22,800) and 4 and 45,600 for two concurrent clicks. The cart
// now carries one token, made when the page opens, and the unique index on the document decides the
// second click the same way the manual entry form does.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-posdup-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const Inv = await import('../src/inventory.js');
const { setTenant, withConnection } = await import('../src/db.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('a till sale submitted twice is one sale, and two carts are two', { timeout: 40000 }, async () => {
  const { companyId, partnerId, branchId, itemId, price, taxId } = await withConnection(db, async () => {
    const id = Number((await allCompanyIds(db))[0]);
    await setTenant(db, id);
    const partner = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
    const branch = (await Inv.listBranches(db, id)).find((b) => b.code === 'MAIN');
    const item = await db.prepare('SELECT id, unit_price_cents, tax_code_id FROM v_items WHERE track_stock = ? LIMIT 1').get(1);
    return { companyId: id, partnerId: Number(partner.id), branchId: Number(branch.id), itemId: Number(item.id),
      price: Number(item.unit_price_cents), taxId: Number(item.tax_code_id) };
  });

  const sell = (token) => withConnection(db, () => L.posSale(db, companyId, {
    partner_id: partnerId, branch_id: branchId, method: 'cash',
    issue_datetime: '2027-12-18T09:00:00.000Z',
    client_token: token,
    // The price and the tax are in the payload because the till used to take them from the cart; the
    // engine reads them from the item now. Sending them keeps this payload valid on both versions,
    // so the old code fails on the duplication and not on a missing price.
    lines: [{ item_id: itemId, description: 'item', quantity_milli: 1000, unit_price_cents: price, tax_code_id: taxId }],
  }, 'owner'));

  const sales = () => withConnection(db, async () => {
    await setTenant(db, companyId);
    const n = Number((await db.prepare("SELECT count(*) AS n FROM v_documents WHERE doc_type = 'invoice' AND substr(issue_datetime, 1, 10) = '2027-12-18'").get()).n);
    const p = Number((await db.prepare(`SELECT count(*) AS n FROM v_payments WHERE document_id IN
      (SELECT id FROM v_documents WHERE doc_type = 'invoice' AND substr(issue_datetime, 1, 10) = '2027-12-18')`).get()).n);
    return { invoices: n, payments: p };
  });

  const cart = randomUUID();
  const first = await sell(cart);
  const second = await sell(cart);
  const once = await sales();
  assert.equal(once.invoices, 1, 'two clicks on pay made two invoices');
  assert.equal(once.payments, 1, 'two clicks on pay made two payments');
  assert.equal(second.document_id, first.document_id, 'the second click went to a different invoice');
  assert.equal(second.replayed, true, 'the second click did not say it was a replay');
  assert.ok(first.total_cents > 0 && first.doc_no, 'the sale has a number and a total');
  // The sale's payment is guarded too: one cart, one invoice, one payment, one row in payment_tokens.
  // Without this a till click posted a payment that no token protected, which is what the verifier
  // measured on b7f64c5 (zero rows in payment_tokens after two clicks).
  if (db.driver === 'postgres') {
    const guarded = await withConnection(db, async () => {
      await setTenant(db, companyId);
      return Number((await db.prepare('SELECT count(*) AS n FROM payment_tokens').get()).n);
    });
    assert.equal(guarded, 1, `one sale left ${guarded} rows in payment_tokens`);
  }

  // The concurrent pair is a Postgres question: SQLite runs one writer at a time, so two overlapping
  // calls there are one connection interleaving with itself, which is not the case the verifier
  // measured. On Postgres both inserts run and the unique index decides.
  if (db.driver === 'postgres') {
    const race = randomUUID();
    await Promise.all([sell(race), sell(race)]);
    assert.equal((await sales()).invoices, 2, 'two concurrent clicks made more than one invoice for one cart');
  }

  // The form the till renders carries the token, so two taps send the same one.
  const { posBody } = await import('../src/pages-pos.js');
  const html = posBody({ lang: 'ar', items: [], branches: [], partners: [], taxCodes: [], today: '2027-12-18', token: 'cart-token-1' });
  assert.match(html, /name="cart_token" value="cart-token-1"/, 'the till form does not carry a cart token');

  // The control: a second cart is a second sale.
  const before = (await sales()).invoices;
  await sell(randomUUID());
  assert.equal((await sales()).invoices, before + 1, 'a new cart must still be a new sale');
});
