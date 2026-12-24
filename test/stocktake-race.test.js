// Posting a stock count twice is the same shape as posting payroll twice: the status change is the
// claim, and a read decides nothing. Two requests both read 'draft' and both posted, and the sheet
// showed one document pointing at one entry while the books held two - stock and the count-difference
// expense both doubled.
//
// Two requests fired together is a hope, not a moment: whichever finishes first makes the second find
// the work done, so a single round reports one entry whether or not the claim exists. Three counts are
// raced in a row, and each must leave exactly one entry. Postgres only, and QAYD_SINGLE_CLIENT is not
// set: one connection serialises the writers and the race cannot happen at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-stocktake-race-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
delete process.env.QAYD_SINGLE_CLIENT;
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const Inv = await import('../src/inventory.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

test('two concurrent posts of one count leave one entry', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the race needs two writers on Postgres'); return; }
  const base = `http://127.0.0.1:${mod.server.address().port}`;
const ownerEmail = `race-count-${Date.now()}@qayd.example`;
  const signup = await fetch(`${base}/signup`, form({ name: 'أحمد', company: 'شركة جرد السباق', email: ownerEmail, password: 'race-password-1' }));
  assert.equal(signup.status, 302);
  const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
  const post = (p, fields) => fetch(`${base}${p}`, { ...form(fields), headers: { ...form(fields).headers, cookie } });
  const companyId = await withConnection(db, () => companyIdOf(db, ownerEmail));
  const branch = (await withConnection(db, () => Inv.ensureInventory(db, companyId)))[0];
  const today = new Date().toISOString().slice(0, 10);
  assert.equal((await post('/items', { code: 'IT-R', name_ar: 'صنف', name_en: 'Item', unit: 'EA', tax_code: 'VAT14', price: '30', cost: '20', track_stock: '1' })).status, 302);
  const item = await withConnection(db, async () => { await setTenant(db, companyId); return db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'IT-R'); });
  await withConnection(db, () => Inv.recordMovement(db, companyId, { item_id: item.id, branch_id: branch.id, kind: 'in', ref_type: 'opening', quantity: '10', unit_cost_cents: 2000, moved_on: today }, 'test'));

  const rounds = 3;
  const answers = [];
  for (let i = 1; i <= rounds; i += 1) {
    const opened = await post('/stocktake', { code: `SC-R${i}`, branch_id: String(branch.id), counted_on: today });
    const countId = Number((decodeURIComponent(opened.headers.get('location') || '').match(/\/stocktake\/(\d+)/) || [])[1]);
    assert.ok(countId > 0, `the sheet did not open: ${decodeURIComponent(opened.headers.get('location') || '')}`);
    // Each sheet is counted one unit under the book, so every one of them has a difference to post:
    // a sheet that matches the books posts nothing, and three of those would pass this test with no
    // entries at all.
    await post(`/stocktake/${countId}/count`, { item_id: String(item.id), counted: String(10 - i) });
    const pair = await Promise.all([
      post(`/stocktake/${countId}/post`, {}),
      post(`/stocktake/${countId}/post`, {}),
    ]);
    answers.push(...pair.map((r) => decodeURIComponent(r.headers.get('location') || '')));
  }

  const books = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const entries = Number((await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'stock_count'").get()).n);
    const debit = Number((await db.prepare(`SELECT COALESCE(SUM(l.debit_cents), 0) AS n FROM journal_lines l
        JOIN journal_entries e ON e.id = l.entry_id WHERE e.source = 'stock_count'`).get()).n);
    const posted = Number((await db.prepare("SELECT count(*) AS n FROM stock_counts WHERE status = 'posted'").get()).n);
    return { entries, debit, posted };
  });
  // The entries come first: on code without the claim, the failure to look for is two entries for one
  // sheet, not a sheet left unposted. The message carries all three numbers so a failure says which.
  assert.equal(books.entries, rounds, `one entry per sheet, not two (entries ${books.entries}, posted ${books.posted}, debit ${books.debit}; answers ${answers.join(' | ')})`);
  assert.equal(books.debit, rounds * 2000, `the difference is ${rounds} sheets' worth (entries ${books.entries}, posted ${books.posted}, debit ${books.debit})`);
  assert.equal(books.posted, rounds, `every sheet posted (entries ${books.entries}, posted ${books.posted})`);
});
