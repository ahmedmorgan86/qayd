// What a partner owes is not the invoice total. Two things come off it before anybody is chased:
// withholding (خصم وإضافة), which the payer keeps back and sends to the authority on the supplier's
// behalf, and a foreign invoice's rate, because the report is in EGP and the document is not.
// On 21 Dec the aging report read the raw total: a withheld 50.00 was chased as if it were due, and
// a 100.00 USD invoice at 50 read as 100.00 owed instead of 5,000.00.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { tempDb } from './support/tmp.js';

process.env.QAYD_DB = tempDb('aging');
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { agingReport } = await import('../src/aging.js');
const Fx = await import('../src/fx.js');
const { setTenant, withConnection } = await import('../src/db.js');
const { companyIdOf } = await import('./support/tenant.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('the aging report leaves out withholding and reads a foreign invoice in EGP', { timeout: 30000 }, async () => {
  const res = await fetch(`http://127.0.0.1:${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'aging@qayd.example', password: 'aging-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const companyId = await withConnection(db, () => companyIdOf(db, 'aging@qayd.example'));

  const made = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const supplier = await L.createPartner(db, companyId, { kind: 'supplier', name_ar: 'مورد' }, 'owner');
    const customer = await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner');
    const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
    // A foreign invoice needs the currency registered and a rate on its date, the same way a person
    // entering one does.
    await Fx.addCurrency(db, companyId, { code: 'USD', name_ar: 'دولار', name_en: 'US dollar' }, 'owner');
    await Fx.setRate(db, companyId, { currency_code: 'USD', rate_date: '2027-12-11', rate_to_egp: 50 }, 'owner');
    const line = (price) => [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: price, tax_code_id: tax.id }];

    const purchase = Number(await L.createDocument(db, companyId, {
      doc_type: 'purchase_invoice', partner_id: Number(supplier), issue_datetime: '2027-12-10',
      lines: line(100000), withheld_cents: 5000,
    }, 'owner'));
    await L.issueDocument(db, companyId, purchase, 'owner');

    const foreign = Number(await L.createDocument(db, companyId, {
      doc_type: 'invoice', partner_id: Number(customer), issue_datetime: '2027-12-11',
      currency: 'USD', fx_rate: 50, lines: line(10000),
    }, 'owner'));
    await L.issueDocument(db, companyId, foreign, 'owner');

    const rows = await db.prepare('SELECT id, total_cents, withheld_cents, fx_rate, currency FROM v_documents WHERE id IN (?, ?)').all(purchase, foreign);
    return Object.fromEntries(rows.map((r) => [Number(r.id), r]));
  });

  const report = await withConnection(db, () => agingReport(db, companyId, { asOf: '2027-12-31', side: 'all' }));
  const payable = report.bySide.payable.all;
  const receivable = report.bySide.receivable.all;

  const p = made[Object.keys(made).map(Number).find((id) => made[id].currency === 'EGP')];
  const f = made[Object.keys(made).map(Number).find((id) => made[id].currency === 'USD')];

  assert.equal(payable, Number(p.total_cents) - Number(p.withheld_cents),
    `a purchase invoice with ${p.withheld_cents} withheld is owed at ${Number(p.total_cents) - Number(p.withheld_cents)}, not ${p.total_cents}`);
  assert.equal(receivable, Math.round(Number(f.total_cents) * Number(f.fx_rate)),
    `a ${f.total_cents} ${f.currency} invoice at ${f.fx_rate} is ${Math.round(Number(f.total_cents) * Number(f.fx_rate))} piastres owed, not ${f.total_cents}`);
});
