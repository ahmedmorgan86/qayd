// A list of periods is a list of periods.
//
// The owner saw the VAT screen's period picker list "ديسمبر 2026" three times. The query joined the
// closing entries onto the period, and a period that was closed, reopened and closed again has more
// than one: the join multiplied the row. Held here so a period can never appear twice, and so the
// closing entry the screen links to is the newest one.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { tempDb } from './support/tmp.js';

const dbFile = tempDb('period');
delete process.env.DATABASE_URL;
process.env.QAYD_DB = dbFile;
const { openDb, setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');

const db = await openDb(dbFile);
await db.prepare(`INSERT INTO companies (id, name_ar, name_en, rin, activity_code, branch_id, created_at)
                  VALUES (1, 'شركة النيل', 'Nile', '123456789', '4669', '0', ?)`).run(new Date().toISOString());
await setTenant(db, 1);
after(async () => { try { await db.close(); } catch { /* gone */ } try { fs.unlinkSync(dbFile); } catch { /* ignore */ } });

test('a period closed twice is still one row, and the link points at the newest close', async () => {
  await db.prepare(`INSERT INTO periods (company_id, period, status) VALUES (1, '2026-12', 'closed')`).run();
  // Two closing entries for the same period: the first close, then a reopen, then a close again.
  const first = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, posted_at, created_at)
                                  VALUES (1, 1, 2026, '2026-12-31', '2026-12', 'إقفال أول', 'closing', ?, ?)`).run(new Date().toISOString(), new Date().toISOString());
  await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, reversal_of, posted_at, created_at)
                    VALUES (1, 2, 2026, '2027-01-01', '2026-12', 'إعادة فتح', 'reopen', ?, ?, ?)`).run(Number(first.lastInsertRowid), new Date().toISOString(), new Date().toISOString());
  const second = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, posted_at, created_at)
                                   VALUES (1, 3, 2026, '2027-01-02', '2026-12', 'إقفال تاني', 'closing', ?, ?)`).run(new Date().toISOString(), new Date().toISOString());

  const list = await L.listPeriods(db, 1);
  const december = list.filter((p) => p.period === '2026-12');
  assert.equal(december.length, 1, `the period appears ${december.length} times, not once`);
  assert.equal(Number(december[0].closing_entry_id), Number(second.lastInsertRowid), 'the link does not point at the newest close');
  // The reopen of the FIRST close is not a reopen of the newest one, so it is not attached to it.
  assert.equal(december[0].reopen_entry_id, null);
});

test('a period with no closing entry is still one row, with nothing attached', async () => {
  await db.prepare(`INSERT INTO periods (company_id, period, status) VALUES (1, '2026-11', 'open')`).run();
  const list = await L.listPeriods(db, 1);
  const november = list.filter((p) => p.period === '2026-11');
  assert.equal(november.length, 1);
  assert.equal(november[0].closing_entry_id, null);
  assert.equal(november[0].status, 'open');
});
