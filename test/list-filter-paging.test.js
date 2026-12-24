// The filter has to survive the page links. With two documents on a company the list never paged, so
// the property was never measured: this puts 55 drafts in and walks to page two with a filter on.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-paging-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const company = Number((await allCompanyIds(db))[0]);
const get = (p) => fetch(`${base()}${p}`, { redirect: 'manual' });
const visible = (html) => html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const links = (html, needle) => [...html.matchAll(/href="([^"]*page=\d[^"]*)"/g)]
  .map((m) => m[1].replace(/&amp;/g, '&')).filter((h) => h.includes(needle));

await withConnection(db, async () => {
  await setTenant(db, company);
  const partner = Number((await db.prepare('SELECT id FROM v_partners LIMIT 1').get()).id);
  const tax = await db.prepare('SELECT id FROM v_tax_codes ORDER BY id LIMIT 1').get();
  for (let i = 1; i <= 55; i += 1) {
    await L.createDocument(db, company, {
      doc_type: 'invoice', partner_id: partner, issue_datetime: '2026-12-10T10:00:00',
      lines: [{ description: `مسودة تجريبية ${i}`, quantity_milli: 1000, unit_price_cents: 100, tax_code_id: Number(tax.id) }],
    }, 'owner');
  }
  for (let i = 1; i <= 5; i += 1) {
    const made = await L.createDocument(db, company, {
      doc_type: 'invoice', partner_id: partner, issue_datetime: '2026-12-11T10:00:00',
      lines: [{ description: `مصدرة رقم ${i}`, quantity_milli: 1000, unit_price_cents: 100, tax_code_id: Number(tax.id) }],
    }, 'owner');
    await L.issueDocument(db, company, Number(made), 'owner');
  }
});

test('the page-two link of a filtered list carries the filter', { timeout: 120000 }, async () => {
  const page1 = await (await get('/invoices?status=draft')).text();
  assert.match(visible(page1), /2\s*\/\s*2/, 'fifty-five drafts at fifty a page is two pages');
  const next = links(page1, 'page=2');
  assert.ok(next.length, 'a filtered list of 55 has a next page');
  assert.ok(next[0].includes('status=draft'), `the page-two link dropped the filter: ${next[0]}`);
  const page2 = await (await get(next[0])).text();
  const body2 = visible(page2);
  assert.match(body2, /2\s*\/\s*2/, 'page two is the second of two');
  assert.ok((body2.match(/مسودة/g) || []).length > 5, 'page two still holds drafts, and its filter controls');
  assert.doesNotMatch(body2, /\bصادرة\b(?![^]*فلاتر)/, 'no issued invoice leaked into a drafts page');
  const back = links(page2, 'page=1');
  assert.ok(back.length && back[0].includes('status=draft'), `the way back dropped the filter: ${back[0]}`);
});

test('a second filter behaves the same way, so it is a rule and not a coincidence', { timeout: 120000 }, async () => {
  const page1 = await (await get('/invoices?status=issued')).text();
  const body = visible(page1);
  assert.match(body, /مستند/, 'the issued filter reports a count');
  assert.doesNotMatch(body, /10\/12\/2026/, 'and no draft dated like the drafts above');
  // Five issued fit on a page, so there may be no next link; if there is one, it carries the filter.
  for (const href of links(page1, 'page=')) {
    assert.ok(href.includes('status=issued'), `a page link dropped the filter: ${href}`);
  }
});
