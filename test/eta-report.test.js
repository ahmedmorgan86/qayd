// The submission trail over HTTP: which documents have not gone to the authority, which are waiting
// and on exactly what, and which failed and why. The reason has to come from the recorded attempt,
// not from a guess: a document with no attempt says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-eta-report-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
const { etaReport } = await import('../src/eta-report.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة المصلحة', email: 'owner@eta-report.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@eta-report.example');
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code, governate, region_city, street, building_number)
  VALUES (?, 'customer', 'شركة العميل', 'Customer Co', '100000001', '4669', 'الإسكندرية', 'العجمي', 'شارع البيطاش', '8') RETURNING id`).get(companyId)).id;

async function invoice(date) {
  const res = await post('/invoices', { partner_id: String(customer), issue_date: date, item_id: '', description: 'خدمة', qty: '1', price: '100', discount: '0', tax_code_id: String(tax.id) });
  const id = Number(String(res.headers.get('location') || '').match(/\/invoices\/(\d+)/)[1]);
  await post(`/documents/${id}/issue`, {});
  return id;
}

const neverSent = await invoice('2026-12-02');
const waiting = await invoice('2026-12-03');
// A submission that answered "waiting for credentials" records the missing pieces.
await db.prepare(`INSERT INTO eta_submissions (company_id, document_id, attempt, state, request_json, response_json, http_status, error, created_at)
  VALUES (?, ?, 1, 'pending_credentials', '{}', ?, NULL, NULL, '2026-12-03T10:00:00.000Z')`)
  .run(companyId, waiting, JSON.stringify({ missing: [{ key: 'eta_client_id', ar: 'معرّف النظام (Client ID) من بوابة المصلحة', en: 'System Client ID from the ETA portal' }] }));
await db.prepare("UPDATE documents SET eta_state = 'pending_credentials' WHERE id = ?").run(waiting);
const failed = await invoice('2026-12-04');
await db.prepare(`INSERT INTO eta_submissions (company_id, document_id, attempt, state, request_json, response_json, http_status, error, created_at)
  VALUES (?, ?, 1, 'error', '{}', NULL, 500, 'token 401', '2026-12-04T10:00:00.000Z')`)
  .run(companyId, failed);
await db.prepare("UPDATE documents SET eta_state = 'error' WHERE id = ?").run(failed);

test('each document is counted in its own state', async () => {
  const report = await etaReport(db, companyId, { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(report.counts.not_submitted, 1);
  assert.equal(report.counts.pending_credentials, 1);
  assert.equal(report.counts.error, 1);
  assert.equal(report.total, 3);
});

test('the reason is what the attempt recorded, and a document with no attempt says so', async () => {
  const report = await etaReport(db, companyId, { from: '2026-12-01', to: '2026-12-31' });
  const byId = new Map(report.rows.map((r) => [r.id, r]));
  assert.equal(byId.get(neverSent).reason, null, 'a document with no attempt was given a reason');
  const w = byId.get(waiting).reason;
  assert.equal(w.kind, 'missing');
  assert.match(w.items[0].en, /Client ID/, 'the missing credential is not named');
  const f = byId.get(failed).reason;
  assert.equal(f.kind, 'error');
  assert.match(f.text, /token 401/);
});

test('the state filter narrows the list and keeps the counts', async () => {
  const report = await etaReport(db, companyId, { from: '2026-12-01', to: '2026-12-31', state: 'pending_credentials' });
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].id, waiting);
  assert.equal(report.counts.error, 1, 'the counts stopped describing the whole period');
});

test('the screen says what is waiting and on what', async () => {
  const res = await get('/reports/eta?from=01/12/2026&to=31/12/2026');
  assert.equal(res.status, 200, 'the submission report is not a page');
  const html = await res.text();
  assert.match(html, /حالة الإرسال للمصلحة/);
  assert.match(html, /Client ID/, 'the missing credential is not on the screen');
  assert.match(html, /token 401/, 'the authority\'s failure is not on the screen');
  assert.match(html, /لا محاولة مسجلة/, 'a document with no attempt is not marked as such');
  assert.ok(html.includes(`href="/invoices/${neverSent}"`), 'a document does not lead to itself');
});

test('the report exports with the same states and reasons', async () => {
  const res = await get('/reports/eta/export?kind=eta&format=csv&from=2026-12-01&to=2026-12-31');
  assert.equal(res.status, 200, 'the submission export is not served');
  const text = await res.text();
  assert.match(text, /Client ID/);
  assert.match(text, /token 401/);
});

test('another company sees none of these documents', async () => {
  const other = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة تانية', email: 'owner@eta2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(other.status, 302);
  const otherCookie = cookieOf(other);
  const html = await (await fetch(base + '/reports/eta?from=01/12/2026&to=31/12/2026', { headers: { cookie: otherCookie } })).text();
  assert.ok(!html.includes('شركة العميل'), 'another company was shown these documents');
});

test('a purchase invoice is not a document the authority receives', async () => {
  const L = await import('../src/ledger.js');
  await setTenant(db, companyId);
  const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin)
    VALUES (?, 'supplier', 'المورد', 'Supplier Co', '200000002') RETURNING id`).get(companyId)).id;
  const docId = await L.createDocument(db, companyId, {
    doc_type: 'purchase_invoice', partner_id: supplier, issue_datetime: '2026-12-05T10:00:00Z',
    lines: [{ description: 'بضاعة', quantity_milli: 1000, unit_price_cents: 5000, tax_code_id: tax.id }],
  }, 'test');
  await L.issueDocument(db, companyId, docId, 'test');
  const report = await etaReport(db, companyId, { from: '2026-12-01', to: '2026-12-31' });
  const types = [...new Set(report.rows.map((r) => String(r.doc_type)))];
  assert.deepEqual(types.filter((t) => /purchase/.test(t)), [], `the authority report lists ${types.join(', ')}`);
  assert.equal(report.total, 3, 'the purchase invoice was counted as a document to submit');
});

test('the purchase invoice screen does not offer to submit it to the authority', async () => {
  const L = await import('../src/ledger.js');
  await setTenant(db, companyId);
  const supplier = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin)
    VALUES (?, 'supplier', 'مورد تاني', 'Another supplier', '300000003') RETURNING id`).get(companyId)).id;
  const docId = await L.createDocument(db, companyId, {
    doc_type: 'purchase_invoice', partner_id: supplier, issue_datetime: '2026-12-06T10:00:00Z',
    lines: [{ description: 'بضاعة', quantity_milli: 1000, unit_price_cents: 7000, tax_code_id: tax.id }],
  }, 'test');
  await L.issueDocument(db, companyId, docId, 'test');
  for (const path of [`/purchases/${docId}`, `/invoices/${docId}`]) {
    const res = await get(path);
    if (res.status !== 200) continue;
    const body = await res.text();
    assert.ok(!body.includes(`/documents/${docId}/submit`), `${path} offers a submit button for a supplier document`);
  }
});

test('a sales invoice with a complete customer carries no missing-fields warning', async () => {
  const res = await get(`/invoices/${neverSent}`);
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.ok(!body.includes('اسم العميل'), 'the warning names the customer name that is saved');
  assert.ok(!body.includes('الرقم الضريبي للعميل'), 'the warning names the customer tax number that is saved');
});
