// The one failure an accounting product cannot have is an entry that lands with debits and no
// credits. It happened: two units of work sharing one connection produced "UNBALANCED: entry 12 has
// debits 250000 and credits 0". The invariant is now checked inside the writing transaction, before
// it commits, so no path can leave such an entry behind — including paths nobody has thought of.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-entry-invariant-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant, tx } = await import('../src/db.js');
const L = await import('../src/ledger.js');
import { companyIdOf } from './support/tenant.js';

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const base = `http://127.0.0.1:${mod.server.address().port}`;
await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة القيد', email: 'owner@invariant.example', password: 'a-long-password', plan: 'growth' }));
const companyId = Number(await companyIdOf(db, 'owner@invariant.example'));
await setTenant(db, companyId);
const entryCount = async () => Number((await db.prepare('SELECT COUNT(*) AS n FROM v_journal_entries').get()).n);

test('a good entry passes the invariant and is written', async () => {
  const entry = await L.postEntry(db, companyId, {
    date: '2026-12-10', memo: 'قيد سليم',
    lines: [{ account_code: '530601', debit_cents: 10000 }, { account_code: '110201', credit_cents: 10000 }],
  }, 'test');
  assert.ok(entry.id > 0);
  assert.equal(await entryCount(), 1);
});

test('a deliberately broken entry is refused, and nothing of it is left behind', async () => {
  // The broken write, made on purpose: an entry header with one debit line and no credit, exactly
  // the shape the concurrent write produced. The invariant must refuse it, and the rollback must
  // leave the table as it was.
  const before = await entryCount();
  await assert.rejects(async () => tx(db, async () => {
    const info = await db.prepare(`INSERT INTO journal_entries
      (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at, created_by)
      VALUES (?, 999, 2026, '2026-12-11', '2026-12', 'قيد مكسور', 'manual', 'draft', ?, ?, 'test')`)
      .run(companyId, new Date().toISOString(), new Date().toISOString());
    const id = Number(info.lastInsertRowid);
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents)
      VALUES (?, ?, 1, '530601', 250000, 0)`).run(companyId, id);
    // The same check the posting path runs before it commits.
    await L.assertEntryBalanced(db, companyId, id, 2, 250000);
  }), (err) => err.code === 'entry_unbalanced' && /debits 2500\.00 and credits 0\.00/.test(err.en));
  assert.equal(await entryCount(), before, 'a broken entry was left in the books');
  const orphans = await db.prepare('SELECT COUNT(*) AS n FROM v_journal_lines WHERE entry_id = 999').get();
  assert.equal(Number(orphans.n), 0, 'its lines were left behind');
});

test('the invariant names what is wrong, in both languages', async () => {
  // A caller that gets a refusal has to be able to act on it: the numbers are in the message.
  await assert.rejects(async () => tx(db, async () => {
    const info = await db.prepare(`INSERT INTO journal_entries
      (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at, created_by)
      VALUES (?, 1000, 2026, '2026-12-12', '2026-12', 'قيد ناقص', 'manual', 'draft', ?, ?, 'test')`)
      .run(companyId, new Date().toISOString(), new Date().toISOString());
    const id = Number(info.lastInsertRowid);
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents)
      VALUES (?, ?, 1, '530601', 5000, 0), (?, ?, 2, '110201', 0, 4000)`).run(companyId, id, companyId, id);
    await L.assertEntryBalanced(db, companyId, id, 2, 5000);
  }), (err) => err.code === 'entry_unbalanced' && /50\.00/.test(err.ar) && /40\.00/.test(err.ar) && /50\.00/.test(err.en) && /40\.00/.test(err.en));
});

test('an entry whose lines went somewhere else is refused, which is the shape of the real failure', async () => {
  // Two units of work on one connection interleaved so that an entry ended up with no lines of its
  // own. The count is what catches it: the entry has fewer lines than the caller wrote.
  const before = await entryCount();
  await assert.rejects(async () => tx(db, async () => {
    const info = await db.prepare(`INSERT INTO journal_entries
      (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at, created_by)
      VALUES (?, 1001, 2026, '2026-12-13', '2026-12', 'قيد بلا سطور', 'manual', 'draft', ?, ?, 'test')`)
      .run(companyId, new Date().toISOString(), new Date().toISOString());
    const id = Number(info.lastInsertRowid);
    await L.assertEntryBalanced(db, companyId, id, 2, 250000);
  }), (err) => err.code === 'entry_unbalanced' && /0 lines \(expected 2\)/.test(err.en));
  assert.equal(await entryCount(), before);
});
