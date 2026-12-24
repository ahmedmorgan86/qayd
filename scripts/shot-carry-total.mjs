import './lib/tmp-root.mjs';
// The carry card's total row on a phone. A footer cell is one statement, not a label/value pair, so
// the stacked view must not print a column header beside the total. Measured off the rendered page:
// the ::before content of each footer cell and the row's own text.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-carry-total-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const Inv = await import('../src/inventory.js');
const F = await import('../src/fifo.js');

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة النيل للتجارة', email: 'shot@qayd.example', password: 'a-long-password', plan: 'growth' }));
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const post = (p, f) => fetch(base + p, { ...form(f), headers: { ...form(f).headers, cookie } });
const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
const branch = (await Inv.ensureInventory(db, companyId))[0];

await post('/items', { code: 'PRF-1', name_ar: 'صنف تجريبي', name_en: 'Proof item', unit: 'EA', tax_code: 'VAT14', price: '300', cost: '250', track_stock: '1' });
await post('/items', { code: 'FIFO-1', name_ar: 'صنف فيفو', name_en: 'FIFO item', unit: 'EA', tax_code: 'VAT14', price: '150', cost: '120', track_stock: '1' });
const one = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'PRF-1');
const two = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'FIFO-1');
// Stock that arrived while the company costed by average: it has no layer, which is what the card offers to fix.
await F.setCostMethod(db, companyId, 'average', 'shot');
await Inv.recordMovement(db, companyId, { item_id: one.id, branch_id: branch.id, kind: 'in', quantity: '18', unit_cost_cents: 25000, moved_on: '2026-12-01', ref_type: 'opening' }, 'shot');
await Inv.recordMovement(db, companyId, { item_id: two.id, branch_id: branch.id, kind: 'in', quantity: '20', unit_cost_cents: 12000, moved_on: '2026-12-02', ref_type: 'opening' }, 'shot');
await F.setCostMethod(db, companyId, 'fifo', 'shot');

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
const go = async (lang, w) => {
  await p.setViewport({ width: w, height: 1200 });
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
  await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
  await p.goto(`${base}/fifo`, { waitUntil: 'networkidle0' });
  const info = await p.evaluate(() => {
    const card = document.querySelector('#carry');
    const foot = card && card.querySelector('table tfoot tr');
    const cells = foot ? [...foot.querySelectorAll('td')] : [];
    return {
      hasCard: !!card,
      hasButton: !!(card && card.querySelector('button')),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      footText: foot ? foot.innerText.replace(/\s+/g, ' ').trim() : '',
      footLabels: cells.map((td) => getComputedStyle(td, '::before').content),
      bodyFirstLabels: [...document.querySelectorAll('#carry table tbody tr:first-child td')].map((td) => getComputedStyle(td, '::before').content),
    };
  });
  await p.evaluate(() => { const c = document.querySelector('#carry'); if (c) c.scrollIntoView({ block: 'start' }); });
  const file = `/downloads/qayd-carry-total-${lang}-${w}.png`;
  await p.screenshot({ path: file });
  console.log(lang, w, JSON.stringify(info), file);
};
for (const lang of ['ar', 'en']) for (const w of [390, 1280]) await go(lang, w);
await b.close();
mod.server.close();
