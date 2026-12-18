// A stock count: the sheet freezes what the books say, the count is entered, and posting turns the
// difference into one entry. A line nobody counted is not a zero, and a count with no difference
// posts nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-count-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const S = await import('../src/stocktake.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const company = (await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id;
// Read the base tables with the company named: a view filtered by the session's tenant would answer
// for whichever company the last call set, and this test is about one company's sheet.
const branch = (await db.prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY id LIMIT 1').get(company)).id;
const item = (await db.prepare('SELECT id, unit_cost_cents FROM items WHERE company_id = ? AND unit_cost_cents > 0 ORDER BY id LIMIT 1').get(company))
  || (await db.prepare('SELECT id, unit_cost_cents FROM items WHERE company_id = ? ORDER BY id LIMIT 1').get(company));

test('a count opens with the book quantities frozen on the sheet', async () => {
  const out = await S.openCount(db, company, { code: 'C1', branch_id: branch, counted_on: '2031-01-31' }, 'owner');
  assert.ok(out.lines >= 1, 'at least one item has a balance');
  const lines = await S.countLines(db, company, out.id);
  assert.ok(lines.every((l) => l.counted_milli === null), 'nothing is counted yet, so nothing is a zero');
  const withItem = lines.find((l) => Number(l.item_id) === Number(item.id));
  assert.ok(withItem, 'the seeded item is on the sheet');
});

test('a line nobody counted is not treated as zero', async () => {
  const count = (await S.listCounts(db, company))[0];
  const before = await S.countSummary(db, company, count.id);
  assert.equal(before.counted, 0);
  await assert.rejects(() => S.postCount(db, company, count.id, 'owner'), /count_nothing_counted/);
});

test('posting a shortage takes value out of inventory and puts it in the difference expense', async () => {
  const count = (await S.listCounts(db, company))[0];
  const lines = await S.countLines(db, company, count.id);
  const line = lines.find((l) => Number(l.item_id) === Number(item.id));
  const book = Number(line.book_milli);
  assert.ok(book > 0, 'the item has a book balance to count against');
  await S.setCounted(db, company, count.id, item.id, book - 1000); // one unit short
  const summary = await S.countSummary(db, company, count.id);
  assert.equal(summary.differences, 1);

  const posted = await S.postCount(db, company, count.id, 'owner');
  assert.ok(posted.entry_no > 0, 'the entry has a server number');
  assert.ok(posted.value_cents < 0, 'a shortage is a negative value');

  const { lines: entryLines } = await L.getEntry(db, company, posted.entry_id);
  const by = (code) => entryLines.find((l) => l.account_code === code);
  assert.equal(Number(by(ACCOUNTS.stockAdjustment).debit_cents), -posted.value_cents, 'Dr the difference expense');
  assert.equal(Number(by(ACCOUNTS.inventory).credit_cents), -posted.value_cents, 'Cr inventory');

  const again = await S.postCount(db, company, count.id, 'owner').catch((e) => e.message);
  assert.equal(again, 'count_already_posted', 'and the same sheet does not post twice');
});

test('a count that matches the books posts nothing, and a closed month refuses', async () => {
  const fresh = await S.openCount(db, company, { code: 'C2', branch_id: branch, counted_on: '2031-02-28' }, 'owner');
  const lines = await S.countLines(db, company, fresh.id);
  for (const l of lines) await S.setCounted(db, company, fresh.id, l.item_id, Number(l.book_milli));
  await assert.rejects(() => S.postCount(db, company, fresh.id, 'owner'), /count_no_difference/);

  await L.closePeriod(db, company, '2031-02', 'owner');
  const third = await S.openCount(db, company, { code: 'C3', branch_id: branch, counted_on: '2031-02-27' }, 'owner');
  const first = (await S.countLines(db, company, third.id))[0];
  await S.setCounted(db, company, third.id, first.item_id, Number(first.book_milli) - 1000);
  await assert.rejects(() => S.postCount(db, company, third.id, 'owner'), /period_closed/);
});
