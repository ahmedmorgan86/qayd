// The customer portal: the link is the permission. These tests hold it to that - one
// partner's data, nothing of anybody else's, and a link that stops working when it should.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-portal-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_SEED = '1';
process.env.QAYD_BACKUP_SCHEDULE = 'off';
process.env.QAYD_LINK_SECRET = 'portal-test-secret';
delete process.env.DATABASE_URL;

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const L = await import('../src/ledger.js');
const P = await import('../src/portal.js');
const { setTenant } = await import('../src/db.js');

const COMPANY = 1;
const SECRET = 'portal-test-secret';
const get = (p) => fetch(base + p, { redirect: 'manual' });

before(async () => { await setTenant(db, COMPANY); });

after(async () => {
  try { await db.close?.(); } catch { /* gone */ }
  mod.server.closeAllConnections?.();
  await new Promise((r) => mod.server.close(r));
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

async function makeCustomer(name) {
  // A request resets the tenant when it finishes, so a direct insert made between two requests
  // starts outside a company - with the policy on, that is a refusal, not a silent row. Set it
  // here the same way a handler would, instead of relying on the last request's leftovers.
  await setTenant(db, COMPANY);
  const info = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code)
                                 VALUES (?, 'customer', ?, ?, '987654321', '4669')`).run(COMPANY, name, name);
  return Number(info.lastInsertRowid);
}

async function issueInvoice(partnerId, cents) {
  const tax = await db.prepare("SELECT id FROM tax_codes WHERE company_id = ? AND code = 'VAT14'").get(COMPANY);
  // createDocument answers with the new document's id, issueDocument with its number.
  const draftId = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice', partner_id: partnerId, issue_datetime: new Date().toISOString(),
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: cents, tax_code_id: tax.id }],
  }, 'owner');
  const issued = await L.issueDocument(db, COMPANY, draftId, 'owner');
  return { id: draftId, ...issued };
}

test('a signed link verifies, and refuses another partner, another secret, and its own past', () => {
  const now = Date.now();
  const token = P.signPartnerLink(COMPANY, 5, now + 86400000, SECRET);
  assert.equal(P.verifyPartnerLink(COMPANY, 5, token, SECRET, now), true);
  assert.equal(P.verifyPartnerLink(COMPANY, 6, token, SECRET, now), false, 'another partner is refused');
  assert.equal(P.verifyPartnerLink(COMPANY, 5, token, 'other', now), false, 'another secret is refused');
  assert.equal(P.verifyPartnerLink(COMPANY, 5, token, SECRET, now + 2 * 86400000), false, 'an expired link is refused');
  assert.equal(P.verifyPartnerLink(COMPANY, 5, 'nonsense', SECRET, now), false);
  assert.equal(P.verifyPartnerLink(COMPANY, 5, token, '', now), false, 'no secret means no access');
});

test('the statement is one partner\'s invoices, with what was paid and what is open', async () => {
  const partner = await makeCustomer('شركة الأمل');
  const doc = await issueInvoice(partner, 100000); // 1000.00 + 14% VAT
  await db.prepare(`INSERT INTO payments (company_id, document_id, paid_on, method, account_code, amount_cents, created_at)
                    VALUES (?, ?, ?, 'cash', '1110', ?, ?)`)
    .run(COMPANY, doc.id, new Date().toISOString().slice(0, 10), 40000, new Date().toISOString());
  const statement = await P.partnerStatement(db, COMPANY, partner);
  assert.equal(statement.partner.name_ar, 'شركة الأمل');
  assert.equal(statement.invoices.length, 1);
  assert.equal(statement.invoices[0].paid_cents, 40000);
  assert.equal(statement.totals.paid, 40000);
  assert.equal(statement.totals.open, statement.totals.billed - statement.totals.paid);
  assert.ok(statement.totals.open > 0);
});

test('the page opens with a good link and shows only that partner', async () => {
  const mine = await makeCustomer('عميل البوابة');
  const other = await makeCustomer('عميل تاني');
  await issueInvoice(mine, 50000);
  await issueInvoice(other, 90000);
  const token = P.signPartnerLink(COMPANY, mine, Date.now() + 3600000, SECRET);
  const res = await get(`/p/${COMPANY}/${mine}/${token}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /عميل البوابة/);
  assert.ok(!html.includes('عميل تاني'), 'the other customer is not on this page');
  assert.match(html, /dir="rtl"/, 'Arabic is the default direction');
  assert.match(html, /noindex/, 'the page is not for search engines');
});

