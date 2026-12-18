import test from 'node:test';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import { ensureAccountingDefaults, openDb, setTenant, tx } from '../src/db.js';
import { computeLines } from '../src/ledger.js';
import { parseAmount, parseQty } from '../src/money.js';
import { authPage } from '../src/ui.js';

test('Arabic numeric input and decimal rounding use integer piastres', () => {
  assert.equal(parseAmount('١٬٢٣٤٫٥٦'), 123456);
  assert.equal(parseAmount('۱٫۰۰۵'), 101);
  assert.equal(parseAmount('-1.005'), -101);
  assert.equal(parseQty('٢٫٣٤٥٥'), 2346);
  assert.ok(Number.isNaN(parseAmount('١٢ جنيه')));
  assert.ok(Number.isNaN(parseQty('-2')));
});

test('signup restores non-sensitive fields after validation', () => {
  const html = authPage({ mode: 'signup', company: 'Test & Co', plan: 'growth', err: 'password_rule' });
  assert.match(html, /name="company" value="Test &amp; Co"/);
  assert.match(html, /name="plan" value="growth" checked/);
  assert.doesNotMatch(html, /name="password"[^>]* value=/);
});

test('accounting defaults are safe to repeat and support the first invoice', {
  skip: process.env.DATABASE_URL ? 'Uses a private in-memory SQLite database' : false,
}, async () => {
  const db = await openDb(':memory:');
  try {
    const result = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
      VALUES (?, ?, ?, ?, ?)`).run('اختبار', 'Test', '', '6201', '2026-12-17');
    const company = result.lastInsertRowid;
    await tx(db, () => ensureAccountingDefaults(db, company));
    await db.prepare("UPDATE accounts SET name_en = 'Custom sales' WHERE company_id = ? AND code = ?").run(company, ACCOUNTS.sales);
    await tx(db, () => ensureAccountingDefaults(db, company));
    await setTenant(db, company);
    assert.equal((await db.prepare("SELECT name_en FROM v_accounts WHERE code = ?").get(ACCOUNTS.sales)).name_en, 'Custom sales');
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM v_documents').get()).n, 0);
    const tax = await db.prepare("SELECT id FROM v_tax_codes WHERE code = 'VAT14'").get();
    const line = { description: 'Service', quantity_milli: parseQty('٢'), unit_price_cents: parseAmount('١٠٠'), tax_code_id: tax.id };
    const [calculated] = await computeLines(db, company, [{ ...line, discount_cents: parseAmount('١٠') }]);
    assert.deepEqual([calculated.net_cents, calculated.tax_cents, calculated.total_cents], [19000, 2660, 21660]);
    for (const discount_cents of [-100, Number.NaN]) {
      await assert.rejects(computeLines(db, company, [{ ...line, discount_cents }]), { code: 'bad_discount' });
    }
  } finally {
    await db.close();
  }
});
