import './lib/tmp-root.mjs';
// The stock-count sheet, photographed on a database built for the picture: two items, one counted
// short and one left uncounted, so the screen shows both a difference and a blank. Two widths, two
// languages, and the measurements read off the rendered page.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-st-shot-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const Inv = await import('../src/inventory.js');

const form = (f) => { const b = new URLSearchParams(); for (const [k, v] of Object.entries(f)) b.append(k, v); return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' }; };
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة النيل', email: 'shot@qayd.example', password: 'a-long-password', plan: 'growth' }));
const cookie = String(signup.headers.get('set-cookie')).split(';')[0];
const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
const branch = (await Inv.ensureInventory(db, companyId))[0];
const today = new Date().toISOString().slice(0, 10);
const item = async (code, ar, en, cost, qty) => {
  await fetch(base + '/items', { ...form({ code, name_ar: ar, name_en: en, unit: 'EA', tax_code: 'VAT14', price: '30', cost, track_stock: '1' }), headers: { ...form({}).headers, cookie } });
  const row = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, code);
  await Inv.recordMovement(db, companyId, { item_id: row.id, branch_id: branch.id, kind: 'in', ref_type: 'opening', quantity: qty, unit_cost_cents: Math.round(Number(cost) * 100), moved_on: today }, 'shot');
  return row.id;
};
const a = await item('IT-1', 'ورق طباعة A4', 'A4 paper', '20.00', '10');
await item('IT-2', 'حبر طابعة', 'Printer toner', '40.00', '5');
const made = await fetch(base + '/stocktake', { ...form({ code: 'SC-1', branch_id: String(branch.id), counted_on: today }), headers: { ...form({}).headers, cookie } });
const id = Number((decodeURIComponent(String(made.headers.get('location'))).match(/\/stocktake\/(\d+)/) || [])[1]);
await fetch(base + `/stocktake/${id}/count`, { ...form({ item_id: String(a), counted: '7' }), headers: { ...form({}).headers, cookie } });

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1200 });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    await p.type('input[name=email]', 'shot@qayd.example');
    await p.type('input[name=password]', 'a-long-password');
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
    await p.goto(`${base}/stocktake/${id}`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      const styles = [...document.querySelectorAll('[style]')].map((n) => n.getAttribute('style')).join(';');
      const active = document.querySelector('[aria-current], .active, [data-active]');
      return {
        dir: document.documentElement.dir,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        diffShown: /10\.000|7\.000/.test(flat),
        blankLine: /—/.test(flat),
        nanInStyles: /NaN|undefined/.test(styles),
        activeBg: active ? getComputedStyle(active).backgroundColor : null,
        bodyBg: getComputedStyle(document.body).backgroundColor,
      };
    });
    await new Promise((r) => setTimeout(r, 900));
    const file = `/downloads/qayd-stocktake-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
mod.server.close();
