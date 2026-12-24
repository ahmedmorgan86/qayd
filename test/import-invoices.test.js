// A sheet of invoices: several documents in one file, each one several rows. The rows that share a
// number are the lines of one document, and the whole sheet is checked before anything is written.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-inv-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { writeXlsx } = await import('../src/xlsx.js');
const { ENTITIES, previewImport, commitImport } = await import('../src/import.js');
const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read the way the platform owner's list reads them: the seed asks
// for the same grant when it looks for an empty installation.
const [A, B] = await allCompanyIds(db);

function fileFor(entity, rows) {
  const header = ENTITIES[entity].columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES[entity].columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const countDocs = async (companyId, docType) => {
  await setTenant(db, companyId);
  return Number((await db.prepare('SELECT count(*) AS n FROM documents WHERE company_id = ? AND doc_type = ?').get(companyId, docType)).n);
};

// A customer and a supplier with codes, because a sheet names them the way a person would: by code
// or by name. The seed's own parties are entered by hand and carry no code.
const made = new Map();
const party = async (companyId, kind, code, name) => {
  const key = `${companyId}:${code}`;
  if (made.has(key)) return made.get(key);
  await setTenant(db, companyId);
  const existing = await db.prepare('SELECT id, code, name_ar FROM partners WHERE company_id = ? AND code = ?').get(companyId, code);
  if (existing) { made.set(key, existing); return existing; }
  const id = await L.createPartner(db, companyId, {
    kind, name_ar: name, name_en: name, rin: '100000001',
    governate: 'القاهرة', region_city: 'المعادي', street: 'شارع 9', building_number: '12',
  }, 'owner');
  await db.prepare('UPDATE partners SET code = ? WHERE company_id = ? AND id = ?').run(code, companyId, id);
  const row = { id, code, name_ar: name };
  made.set(key, row);
  return row;
};
const setup = async (companyId) => {
  const customer = await party(companyId, 'customer', 'C-100', 'شركة الأمل للتوريدات');
  const supplier = await party(companyId, 'supplier', 'S-200', 'مؤسسة الدلتا للورق');
  await setTenant(db, companyId);
  const item = await db.prepare('SELECT code FROM items ORDER BY id LIMIT 1').get();
  return { customer, supplier, item };
};

const line = (no, partner, date, description, qty, price, extra = {}) => ({
  invoice_no: no, partner, issue_date: date, description, qty, price, discount: '', tax_code: 'VAT14', ...extra,
});

test('a two-invoice sheet makes two drafts, each with its own lines', async () => {
  const { customer, item } = await setup(A);
  const before = await countDocs(A, 'invoice');
  const sheet = fileFor('invoices', [
    line('OLD-1001', customer.code, '10/03/2026', 'ورق طباعة', '10', '250', { item_code: item.code }),
    line('OLD-1001', customer.code, '10/03/2026', 'أحبار', '2', '900'),
    line('OLD-1002', customer.name_ar, '12/03/2026', 'خدمة تركيب', '1', '1500'),
  ]);
  const preview = await previewImport(db, A, 'invoices', sheet);
  assert.equal(preview.summary.errors, 0, JSON.stringify(preview.rows.map((r) => r.errors)));
  assert.equal(await countDocs(A, 'invoice'), before, 'the preview wrote nothing');

  const done = await commitImport(db, A, 'invoices', sheet);
  assert.equal(done.summary.errors, 0);
  assert.equal(await countDocs(A, 'invoice'), before + 2, 'two documents, not three');

  await setTenant(db, A);
  const d1 = await db.prepare("SELECT * FROM documents WHERE doc_type = 'invoice' AND external_no = 'OLD-1001'").get();
  const d2 = await db.prepare("SELECT * FROM documents WHERE doc_type = 'invoice' AND external_no = 'OLD-1002'").get();
  assert.ok(d1 && d2, 'both invoices carry the number they came in with');
  assert.equal(d1.status, 'draft', 'imported documents land as drafts: issuing is an act, not a file');
  assert.equal(d1.doc_no, null, 'no document number was assigned');
  assert.equal(d1.issue_datetime.slice(0, 10), '2026-03-10');
  const lines1 = await db.prepare('SELECT * FROM document_lines WHERE document_id = ? ORDER BY line_no').all(d1.id);
  assert.equal(lines1.length, 2);
  // The ledger computed the money, not the sheet: 10 x 250 = 2500 + 14% = 2850, plus 2 x 900 = 1800
  // + 14% = 2052. Total 4902.
  assert.equal(Number(d1.total_cents), 490200);
  assert.equal(Number(d1.tax_cents), 60200);
  assert.equal(Number(d2.total_cents), 171000);
});

test('the same number under two parties marks both invoices and writes nothing', async () => {
  const { customer, supplier } = await setup(A);
  const before = await countDocs(A, 'invoice');
  const result = await commitImport(db, A, 'invoices', fileFor('invoices', [
    line('OLD-2001', customer.code, '15/03/2026', 'بند', '1', '100'),
    line('OLD-2001', supplier.name_ar, '15/03/2026', 'بند تاني', '1', '100'),
  ]));
  assert.equal(result.summary.errors, 2, 'both rows are marked');
  assert.equal(result.summary.inserted, 0);
  for (const row of result.rows) {
    assert.equal(row.action, 'error');
    assert.match(row.errors[0].message, /أكتر من طرف/);
    assert.equal(row.errors[0].column, 'الطرف');
  }
  assert.equal(await countDocs(A, 'invoice'), before);
});

test('a bad item, tax code, date or party marks only its own row', async () => {
  const { customer } = await setup(A);
  const before = await countDocs(A, 'invoice');
  const result = await commitImport(db, A, 'invoices', fileFor('invoices', [
    line('OLD-3001', customer.code, '16/03/2026', 'بند', '1', '100', { item_code: 'NO-SUCH' }),
    line('OLD-3002', customer.code, '16/03/2026', 'بند', '1', '100', { tax_code: 'VAT99' }),
    line('OLD-3003', 'لا أحد', '16/03/2026', 'بند', '1', '100'),
    line('OLD-3004', customer.code, '31/02/2026', 'بند', '1', '100'),
    line('OLD-3005', customer.code, '16/03/2026', 'بند', '0', '100'),
  ]));
  assert.equal(result.summary.errors, 5);
  const marked = result.rows.map((r) => r.errors[0] && r.errors[0].column);
  assert.deepEqual(marked, ['كود الصنف', 'كود الضريبة', 'الطرف', 'تاريخ الفاتورة', 'الكمية']);
  assert.equal(await countDocs(A, 'invoice'), before, 'nothing was written');
});

test('a sheet with one bad invoice still marks the good invoice ready, and writes neither', async () => {
  const { customer } = await setup(A);
  const before = await countDocs(A, 'invoice');
  const result = await commitImport(db, A, 'invoices', fileFor('invoices', [
    line('OLD-4001', customer.code, '18/03/2026', 'سليم', '1', '100'),
    line('OLD-4002', customer.code, '18/03/2026', 'مكسور', '1', '100', { tax_code: 'NOPE' }),
  ]));
  const good = result.rows.find((r) => r.values.invoice_no === 'OLD-4001');
  const bad = result.rows.find((r) => r.values.invoice_no === 'OLD-4002');
  assert.equal(good.action, 'insert', 'the good invoice is ready');
  assert.equal(good.errors.length, 0);
  assert.equal(bad.action, 'error');
  assert.match(bad.errors[0].message, /VAT|مش موجود/);
  assert.equal(result.summary.inserted, 0);
  assert.equal(await countDocs(A, 'invoice'), before, 'the good invoice was not kept on its own');
});

test('importing the same file twice marks it already imported instead of doubling the books', async () => {
  const { customer } = await setup(A);
  const sheet = fileFor('invoices', [line('OLD-5001', customer.code, '19/03/2026', 'بند', '1', '100')]);
  const first = await commitImport(db, A, 'invoices', sheet);
  assert.equal(first.summary.inserted, 1);
  const after = await countDocs(A, 'invoice');
  const again = await commitImport(db, A, 'invoices', sheet);
  assert.equal(again.summary.inserted, 0);
  assert.equal(again.summary.errors, 1);
  assert.match(again.rows[0].errors[0].message, /موجودة بالفعل/);
  assert.equal(await countDocs(A, 'invoice'), after);
});

test('a purchase sheet needs a supplier, and lands as a purchase invoice', async () => {
  const { customer, supplier } = await setup(A);
  const before = await countDocs(A, 'purchase_invoice');
  const ok = await commitImport(db, A, 'purchases', fileFor('purchases', [
    line('SUP-77', supplier.code, '20/03/2026', 'شراء خامات', '5', '400'),
  ]));
  assert.equal(ok.summary.errors, 0, JSON.stringify(ok.rows.map((r) => r.errors)));
  assert.equal(await countDocs(A, 'purchase_invoice'), before + 1);
  const bad = await commitImport(db, A, 'purchases', fileFor('purchases', [
    line('SUP-78', customer.code, '20/03/2026', 'عميل مش مورد', '1', '100'),
  ]));
  assert.equal(bad.summary.errors, 1);
  assert.equal(bad.rows[0].errors[0].column, 'الطرف');
});

test('another company cannot reach these partners, so its sheet is marked and writes nothing', async () => {
  // The code is read while the tenant is still A: on Postgres the row is invisible from B, which is
  // the point of the test, so reading it from B would prove nothing but that the query works.
  await setTenant(db, A);
  const foreign = await db.prepare("SELECT code FROM partners WHERE company_id = ? AND code = 'C-100'").get(A);
  assert.ok(foreign, 'company A has the party the sheet names');
  await setTenant(db, B);
  const before = await countDocs(B, 'invoice');
  const result = await commitImport(db, B, 'invoices', fileFor('invoices', [
    line('X-1', foreign.code, '21/03/2026', 'بند', '1', '100'),
  ]));
  assert.equal(result.summary.errors, 1);
  assert.equal(result.rows[0].errors[0].column, 'الطرف');
  assert.equal(await countDocs(B, 'invoice'), before, 'company B kept its own documents and gained none');
});

test('an imported invoice is found by the number it came in with, and shows it', async () => {
  const { customer } = await setup(A);
  await commitImport(db, A, 'invoices', fileFor('invoices', [
    line('SUPPLIER-99213', customer.code, '22/03/2026', 'بند', '1', '100'),
  ]));
  await setTenant(db, A);
  // The list search reads the document's own number and the one it carried in. Searching only the
  // product's number meant the invoice could not be found by the number written on the paper.
  const found = await L.listDocuments(db, A, { docType: 'invoice', number: 'SUPPLIER-99213' });
  assert.equal(found.length, 1, 'the search finds it by the external number');
  assert.equal(found[0].external_no, 'SUPPLIER-99213');
  // The document page carries it, beside the document's own number.
  const res = await fetch(`${base}/invoices/${found[0].id}`, { redirect: 'manual' });
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /SUPPLIER-99213/, 'the page shows the number the other party has');
  assert.match(html, /رقم المستند عند الطرف الآخر|The other party/, 'and says what it is');
});

test('what the page holds downloads as the same sheet it accepts', async () => {
  const { exportRows } = await import('../src/import.js');
  const rows = await exportRows(db, A, 'invoices');
  assert.ok(rows.length > 1, 'the header and at least one line');
  const noAt = rows[0].findIndex((h) => h.includes('رقم الفاتورة'));
  const priceAt = rows[0].findIndex((h) => h.includes('سعر الوحدة'));
  const qtyAt = rows[0].findIndex((h) => h.includes('الكمية'));
  const first = rows.find((r) => r[noAt] === 'OLD-1001');
  assert.ok(first, 'the imported invoice is in the export');
  assert.equal(Number(first[priceAt]), 250);
  assert.equal(Number(first[qtyAt]), 10);
});
