// A CHECK constraint that is NOT VALID in production allows the rows already in the table and refuses
// those same rows when they are inserted again - which is exactly what a restore does. The payroll
// entries of 30 Nov sit behind one of those, so restoring the production backup stopped at
// journal_entries with 23514 and changed nothing.
//
// The script drops every check on the loaded tables and puts it back afterwards: validated when the
// file's rows satisfy it, NOT VALID and named in the report when they do not. Three cases have to
// hold, and the third is the one nobody writes: a constraint that is already valid must stay valid,
// or a restore quietly weakens a healthy database.
//
// pg_get_constraintdef carries the NOT VALID flag inside the definition, so re-adding it verbatim
// would put the constraint back unvalidated without ever trying - the report would be clean and the
// constraint weak. That is what these three cases catch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const url = process.env.DATABASE_URL || '';
const isPg = /^postgres(ql)?:\/\//.test(url);
// A restore is the owner's job: it has to alter tables under FORCE row level security.
const ownerUrl = url.replace('qayd_app@', 'postgres@');

test('the three kinds of check survive a restore with their state, and the broken one is named', { timeout: 120000 }, async (t) => {
  if (!isPg) { t.skip('restore.mjs is the Postgres path'); return; }
  const { openDb, setSignupWindow } = await import('../src/db.js');
  const B = await import('../src/backup.js');
  const db = await openDb();
  // The constraints are the owner's to add, change and read back; the app role may not alter a table.
  const pg = (await import('pg')).default;
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-restore-checks-'));
  const key = 'restore-checks-key';

  // A dump of nothing is refused on purpose, so the installation has a company before the copy.
  await setSignupWindow(db, true);
  try {
    await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                      VALUES ('شركة القيود', 'Checks Co', '', '6201', ?) RETURNING id`).get(new Date().toISOString());
  } finally { await setSignupWindow(db, false); }

  const cleanup = async () => {
    for (const name of ['t_broken', 't_ok', 't_plain']) {
      await owner.query(`ALTER TABLE companies DROP CONSTRAINT IF EXISTS ${name}`).catch(() => {});
    }
  };
  await cleanup();
  // broken: not valid, and the rows break it. ok: not valid, and the rows satisfy it. plain: valid.
  await owner.query('ALTER TABLE companies ADD CONSTRAINT t_broken CHECK (id < 0) NOT VALID');
  await owner.query('ALTER TABLE companies ADD CONSTRAINT t_ok CHECK (id > 0) NOT VALID');
  await owner.query('ALTER TABLE companies ADD CONSTRAINT t_plain CHECK (id > 0)');
  const made = await B.createBackup(db, { kind: 'manual', config: { dir, key, hour: 2, keep: 5, rescueKeep: 1 } });

  const run = spawnSync(process.execPath, ['scripts/restore.mjs', '--file', made.path], {
    env: { ...process.env, DATABASE_URL: ownerUrl, QAYD_BACKUP_KEY: key },
    encoding: 'utf8',
    timeout: 90000,
  });
  const output = `${run.stdout || ''}\n${run.stderr || ''}`;
  assert.equal(run.status, 0, `the restore failed: ${output.slice(0, 600)}`);
  assert.match(output, /restored \d+ rows/, 'the restore did not report what it loaded');

  // Case (a): the constraint the rows break comes back, not validated, and named in the report.
  assert.match(output, /checks put back as NOT VALID[^\n]*t_broken/,
    `the report did not name the constraint the rows break: ${output.slice(0, 600)}`);

  const { rows: stateRows } = await owner.query(`SELECT conname, convalidated FROM pg_constraint
                                                   WHERE conrelid = 'companies'::regclass
                                                     AND conname IN ('t_broken','t_ok','t_plain')`);
  const states = Object.fromEntries(stateRows.map((r) => [r.conname, r.convalidated === true]));

  assert.equal(states.t_broken, false, 'the constraint the rows break came back validated, which cannot be true');
  // Case (b): not valid before, satisfied by the rows - it is validated, not left weak.
  assert.equal(states.t_ok, true, 'a constraint the rows satisfy came back NOT VALID: the restore weakened a check it could have validated');
  // Case (c): already valid, and it stays valid.
  assert.equal(states.t_plain, true, 'a valid constraint came back NOT VALID: the restore weakened a healthy database');

  await cleanup();
  await owner.end();
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
