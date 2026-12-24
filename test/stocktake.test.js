// Stock counts over HTTP: open a sheet, record what was counted, post the difference, and be
// refused when there is nothing to post or the month is closed. The screen is the only way a person
// reaches these functions, so the test drives the screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-stocktake-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const Inv = await import('../src/inventory.js');
const ST = await import('../src/stocktake.js');

const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة الجرد', email: 'owner@stocktake.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

// A company, an item, and stock in a branch: a count needs something to count.
const companyId = await companyIdOf(db, 'owner@stocktake.example');
const branch = (await Inv.ensureInventory(db, companyId))[0];
// A new company has no items: one is added through the screen, the way a person would.
const made = await fetch(base + '/items', {
  ...form({ code: 'IT-1', name_ar: 'صنف الجرد', name_en: 'Counted item', unit: 'EA', tax_code: 'VAT14', price: '30', cost: '20', track_stock: '1' }),
  headers: { ...form({}).headers, cookie },
});
assert.equal(made.status, 302);
const item = await db.prepare('SELECT id FROM items WHERE company_id = ? LIMIT 1').get(companyId);
assert.ok(item, 'the signup company has no item to count');
await Inv.recordMovement(db, companyId, {
  item_id: item.id, branch_id: branch.id, kind: 'in', ref_type: 'opening',
  quantity: '10', unit_cost_cents: 2000, moved_on: new Date().toISOString().slice(0, 10),
}, 'test');

let countId = null;

test('the screen opens, and a sheet opens with the book quantity frozen on it', async () => {
  const res = await get('/stocktake');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /مفيش محاضر جرد بعد/, 'the empty state is missing');
  const made = await post('/stocktake', { code: 'SC-1', branch_id: String(branch.id), counted_on: new Date().toISOString().slice(0, 10) });
  assert.equal(made.status, 302);
  assert.match(flashOf(made), /اتفتح المحضر SC-1/);
  countId = Number((flashOf(made).match(/\/stocktake\/(\d+)/) || [])[1]);
  assert.ok(countId > 0, 'the redirect does not carry the new count');
  const sheet = await (await get(`/stocktake/${countId}`)).text();
  assert.match(sheet, /SC-1/);
  assert.match(sheet, /10\.000/, 'the book quantity is not on the sheet');
  assert.match(sheet, /مسودة/, 'a new sheet should be a draft');
});

test('posting a sheet with nothing counted is refused, and says why', async () => {
  const posted = await post(`/stocktake/${countId}/post`, {});
  assert.equal(posted.status, 302);
  assert.match(flashOf(posted), /مفيش صنف اتعدّ/);
  assert.equal(await db.prepare('SELECT status FROM stock_counts WHERE id = ?').get(countId).then((r) => r.status), 'draft');
});

test('recording a count shows the difference, and a sheet that matches posts nothing', async () => {
  const saved = await post(`/stocktake/${countId}/count`, { item_id: String(item.id), counted: '10' });
  assert.equal(saved.status, 302);
  assert.match(flashOf(saved), /تم تسجيل العد/);
  const sheet = await (await get(`/stocktake/${countId}`)).text();
  assert.match(sheet, /10\.000/);
  const posted = await post(`/stocktake/${countId}/post`, {});
  assert.match(flashOf(posted), /الجرد مطابق للدفاتر/);
});

test('a shortage posts one entry: inventory down, count difference up, by the cost of what is missing', async () => {
  await post(`/stocktake/${countId}/count`, { item_id: String(item.id), counted: '7' });
  const posted = await post(`/stocktake/${countId}/post`, {});
  const msg = flashOf(posted);
  assert.match(msg, /تم ترحيل فرق الجرد/);
  const row = await db.prepare('SELECT status, journal_entry_id FROM stock_counts WHERE id = ?').get(countId);
  assert.equal(row.status, 'posted');
  assert.ok(row.journal_entry_id > 0);
  // Three units missing at 20.00 each is 60.00 out of inventory, into the count-difference account.
  const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ? ORDER BY account_code')
    .all(row.journal_entry_id);
  const byCode = new Map(lines.map((l) => [String(l.account_code), l]));
  const inv = byCode.get('110509');
  const adj = byCode.get('5301') || [...byCode.values()].find((l) => Number(l.debit_cents) === 6000);
  assert.equal(Number(inv.credit_cents), 6000, 'inventory was not credited by the value of the shortage');
  assert.equal(Number(adj.debit_cents), 6000, 'the count-difference expense was not debited');
});

test('a posted sheet cannot be counted again or posted twice', async () => {
  const again = await post(`/stocktake/${countId}/count`, { item_id: String(item.id), counted: '1' });
  assert.match(flashOf(again), /مرحّل/);
  const twice = await post(`/stocktake/${countId}/post`, {});
  assert.match(flashOf(twice), /مرحّل/);
});

test('a closed month refuses the posting, and another company sees none of it', async () => {
  const period = new Date().toISOString().slice(0, 7);
  const made = await post('/stocktake', { code: 'SC-2', branch_id: String(branch.id), counted_on: new Date().toISOString().slice(0, 10) });
  const secondId = Number((flashOf(made).match(/\/stocktake\/(\d+)/) || [])[1]);
  await post(`/stocktake/${secondId}/count`, { item_id: String(item.id), counted: '6' });
  await L.closePeriod(db, companyId, period, 'test');
  const refused = await post(`/stocktake/${secondId}/post`, {});
  assert.match(flashOf(refused), /مقفل|closed/i);
  await L.reopenPeriod(db, companyId, period, 'test');
  // A real second company. With only one company in the database, "another company" was the same
  // one, and the assertion proved nothing on either driver.
  const ins = await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES ('شركة تانية', 'Another company', '200000000', '6201', ?)")
    .run(new Date().toISOString());
  const other = Number(ins.lastInsertRowid);
  assert.notEqual(other, Number(companyId), 'the second company really is a different one');
  assert.equal((await ST.listCounts(db, other)).length, 0, 'and it cannot see these counts');
});
