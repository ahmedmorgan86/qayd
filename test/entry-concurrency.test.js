// Two units of work at once. The failure this guards against was measured, not imagined: on one
// shared connection two concurrent runs produced "UNBALANCED: entry 12 has debits 250000 and
// credits 0". Two shapes are tested here, because they fail for different reasons:
//   * two units inside one process on the shared connection a script or a test uses (the shape that
//     broke), which must now run one at a time;
//   * two separate OS processes against the same database, which is the shape the server has — a
//     connection per request, never shared — and which must never corrupt an entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-entry-race-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
import { companyIdOf } from './support/tenant.js';

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const base = `http://127.0.0.1:${mod.server.address().port}`;
await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة التزامن', email: 'owner@race.example', password: 'a-long-password', plan: 'growth' }));
const companyId = Number(await companyIdOf(db, 'owner@race.example'));
await setTenant(db, companyId);

const postOne = (i) => L.postEntry(db, companyId, {
  date: '2026-12-10', memo: `قيد ${i}`,
  lines: [{ account_code: '530601', debit_cents: 10000 + i }, { account_code: '110201', credit_cents: 10000 + i }],
}, 'test');

test('two units of work inside one process on a shared connection run one at a time', { skip: db.driver !== 'postgres' && 'the shared-connection mode only exists on Postgres' }, async () => {
  const results = await Promise.allSettled([postOne(1), postOne(2), postOne(3), postOne(4)]);
  const failed = results.filter((r) => r.status === 'rejected');
  assert.deepEqual(failed.map((f) => String(f.reason && f.reason.code || f.reason)), [],
    'a unit of work failed while another was running');
  const rows = await db.prepare(`SELECT e.id, COUNT(l.id) AS lines,
      COALESCE(SUM(l.debit_cents), 0) AS dr, COALESCE(SUM(l.credit_cents), 0) AS cr
    FROM v_journal_entries e LEFT JOIN v_journal_lines l ON l.entry_id = e.id
    GROUP BY e.id`).all();
  assert.equal(rows.length, 4, `the four entries are not all there: ${rows.length}`);
  for (const r of rows) {
    assert.equal(Number(r.lines), 2, `entry ${r.id} has ${r.lines} lines`);
    assert.equal(Number(r.dr), Number(r.cr), `entry ${r.id} is unbalanced: ${r.dr} against ${r.cr}`);
  }
});

test('two OS processes against the same database cannot corrupt an entry', { skip: db.driver !== 'postgres' && 'needs a Postgres database two processes can share' }, async () => {
  // The server shape: each process has its own pool, so nothing is shared but the database itself.
  const script = path.join(os.tmpdir(), `qayd-race-child-${process.pid}.mjs`);
  const serverPath = fileURLToPath(new URL('../src/server.js', import.meta.url));
  await (await import('node:fs/promises')).writeFile(script, `
    const mod = await import(${JSON.stringify(serverPath)});
    const { setTenant } = await import(${JSON.stringify(fileURLToPath(new URL('../src/db.js', import.meta.url)))});
    const L = await import(${JSON.stringify(fileURLToPath(new URL('../src/ledger.js', import.meta.url)))});
    const companyId = Number(process.argv[2]);
    const tag = Number(process.argv[3]);
    await setTenant(mod.db, companyId);
    for (let i = 0; i < 8; i += 1) {
      await L.postEntry(mod.db, companyId, { date: '2026-12-15', memo: 'c' + tag + '-' + i,
        lines: [{ account_code: '530601', debit_cents: 1000 + i }, { account_code: '110201', credit_cents: 1000 + i }] }, 'child' + tag);
    }
    await mod.db.close();
    process.exit(0);
  `);
  const run = (tag) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, String(companyId), String(tag)], {
      env: { ...process.env, PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d) => { err += String(d); });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`child ${tag} exited ${code}: ${err.slice(-400)}`))));
  });
  await Promise.all([run(1), run(2)]);
  const rows = await db.prepare(`SELECT e.id, COUNT(l.id) AS lines,
      COALESCE(SUM(l.debit_cents), 0) AS dr, COALESCE(SUM(l.credit_cents), 0) AS cr
    FROM v_journal_entries e LEFT JOIN v_journal_lines l ON l.entry_id = e.id
    GROUP BY e.id`).all();
  assert.ok(rows.length >= 16, `the two processes wrote ${rows.length} entries, not 16`);
  for (const r of rows) {
    assert.equal(Number(r.dr), Number(r.cr), `entry ${r.id} is unbalanced: ${r.dr} against ${r.cr}`);
    assert.ok(Number(r.lines) >= 2, `entry ${r.id} has ${r.lines} lines`);
  }
});
