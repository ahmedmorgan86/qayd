// The trial is a row of two dates: the day it began and the day it ends.
//
// The rules held here: the length comes from TRIAL_DAYS and is not written anywhere else; a company
// that already had a trial keeps the dates it had; and a company written before the table still
// answers from its two settings instead of losing its trial.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-trial-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });

const { withConnection, setTenant } = await import('../src/db.js');
const S = await import('../src/subscription.js');
const L = await import('../src/ledger.js');
const { TRIAL_DAYS } = await import('../src/plans.js');

const company = async (name) => {
  const row = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                                VALUES (?, ?, ?, 'general', ?) RETURNING id`)
    .get(name, name, String(Math.floor(Math.random() * 1e9)), new Date().toISOString());
  return Number(row.id);
};

test('a new trial is a row: the day it began and the day it ends, TRIAL_DAYS apart', async () => {
  const id = await company('شركة تجربة');
  const made = await withConnection(db, () => S.startTrial(db, id));
  assert.match(made.startsAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(made.endsAt, /^\d{4}-\d{2}-\d{2}$/);
  // The length is the product's own constant, and the test asks the constant rather than typing 14.
  assert.equal(made.endsAt, S.addDays(made.startsAt, TRIAL_DAYS));
  const row = await withConnection(db, async () => {
    await setTenant(db, id);
    return db.prepare('SELECT * FROM trials WHERE company_id = ?').get(id);
  });
  assert.equal(row.starts_at, made.startsAt);
  assert.equal(row.ends_at, made.endsAt);
});

test('the state reads the row, and says when the trial began', async () => {
  const id = await company('شركة حالة');
  const made = await withConnection(db, () => S.startTrial(db, id));
  const st = await withConnection(db, () => S.state(db, id));
  assert.equal(st.status, 'trial');
  assert.equal(st.endsAt, made.endsAt);
  assert.equal(st.startsAt, made.startsAt);
  assert.equal(st.startStored, true);
});

test('a trial that already existed keeps its dates: nothing is recomputed', async () => {
  const id = await company('شركة قديمة');
  // What the backfill does: copy the dates the company already had, even if they do not match
  // today plus TRIAL_DAYS. A trial that ends on 4 January still ends on 4 January.
  await withConnection(db, async () => {
    await setTenant(db, id);
    await db.prepare('INSERT INTO trials (company_id, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?)')
      .run(id, '2026-12-19', '2027-01-04', new Date().toISOString());
  });
  const st = await withConnection(db, () => S.state(db, id));
  assert.equal(st.startsAt, '2026-12-19');
  assert.equal(st.endsAt, '2027-01-04');
  assert.equal(st.status, 'trial');
});

test('a company that still only has the two settings answers from them, not from a guess', async () => {
  const id = await company('شركة إعدادات');
  await withConnection(db, async () => {
    await L.setSetting(db, id, 'trial_starts_at', '2026-12-20');
    await L.setSetting(db, id, 'trial_ends_at', '2027-01-03');
  });
  const st = await withConnection(db, () => S.state(db, id));
  assert.equal(st.startsAt, '2026-12-20');
  assert.equal(st.endsAt, '2027-01-03');
  assert.equal(st.status, 'trial');
});

test('a trial that ended is expired and read-only, and one with no record stays writable', async () => {
  const old = await company('شركة منتهية');
  await withConnection(db, async () => {
    await setTenant(db, old);
    await db.prepare('INSERT INTO trials (company_id, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?)')
      .run(old, '2026-11-01', '2026-11-15', new Date().toISOString());
  });
  const expired = await withConnection(db, () => S.state(db, old));
  assert.equal(expired.status, 'expired');
  assert.equal(expired.readOnly, true);

  const none = await company('شركة بلا سجل');
  const untracked = await withConnection(db, () => S.state(db, none));
  assert.equal(untracked.status, 'untracked');
  assert.equal(untracked.readOnly, false);
});
