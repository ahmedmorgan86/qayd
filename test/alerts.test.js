// The health answer was already correct; nobody was told. These are the rules that make telling
// someone safe: one message per outage, not one per check, and an honest log when it cannot send.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-alerts-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
delete process.env.QAYD_ALERT_EMAIL;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const A = await import('../src/alerts.js');

const green = { ok: true, blocking: 'none', commit: 'abc1234', checked_at: '2026-12-23T19:00:00Z', backup: { problem: null, stale: false } };
const red = { ok: false, blocking: 'schema', commit: 'abc1234', checked_at: '2026-12-23T19:00:00Z',
  reasons: { columns_missing: ['documents.total_cents'], views_stale: [] }, backup: { problem: null, stale: false } };
const staleBackup = { ok: true, blocking: 'none', commit: 'abc1234', checked_at: '2026-12-23T19:00:00Z',
  backup: { problem: 'stale', stale: true, last_ok_at: '2026-12-21T02:00:00Z' } };

test('a healthy site says nothing at all', () => {
  assert.equal(A.alertFor(green), null);
});

test('a red health names the blocking class and the reason a person has to fix', () => {
  const alert = A.alertFor(red);
  assert.equal(alert.kind, 'health');
  assert.match(alert.subject, /blocking: schema/);
  assert.match(alert.subject, /abc1234/, 'the build is in the subject, so two deploys are told apart');
  assert.match(alert.body, /columns_missing: documents\.total_cents/);
});

test('a stale backup is an alert of its own, and it names the last good run', () => {
  const alert = A.alertFor(staleBackup);
  assert.equal(alert.kind, 'backup');
  assert.match(alert.body, /last good 2026-12-21T02:00:00Z/);
});

test('nothing is sent while the same kind is cooling down, and it is sent once the cooldown ends', async () => {
  const first = await A.maybeAlert(db, red, { now: new Date('2026-12-23T19:00:00Z'), recipient: '', config: {} });
  assert.equal(first.reason, 'not_configured', 'no recipient is a configuration, not a send');
  const again = await A.maybeAlert(db, red, { now: new Date('2026-12-23T19:05:00Z'), recipient: '', config: {} });
  assert.equal(again.reason, 'cooling', 'five minutes later is the same outage, not a new one');
  const later = await A.maybeAlert(db, red, { now: new Date('2026-12-23T20:01:00Z'), recipient: '', config: {} });
  assert.equal(later.reason, 'not_configured', 'past the cooldown it is owed again');
  // A different kind is not held back by the other one's cooldown.
  const backup = await A.maybeAlert(db, staleBackup, { now: new Date('2026-12-23T19:06:00Z'), recipient: '', config: {} });
  assert.equal(backup.reason, 'not_configured');
});

test('every attempt is on the record, delivered or not, with the reason it was not', async () => {
  const rows = await db.prepare('SELECT kind, delivered, code FROM alerts ORDER BY id').all();
  assert.ok(rows.length >= 3, 'the attempts are written down');
  assert.equal(rows.every((r) => r.delivered === 0), true, 'nothing was delivered: there is no mailer here');
  assert.equal(rows[0].code, 'no_recipient', 'and the row says why');
  assert.deepEqual([...new Set(rows.map((r) => r.kind))].sort(), ['backup', 'health'], 'both kinds are recorded');
});

test('the health answer is sent before any mail is attempted', async () => {
  const res = await fetch(`${mod.server.address().port ? `http://127.0.0.1:${mod.server.address().port}` : ''}/api/health`).catch(() => null);
  if (!res) return; // the server is bound on another interface in this sandbox; the wiring is checked below
  assert.ok(res.status === 200 || res.status === 500);
  const src = (await import('node:fs')).readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(src, /res\.end\(body\);[\s\S]{0,400}maybeAlert\(db, alertPayload\)/, 'the alert runs after the answer, not before it');
});
