// Three companies were made before a trial was ever recorded. They get one that starts today, and
// the two companies that already had a trial keep exactly the dates they had.
//
// The number is the interesting part: a migration file cannot import plans.js, so the length is
// written in SQL once. The first test is what keeps that one place honest - if TRIAL_DAYS changes
// and the migration still says 14, this fails instead of shipping two different trials.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TRIAL_DAYS, } from '../src/plans.js';
import { addDays, todayCairo } from '../src/subscription.js';

const file = fileURLToPath(new URL('../migrations/040_trial_backfill_today.sql', import.meta.url));
const sql = fs.readFileSync(file, 'utf8');

test('the length in the migration is TRIAL_DAYS, not a number of its own', () => {
  const written = sql.match(/INTERVAL '(\d+) days'/);
  assert.ok(written, 'the migration names the length once, as an interval');
  assert.equal(Number(written[1]), TRIAL_DAYS, 'the migration and plans.js agree on the length');
});

test('it fills a hole and never overwrites: a company with a trial is skipped', () => {
  // Both shapes of "already has a trial": a row, and the two settings the older path reads.
  assert.match(sql, /NOT EXISTS \(SELECT 1 FROM trials WHERE company_id = co\)/);
  assert.match(sql, /key IN \('trial_ends_at', 'trial_starts_at'\)/);
  // And the settings it writes for the ones it fills, so both readers answer the same dates.
  assert.match(sql, /INSERT INTO company_settings/);
  assert.match(sql, /ON CONFLICT \(company_id, key\) DO NOTHING/);
});

// The behaviour needs Postgres: the file is a DO block with to_char and now(), which SQLite does
// not have. It also needs the OWNER connection, because that is how a migration runs: the app role
// is refused by the policy on trials (row level security, forced), which is the point of the
// policy and not something a migration should be written around. QAYD_PG_OWNER_URL is a Postgres
// that already carries the schema and whose role may migrate it.
const PG = process.env.QAYD_PG_OWNER_URL || '';
const noServer = PG ? false : 'set QAYD_PG_OWNER_URL to a Postgres this role may migrate';

test('three companies with no trial get one starting today; two with a trial are untouched', { skip: noServer }, async () => {
  const pg = (await import('pg')).default;
  const client = new pg.Client({ connectionString: PG });
  await client.connect();
  const made = [];
  try {
    const mk = async (name) => Number((await client.query(
      `INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
       VALUES ($1, $1, $2, 'general', $3) RETURNING id`, [name, String(Math.floor(Math.random() * 1e9)), new Date().toISOString()])).rows[0].id);
    // Three the way the production ones look: no trial row and neither setting.
    const bare = [await mk('شركة بلا تجربة 1'), await mk('شركة بلا تجربة 2'), await mk('شركة بلا تجربة 3')];
    // Two that already have one, in each of the two shapes.
    const withRow = await mk('شركة ليها صف');
    const withSettings = await mk('شركة ليها إعدادين');
    made.push(...bare, withRow, withSettings);
    await client.query(`INSERT INTO trials (company_id, starts_at, ends_at, created_at)
                        VALUES ($1, '2026-12-01', '2026-12-15', '2026-12-01T00:00:00Z')`, [withRow]);
    // The tenant guard fires on a settings write, so the session names the company first: the same
    // rule every write in the product follows.
    await client.query(`SELECT set_config('qayd.company_id', $1, false)`, [String(withSettings)]);
    await client.query(`INSERT INTO company_settings (company_id, key, value)
                        VALUES ($1, 'trial_ends_at', '2026-12-20'), ($1, 'trial_starts_at', '2026-12-06')`, [withSettings]);
    await client.query(`SELECT set_config('qayd.company_id', '', false)`);

    await client.query(sql);
    // Twice: a migration that runs again must change nothing, and a trial must not restart.
    await client.query(sql);

    const today = todayCairo();
    const want = addDays(today, TRIAL_DAYS);
    const rows = (await client.query(
      `SELECT company_id, starts_at, ends_at FROM trials WHERE company_id = ANY($1) ORDER BY company_id`, [made])).rows;
    const byId = new Map(rows.map((r) => [Number(r.company_id), r]));
    for (const id of bare) {
      const row = byId.get(id);
      assert.ok(row, `company ${id} got a trial row`);
      assert.equal(row.starts_at, today, 'it starts today in the office calendar, not the day the company was made');
      assert.equal(row.ends_at, want, 'and it runs TRIAL_DAYS');
    }
    assert.equal(byId.get(withRow).starts_at, '2026-12-01', 'the company that had a row keeps its start');
    assert.equal(byId.get(withRow).ends_at, '2026-12-15', 'and its end');
    assert.equal(byId.has(withSettings), false, 'the company that had the two settings was not given a second record');
    const kept = (await client.query(
      `SELECT key, value FROM company_settings WHERE company_id = $1 ORDER BY key`, [withSettings])).rows;
    // Ordered by key: trial_ends_at comes before trial_starts_at, and both are the company's own.
    assert.deepEqual(kept.map((r) => r.value), ['2026-12-20', '2026-12-06'], 'and its dates are still its own');
    // The three that were filled answer the same dates from the settings the older path reads.
    const settings = (await client.query(
      `SELECT company_id, key, value FROM company_settings WHERE company_id = ANY($1) AND key IN ('trial_starts_at','trial_ends_at')`,
      [bare])).rows;
    assert.equal(settings.length, bare.length * 2, 'both settings were written for each filled company');
    for (const row of settings) assert.equal(row.value, row.key === 'trial_starts_at' ? today : want);
  } finally {
    // Leave the database as it was found: these are fixtures, not data.
    await client.query(`SELECT set_config('qayd.company_id', '', false)`).catch(() => {});
    await client.query('DELETE FROM trials WHERE company_id = ANY($1)', [made]).catch(() => {});
    await client.query('DELETE FROM company_settings WHERE company_id = ANY($1)', [made]).catch(() => {});
    await client.query('DELETE FROM companies WHERE id = ANY($1)', [made]).catch(() => {});
    await client.end();
  }
});
