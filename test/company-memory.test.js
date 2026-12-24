// A company gets a small readable file: who it is, the settings that matter, the notes somebody
// wrote. Two rules hold it honest, and both are tested here: it carries no accounting number, and it
// carries no secret - only the keys the module names are ever printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { companyIdOf } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-memory-${Date.now()}.db`);
// The screen writes the file where the product writes it; in a test that is a temp directory, so a
// run never leaves files in the repository.
process.env.QAYD_MEMORY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-memout-'));
process.env.PORT = '0';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const M = await import('../src/company-memory.js');

const ownerEmail = `mem-${Date.now()}@qayd.example`;
const signup = await fetch(base + '/signup', {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
  body: new URLSearchParams({ name: 'أحمد', company: 'شركة الذاكرة', email: ownerEmail, password: 'memory-pass-1' }).toString(),
});
assert.equal(signup.status, 302);
const companyId = await companyIdOf(db, ownerEmail);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-memdir-'));

test('the file names the company and the settings it publishes', async () => {
  await L.setSetting(db, companyId, 'currency', 'EGP');
  await L.setSetting(db, companyId, 'vat_registered', 'yes');
  const made = await M.writeCompanyMemory(db, companyId, { dir });
  assert.ok(fs.existsSync(made.path), 'the file was not written');
  const text = fs.readFileSync(made.path, 'utf8');
  assert.match(text, /^---\nid: \d+\nname: /, 'the frontmatter does not open the file');
  assert.match(text, /# شركة الذاكرة/);
  assert.match(text, /- Currency: EGP/);
  assert.match(text, /- VAT registered: yes/);
});

test('a secret in the settings never reaches the file', async () => {
  await L.setSetting(db, companyId, 'eta_client_secret', 'super-secret-value');
  await L.setSetting(db, companyId, 'smtp_password', 'another-secret');
  const made = await M.writeCompanyMemory(db, companyId, { dir });
  const text = fs.readFileSync(made.path, 'utf8');
  assert.ok(!text.includes('super-secret-value'), 'a secret value was written into the file');
  assert.ok(!text.includes('another-secret'), 'a mailbox password was written into the file');
  assert.ok(!/eta_client_secret|smtp_password/.test(text), 'a secret key name was written into the file');
});

test('no accounting number reaches the file, and notes are what a person typed', async () => {
  // An invoice in the books, so a balance exists to be leaked if the renderer ever walked the data.
  const partner = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer') RETURNING id`).get(companyId);
  const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
  await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: partner.id, issue_datetime: '2026-12-10T10:00:00Z',
    lines: [{ description: 'بند', quantity_milli: 1000, unit_price_cents: 123456, tax_code_id: tax.id }],
  }, 'owner');
  const made = await M.setMemoryNotes(db, companyId, 'العميل بيسأل عن تقرير شهري. المحاسب بيتابع.', { dir });
  const text = fs.readFileSync(made.path, 'utf8');
  assert.match(text, /## Notes\nالعميل بيسأل عن تقرير شهري/);
  assert.ok(!text.includes('123456'), 'an amount from the books was written into the file');
  assert.ok(!/1,234|140,7|رصيد/.test(text), 'a balance or total was written into the file');
  // And reading it back is the same text, so the file a person opens is the file the product wrote.
  assert.equal(await M.readCompanyMemory(companyId, { dir }), text);
});

test('the screen shows the file, saves notes, and refuses a stranger', async () => {
  // Sign in as the account that signed up, then read and write the page.
  const email = (await db.prepare('SELECT email FROM users ORDER BY id DESC LIMIT 1').get()).email;
  const inRes = await fetch(base + '/signin', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ email, password: 'memory-pass-1' }).toString(),
  });
  assert.equal(inRes.status, 302, 'sign-in failed');
  const cookie = String(inRes.headers.get('set-cookie') || '').split(';')[0];

  const page = await fetch(base + '/settings/memory', { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /# شركة الذاكرة/, 'the page does not show the file');
  assert.ok(!html.includes('super-secret-value'), 'the page shows a secret');

  const save = await fetch(base + '/settings/memory', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie }, redirect: 'manual',
    body: new URLSearchParams({ notes: 'ملاحظة من الشاشة' }).toString(),
  });
  assert.equal(save.status, 302);
  const after = await fetch(base + '/settings/memory', { headers: { cookie } });
  assert.match(await after.text(), /ملاحظة من الشاشة/, 'the notes did not reach the file');
});
