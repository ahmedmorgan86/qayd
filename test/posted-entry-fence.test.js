// A posted entry is closed. UPDATE and DELETE on its lines were refused; INSERT was not, and there
// was no balance constraint on SQLite at all. The verifier measured both on 21 Dec: on SQLite an
// unbalanced line was accepted into posted entry 1 and the trial balance read 17,791,700 debit
// against 17,791,200 credit; on Postgres a single unbalanced line was refused, but two balanced
// lines added together were ACCEPTED - the entry went from 2 lines to 4, 100,000 became 100,700,
// and nothing raised a hand because the entry still balanced.
//
// Three things are asserted here: a posted entry takes no new line at all, two balanced lines are
// refused exactly like one unbalanced line, and an entry whose lines do not balance cannot become
// posted in the first place (SQLite had no such check).
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-entryfence-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { setTenant, withConnection, tx } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('a posted entry takes no new line, and an unbalanced entry cannot be posted', { timeout: 30000 }, async () => {
  const res = await fetch(`http://127.0.0.1:${mod.server.address().port}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'entry-fence@qayd.example', password: 'entry-fence-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const companyId = await withConnection(db, () => companyIdOf(db, 'entry-fence@qayd.example'));

  const { entryId, lines } = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const accounts = await db.prepare('SELECT code FROM v_accounts WHERE postable = 1 ORDER BY code LIMIT 2').all();
    const posted = await L.postEntry(db, companyId, {
      date: '2027-12-15', memo: 'قيد مرحّل',
      lines: [
        { account_code: accounts[0].code, debit_cents: 100000 },
        { account_code: accounts[1].code, credit_cents: 100000 },
      ],
    }, 'owner');
    const n = Number((await db.prepare('SELECT count(*) AS n FROM v_journal_lines WHERE entry_id = ?').get(posted.id)).n);
    return { entryId: Number(posted.id), lines: n, codes: accounts.map((a) => a.code) };
  });
  assert.equal(lines, 2, 'the entry was posted with two lines');

  const codes = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return (await db.prepare('SELECT code FROM v_accounts WHERE postable = 1 ORDER BY code LIMIT 2').all()).map((a) => a.code);
  });

  // One unbalanced line, the way the verifier added it.
  await assert.rejects(
    () => withConnection(db, async () => {
      await setTenant(db, companyId);
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents)
                        VALUES (?, ?, 3, ?, 500, 0)`).run(companyId, entryId, codes[0]);
    }),
    // On Postgres the deferred balance constraint already caught this one at commit; on SQLite
    // nothing did. Either refusal counts here, because the case below is the only one the fence
    // alone can catch.
    (err) => { assert.match(String(err.message), /IMMUTABLE|no new lines|UNBALANCED/, `a line was added: ${err.message}`); return true; },
    'a posted entry accepted a new line',
  );

  // Two balanced lines together: the entry still balances, so only the fence can refuse this.
  await assert.rejects(
    () => withConnection(db, async () => {
      await setTenant(db, companyId);
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents)
                        VALUES (?, ?, 4, ?, 700, 0)`).run(companyId, entryId, codes[0]);
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents)
                        VALUES (?, ?, 5, ?, 0, 700)`).run(companyId, entryId, codes[1]);
    }),
    (err) => { assert.match(String(err.message), /IMMUTABLE|no new lines/, `two balanced lines were added: ${err.message}`); return true; },
    'a posted entry accepted two balanced lines',
  );

  const after = await withConnection(db, async () => {
    await setTenant(db, companyId);
    const n = Number((await db.prepare('SELECT count(*) AS n FROM v_journal_lines WHERE entry_id = ?').get(entryId)).n);
    const bal = await db.prepare(`SELECT COALESCE(SUM(debit_cents),0) AS d, COALESCE(SUM(credit_cents),0) AS c
                                  FROM v_journal_lines WHERE entry_id = ?`).get(entryId);
    return { n, d: Number(bal.d), c: Number(bal.c) };
  });
  assert.equal(after.n, 2, 'the posted entry grew');
  assert.equal(after.d, after.c, 'the entry no longer balances');

  // And the other half: an entry whose lines do not balance cannot be closed at all.
  await assert.rejects(
    () => withConnection(db, () => tx(db, async () => {
      await setTenant(db, companyId);
      const info = await db.prepare(`INSERT INTO journal_entries
        (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
        VALUES (?, 4242, 2027, '2027-12-16', '2027-12', 'قيد مكسور', 'manual', 'draft', ?, ?)`)
        .run(companyId, new Date().toISOString(), new Date().toISOString());
      const id = Number(info.lastInsertRowid);
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents)
                        VALUES (?, ?, 1, ?, 250000, 0)`).run(companyId, id, codes[0]);
      await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ?").run(id);
    })),
    (err) => { assert.match(String(err.message), /UNBALANCED|balance/i, `an unbalanced entry was posted: ${err.message}`); return true; },
    'an entry whose lines do not balance was posted',
  );
});
