// The three background handlers that carry the work people actually wait on: a report export, a
// report too big to hold a request open, and a submission to the authority. Each one is held to the
// same bar as the period close: it runs once, its result is what the inline route would have
// produced, and a failure says why in words a person can act on.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-jobs-h-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_JOBS_WORKER = 'off';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { withConnection } = await import('../src/db.js');
const J = await import('../src/jobs.js');

const ownerEmail = `jobsh-${Date.now()}@qayd.example`;
const signup = await fetch(base + '/signup', {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
  body: new URLSearchParams({ name: 'أحمد', company: 'شركة التقارير', email: ownerEmail, password: 'jobs-pass-2' }).toString(),
});
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const companyId = await companyIdOf(db, ownerEmail);

const post = (url, fields) => fetch(base + url, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie }, redirect: 'manual',
  body: new URLSearchParams(fields).toString(),
});

test('an export runs in the background and the file comes back from its own route', async () => {
  const asked = await post('/reports/trial-balance/export-async', { format: 'xlsx', request_id: 'export-1' });
  assert.equal(asked.status, 202);
  assert.equal((await asked.json()).kind, 'export_report');

  const ran = await J.runNext(db);
  assert.equal(ran.status, 'done', `the export job did not finish: ${ran && ran.error}`);

  const seen = await withConnection(db, () => J.status(db, companyId, 'export-1'));
  assert.equal(seen.status, 'done');
  assert.ok(seen.result && seen.result.file, 'the result does not describe a file');
  assert.equal(seen.result.format, 'xlsx');
  // The bytes stay in the row and out of the status answer: a poller asks whether it is ready, not
  // for the file.
  assert.equal(seen.result.data, undefined, 'the status answer carried the file bytes');
  assert.equal(seen.result.file.download, '/jobs/export-1/file');
  assert.ok(seen.result.file.byte_size > 0);

  const file = await fetch(`${base}/jobs/export-1/file`, { headers: { cookie } });
  assert.equal(file.status, 200);
  assert.match(String(file.headers.get('content-type')), /spreadsheetml/);
  assert.match(String(file.headers.get('content-disposition')), /qayd-trial-balance-\d{4}-\d{2}-\d{2}\.xlsx/);
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(bytes.length, seen.result.file.byte_size);
  // A real workbook is a zip: PK, then the sheet part inside it.
  assert.equal(bytes.subarray(0, 2).toString('latin1'), 'PK');
  assert.ok(bytes.includes(Buffer.from('xl/worksheets/sheet1.xml')), 'the download is not a workbook');
});

test('a big report comes back as rows, and the screen is a page that can watch it', async () => {
  const asked = await post('/reports/trial-balance/build-async', { request_id: 'big-1' });
  assert.equal(asked.status, 202);
  assert.equal((await asked.json()).kind, 'report_big');
  const ran = await J.runNext(db);
  assert.equal(ran.status, 'done', `the report job did not finish: ${ran && ran.error}`);
  const seen = await withConnection(db, () => J.status(db, companyId, 'big-1'));
  assert.ok(seen.result && Array.isArray(seen.result.sheets), 'the result does not carry sheets');
  assert.equal(typeof seen.result.row_count, 'number');

  const page = await fetch(`${base}/jobs?request=big-1`, { headers: { cookie } });
  assert.equal(page.status, 200);
  const body = await page.text();
  assert.match(body, /data-request="big-1"/, 'the screen does not know which request to watch');
  assert.match(body, /id="job-late"/, 'the screen has no timeout to fall back on');
  assert.match(body, /id="job-status"/, 'the screen has nowhere to put the status');
});

test('a submission to the authority runs in the background and its failure names the reason', async () => {
  const asked = await post('/documents/999999/submit-async', { request_id: 'eta-1' });
  assert.equal(asked.status, 202);
  assert.equal((await asked.json()).kind, 'eta_submit');
  const ran = await J.runNext(db);
  assert.equal(ran.status, 'failed', 'a missing document was reported as a success');
  const seen = await withConnection(db, () => J.status(db, companyId, 'eta-1'));
  // The sentence comes from the domain, not from the queue: this is what the person is shown.
  assert.match(String(seen.error), /Document not found|المستند غير موجود/, `the error does not say why: ${seen.error}`);
});

test('a kind that is not on the list cannot be submitted', async () => {
  await assert.rejects(() => withConnection(db, () => J.submit(db, companyId, 'delete_everything', {})),
    /Unknown job kind/);
});

test('the file route refuses a request that produced no file', async () => {
  const missing = await fetch(`${base}/jobs/big-1/file`, { headers: { cookie } });
  assert.equal(missing.status, 404);
});
