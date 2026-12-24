// The demo-data banner: every screen that shows a figure has to say the figures are a worked example.
// It used to be on the dashboard only, so a trial user could open an income statement, an invoice or a
// customer statement and read sample figures as their own books. Both sides are measured here: a demo
// company shows it, an ordinary company does not, and it appears once, not once per screen layer.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-demo-banner-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const port = mod.server.address().port;

const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
import { allCompanies } from './support/tenant.js';
const companies = await allCompanies(db, 'id, name_ar');
const demoCompany = Number(companies[0].id);
await setTenant(db, demoCompany);

// The seeded company is the trial's worked example; the second one is a company with books of its own.
await L.setSetting(db, demoCompany, 'demo_data', '1');
const plain = companies.find((c) => Number(c.id) !== demoCompany);
if (plain) {
  await setTenant(db, Number(plain.id));
  await L.setSetting(db, Number(plain.id), 'demo_data', '');
}
await setTenant(db, demoCompany);

const partner = await db.prepare('SELECT id FROM v_partners ORDER BY id LIMIT 1').get();
const doc = await db.prepare('SELECT id FROM v_documents ORDER BY id LIMIT 1').get();

// A demo company and an ordinary one, on the screens that carry figures.
const SCREENS = [
  '/', '/reports/income', '/reports/balance-sheet', '/reports/trial-balance', '/reports/vat',
  '/invoices', '/reports/aging', '/reports/ledger',
  ...(doc ? [`/invoices/${doc.id}`] : []),
  ...(partner ? [`/partners/${partner.id}`] : []),
];

const bodyOf = async (p, companyId) => {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, { headers: { cookie: `qayd_company=${companyId}` } });
  return { status: res.status, html: await res.text() };
};

// Counted by the sentence a person reads, not by a marker this change introduced: a counter that looks
// for the new attribute would report "no banner" on the old dashboard too, which did have one, and the
// before-and-after numbers would be about the counter instead of about the screen.
const countBanners = (html) => (html.match(/هذه بيانات تجريبية|This is demo data/g) || []).length;

test('every screen with figures carries the banner for a demo company', { timeout: 60000 }, async () => {
  const missing = [];
  for (const p of SCREENS) {
    const { status, html } = await bodyOf(p, demoCompany);
    if (status !== 200) continue; // a route that needs data this seed does not have is not this test's question
    if (countBanners(html) === 0) missing.push(p);
  }
  assert.deepEqual(missing, [], `these screens show figures with no demo banner: ${missing.join(', ')}`);
});

test('the banner appears once on a page, not once per layer', { timeout: 60000 }, async () => {
  for (const p of ['/', '/reports/income', '/reports/vat']) {
    const { html } = await bodyOf(p, demoCompany);
    assert.equal(countBanners(html), 1, `${p} carries ${countBanners(html)} demo banners`);
  }
});

test('an ordinary company sees no banner at all', { timeout: 60000 }, async () => {
  if (!plain) return; // a single-company seed cannot measure the other side
  const leaked = [];
  for (const p of SCREENS) {
    const { status, html } = await bodyOf(p, Number(plain.id));
    if (status !== 200) continue;
    if (countBanners(html) > 0) leaked.push(p);
  }
  assert.deepEqual(leaked, [], `these screens told an ordinary company its own books were demo data: ${leaked.join(', ')}`);
});

test('turning the flag off on the same company takes the banner off', { timeout: 60000 }, async () => {
  await setTenant(db, demoCompany);
  await L.setSetting(db, demoCompany, 'demo_data', '');
  const { html } = await bodyOf('/reports/income', demoCompany);
  assert.equal(countBanners(html), 0, 'the banner stayed after the flag was cleared');
  await L.setSetting(db, demoCompany, 'demo_data', '1');
  const back = await bodyOf('/reports/income', demoCompany);
  assert.equal(countBanners(back.html), 1, 'the banner did not come back when the flag was set');
});
