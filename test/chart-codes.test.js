// The chart's codes are the workbook's codes. Qayd's first chart used its own numbering for 25
// accounts, and a company created at runtime used to wait for a restart to get the workbook's
// chart at all. Both are checked here against a real database.
import test from 'node:test';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-codes-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });

const { HANDS_CHART, HANDS_RENAME, CHART_VERSION } = await import('../src/chart-hands.js');
const { mountHandsChart } = await import('../src/chart-mount.js');
const { ensureAccountingDefaults } = await import('../src/db.js');

const A = (await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id;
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
  const n = (await db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id = ?').get(id)).n;
  assert.ok(n >= HANDS_CHART.length, `the new company has the workbook's ${HANDS_CHART.length} accounts, got ${n}`);
  const again = await mountHandsChart(db, id);
  assert.equal(again.applied, false, 'mounting twice changes nothing');
});
