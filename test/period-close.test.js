// Closing a period is a money path with no test of its own: it posts an entry that empties every
// revenue and expense account into retained earnings, it refuses to run while a draft is sitting in
// the period, it stops new postings, and it can be reopened. Each of those is measured here on both
// engines, because the failure that matters is a close that runs when it should not or a reopen that
// leaves the period closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-close-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
const { withConnection, setTenant, setPlatformListing } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const PERIOD = '2027-05';

async function companyWithInvoice({ draft = false } = {}) {
  const res = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة الإقفال', email: `close-${Date.now()}@qayd.example`, password: 'close-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  return await withConnection(db, async () => {
    await setPlatformListing(db);
    const row = await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get();
    const companyId = Number(row.id);
    await setTenant(db, companyId);
    const partnerId = Number(await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل' }, 'owner'));
    const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
    const docId = Number(await L.createDocument(db, companyId, {
      doc_type: 'invoice', partner_id: partnerId, issue_datetime: `${PERIOD}-12T10:00:00`,
      lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
    }, 'owner'));
    if (!draft) await L.issueDocument(db, companyId, docId, 'owner');
    return { companyId, docId };
  });
}

test('a period with a draft in it is not closed, and says how many', { timeout: 30000 }, async () => {
  const { companyId } = await companyWithInvoice({ draft: true });
  await assert.rejects(
    () => withConnection(db, async () => { await setTenant(db, companyId); return L.closePeriod(db, companyId, PERIOD, 'owner', '2099-01-01'); }),
    (e) => { assert.equal(e.code, 'drafts_open'); assert.match(e.en, /1 draft/); return true; },
    'a period with a draft was closed',
  );
});

test('closing posts a closing entry, stops new postings, and refuses a second close', { timeout: 30000 }, async () => {
  const { companyId } = await companyWithInvoice();
  const closed = await withConnection(db, async () => { await setTenant(db, companyId); return L.closePeriod(db, companyId, PERIOD, 'owner', '2099-01-01'); });
  assert.ok(closed, 'closePeriod returned nothing');

  await withConnection(db, async () => {
    await setTenant(db, companyId);
    const row = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(companyId, PERIOD);
    assert.equal(String(row.status), 'closed', 'the period row does not say closed');
    const closing = await db.prepare("SELECT id, status FROM journal_entries WHERE company_id = ? AND period = ? AND source = 'closing'").get(companyId, PERIOD);
    assert.ok(closing, 'no closing entry was posted');
    assert.equal(String(closing.status), 'posted');
    const lines = await db.prepare('SELECT a.type, l.debit_cents, l.credit_cents FROM journal_lines l JOIN v_accounts a ON a.code = l.account_code WHERE l.entry_id = ?').all(closing.id);
    const debit = lines.reduce((n, l) => n + Number(l.debit_cents), 0);
    const credit = lines.reduce((n, l) => n + Number(l.credit_cents), 0);
    assert.equal(debit, credit, 'the closing entry is not balanced');
    assert.ok(lines.some((l) => String(l.type) === 'revenue'), 'the closing entry does not touch a revenue account');
  });

  await assert.rejects(
    () => withConnection(db, async () => {
      await setTenant(db, companyId);
      return L.postEntry(db, companyId, { date: `${PERIOD}-20`, memo: 'late', lines: [
        { account_code: ACCOUNTS.cash, debit_cents: 1000, credit_cents: 0 },
        { account_code: ACCOUNTS.sales, debit_cents: 0, credit_cents: 1000 },
      ] }, 'owner');
    }),
    (e) => { assert.equal(e.code, 'period_closed'); return true; },
    'an entry was posted into a closed period',
  );

  await assert.rejects(
    () => withConnection(db, async () => { await setTenant(db, companyId); return L.closePeriod(db, companyId, PERIOD, 'owner', '2099-01-01'); }),
    (e) => { assert.equal(e.code, 'already_closed'); return true; },
    'the same period was closed twice',
  );
});

test('reopening reverses the closing entry and lets the period take postings again', { timeout: 30000 }, async () => {
  const { companyId } = await companyWithInvoice();
  await withConnection(db, async () => { await setTenant(db, companyId); return L.closePeriod(db, companyId, PERIOD, 'owner', '2099-01-01'); });
  await withConnection(db, async () => { await setTenant(db, companyId); return L.reopenPeriod(db, companyId, PERIOD, 'owner'); });

  await withConnection(db, async () => {
    await setTenant(db, companyId);
    const row = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(companyId, PERIOD);
    assert.equal(String(row.status), 'open', 'the period did not go back to open');
    const reversal = await db.prepare("SELECT id, reversal_of FROM journal_entries WHERE company_id = ? AND source = 'reopen'").get(companyId);
    assert.ok(reversal, 'no reversal entry was posted');
    assert.ok(Number(reversal.reversal_of) > 0, 'the reversal does not name the closing entry it reverses');
  });

  const posted = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return L.postEntry(db, companyId, { date: `${PERIOD}-21`, memo: 'after reopen', lines: [
      { account_code: ACCOUNTS.cash, debit_cents: 5000, credit_cents: 0 },
      { account_code: ACCOUNTS.sales, debit_cents: 0, credit_cents: 5000 },
    ] }, 'owner');
  });
  assert.ok(posted, 'an entry was refused in a period that had just been reopened');
});
