// A code that already carries postings keeps its meaning when the workbook's chart is mounted on
// it. The first mount renamed 1110 «البنك» to «أعمال منفذة لم تُفوتر» and left a bank balance
// standing under it - the trial balance called 100,000.00 of bank "work executed, not invoiced".
// The rule these checks hold: the posted code is not touched, the workbook's account takes the
// next free code beside it, its children follow it there, and a code with no postings still takes
// the workbook's name as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-posted-code-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { withConnection, setTenant, setPlatformListing } = await import('../src/db.js');
const { mountHandsChart } = await import('../src/chart-mount.js');
const { HANDS_CHART, HANDS_CODE_FIX } = await import('../src/chart-hands.js');
const base = `http://127.0.0.1:${mod.server.address().port}`;
const WORKBOOK_1110 = String(HANDS_CHART.find((r) => String(r[0]) === '1110')[1]);

async function signup(label, ascii) {
  const res = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({
      name: 'أحمد', company: `شركة ${label}`,
      email: `posted-${ascii}-${Date.now()}@qayd.example`, password: 'posted-pass-1',
    }).toString(),
  });
  if (res.status !== 302) { const t = await res.text(); throw new Error(`signup ${res.status}: ${t.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').slice(0,300)}`); }
  return await withConnection(db, async () => {
    await setPlatformListing(db);
    const row = await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get();
    return Number(row.id);
  });
}

const accountOf = (companyId, code) => withConnection(db, async () => {
  await setTenant(db, companyId);
  return db.prepare('SELECT code, name_ar, postable, type, parent_code FROM accounts WHERE company_id = ? AND code = ?').get(companyId, code);
});

// The chart Qayd had before the workbook: 1110 is the bank, 1111 carries no postings, and one
// posted entry sits on 1110. The chart_version flag is cleared because that flag is what stops the
// mount from running a second time.
async function backToTheOldChart(companyId, { post = true } = {}) {
  await withConnection(db, async () => {
    await setTenant(db, companyId);
    // The bank account of Qayd's own chart was a detail account a person could post to.
    await db.prepare("UPDATE accounts SET name_ar = 'البنك', name_en = 'Bank', postable = 1 WHERE company_id = ? AND code = '1110'").run(companyId);
    await db.prepare("UPDATE accounts SET name_ar = 'محتجزات قديمة' WHERE company_id = ? AND code = '1111'").run(companyId);
    if (post) {
      const stamp = new Date().toISOString();
      // A posted entry takes no new lines, so the entry is written as a draft and posted after.
      const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
        .get(companyId, 900, 2026, '2026-12-01', '2026-12', 'رأس المال الافتتاحي', 'manual', 'draft', stamp, stamp, 'owner');
      const entryId = Number(entry.id);
      await db.prepare('INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(companyId, entryId, 1, '1110', 10000000, 0, 'إيداع البنك');
      await db.prepare('INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(companyId, entryId, 2, '310101', 0, 10000000, 'رأس المال');
      await db.prepare("UPDATE journal_entries SET status = 'posted', posted_at = ? WHERE company_id = ? AND id = ?").run(stamp, companyId, entryId);
    }
    await db.prepare("DELETE FROM company_settings WHERE company_id = ? AND key = 'chart_version'").run(companyId);
  });
}

test('a posted code is not renamed, and the workbook account goes to the next free code', async () => {
  const companyId = await signup('مقيد', 'posted-code');
  await backToTheOldChart(companyId);

  const result = await withConnection(db, () => mountHandsChart(db, companyId));
  assert.equal(result.applied, true);
  assert.ok(result.moved >= 1, 'the mount reports the account it had to place beside the posted one');

  const bank = await accountOf(companyId, '1110');
  assert.equal(bank.name_ar, 'البنك', 'the code that carries the bank balance still says it is the bank');
  assert.equal(bank.type, 'asset');

  const moved = await accountOf(companyId, HANDS_CODE_FIX['1110']);
  assert.ok(moved, `the workbook account is at ${HANDS_CODE_FIX['1110']}`);
  assert.equal(moved.name_ar, WORKBOOK_1110);

  const child = await accountOf(companyId, '111001');
  assert.equal(child.parent_code, HANDS_CODE_FIX['1110'], 'the child follows its parent to the free code');

  const lines = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare("SELECT count(*) AS n FROM journal_lines WHERE company_id = ? AND account_code = '1110'").get(companyId);
  });
  assert.equal(Number(lines.n), 1, 'the posted line is still on the account it was posted to');

  const safe = await accountOf(companyId, '1111');
  const workbook1111 = String(HANDS_CHART.find((r) => String(r[0]) === '1111')[1]);
  assert.equal(safe.name_ar, workbook1111, 'a code with no postings still takes the workbook name');

  const again = await withConnection(db, () => mountHandsChart(db, companyId));
  assert.equal(again.applied, false, 'running it twice is a no-op');
});

test('a code with no postings adopts the workbook name in place', async () => {
  const companyId = await signup('بلا قيود', 'no-postings');
  await backToTheOldChart(companyId, { post: false });

  const result = await withConnection(db, () => mountHandsChart(db, companyId));
  assert.equal(result.applied, true);
  assert.equal(result.moved, 0, 'nothing had to move: no postings, no collision');

  const account = await accountOf(companyId, '1110');
  assert.equal(account.name_ar, WORKBOOK_1110, 'the code takes the workbook name when nothing stands on it');
  assert.equal(await accountOf(companyId, HANDS_CODE_FIX['1110']), undefined, 'no account was placed beside it');
});
