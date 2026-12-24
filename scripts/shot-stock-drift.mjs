import './lib/tmp-root.mjs';
// The dashboard and the stock page when the layers and the inventory account disagree, photographed
// on a database built for the picture: ten units received under fifo, ten more received while the
// company costed by average (so they leave no layer), and the company back on fifo. The layers hold
// half of what the account does, which is the state an accountant has to be told about without going
// looking for it. Two widths, two languages. Every claim in the output is measured off the page.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-drift-shot-${Date.now()}.db`);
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
await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة النيل للتجارة', email: 'shot@qayd.example', password: 'a-long-password', plan: 'growth' }));
const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
const cookie = String((await fetch(base + '/signin', form({ email: 'shot@qayd.example', password: 'a-long-password' }))).headers.get('set-cookie') || '').split(';')[0];
const post = (p, f) => fetch(base + p, { ...form(f), headers: { ...form(f).headers, cookie } });
const branch = (await Inv.ensureInventory(db, companyId))[0];
const today = new Date().toISOString().slice(0, 10);

await post('/items', { code: 'NT-1', name_ar: 'شاحن ٢٠ واط', name_en: 'Charger 20W', unit: 'EA', tax_code: 'VAT14', price: '250', cost: '200', track_stock: '1' });
await post('/items', { code: 'NT-2', name_ar: 'كابل USB-C', name_en: 'USB-C cable', unit: 'EA', tax_code: 'VAT14', price: '90', cost: '35', track_stock: '1' });
const one = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'NT-1');
const two = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'NT-2');
await F.setCostMethod(db, companyId, 'fifo', 'shot');
await Inv.recordMovement(db, companyId, { item_id: one.id, branch_id: branch.id, kind: 'in', quantity: '10', unit_cost_cents: 20000, moved_on: today, ref_type: 'opening' }, 'shot');
await F.setCostMethod(db, companyId, 'average', 'shot');
await Inv.recordMovement(db, companyId, { item_id: one.id, branch_id: branch.id, kind: 'in', quantity: '10', unit_cost_cents: 20000, moved_on: today, ref_type: 'adjustment' }, 'shot');
await Inv.recordMovement(db, companyId, { item_id: two.id, branch_id: branch.id, kind: 'in', quantity: '40', unit_cost_cents: 3500, moved_on: today, ref_type: 'opening' }, 'shot');
await F.setCostMethod(db, companyId, 'fifo', 'shot');

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390, 360]) {
    await p.setViewport({ width: w, height: 1400 });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    await p.type('input[name=email]', 'shot@qayd.example');
    await p.type('input[name=password]', 'a-long-password');
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
    for (const [page, name] of [['/', 'dashboard'], ['/inventory', 'stock']]) {
      await p.goto(base + page, { waitUntil: 'networkidle0' });
      const info = await p.evaluate(() => {
        const flat = document.body.innerText.replace(/\s+/g, ' ');
        const note = [...document.querySelectorAll('.q-alert')].find((el) => /طبقات التكلفة|Cost layers/.test(el.innerText));
        return {
          dir: document.documentElement.dir,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          clientWidth: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
          note: note ? note.innerText.replace(/\s+/g, ' ').trim() : '',
          figures: note ? (note.innerText.match(/[\d,]+\.\d\d/g) || []) : [],
          link: note ? !!note.querySelector('a[href="/fifo"]') : false,
          layout: note ? (() => {
            const a = note.querySelector('a[href="/fifo"]');
            const span = note.querySelector('span');
            if (!a || !span) return null;
            const nr = note.getBoundingClientRect(); const ar = a.getBoundingClientRect();
            const sr = span.getBoundingClientRect();
            return { noteW: Math.round(nr.width), linkW: Math.round(ar.width),
              ratio: Math.round((ar.width / nr.width) * 100), stacked: ar.top >= sr.bottom - 2,
              linkLines: a.getClientRects().length };
          })() : null,
          flat: flat.length,
        };
      });
      const file = `/downloads/qayd-drift-${name}-${lang}-${w}.png`;
      await p.screenshot({ path: file, fullPage: true });
      console.log(name, lang, w, JSON.stringify(info), file);
    }
  }
}
await b.close();
mod.server.close();
