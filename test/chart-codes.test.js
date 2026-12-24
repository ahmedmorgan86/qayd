// The chart's codes are the workbook's codes. Qayd's first chart used its own numbering for 25
// accounts, and a company created at runtime used to wait for a restart to get the workbook's
// chart at all. Both are checked here against a real database.
import test from 'node:test';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { allCompanyIds, companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-codes-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });

const { HANDS_CHART, HANDS_RENAME, CHART_VERSION } = await import('../src/chart-hands.js');
const { mountHandsChart } = await import('../src/chart-mount.js');
const { ensureAccountingDefaults } = await import('../src/db.js');

const { setTenant, flag } = await import('../src/db.js');
const A = (await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id;
// The same thing a request does before it reads anything: on Postgres the tenant is part of the
// connection's state, so a test that reads the tables directly has to say whose rows it means.
await setTenant(db, A);
const row = async (code) => db.prepare('SELECT code, name_ar, postable, normal_side, type, parent_code FROM accounts WHERE company_id = ? AND code = ?').get(A, code);

test('no company is left on Qayd\'s old codes', async () => {
  // The workbook's numbering is the only one: an account whose code is not in the workbook and is
  // not one of the product's own detail accounts is a leftover.
  const { SYSTEM_ACCOUNTS } = await import('../src/accounts.js');
  const mine = new Set(SYSTEM_ACCOUNTS.map((a) => a.code));
  const rows = await db.prepare('SELECT code FROM accounts WHERE company_id = ?').all(A);
  const stray = rows.map((r) => String(r.code)).filter((c) => !c.includes('-') && !HANDS_CHART.some((h) => String(h[0]) === c) && !mine.has(c));
  assert.deepEqual(stray, [], 'an account carries a code that is neither the workbook\'s nor a system account');
  assert.equal((await db.prepare('SELECT value FROM company_settings WHERE company_id = ? AND key = ?').get(A, 'chart_version')).value, CHART_VERSION);
});

test('52 is administrative and 53 is selling, the way the workbook has them', async () => {
  const admin = await row(ACCOUNTS.admin);
  const selling = await row(ACCOUNTS.selling);
  assert.match(admin.name_ar, /إدار/);
  assert.match(selling.name_ar, /بيع/);
});

test('the sales returns account keeps the side the workbook gives it: debit, not credit', async () => {
  // The workbook has no 4900. Its 4102 «مردودات وخصومات المبيعات» is a level-3 header whose
  // nature is «—», and its three children (410201..410203) are all debit. Qayd's 4900 is that
  // account, so debit is right and the earlier "the file says credit" was the mistake.
  const r = await row(ACCOUNTS.salesReturns);
  assert.ok(r, '4900 exists');
  assert.equal(r.normal_side, 'debit');
});

test('a header account with no postings under it is a header, and one with postings stays postable', async () => {
  const headers = HANDS_CHART.filter((r) => !r[4]).map((r) => String(r[0]));
  for (const code of headers) {
    const acc = await row(code);
    if (!acc) continue;
    const used = await db.prepare('SELECT 1 FROM journal_lines WHERE company_id = ? AND account_code = ? LIMIT 1').get(A, code);
    if (used) { assert.equal(acc.postable, 1, `${code} carries postings, so it stays postable`); }
    else { assert.equal(acc.postable, 0, `${code} is a header in the workbook`); }
  }
});

test('a company created while the server runs gets the whole workbook chart immediately', async () => {
  const info = await db.prepare('INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('شركة اختبار الشجرة', 'Chart test', '', '6201', new Date().toISOString());
  const id = Number(info.lastInsertRowid);
  await ensureAccountingDefaults(db, id);
  const out = await mountHandsChart(db, id);
  assert.equal(out.applied, true);
  // Exactly the workbook's rows plus the product's own detail accounts, and nothing else: no
  // second numbering, no renumbering step, no alias left beside a real account. The companies that
  // were created before the workbook chart existed are the only ones that differ, and they are
  // left as they are.
  const { SYSTEM_ACCOUNTS } = await import('../src/accounts.js');
  const want = HANDS_CHART.length + SYSTEM_ACCOUNTS.length;
  const rows = await db.prepare('SELECT code FROM accounts WHERE company_id = ?').all(id);
  assert.equal(rows.length, want, `a new company has the workbook's ${HANDS_CHART.length} plus the product's ${SYSTEM_ACCOUNTS.length}, got ${rows.length}`);
  const codes = rows.map((r) => String(r.code));
  assert.equal(new Set(codes).size, codes.length, 'no code is written twice');
  assert.ok(!codes.includes('1112'), 'the old work-not-invoiced code is not created beside the workbook\'s 1110');
  const bank = await db.prepare('SELECT name_ar FROM accounts WHERE company_id = ? AND code = ?').get(id, '1102');
  assert.equal(bank.name_ar, String(HANDS_CHART.find((h) => String(h[0]) === '1102')[1]), '1102 carries the workbook\'s own name');
  const again = await mountHandsChart(db, id);
  assert.equal(again.applied, false, 'mounting twice changes nothing');
});

// The live companies kept their pre-workbook accounts at the old numbering while the workbook's
// accounts took the new work. A posting must never land on a leftover alias, whichever screen it
// came from, so this puts an alias beside the real account and posts an invoice over HTTP.
test('a leftover alias never takes a new posting', async () => {
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const form = (fields) => {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(fields)) body.append(k, v);
    return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
  };
  const signed = await fetch(base + '/signup', form({
    name: 'هدى', company: 'شركة الألياس', email: 'alias@example.com', password: 'a-long-password',
  }));
  assert.equal(signed.status, 302, 'signed up');
  const cookie = (signed.headers.get('set-cookie') || '').split(';')[0];
  assert.match(cookie, /^qayd_session=/, 'signed in');
  const auth = { 'Content-Type': 'application/x-www-form-urlencoded', cookie };
  // The company comes from the companies table, not from memberships: outside a request there is no
  // tenant on the connection, and row level security hides every membership row until there is one.
  const C = await companyIdOf(db, 'alias@example.com');
  await setTenant(db, C);

  // The alias: the old root and the old receivables code, beside the workbook's own accounts.
  await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side)
    VALUES (?, '1000', 'الأصول', 'Assets', 'asset', NULL, 0, 'debit')`).run(C);
  await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side)
    VALUES (?, '1200', 'العملاء', 'Receivables', 'asset', '1000', 1, 'debit')`).run(C);

  // A customer and one item, written the way the product writes them: the item carries the
  // workbook's sales account, which is what the invoice line will follow.
  await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin) VALUES (?, 'customer', 'عميل تجربة', 'Test customer', '200300400')`).run(C);
  const partner = await db.prepare('SELECT id FROM partners WHERE company_id = ? ORDER BY id LIMIT 1').get(C);
  const tax = await db.prepare("SELECT id FROM tax_codes WHERE company_id = ? AND code = 'VAT14' LIMIT 1").get(C);
  await db.prepare(`INSERT INTO items (company_id, code, name_ar, name_en, unit, tax_code_id, account_code, unit_price_cents, unit_cost_cents, track_stock)
    VALUES (?, 'T-1', 'صنف تجربة', 'Test item', 'EA', ?, ?, 10000, 5000, ?)`).run(C, tax.id, ACCOUNTS.sales, flag(db, 0));
  const item = await db.prepare('SELECT id, tax_code_id FROM items WHERE company_id = ? AND code = ?').get(C, 'T-1');
  const made = await fetch(base + '/invoices', {
    ...form({
      partner_id: String(partner.id), issue_date: '2026-12-18', notes: 'اختبار',
      'item_id': [String(item.id)], 'description': ['صنف تجربة'], 'qty': ['1'],
      'price': ['100.00'], 'discount': ['0'], 'tax_code_id': [String(item.tax_code_id)],
    }),
    headers: auth,
  });
  assert.equal(made.status, 302, 'the invoice was accepted');
  assert.match(decodeURIComponent(made.headers.get('location') || ''), /ok=/, `the invoice was accepted, not bounced: ${decodeURIComponent(made.headers.get('location') || '')}`);
  const doc = await db.prepare("SELECT * FROM v_documents WHERE company_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1").get(C);
  assert.ok(doc, 'a draft exists');
  const issued = await fetch(base + `/documents/${doc.id}/issue`, { ...form({}), headers: auth });
  assert.equal(issued.status, 302, 'the invoice was issued');
  const posted = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(doc.id);
  const lines = await db.prepare('SELECT account_code FROM v_journal_lines WHERE entry_id = ?').all(posted.journal_entry_id);
  const codes = lines.map((l) => String(l.account_code));
  assert.ok(codes.includes(ACCOUNTS.ar), 'the receivable went to the workbook account');
  assert.ok(!codes.includes('1200'), 'and never to the leftover alias');
  assert.ok(codes.includes(ACCOUNTS.sales), 'the sale went to the workbook account too');
});

// After every kind of posting the books must still point at accounts that exist. This is the check
// that would have caught a migrated company whose journal lines kept the old codes: it runs over
// every table that carries an account code, not only the one the test just wrote.
test('every account code in use points at an account that exists', async () => {
  const tables = ['journal_lines', 'items', 'document_lines', 'payments'];
  const orphans = [];
  for (const table of tables) {
    const rows = await db.prepare(`SELECT t.account_code AS code, count(*) AS n FROM ${table} t
      WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.company_id = t.company_id AND a.code = t.account_code)
      GROUP BY t.account_code`).all();
    for (const r of rows) orphans.push(`${table}:${r.code} (${r.n})`);
  }
  assert.deepEqual(orphans, [], 'a posting or a line points at an account that does not exist');
});

// A chart with two rows carrying the same name is a chart a reader cannot follow unless the tree
// shows through: the child steps in, carries a connector, and names its parent's code.
test('a header and its child of the same name do not look alike', async () => {
  const { accountsBody } = await import('../src/pages-core.js');
  const accounts = [
    { code: '5105', name_ar: 'تكلفة البضاعة المباعة', name_en: 'Cost of goods sold', type: 'expense', parent_code: '51', postable: 0, normal_side: 'debit' },
    { code: '510501', name_ar: 'تكلفة البضاعة المباعة', name_en: 'Cost of goods sold', type: 'expense', parent_code: '5105', postable: 1, normal_side: 'debit' },
  ];
  const html = accountsBody({ lang: 'ar', accounts });
  const parentRow = html.slice(html.indexOf('data-level="0"'), html.indexOf('data-level="1"'));
  const childRow = html.slice(html.indexOf('data-level="1"'));
  assert.match(parentRow, /padding-inline-start:calc\(var\(--acc-step,var\(--s2\)\) \* 0\)/, 'the header sits at the margin');
  assert.match(childRow, /calc\(var\(--acc-step,var\(--s2\)\) \* 1\)/, 'the child steps in by one level');
  assert.match(childRow, /class="acc-step"/, 'and carries a connector');
  assert.doesNotMatch(html, /↳|└|├/, 'the connector is drawn in CSS, not typed as a glyph the font may not have');
  assert.match(childRow, /5105 ›/, 'and names the parent it belongs to');
  assert.ok(!parentRow.includes('class="acc-step"'), `the header has no connector: ${parentRow.slice(0, 200)}`);
});
