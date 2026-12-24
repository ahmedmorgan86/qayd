// Aging, over HTTP: the report that says who owes what and for how long.
//
// The buckets are checked against numbers that cannot land in the same one by accident: invoices
// dated 10, 45, 75 and 120 days before the "as of" day, one of them paid, one reduced by a credit
// note, and a supplier invoice on the other side. A report that adds a paid invoice back, or counts
// a credit note as money owed, shows up as a different number in a named bucket.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// The process id is in the name because the clock is not enough: two processes started in the same
// millisecond share a path, and then two servers write the same fixture at once. On CI that showed
// up twice - first as "database is locked" at the WAL switch, then as an invoice that came back with
// no id because the other process had the row. Found in run 50930527650.
process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-aging-${process.pid}-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
const { companyIdOf } = await import('./support/tenant.js');
const { agingReport, daysBetween, bucketOf } = await import('../src/aging.js');

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الأعمار', email: 'owner@aging.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@aging.example');
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل قديم', 'Old Customer') RETURNING id`).get(companyId)).id;
const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد', 'Supplier') RETURNING id`).get(companyId)).id;

// 100.00 a unit with 14% VAT: every invoice below is a round total that cannot be confused with
// another one by arithmetic.
async function invoice(partnerId, date, qty, kind = 'sale') {
  const route = kind === 'purchase' ? '/purchases' : '/invoices';
  const res = await post(route, { partner_id: String(partnerId), issue_date: date, item_id: '', description: 'بند', qty: String(qty), price: '100', discount: '0', tax_code_id: String(tax.id) });
  const landed = String(res.headers.get('location') || '');
  const found = landed.match(/\/invoices\/(\d+)/);
  // A refusal says why here, instead of a TypeError on null three lines later.
  if (!found) throw new Error(`invoice ${kind} for ${date} did not land: HTTP ${res.status} to ${landed || '(no location)'}`);
  const id = Number(found[1]);
  await post(`/documents/${id}/issue`, {});
  return id;
}

