// Moving cash between the till and the bank had no screen: the only way was a manual journal entry,
// which is the one place a person can move money between two accounts and get the direction wrong
// with nothing on the page to catch it. This measures the transfer: one balanced entry, both
// balances moving by the same amount the right way round, and every shape that must be refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-transfer-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const BK = await import('../src/banks.js');
const { ACCOUNTS } = await import('../src/accounts.js');
const { withConnection, setTenant } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

async function company(email) {
  const res = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة التحويل', email, password: 'transfer-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const row = await withConnection(db, async () => { const { setPlatformListing } = await import('../src/db.js'); await setPlatformListing(db); return db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get(); });
  return Number(row.id);
}

test('a transfer posts one balanced entry and moves both balances the right way', { timeout: 30000 }, async () => {
  const companyId = await company('transfer1@qayd.example');
  const bank = '110201';   // a bank account under the chart's bank group
  const before = {
    cash: await withConnection(db, () => BK.bookBalance(db, companyId, ACCOUNTS.cash, '2027-02-28')),
    bank: await withConnection(db, () => BK.bookBalance(db, companyId, bank, '2027-02-28')),
  };
  const made = await withConnection(db, () => BK.recordTransfer(db, companyId, {
    from_account: ACCOUNTS.cash, to_account: bank, amount_cents: 25000, date: '2027-02-10', note: 'إيداع',
  }, 'owner'));
  assert.equal(made.amount_cents, 25000);

  // Every read here names its tenant: row level security is forced, so a read with nothing set
  // answers nothing and the test would blame the transfer for it.
  const entry = await withConnection(db, async () => { await setTenant(db, companyId); return db.prepare('SELECT id, status FROM journal_entries WHERE id = ?').get(made.entry.id); });
  assert.equal(String(entry.status), 'posted', 'the transfer entry was not posted');
  const lines = await withConnection(db, async () => { await setTenant(db, companyId); return db.prepare('SELECT account_code, debit_cents, credit_cents FROM journal_lines WHERE entry_id = ? ORDER BY line_no').all(made.entry.id); });
  assert.equal(lines.length, 2, 'a transfer is two lines');
  const debit = lines.reduce((n, l) => n + Number(l.debit_cents), 0);
  const credit = lines.reduce((n, l) => n + Number(l.credit_cents), 0);
  assert.equal(debit, credit, 'the transfer entry is not balanced');
  assert.equal(debit, 25000);
  const toLine = lines.find((l) => String(l.account_code) === bank);
  assert.equal(Number(toLine.debit_cents), 25000, 'the receiving account is not the one debited');

  const after = {
    cash: await withConnection(db, () => BK.bookBalance(db, companyId, ACCOUNTS.cash, '2027-02-28')),
    bank: await withConnection(db, () => BK.bookBalance(db, companyId, bank, '2027-02-28')),
  };
  assert.equal(after.cash - before.cash, -25000, 'the till did not go down by the amount');
  assert.equal(after.bank - before.bank, 25000, 'the bank did not go up by the amount');
});

test('every shape a transfer must refuse is refused by name', { timeout: 30000 }, async () => {
  const companyId = await company('transfer2@qayd.example');
  const call = (input) => withConnection(db, () => BK.recordTransfer(db, companyId, { date: '2027-02-11', amount_cents: 1000, ...input }, 'owner'));
  const code = async (input) => { try { await call(input); return 'posted'; } catch (e) { return e.code || e.message; } };

  assert.equal(await code({ from_account: ACCOUNTS.cash, to_account: ACCOUNTS.cash }), 'transfer_same_account');
  assert.equal(await code({ from_account: ACCOUNTS.cash, to_account: ACCOUNTS.sales }), 'transfer_not_asset');
  assert.equal(await code({ from_account: ACCOUNTS.cash, to_account: '110201', amount_cents: 0 }), 'transfer_amount_invalid');
  assert.equal(await code({ from_account: ACCOUNTS.cash, to_account: '110201', amount_cents: -500 }), 'transfer_amount_invalid');
  assert.equal(await code({ from_account: ACCOUNTS.cash, to_account: '110201', date: '11/02/2027' }), 'transfer_date_invalid');
  assert.equal(await code({ from_account: ACCOUNTS.cash, to_account: '999999' }), 'transfer_account_missing');

  // This company only: the first test posted a transfer in another one, and a count across the
  // database would blame it on a refusal.
  const posted = await withConnection(db, async () => { await setTenant(db, companyId); return db.prepare("SELECT count(*) AS n FROM journal_entries WHERE source = 'transfer' AND company_id = ?").get(companyId); });
  assert.equal(Number(posted.n), 0, 'a refused transfer still posted an entry');
});
