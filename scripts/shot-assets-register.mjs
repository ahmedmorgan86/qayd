import './lib/tmp-root.mjs';
// The fixed-asset register, photographed on a database built for the picture: a building charged on
// cost, a computer charged on what is left, one month posted, and one asset disposed of so the
// screen has to say it is no longer charged. Two widths, two languages, measured off the page.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fa-shot-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const A = await import('../src/assets.js');

const form = (f) => { const b = new URLSearchParams(); for (const [k, v] of Object.entries(f)) b.append(k, v); return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' }; };
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة النيل', email: 'shot@qayd.example', password: 'a-long-password', plan: 'growth' }));
const cookie = String(signup.headers.get('set-cookie')).split(';')[0];
const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
const accounts = { account_code: '120201', accumulated_code: '120502', expense_code: '530404' };
const building = { account_code: '120101', accumulated_code: '120501', expense_code: '530401' };
const mk = (code, ar, en, grp, cost, on, acc) => A.addAsset(db, companyId, { code, name_ar: ar, name_en: en, grp, cost_cents: cost, acquired_on: on, ...acc }, 'shot');
await mk('FA-001', 'مبنى المخزن', 'Warehouse building', 'buildings', 60000000, '2026-01-10', building);
await mk('FA-002', 'حاسبات المكتب', 'Office computers', 'computers', 12000000, '2026-01-10', accounts);
const sold = await mk('FA-003', 'سيارة التوزيع', 'Delivery van', 'other', 36000000, '2026-01-10', accounts);
await A.postDepreciation(db, companyId, '2026-01', 'shot');
await A.postDepreciation(db, companyId, '2026-02', 'shot');
await db.prepare('UPDATE fixed_assets SET disposed_on = ? WHERE id = ?').run('2026-02-28', sold.id);

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1400 });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    await p.type('input[name=email]', 'shot@qayd.example');
    await p.type('input[name=password]', 'a-long-password');
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
    await p.goto(`${base}/assets?period=2026-03`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      const rows = [...document.querySelectorAll('tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').trim());
      return {
        dir: document.documentElement.dir,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        clientWidth: document.documentElement.clientWidth,
        rows,
        nan: /NaN|undefined/.test(document.body.innerHTML),
      };
    });
    await new Promise((r) => setTimeout(r, 900));
    const file = `/downloads/qayd-assets-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
mod.server.close();