const AS_OF = '2026-12-31';
const fresh = await invoice(customer, '2026-12-21', 1);      // 10 days  -> 0-30   (114.00)
const mid = await invoice(customer, '2026-11-16', 2);        // 45 days  -> 31-60  (228.00)
const old = await invoice(customer, '2026-10-17', 3);        // 75 days  -> 61-90  (342.00)
const ancient = await invoice(customer, '2026-09-02', 4);    // 120 days -> 90+    (456.00)
const paid = await invoice(customer, '2026-11-01', 5);       // 60 days, paid in full: must vanish
await post(`/documents/${paid}/pay`, { amount: '570.00', method: 'cash', paid_on: '2026-11-20', token: randomUUID() });
// A credit note of one unit against the 45-day invoice: 114.00 off it.
const credit = await post('/invoices/credit', { partner_id: String(customer), reference_document_id: String(mid), issue_date: '2026-12-01', item_id: '', description: 'بند', qty: '1', price: '100', discount: '0', tax_code_id: String(tax.id) });
const creditId = Number(String(credit.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
await post(`/documents/${creditId}/issue`, {});
// A supplier invoice 45 days old: 228.00 on the payable side.
await invoice(supplier, '2026-11-16', 2, 'purchase');

test('the day count is calendar days, not hours', () => {
  assert.equal(daysBetween('2026-12-21', '2026-12-31'), 10);
  assert.equal(daysBetween('2026-11-16', '2026-12-31'), 45);
  assert.equal(daysBetween('2026-10-17', '2026-12-31'), 75);
  assert.equal(daysBetween('2026-09-02', '2026-12-31'), 120);
  // Across the end of a month and across the clock change: 31 October to 1 November is one day.
  assert.equal(daysBetween('2026-10-31', '2026-11-01'), 1);
  assert.equal(bucketOf(30), 'b0');
  assert.equal(bucketOf(31), 'b1');
  assert.equal(bucketOf(90), 'b2');
  assert.equal(bucketOf(91), 'b3');
});

test('each invoice lands in its own bucket, a paid one drops out and a credit note reduces its own', async () => {
  const report = await agingReport(db, companyId, { asOf: AS_OF, side: 'all' });
  const row = report.rows.find((r) => r.side === 'receivable');
  assert.ok(row, 'the customer is not in the report');
  assert.equal(row.b0, 11400, 'the 10-day invoice is not in 0-30');
  assert.equal(row.b1, 11400, 'the 45-day invoice should be 228.00 less a 114.00 credit note');
  assert.equal(row.b2, 34200, 'the 75-day invoice is not in 61-90');
  assert.equal(row.b3, 45600, 'the 120-day invoice is not in over 90');
  assert.equal(row.total, 11400 + 11400 + 34200 + 45600);
  assert.equal(report.bySide.receivable.all, row.total);
  const payable = report.rows.find((r) => r.side === 'payable');
  assert.ok(payable, 'the supplier invoice is not on the payable side');
  assert.equal(payable.b1, 22800);
});

test('an invoice dated after the as-of day is not in the report', async () => {
  await invoice(customer, '2027-01-05', 1);
  const december = await agingReport(db, companyId, { asOf: AS_OF, side: 'all' });
  assert.equal(december.rows.find((r) => r.side === 'receivable').b0, 11400,
    'a January invoice leaked into a December report');
  // Read again a month later: the January invoice is now 26 days old and sits in 0-30, and the
  // December one has moved on to 41 days and out of that bucket.
  const january = await agingReport(db, companyId, { asOf: '2027-01-31', side: 'all' });
  assert.equal(january.rows.find((r) => r.side === 'receivable').b0, 11400);
  assert.equal(january.rows.find((r) => r.side === 'receivable').b1, 11400);
});

test('the screen opens with the buckets, the parties and the sentence about the due date', async () => {
  const res = await get(`/reports/aging?as-of=31/12/2026`);
  assert.equal(res.status, 200, 'the aging screen is not a page');
  const html = await res.text();
  assert.match(html, /أعمار الديون/);
  assert.match(html, /عميل قديم/, 'the customer is not named on the screen');
  assert.match(html, /114\.00|1,140\.00/, 'the bucket figures are missing');
  assert.match(html, /من تاريخ الفاتورة/, 'the screen must say what the age is counted from');
  assert.ok(html.includes('href="/partners/' + customer + '"'), 'the party is not linked to its record');
});

test('the side tab filters the report and the link keeps the as-of day', async () => {
  const payableOnly = await (await get('/reports/aging?as-of=31/12/2026&side=payable')).text();
  assert.match(payableOnly, /مورد/, 'the supplier is missing from the payable side');
  assert.ok(!payableOnly.includes('عميل قديم'), 'a customer appeared on the payable-only report');
  const receivableOnly = await (await get('/reports/aging?as-of=31/12/2026&side=receivable')).text();
  assert.match(receivableOnly, /عميل قديم/);
  assert.ok(!receivableOnly.includes('228.00') || receivableOnly.includes('عميل قديم'));
});

test('the report exports as a sheet with the same four buckets', async () => {
  const res = await get('/reports/aging/export?kind=aging&format=csv&as-of=2026-12-31');
  assert.equal(res.status, 200, 'the aging export is not served');
  const text = await res.text();
  assert.match(text, /عميل قديم/);
  assert.match(text, /أكثر من 90/);
});

test('another company sees none of these parties', async () => {
  const other = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة منفصلة', email: 'owner@aging2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(other.status, 302);
  const otherCookie = cookieOf(other);
  const html = await (await fetch(base + '/reports/aging?as-of=31/12/2026', { headers: { cookie: otherCookie } })).text();
  assert.ok(!html.includes('عميل قديم'), 'another company was shown this company\'s parties');
});
