// A number that is not exact is not money. Quantity x price and net x basis points are multiplied
// into the figures the entry posts, and past Number.MAX_SAFE_INTEGER the multiplication stops being
// exact: from the invoice screen, quantity 1e12 at price 1e12 produced a total of 1.14e26 and a trial
// balance of 2.394e27 against 2.3940000000000003e27 - an ordinary screen breaking the one promise the
// product makes, that the two sides of an entry agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-ovf-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const money = await import('../src/money.js');
const { setTenant } = await import('../src/db.js');
import { allCompanyIds } from './support/tenant.js';

const [A] = await allCompanyIds(db);
await setTenant(db, A);
let customer = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
if (!customer) {
  const made = await L.createPartner(db, A, { kind: 'customer', name_ar: 'عميل الفحص' }, 'owner');
  customer = { id: Number(made && made.id ? made.id : made) };
}
const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(A);
const PERIOD = '2027-10';
const make = (qtyMilli, priceCents) => L.createDocument(db, A, {
  doc_type: 'invoice', partner_id: customer.id, issue_datetime: `${PERIOD}-04T10:00:00`,
  lines: [{ description: 'خدمة', quantity_milli: qtyMilli, unit_price_cents: priceCents, tax_code_id: tax.id }],
}, 'owner');

test('a line whose quantity times price is not exact is refused, and nothing is posted', async () => {
  const before = Number((await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(A)).n);
  // 1e12 units at 1e12 piastres: the product is 1e27, far past what a double holds exactly.
  await assert.rejects(() => make(1e15, 1e12), (err) => {
    assert.equal(err.code, 'line_too_large', `refused for the wrong reason: ${err.code} ${err.message}`);
    return true;
  });
  const after = Number((await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(A)).n);
  assert.equal(after, before, 'the refused line still posted an entry');
});

test('a line just inside the range still posts', async () => {
  // 1,000 units at 1,000.00 is 1,000,000 piastres: ordinary, and it must keep working.
  const id = await make(1000000, 100000);
  const issued = await L.issueDocument(db, A, id, 'owner');
  assert.ok(issued.journal_entry_id, 'an ordinary invoice stopped posting');
});

test('the money multiplication itself refuses an unsafe product', () => {
  assert.throws(() => money.mulDiv(1e12, 1e12, 1000), /money_product_unsafe/);
  assert.equal(money.mulDiv(1000, 500, 1000), 500, 'an exact multiplication stopped working');
});
