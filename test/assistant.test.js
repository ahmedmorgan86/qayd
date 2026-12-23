// The assistant: it answers from the guide, from the company's own numbers, and says which;
// and it says it does not know rather than inventing an answer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-assistant-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_SEED = '1';
process.env.QAYD_BACKUP_SCHEDULE = 'off';
delete process.env.DATABASE_URL;

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const A = await import('../src/assistant.js');
const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');

const COMPANY = 1;
before(async () => { await setTenant(db, COMPANY); });

after(async () => {
  try { await db.close?.(); } catch { /* gone */ }
  mod.server.closeAllConnections?.();
  await new Promise((r) => mod.server.close(r));
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

test('a guide question gets the answer and the screen it belongs to', async () => {
  const out = await A.ask(db, COMPANY, { question: 'ازاي اطلع فاتورة بيع؟', lang: 'ar', role: 'accountant' });
  assert.equal(out.source, 'guide');
  assert.match(out.answer, /فواتير البيع/);
  assert.equal(out.href, '/invoices/new');
});

test('an export question reaches the export answer, in either language', async () => {
  const ar = await A.ask(db, COMPANY, { question: 'عايز اصدر التقرير اكسل', lang: 'ar', role: 'viewer' });
  assert.equal(ar.source, 'guide');
  assert.match(ar.answer, /Excel/);
  const en = await A.ask(db, COMPANY, { question: 'how do I export to excel?', lang: 'en', role: 'viewer' });
  assert.equal(en.source, 'guide');
  assert.match(en.answer, /Excel/);
});

test('a customer balance is read from the books, not guessed', async () => {
  const info = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code)
                                 VALUES (?, 'customer', 'شركة النيل للتجارة', 'Nile Trading', '123456789', '4669')`).run(COMPANY);
  const partnerId = Number(info.lastInsertRowid);
  const tax = await db.prepare("SELECT id FROM tax_codes WHERE company_id = ? AND code = 'VAT14'").get(COMPANY);
  const draftId = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice', partner_id: partnerId, issue_datetime: new Date().toISOString(),
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner');
  await L.issueDocument(db, COMPANY, draftId, 'owner');
  const out = await A.ask(db, COMPANY, { question: 'رصيد عميل شركة النيل للتجارة كام؟', lang: 'ar', role: 'accountant' });
  assert.equal(out.source, 'data');
  assert.match(out.answer, /شركة النيل للتجارة/);
  assert.match(out.answer, /1,140\.00/, 'the total including 14% VAT is the number on the page');
});

test('the VAT answer states whether it matches the ledger', async () => {
  const out = await A.ask(db, COMPANY, { question: 'الاقرار الضريبي الشهر ده', lang: 'ar', role: 'accountant' });
  assert.equal(out.source, 'data');
  assert.match(out.answer, /ضريبة المخرجات/);
  assert.match(out.answer, /مطابق|غير مطابق/);
});

test('a role that may not read the books does not get the numbers', async () => {
  const out = await A.ask(db, COMPANY, { question: 'رصيد عميل شركة النيل للتجارة', lang: 'ar', role: 'viewer' });
  assert.notEqual(out.source, 'data', 'a viewer is not answered from the ledger');
});

test('an unknown question says so and lists what it can answer', async () => {
  const out = await A.ask(db, COMPANY, { question: 'اعمل لي تسوية بنكية للشهر', lang: 'ar', role: 'accountant' });
  assert.equal(out.source, 'fallback', 'nothing pretends to answer a job the product does not do');
  assert.match(out.answer, /مش عارف/);
});

test('the screen answers over HTTP and keeps the question', async () => {
  const res = await fetch(`${base}/assistant?q=${encodeURIComponent('فين النسخ الاحتياطي؟')}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /النسخ الاحتياطي والاستعادة/);
  assert.match(html, /\/settings\/backup/, 'the answer links to the screen');
  assert.match(html, /value="فين النسخ الاحتياطي؟"/, 'the question stays in the box');
  assert.match(html, /dir="rtl"/);
});

test('the assistant is the circle on the page, not a row in the menu', async () => {
  // It left the sidebar on 23 Dec at the owner's asking: it is one question away on every screen,
  // and a menu row made it look like a destination instead of something you press mid-job.
  const res = await fetch(`${base}/invoices`);
  const html = await res.text();
  assert.match(html, /data-q-fab/, 'the circle is on the page');
  assert.doesNotMatch(html, /<a[^>]+href="\/assistant"/, 'and the menu no longer offers the screen');
});
