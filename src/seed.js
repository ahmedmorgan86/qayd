// Demo seed: two companies, one of them with a complete cycle already posted.
// Same schema and same code paths as any other company; the second company exists
// so tenant isolation is visible, not just claimed.
import { ACCOUNTS } from './accounts.js';
import { setTenant, setPlatformListing } from './db.js';
import { seedCompany } from './db.js';
import { createDocument, issueDocument, postEntry } from './ledger.js';

export async function seedIfEmpty(db) {
  // The seed asks whether the installation has any company at all, which is a read above every
  // company: under the companies policy it needs the same grant the platform owner's list does.
  await setPlatformListing(db);
  const n = (await db.prepare('SELECT COUNT(*) AS n FROM companies').get()).n;
  if (n > 0) return;

  const nil = await seedCompany(db, {
    name_ar: 'شركة النيل للتجارة والتوريدات',
    name_en: 'Nile Trading and Supplies',
    rin: '100200300',
    activity_code: '4669',
    phone: '+20 100 000 0000',
    items: [
      { code: 'SKU-001', egs_code: 'EG-1000001', name_ar: 'كرتونة ورق A4', name_en: 'A4 paper box', unit: 'EA', tax_code: 'VAT14', price_cents: 25000, cost_cents: 20000, account_code: ACCOUNTS.sales },
      { code: 'SKU-002', egs_code: 'EG-1000002', name_ar: 'ماكينة تغليف', name_en: 'Shrink wrapping machine', unit: 'EA', tax_code: 'VAT5', price_cents: 1200000, cost_cents: 900000, account_code: ACCOUNTS.sales },
      { code: 'SRV-001', egs_code: 'EG-2000001', name_ar: 'خدمة تركيب', name_en: 'Installation service', unit: 'EA', tax_code: 'VAT14', price_cents: 80000, account_code: ACCOUNTS.serviceRevenue, track_stock: false },
    ],
    partners: [
      { kind: 'customer', name_ar: 'شركة الأمل للتجارة', name_en: 'Al Amal Trading', rin: '200300400' },
      { kind: 'customer', name_ar: 'مؤسسة دلتا', name_en: 'Delta Foundation', rin: '300400500' },
      { kind: 'supplier', name_ar: 'شركة الشرق للتوريدات', name_en: 'Al Sharq Supplies', rin: '400500600' },
    ],
  });

  const delta = await seedCompany(db, {
    name_ar: 'شركة دلتا للخدمات',
    name_en: 'Delta Services',
    rin: '700800900',
    activity_code: '6201',
    phone: '+20 100 111 1111',
    items: [
      { code: 'SRV-D1', egs_code: 'EG-3000001', name_ar: 'استشارة شهرية', name_en: 'Monthly consulting', unit: 'EA', tax_code: 'VAT14', price_cents: 500000, account_code: ACCOUNTS.serviceRevenue, track_stock: false },
    ],
    partners: [
      { kind: 'customer', name_ar: 'شركة النخبة', name_en: 'Elite Co', rin: '500600700' },
    ],
  });

  // Company 1: opening capital, one purchase, one sale, all posted.
  await setTenant(db, nil);
  await postEntry(db, nil, {
    date: '2026-12-01',
    memo: 'رأس المال الافتتاحي',
    lines: [
      { account_code: ACCOUNTS.banks, debit_cents: 10000000, credit_cents: 0, description: 'إيداع البنك' },
      { account_code: ACCOUNTS.capital, debit_cents: 0, credit_cents: 10000000, description: 'رأس المال' },
    ],
  }, 'seed');

  // Opening stock: the shelf is not empty on day one, and the opening entry says where the
  // goods came from (retained earnings) rather than inventing a purchase that never happened.
  const { recordMovement } = await import('./inventory.js');
  const openingItem = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-001');
  const openingMachine = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-002');
  await recordMovement(db, nil, { item_id: openingItem.id, kind: 'in', quantity: 50, ref_type: 'opening', moved_on: '2026-12-01', note: 'رصيد افتتاحي' }, 'seed');
  await recordMovement(db, nil, { item_id: openingMachine.id, kind: 'in', quantity: 2, ref_type: 'opening', moved_on: '2026-12-01', note: 'رصيد افتتاحي' }, 'seed');

  const supplier = await db.prepare('SELECT * FROM v_partners WHERE kind = ?').get('supplier');
  const customer = await db.prepare('SELECT * FROM v_partners WHERE kind = ?').get('customer');
  const itemA4 = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-001');
  const itemInstall = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SRV-001');

  const purchase = await createDocument(db, nil, {
    doc_type: 'purchase_invoice',
    partner_id: supplier.id,
    issue_datetime: '2026-12-03T09:00:00.000Z',
    notes: 'شراء ورق',
    lines: [
      { item_id: itemA4.id, description: 'كرتونة ورق A4', item_code: 'EG-1000001', quantity_milli: 20000, unit_price_cents: 20000, discount_cents: 0, tax_code_id: itemA4.tax_code_id, account_code: ACCOUNTS.inventory },
    ],
  }, 'seed');
  await issueDocument(db, nil, purchase, 'seed');

  const sale = await createDocument(db, nil, {
    doc_type: 'invoice',
    partner_id: customer.id,
    issue_datetime: '2026-12-05T09:00:00.000Z',
    notes: 'توريد وتركيب',
    lines: [
      { item_id: itemA4.id, description: 'كرتونة ورق A4', item_code: 'EG-1000001', quantity_milli: 40000, unit_price_cents: 25000, discount_cents: 0, tax_code_id: itemA4.tax_code_id, account_code: ACCOUNTS.sales },
      { item_id: itemInstall.id, description: 'خدمة تركيب', item_code: 'EG-2000001', quantity_milli: 1000, unit_price_cents: 80000, discount_cents: 0, tax_code_id: itemInstall.tax_code_id, account_code: ACCOUNTS.serviceRevenue },
    ],
  }, 'seed');
  await issueDocument(db, nil, sale, 'seed');

  // Company 2: one invoice so switching companies shows a different ledger.
  await setTenant(db, delta);
  const dCustomer = await db.prepare('SELECT * FROM v_partners WHERE kind = ?').get('customer');
  const dItem = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SRV-D1');
  const dSale = await createDocument(db, delta, {
    doc_type: 'invoice',
    partner_id: dCustomer.id,
    issue_datetime: '2026-12-08T09:00:00.000Z',
    lines: [
      { item_id: dItem.id, description: 'استشارة شهرية', item_code: 'EG-3000001', quantity_milli: 1000, unit_price_cents: 500000, discount_cents: 0, tax_code_id: dItem.tax_code_id, account_code: ACCOUNTS.serviceRevenue },
    ],
  }, 'seed');
  await issueDocument(db, delta, dSale, 'seed');

  // The demo runs on Pro with no end date, said out loud instead of left to the "no plan row means
  // everything" rule. A demo that hides the till, the payroll and the assistant sells nothing, and a
  // demo company is not a customer that can be asked to upgrade.
  for (const id of [Number(nil), Number(delta)]) {
    if (!id) continue;
    // The tenant first: company_settings carries the row policy, and an insert with no company set
    // matches nothing and is refused as a tenant violation.
    await setTenant(db, id);
    await db.prepare(`INSERT INTO company_settings (company_id, key, value) VALUES (?, 'plan', 'pro')
                      ON CONFLICT (company_id, key) DO UPDATE SET value = excluded.value`).run(id);
  }
}
