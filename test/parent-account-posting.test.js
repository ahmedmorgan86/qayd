// A line may not land on a header account, and the table says so even when the caller is not the
// service. The live books carry posted entries on 1101 beside 110101 and on 51 beside 510501, from
// the days when the chart named the parent: the service refuses such a line, a script that writes
// journal_lines does not ask the service, and the same money then shows in two places.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-parent-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الحسابات الأب', email: 'owner@parent.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const companyId = await companyIdOf(db, 'owner@parent.example');
await setTenant(db, companyId);

const HEADER = '5105';   // تكلفة البضاعة المباعة - header
const LEAF = '510501';   // the postable account under it

const accountOf = async (code) => db.prepare('SELECT code, postable FROM accounts WHERE company_id = ? AND code = ?').get(companyId, code);

test('the chart still has a header account and a leaf under it, so the rest of this measures something', async () => {
  assert.equal(Number((await accountOf(HEADER)).postable), 0, 'the header account is not a header any more');
  assert.equal(Number((await accountOf(LEAF)).postable), 1, 'the leaf account is not postable');
});

test('a line written straight to the table on a header account is refused', async () => {
  const ts = new Date().toISOString();
  const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, status, source, created_at, posted_at, created_by)
    VALUES (?, 7001, 2026, '2026-12-20', '2026-12', 'سطر على حساب أب', 'draft', 'test', ?, ?, 'owner') RETURNING id`)
    .get(companyId, ts, ts);
  await assert.rejects(async () => {
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, description, debit_cents, credit_cents)
      VALUES (?, ?, 1, ?, 'على الحساب الأب', 1000, 0)`)
      .run(companyId, Number(entry.id), HEADER);
  }, (err) => /PARENT|header account/.test(String(err.message)));
  const left = await db.prepare('SELECT COUNT(*) AS n FROM journal_lines WHERE entry_id = ?').get(Number(entry.id));
  assert.equal(Number(left.n), 0, 'a line was left on the header account');
});

test('the same entry on the leaf account is written without a word', async () => {
  const ts = new Date().toISOString();
  const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, status, source, created_at, posted_at, created_by)
    VALUES (?, 7002, 2026, '2026-12-20', '2026-12', 'سطر على حساب نهائي', 'draft', 'test', ?, ?, 'owner') RETURNING id`)
    .get(companyId, ts, ts);
  await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, description, debit_cents, credit_cents)
    VALUES (?, ?, 1, ?, 'على الحساب النهائي', 1000, 0), (?, ?, 2, '110101', 'الطرف الآخر', 0, 1000)`)
    .run(companyId, Number(entry.id), LEAF, companyId, Number(entry.id));
  const lines = await db.prepare('SELECT COUNT(*) AS n FROM journal_lines WHERE entry_id = ?').get(Number(entry.id));
  assert.equal(Number(lines.n), 2, 'the leaf lines were not written');
});

test('the service refuses the header account first, and says which one', async () => {
  await assert.rejects(
    L.postEntry(db, companyId, {
      date: '2026-12-21', memo: 'على حساب أب من الخدمة',
      lines: [
        { account_code: HEADER, debit_cents: 500, credit_cents: 0 },
        { account_code: '110101', debit_cents: 0, credit_cents: 500 },
      ],
    }, 'test'),
    (err) => err.code === 'not_postable' && new RegExp(HEADER).test(`${err.ar} ${err.en}`),
  );
});

test('an item carrying the old header code books a purchase to inventory, not to revenue', async () => {
  // Items created before the chart named a detail account carry 4101, the workbook's sales code, and
  // 4101 is a header over the revenue accounts. The posting path obeyed it, so a purchase invoice for
  // such an item debited revenue: the cost of the stock was booked as negative sales and the
  // inventory account stood still. PI-2026-0002 did exactly that with 2,500.00.
  const { ACCOUNTS } = await import('../src/accounts.js');
  const L2 = await import('../src/ledger.js');
  const tax = (await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId)).id;
  const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code, governate, region_city, street, building_number)
    VALUES (?, 'supplier', 'مورد قديم', 'Old supplier', '999888777', '4669', 'الإسكندرية', 'سموحة', 'شارع', '1') RETURNING id`).get(companyId)).id;
  const item = (await db.prepare(`INSERT INTO items (company_id, code, name_ar, name_en, unit, track_stock, unit_cost_cents, tax_code_id, account_code)
    VALUES (?, 'IT-OLD', 'صنف قديم', 'Old item', 'EA', TRUE, 0, ?, '4101') RETURNING id`).get(companyId, tax)).id;
  const docId = await L2.createDocument(db, companyId, {
    doc_type: 'purchase_invoice', partner_id: supplier, issue_datetime: '2026-12-22T10:00:00Z',
    lines: [{ item_id: item, description: 'بضاعة', quantity_milli: 1000, unit_price_cents: 250000, tax_code_id: tax }],
  }, 'test');
  await L2.issueDocument(db, companyId, docId, 'test');
  const entry = (await db.prepare('SELECT journal_entry_id FROM documents WHERE company_id = ? AND id = ?').get(companyId, docId)).journal_entry_id;
  const posted = await db.prepare('SELECT account_code FROM journal_lines WHERE company_id = ? AND entry_id = ? AND debit_cents > 0')
    .all(companyId, Number(entry));
  const codes = posted.map((r) => String(r.account_code));
  assert.ok(codes.includes(ACCOUNTS.inventory), `the purchase did not reach inventory: ${codes.join(', ')}`);
  assert.ok(!codes.includes('4101'), 'the purchase was debited to the revenue header');
});
