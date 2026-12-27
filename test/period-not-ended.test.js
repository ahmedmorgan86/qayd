// A month that has not finished has no profit to move yet. On 27 Dec the books carried a closing
// entry for January 2027 (company 11, entry 17) made while December was still being written: the
// period was closed before it began, and every posting dated in it would be refused as "closed"
// until somebody noticed and reopened it. The rule is the calendar's, and these two checks hold it:
// the close is refused with a sentence that says when it may run, and the same close succeeds once
// the period's last day has passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-notended-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { withConnection, setTenant, setPlatformListing } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const PERIOD = '2027-05';

async function companyWithInvoice() {
  const res = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة الفترة', email: `notended-${Date.now()}@qayd.example`, password: 'notended-pass-1' }).toString(),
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
    await L.issueDocument(db, companyId, docId, 'owner');
    return { companyId, docId };
  });
}

test('an invoice dated in a future month does not make that month closable', { timeout: 30000 }, async () => {
  const { companyId } = await companyWithInvoice();
  await assert.rejects(
    () => withConnection(db, async () => {
      await setTenant(db, companyId);
      // The 10th of the period itself: the month is still running.
      return L.closePeriod(db, companyId, PERIOD, 'owner', `${PERIOD}-10`);
    }),
    (e) => {
      assert.equal(e.code, 'period_not_ended', 'a period that has not ended was closed');
      assert.equal(e.status, 409);
      assert.match(e.ar, /مش ممكن تقفل فترة 2027-05 قبل 2027-05-31/);
      assert.match(e.en, /cannot be closed before 2027-05-31/);
      return true;
    },
  );
  // Nothing was written by the refused close: the period is not closed and no closing entry exists.
  await withConnection(db, async () => {
    await setTenant(db, companyId);
    const closed = await db.prepare(`SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ? AND period = ? AND source = 'closing'`).get(companyId, PERIOD);
    assert.equal(Number(closed.n), 0, 'the refused close posted a closing entry anyway');
  });
});

test('the same period closes once its last day has passed', { timeout: 30000 }, async () => {
  const { companyId } = await companyWithInvoice();
  const closed = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return L.closePeriod(db, companyId, PERIOD, 'owner', '2027-06-01');
  });
  assert.ok(closed, 'closePeriod returned nothing after the period ended');
  await withConnection(db, async () => {
    await setTenant(db, companyId);
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM journal_entries WHERE company_id = ? AND period = ? AND source = 'closing'`).get(companyId, PERIOD);
    assert.equal(Number(row.n), 1, 'no closing entry was posted');
  });
});
