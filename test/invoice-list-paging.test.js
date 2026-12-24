// The list paginates by 50 and the page links are built from the same filters the page was asked
// for. A filter that lives in the form but not in the "next" link looks right on page 1 and drops
// the user into an unfiltered list on page 2 - the defect measured on live on 22 Dec could not be
// settled there because the probe company holds two documents, so it is settled here: 55 documents,
// a status filter, and the link the page itself prints.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

// On Postgres the suite hands the file a DATABASE_URL; QAYD_DB would take precedence and quietly
// put the test back on SQLite, where it proves nothing about the database the product runs on.
if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-listpaging-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
const { withConnection, setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const post = (p, fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return fetch(`${base()}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body: body.toString(), redirect: 'manual' });
};
// A draft has no document number yet (numbering happens on posting), so a row is identified by the
// link the list prints for it, not by a number that drafts do not carry.
const numbersIn = (html) => [...new Set([...html.matchAll(/href="\/invoices\/(\d+)"/g)].map((m) => m[1]))];

test('the page links carry the list filters, so page 2 is still the filtered list', { timeout: 120000 }, async () => {
  const signup = await post('/signup', { name: 'سلمى فؤاد', company: 'شركة الصفحات', email: 'paging@qayd.example', password: 'paging-pass-1' });
  assert.equal(signup.status, 302, 'signup should redirect into the app');
  const cookie = String(signup.headers.getSetCookie()[0] || '').split(';')[0];
  assert.ok(cookie, 'signup should set a session cookie');

  // A fresh company has a chart of accounts but no partner and no tax code, so the test makes the
  // two rows the list needs rather than borrowing a seeded company it has no session for.
  const { company, partner, tax } = await withConnection(db, async () => {
    const company = Number(await companyIdOf(db, 'paging@qayd.example'));
    await setTenant(db, company);
    const partner = Number((await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل الصفحات', 'Paging customer') RETURNING id").get(company)).id);
    const codes = await L.listTaxCodes(db, company);
    assert.ok(codes.length > 0, 'signup seeds the company tax codes');
    const tax = Number(codes[0].id);
    return { company, partner, tax };
  });

  // 55 documents, one page holds 50, and createDocument leaves them drafts. The filter used is
  // status=draft (all 55 match, so the list pages) against status=issued (none match): if the link
  // dropped the filter, page 2 would come back with the other 5 unfiltered rows instead.
  const total = 55;
  await withConnection(db, async () => {
    await setTenant(db, company);
    for (let i = 0; i < total; i += 1) {
      await L.createDocument(db, company, {
        doc_type: 'invoice',
        partner_id: partner,
        issue_datetime: `2026-12-${String((i % 20) + 1).padStart(2, '0')}T10:00:00Z`,
        lines: [{ description: `سطر ${i + 1}`, quantity_milli: 1000, unit_price_cents: 100 + i, tax_code_id: tax, account_code: ACCOUNTS.sales }],
      }, 'test');
    }
  });

  const page1 = await (await fetch(`${base()}/invoices?status=draft`, { headers: { Cookie: cookie } })).text();
  const firstPage = numbersIn(page1);
  assert.equal(firstPage.length, 50, 'page 1 holds the page size');

  const next = [...page1.matchAll(/href="(\/invoices\?[^"]*after=[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  assert.ok(next.length > 0, 'a full page prints a next link');
  assert.match(next[0], /status=draft/, 'the next link keeps the status filter');

  const page2 = await (await fetch(`${base()}${next[0]}`, { headers: { Cookie: cookie } })).text();
  const secondPage = numbersIn(page2);
  assert.equal(secondPage.length, total - 50, 'page 2 holds the rest of the filtered list');
  assert.equal(secondPage.filter((n) => firstPage.includes(n)).length, 0, 'page 2 does not repeat page 1');
  assert.match(page2, /status=draft/, 'page 2 still shows the filter it was asked for');

  // A filter that matches nothing must not print a next link at all: an empty list that paginates is
  // how a "cancelled" filter ends up showing every document on the page after it.
  const none = await (await fetch(`${base()}/invoices?status=issued`, { headers: { Cookie: cookie } })).text();
  assert.equal(numbersIn(none).length, 0, 'a filter with no matches shows no documents');
  assert.equal([...none.matchAll(/href="(\/invoices\?[^"]*after=[^"]*)"/g)].length, 0, 'and prints no next link');
});
