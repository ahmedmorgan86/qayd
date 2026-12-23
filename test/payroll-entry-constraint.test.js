// A payroll entry must name the run that caused it. The unique index from 029 stops a second entry
// for the same run, but an entry that leaves the run id empty is outside that index - so the pair is
// an index and a check, not an index alone. This holds the check: it exists on the database the
// product runs on, it is NOT VALID (books written before 029 carry no run id), and a new payroll
// entry without a run is refused by the database itself, not by the code that happens to call it.
import test from 'node:test';
import assert from 'node:assert/strict';

const db = await (async () => {
  const { openDb } = await import('../src/db.js');
  return await openDb(process.env.DATABASE_URL);
})();
const { withConnection, setTenant } = await import('../src/db.js');
const { seedIfEmpty } = await import('../src/seed.js');
const L = await import('../src/ledger.js');

test('the payroll entry check is on the database, unvalidated, and it bites', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the check is a Postgres constraint; SQLite has no such fence'); return; }
  const shape = await withConnection(db, async () => db.prepare(`SELECT conname, convalidated, pg_get_constraintdef(oid) AS def
      FROM pg_constraint WHERE conname = 'payroll_entry_has_run'`).get());
  assert.ok(shape, 'the constraint is not on the database');
  assert.equal(shape.convalidated, false, 'the constraint is validated: existing books were judged by it');
  assert.match(String(shape.def), /source <> 'payroll'::text/, 'the check does not name the payroll source');
  assert.match(String(shape.def), /source_id IS NOT NULL/, 'the check does not require the run id');
  assert.match(String(shape.def), /NOT VALID/, 'the check is not marked unvalidated');

  const company = await withConnection(db, async () => {
    await seedIfEmpty(db);
    const row = await db.prepare("SELECT id FROM companies WHERE rin = '100200300'").get();
    await setTenant(db, Number(row.id));
    return Number(row.id);
  });
  // A payroll entry with no run id is what the constraint exists to refuse.
  await assert.rejects(
    () => withConnection(db, async () => {
      await setTenant(db, company);
      return L.postEntry(db, company, {
        date: '2026-12-10', memo: 'رواتب بلا تشغيل', source: 'payroll',
        lines: [
          { account_code: '530601', debit_cents: 1000, credit_cents: 0 },
          { account_code: '110101', debit_cents: 0, credit_cents: 1000 },
        ],
      }, 'owner');
    }),
    (err) => /payroll_entry_has_run/.test(String(err && err.message)),
    'a payroll entry without a run id was accepted',
  );
});
