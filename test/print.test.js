// The printed invoice is a page of its own: A4, Arabic shaped, every number plain text.
// A PDF is made from this page by the browser, so anything wrong here is wrong on paper.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

const dbFile = path.join(os.tmpdir(), `qayd-print-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
// The server keeps the process alive, so a file that starts it has to stop it: without this
// the tests all pass and the runner never exits, which reads as a hang.
test.after(() => { try { mod.server.closeAllConnections?.(); mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (cookie) headers.cookie = cookie;
  return { method: 'POST', headers, body: body.toString(), redirect: 'manual' };
};

const up = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة النيل', email: 'owner@nile.example', password: 'a-long-password' }));
const cookie = cookieOf(up);
assert.equal(up.status, 302);
const company = ({ id: await companyIdByName(mod.db, 'شركة النيل') });
// Everything below reads and writes tenant tables outside a request: the tenant has to be named on
// the connection, or row level security refuses the write and hides the read.
const { setTenant } = await import('../src/db.js');
import { companyIdByName } from './support/tenant.js';
await setTenant(mod.db, Number(company.id));
await fetch(base + '/partners', form({ kind: 'customer', name_ar: 'شركة الأمل', rin: '200300400' }, cookie));
const partner = await mod.db.prepare('SELECT id FROM partners WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company.id);
let tax = await mod.db.prepare('SELECT id FROM tax_codes WHERE company_id = ? LIMIT 1').get(company.id);
if (!tax) {
  await mod.db.prepare(`INSERT INTO tax_codes (company_id, code, eta_type, name_ar, name_en, rate_bp, effective_from)
      VALUES (?, 'VAT14', 'T1', 'ض.ق.م 14%', 'VAT 14%', 1400, '2026-01-01')`).run(company.id);
  tax = await mod.db.prepare('SELECT id FROM tax_codes WHERE company_id = ? LIMIT 1').get(company.id);
}
const made = await fetch(base + '/invoices', form({
  partner_id: String(partner.id), item_id: '', tax_code_id: String(tax.id),
  issue_date: '2026-12-16', description: 'خدمة استشارية', qty: '2', price: '500',
}, cookie));
assert.equal(made.status, 302);
const doc = await mod.db.prepare('SELECT id, total_cents, net_cents, tax_cents FROM documents WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company.id);

test('the print page is one A4 sheet with the real numbers on it', async () => {
  const res = await fetch(base + `/invoices/${doc.id}/print`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /@page\{size:A4/, 'the page is sized for A4');
  assert.match(html, /شركة النيل/, 'the issuer is on it');
  assert.match(html, /RIN 100200300|RIN 200300400/, 'the tax numbers are on it');
  assert.match(html, /شركة الأمل/, 'the party is on it');
  // money() emits a span; on paper that would print as markup.
  assert.doesNotMatch(html, /&lt;span/, 'no formatted fragment leaked into the page as escaped markup');
  const total = (doc.total_cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  assert.ok(html.includes(total), `the total ${total} is printed`);
  assert.ok(html.includes('قيد'), 'the mark and the product name are on it');
});

// The owner's rule: nothing about our own configuration goes on a customer document. An invoice
// that has not been submitted says nothing about submission at all - no "not configured", no
// "switched off", no "awaiting submission" - in either language, in any state. When it has really
// been submitted it carries the outcome and the reference it was given.
test('a printed invoice says nothing about our own configuration', async () => {
  const forbidden = ['غير مهيأ', 'Not configured', 'نسخة ورقية', 'Paper copy', 'غير مفعّل',
    'switched off', 'لم تُرسل', 'has not been sent', 'Not yet submitted', 'في انتظار الإرسال',
    'awaiting submission'];
  const read = async (lang) => (await fetch(base + `/invoices/${doc.id}/print`, {
    headers: { cookie: lang === 'en' ? `${cookie}; qayd_lang=en` : cookie },
  })).text();
  const check = (html, where) => {
    for (const phrase of forbidden) assert.ok(!html.includes(phrase), `${where}: the print says "${phrase}"`);
    assert.doesNotMatch(html, /class="eta /, `${where}: no notice block is printed at all`);
  };
  check(await read('ar'), 'switch off, Arabic');
  check(await read('en'), 'switch off, English');

  // With the connection switched on and the document still unsent, the page still says nothing.
  await fetch(base + '/settings/eta-switch', form({ enabled: '1' }, cookie));
  await mod.db.prepare("UPDATE documents SET eta_state = 'ready' WHERE id = ?").run(doc.id);
  check(await read('ar'), 'switch on, unsent, Arabic');
  check(await read('en'), 'switch on, unsent, English');

  // And once it has really been submitted, the page carries the outcome and the reference.
  await mod.db.prepare("UPDATE documents SET eta_state = 'valid', eta_uuid = 'UUID-PROOF-1234' WHERE id = ?").run(doc.id);
  const sent = await read('ar');
  assert.match(sent, /مُرسلة إلكترونيًا إلى مصلحة الضرائب المصرية/, 'the submitted line is printed');
  assert.match(sent, /UUID-PROOF-1234/, 'with the identifier the authority gave it');
});

test('a printed invoice cannot be read without a session', async () => {
  const res = await fetch(base + `/invoices/${doc.id}/print`, { redirect: 'manual' });
  assert.equal(res.status, 302, 'signed out, the print page sends you to sign in');
  assert.equal(res.headers.get('location'), '/signin?next=' + encodeURIComponent(`/invoices/${doc.id}/print`));
});
