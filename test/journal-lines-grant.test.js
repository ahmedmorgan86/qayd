// journal_lines had UPDATE and DELETE granted to the application role and the product never used
// either. The trigger already refused them, so this is the second fence: the grant is gone, and the
// app role is stopped before it reaches the table. Two fences are tested separately because they stop
// different roles - the trigger holds against the owner too, the revoke holds against the application.
//
// journal_entries is the opposite case and is held here as well: posting IS an update (draft ->
// posted), so its UPDATE must stay, and the trigger must still allow exactly that transition.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-linegrant-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

// A company with a posted entry, created the way a person creates one: sign up, then post.
async function aCompanyWithAPostedEntry() {
  const email = `linegrant-${Date.now()}-${Math.floor(Math.random() * 1e6)}@qayd.example`;
  const res = await fetch(`http://127.0.0.1:${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة الخط', email, password: 'line-grant-2026' }).toString(),
  });
  assert.equal(res.status, 302, 'signup did not create a company');
  const companyId = Number((await withConnection(db, () => db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get())).id);
  const Ledger = await import('../src/ledger.js');
  const codes = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return (await db.prepare('SELECT code FROM v_accounts WHERE postable = 1 ORDER BY code LIMIT 2').all()).map((a) => a.code);
  });
  // postEntry opens its own transaction; wrapping it again would nest one inside the other.
  const posted = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return Ledger.postEntry(db, companyId, {
      date: '2026-12-21', memo: 'قيد اختبار', source: 'manual',
      lines: [
        { account_code: codes[0], debit_cents: 15000, credit_cents: 0, description: 'مدين' },
        { account_code: codes[1], debit_cents: 0, credit_cents: 15000, description: 'دائن' },
      ],
    }, 'test');
  });
  return { companyId, entryId: Number(posted.id) };
}

test('the application role cannot update a journal line, and cannot delete one either', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('grants are a Postgres question; SQLite has none'); return; }
  const { companyId, entryId } = await aCompanyWithAPostedEntry();

  const attempt = async (sql, params) => {
    try {
      await withConnection(db, async () => {
        await setTenant(db, companyId);
        await db.prepare(sql).run(...params);
      });
      return null;
    } catch (err) {
      return err;
    }
  };

  const changed = await attempt('UPDATE journal_lines SET debit_cents = ? WHERE entry_id = ?', [1, entryId]);
  assert.ok(changed, 'the application role updated a journal line');
  assert.match(String(changed.code || changed.message), /42501|permission denied/i,
    `the update was refused, but not by the grant: ${changed.code} ${changed.message}`);

  // DELETE is a different case on purpose: the privilege stays granted, because deleting a whole
  // company issues one DELETE against every tenant table and the check happens when the statement is
  // prepared - without it an empty company could not be deleted at all. The trigger refuses the row.
  const deleted = await attempt('DELETE FROM journal_lines WHERE entry_id = ?', [entryId]);
  assert.ok(deleted, 'the application role deleted a journal line');
  assert.match(String(deleted.code || deleted.message), /IMMUTABLE|P0001/i,
    `the delete was refused, but not by the trigger: ${deleted.code} ${deleted.message}`);

  // The lines are still what they were, and the books still balance.
  const after = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare(`SELECT count(*) AS n, COALESCE(SUM(debit_cents),0) AS d, COALESCE(SUM(credit_cents),0) AS c
                       FROM journal_lines WHERE entry_id = ?`).get(entryId);
  });
  assert.equal(Number(after.n), 2, 'the entry lost or gained a line');
  assert.equal(Number(after.d), Number(after.c), 'the entry no longer balances');
});

test('posting still works, because that update is the one the product needs', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the grant question is a Postgres question'); return; }
  // A draft is written, its lines are inserted, and the entry is closed by flipping the status. If a
  // revoke ever reaches journal_entries, this is the test that fails - which is the point of it.
  const { companyId } = await aCompanyWithAPostedEntry();
  const posted = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare("SELECT count(*) AS n FROM journal_entries WHERE company_id = ? AND status = 'posted'").get(companyId);
  });
  assert.ok(Number(posted.n) >= 1, 'no entry reached posted status, so the posting update is broken');
});
