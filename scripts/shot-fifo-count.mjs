import './lib/tmp-root.mjs';
// The costing screen after a stock count, photographed on a database built for the picture: two
// layers, an issue that ate part of the first, and a posted shortage that ate more. The layers and
// the inventory account are both on the screen now, so the picture has to show them equal - and then
// show what it says when they are not, which is a company that carried stock before it moved to FIFO.
// Two widths, two languages. Every claim in the output is measured off the rendered page.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fifo-shot-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const Inv = await import('../src/inventory.js');
const ST = await import('../src/stocktake.js');
const F = await import('../src/fifo.js');
const { ACCOUNTS } = await import('../src/accounts.js');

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
const day = '2026-12-10';

await post('/items', { code: 'SH-1', name_ar: 'شاحن ٢٠ واط', name_en: 'Charger 20W', unit: 'EA', tax_code: 'VAT14', price: '250', cost: '100', track_stock: '1' });
await post('/items', { code: 'SH-2', name_ar: 'كابل USB-C', name_en: 'USB-C cable', unit: 'EA', tax_code: 'VAT14', price: '90', cost: '35', track_stock: '1' });
const one = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'SH-1');
const two = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'SH-2');
await F.setCostMethod(db, companyId, 'fifo', 'shot');
await Inv.recordMovement(db, companyId, { item_id: one.id, branch_id: branch.id, kind: 'in', quantity: '40', unit_cost_cents: 2000, moved_on: '2026-12-01', ref_type: 'opening' }, 'shot');
await Inv.recordMovement(db, companyId, { item_id: one.id, branch_id: branch.id, kind: 'in', quantity: '30', unit_cost_cents: 2400, moved_on: '2026-12-04', ref_type: 'opening' }, 'shot');
await Inv.recordMovement(db, companyId, { item_id: one.id, branch_id: branch.id, kind: 'out', quantity: '25', moved_on: '2026-12-06' }, 'shot');
await Inv.recordMovement(db, companyId, { item_id: two.id, branch_id: branch.id, kind: 'in', quantity: '60', unit_cost_cents: 800, moved_on: '2026-12-02', ref_type: 'opening' }, 'shot');

// A count that found fewer chargers than the books: three short, and under FIFO those three come out
// of the oldest layer, which is what makes the two figures on the screen agree.
const opened = await post('/stocktake', { code: 'SC-12', branch_id: String(branch.id), counted_on: day });
const countId = Number((decodeURIComponent(String(opened.headers.get('location'))).match(/\/stocktake\/(\d+)/) || [])[1]);
await post(`/stocktake/${countId}/count`, { item_id: String(one.id), counted: '42' });
await post(`/stocktake/${countId}/count`, { item_id: String(two.id), counted: '60' });
await post(`/stocktake/${countId}/post`, {});

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
const read = async () => await p.evaluate(() => {
  const flat = document.body.innerText.replace(/\s+/g, ' ');
  const fig = (re) => { const m = flat.match(re); return m && m[1] ? m[1].trim() : ''; };
  return {
    dir: document.documentElement.dir,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    layers: fig(/(?:قيمة المخزون بالطبقات|Stock value in layers):?\s*([\d,.]+)/),
    account: fig(/(?:القيمة في حساب المخزون|Value in the inventory account):?\s*([\d,.]+)/),
    agree: /الطبقات مطابقة للحساب|The layers agree with the account/.test(flat),
    disagree: /الطبقات والحساب مش متساويين|The layers and the account disagree/.test(flat),
    layerRows: [...document.querySelectorAll('table.stack tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()),
  };
});
const go = async (lang, w, name) => {
  await p.setViewport({ width: w, height: 1400 });
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
  await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
  await p.goto(`${base}/fifo`, { waitUntil: 'networkidle0' });
  const info = await read();
  const file = `/downloads/qayd-fifo-count-${name}.png`;
  await p.screenshot({ path: file, fullPage: true });
  console.log(name, JSON.stringify(info), file);
  return info;
};

for (const lang of ['ar', 'en']) for (const w of [1280, 390]) await go(lang, w, `${lang}-${w}`);

// The honest difference: stock that arrived while the company costed by average has no layer, so the
// account is ahead of the layers. The screen has to say so rather than print two numbers in silence.
await F.setCostMethod(db, companyId, 'average', 'shot');
await Inv.recordMovement(db, companyId, { item_id: two.id, branch_id: branch.id, kind: 'in', quantity: '10', unit_cost_cents: 800, moved_on: '2026-12-11', ref_type: 'adjustment' }, 'shot');
await F.setCostMethod(db, companyId, 'fifo', 'shot');
for (const lang of ['ar', 'en']) await go(lang, 1280, `${lang}-1280-gap`);

await b.close();
mod.server.close();
