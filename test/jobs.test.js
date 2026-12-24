// Background delivery: a long operation answers with a request id, the worker does the work, and the
// caller asks what happened. Three rules are held here: a retry cannot make a second job, a failure
// says why, and a job that finished twice does the work once.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-jobs-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_JOBS_WORKER = 'off';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { withConnection, setTenant } = await import('../src/db.js');
const J = await import('../src/jobs.js');
const L = await import('../src/ledger.js');

const ownerEmail = `jobs-${Date.now()}@qayd.example`;
const signup = await fetch(base + '/signup', {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
  body: new URLSearchParams({ name: 'أحمد', company: 'شركة الخلفية', email: ownerEmail, password: 'jobs-pass-1' }).toString(),
});
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const companyId = await companyIdOf(db, ownerEmail);

test('a submit answers with a request id, and the same id twice is one job', async () => {
  const first = await fetch(base + '/periods/close-async', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie }, redirect: 'manual',
    body: new URLSearchParams({ period: '2026-11', request_id: 'fixed-request-1' }).toString(),
  });
  assert.equal(first.status, 202);
  const one = await first.json();
  assert.equal(one.request_id, 'fixed-request-1');
  assert.equal(one.status, 'queued');

  // The same request again - a double click, a refresh, a restart - is the same job, not a second.
  const again = await fetch(base + '/periods/close-async', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie }, redirect: 'manual',
    body: new URLSearchParams({ period: '2026-11', request_id: 'fixed-request-1' }).toString(),
  });
  assert.equal(again.status, 202);
  // Read as the company: jobs carries row level security, so a read with no tenant set sees nothing
  // on Postgres and would report the job missing when it is there.
  const rows = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare('SELECT count(*) AS n FROM jobs WHERE request_id = ?').get('fixed-request-1');
  });
  assert.equal(Number(rows.n), 1, 'the retry created a second job');
});

test('the worker runs it once, and the status says done with the result', async () => {
  const done = await J.runNext(db);
  assert.ok(done, 'the worker found nothing to do');
  assert.equal(done.status, 'done');
  const seen = await withConnection(db, () => J.status(db, companyId, 'fixed-request-1'));
  assert.equal(seen.status, 'done');
  assert.ok(seen.result && seen.result.period === '2026-11', 'the result does not carry the period');
  // Nothing is left to claim: the work happens once.
  const again = await J.runNext(db);
  assert.equal(again, null, 'the same job was run twice');
});

test('a job that fails records the real reason, not the word failed', async () => {
  const made = await withConnection(db, () => J.submit(db, companyId, 'period_close', { period: 'not-a-period' }));
  const ran = await J.runNext(db);
  assert.equal(ran.status, 'failed');
  const seen = await withConnection(db, () => J.status(db, companyId, made.request_id));
  assert.equal(seen.status, 'failed');
  assert.match(String(seen.error), /period must be YYYY-MM/, `the error does not say why: ${seen.error}`);
});

test('one company cannot read another company\'s job', async () => {
  const other = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES ('شركة تانية', 'Other Co', '999888777', 'general', ?) RETURNING id`).get(new Date().toISOString());
  const seen = await withConnection(db, () => J.status(db, Number(other.id), 'fixed-request-1'));
  assert.equal(seen, null, 'another company read the job');
});
