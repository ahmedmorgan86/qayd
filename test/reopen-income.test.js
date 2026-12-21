// Reopening a closed month is an accounting act: the close is undone by a reversing entry that
// mirrors it, dated the first day of the next period, and both entries stay in the journal.
//
// That reversal is not trade. It exists to undo a closing entry, and the income statement has to
// leave both out. It excluded the close and not the reversal, so a reopened month was counted twice:
// once in its own month, with the close left out, and again in the following month, through the
// reversal that credits the revenue back. A business that earned 1,000.00 in November and nothing in
// December read 1,000.00 in both.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-reopen-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { setTenant, withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('a reopened month is not counted again in the next month\'s income statement', { timeout: 30000 }, async () => {
  const res = await fetch(`http://127.0.0.1:${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'reopen@qayd.example', password: 'reopen-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const companyId = Number((await withConnection(db, () => db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get())).id);

  await withConnection(db, async () => {
    await setTenant(db, companyId);
    const revenue = await db.prepare("SELECT code FROM v_accounts WHERE type = 'revenue' AND postable = 1 ORDER BY code LIMIT 1").get();
    const asset = await db.prepare("SELECT code FROM v_accounts WHERE type = 'asset' AND postable = 1 ORDER BY code LIMIT 1").get();
    assert.ok(revenue && asset, 'the chart has a postable revenue account and a postable asset account');
    await L.postEntry(db, companyId, {
      date: '2027-11-15', memo: 'إيراد نوفمبر',
      lines: [
        { account_code: asset.code, debit_cents: 100000 },
        { account_code: revenue.code, credit_cents: 100000 },
      ],
    }, 'owner');
    await L.closePeriod(db, companyId, '2027-11', 'owner');
  });

  const november = await withConnection(db, () => L.incomeStatement(db, companyId, '2027-11-01', '2027-11-30'));
  assert.equal(november.totalRevenue, 100000, 'November earned 1,000.00 while it was closed');

  const reopened = await withConnection(db, () => L.reopenPeriod(db, companyId, '2027-11', 'owner'));
  const reversal = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare('SELECT entry_date, period, source FROM v_journal_entries WHERE source = ? ORDER BY id DESC LIMIT 1').get('reopen');
  });
  assert.ok(reopened && reopened.reversal, 'reopening posted a reversing entry');
  assert.equal(reversal.period, '2027-12', 'the reversal lives in the next period, which is the only open one');

  const december = await withConnection(db, () => L.incomeStatement(db, companyId, '2027-12-01', '2027-12-31'));
  assert.equal(december.totalRevenue, 0,
    `December traded nothing, so it earned nothing; it read ${december.totalRevenue}`);

  const novemberAgain = await withConnection(db, () => L.incomeStatement(db, companyId, '2027-11-01', '2027-11-30'));
  assert.equal(novemberAgain.totalRevenue, 100000, 'reopening does not change what November earned');
});
