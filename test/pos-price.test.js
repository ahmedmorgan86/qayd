// The POS took the price from the request: a 50.00 item sold with unit_price_cents: 1 stored a
// one-piastre invoice and a one-piastre payment, balanced and wrong. The cart chooses the item and the
// quantity; the price and the tax come from the item record, the way the invoice path already does.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-pos-price-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('a tampered price in the cart is ignored, and the books carry the item price', { timeout: 30000 }, async () => {
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const post = (p, fields, cookie) => fetch(base + p, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields).toString(), redirect: 'manual',
  });
const ownerEmail = `pos-${Date.now()}@qayd.example`;
  const signup = await post('/signup', { name: 'أحمد', company: 'شركة البيع', email: ownerEmail, password: 'pos-password-1' });
  assert.equal(signup.status, 302);
  const cookie = (signup.headers.get('set-cookie') || '').split(';')[0];
  const companyId = await companyIdOf(db, ownerEmail);
  await setTenant(db, companyId);
  const made = await post('/items', { code: 'IT1', name_ar: 'صنف', unit: 'قطعة', price: '50.00', cost: '10.00' }, cookie);
  assert.equal(made.status, 302, 'the item was created');
  const item = await db.prepare("SELECT * FROM v_items WHERE code = 'IT1'").get();
  assert.equal(Number(item.unit_price_cents), 5000);

  // The POS needs a buyer on the invoice, the way the screen asks for one.
  await post('/partners', { kind: 'customer', name_ar: 'عميل نقدي' }, cookie);
  const partner = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' ORDER BY id DESC LIMIT 1").get();
  const sell = await post('/pos/sell', {
    payload: JSON.stringify([{ item_id: Number(item.id), description: 'صنف', quantity_milli: 1000, unit_price_cents: 1, tax_code_id: Number(item.tax_code_id) }]),
    method: 'cash',
    partner_id: String(partner.id),
    cart_token: `price-cart-${Date.now()}`,
  }, cookie);
  const where = decodeURIComponent(sell.headers.get('location') || '');
  assert.ok(sell.status === 302 && !/err=/.test(where), `the sale went through: ${sell.status} ${where}`);

  const doc = await db.prepare("SELECT * FROM v_documents WHERE doc_type = 'invoice' ORDER BY id DESC LIMIT 1").get();
  assert.ok(Number(doc.subtotal_cents) === 5000, `the invoice is 50.00 before tax, not 0.01 (got ${doc.subtotal_cents})`);
  const payment = await db.prepare('SELECT * FROM v_payments WHERE document_id = ?').get(doc.id);
  assert.ok(Number(payment.amount_cents) === Number(doc.total_cents), `the payment is the invoice total (${payment.amount_cents} vs ${doc.total_cents})`);
  assert.ok(Number(payment.amount_cents) > 5000, `the payment is not one piastre (got ${payment.amount_cents})`);
});