test('a bad or expired link gets a page that says so, and no data', async () => {
  const partner = await makeCustomer('عميل ثالث');
  const bad = await get(`/p/${COMPANY}/${partner}/123.deadbeef`);
  assert.equal(bad.status, 403);
  const badHtml = await bad.text();
  assert.match(badHtml, /الرابط غير صحيح/);
  assert.ok(!badHtml.includes('عميل ثالث'), 'nothing about the partner leaks on a refusal');

  const expired = P.signPartnerLink(COMPANY, partner, Date.now() - 1000, SECRET);
  const res = await get(`/p/${COMPANY}/${partner}/${expired}`);
  assert.equal(res.status, 410);
  assert.match(await res.text(), /انتهت صلاحيته/);
});

test('the invoice behind a portal link opens on its own and refuses a forged token', async () => {
  const partner = await makeCustomer('عميل الفاتورة');
  const doc = await issueInvoice(partner, 70000);
  const token = P.signInvoiceLink(COMPANY, doc.id, Date.now() + 3600000, SECRET);
  const res = await get(`/i/${COMPANY}/${doc.id}/${token}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /فاتورة|invoice/i);
  const forged = await get(`/i/${COMPANY}/${doc.id}/999.abc`);
  assert.equal(forged.status, 403);
});

test('the parties screen offers the portal link only when a secret is configured', async () => {
  const res = await get('/partners?kind=customer');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /\/partners\/\d+\/portal/);
  // The link route itself redirects into the portal, signed.
  const partner = await makeCustomer('عميل الرابط');
  const redirect = await get(`/partners/${partner}/portal`);
  assert.equal(redirect.status, 302);
  const location = redirect.headers.get('location');
  // <seconds>.<mac>, or <seconds>.<theme>.<mac> when the sender's theme rides in the link.
  assert.match(location, new RegExp(`^/p/${COMPANY}/${partner}/\\d+(\\.[a-z-]+)?\\.[A-Za-z0-9_-]+$`));
  const followed = await get(location);
  assert.equal(followed.status, 200);
  assert.match(await followed.text(), /عميل الرابط/);
});

test('the link carries the sender theme, and a theme edited into the link does not open', async () => {
  const { signPartnerLink, checkPartnerLink, partnerLinkTheme } = await import('../src/portal.js');
  const secret = 'test-link-secret';
  const expires = Date.now() + 86400000;
  const token = signPartnerLink(7, 3, expires, secret, 'green-dark');
  assert.equal(checkPartnerLink(7, 3, token, secret), 'ok');
  assert.equal(partnerLinkTheme(7, 3, token, secret), 'green-dark', 'the theme comes back out of the link');
  // Repainting the link by hand breaks the signature: the theme is inside it, not beside it.
  const [stamp, , mac] = token.split('.');
  assert.equal(checkPartnerLink(7, 3, `${stamp}.blue-light.${mac}`, secret), 'invalid');
  assert.equal(partnerLinkTheme(7, 3, `${stamp}.blue-light.${mac}`, secret), null);
  // A link minted before the theme travelled still opens, with no theme of its own.
  const plain = signPartnerLink(7, 3, expires, secret);
  assert.equal(checkPartnerLink(7, 3, plain, secret), 'ok');
  assert.equal(partnerLinkTheme(7, 3, plain, secret), null);
  // And the theme never outlives the link.
  const stale = signPartnerLink(7, 3, Date.now() - 1000, secret, 'green-dark');
  assert.equal(checkPartnerLink(7, 3, stale, secret), 'expired');
  assert.equal(partnerLinkTheme(7, 3, stale, secret), null);
});
