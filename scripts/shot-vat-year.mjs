import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://127.0.0.1:3333';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1500 });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    await p.type('input[name=email]', 'shot@qayd.example');
    await p.type('input[name=password]', 'a-long-password');
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
    await p.goto(`${base}/reports/vat-year?year=2026`, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 1200));
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      return {
        dir: document.documentElement.dir,
        title: (document.querySelector('h1') || {}).innerText || '',
        rows: document.querySelectorAll('tbody tr').length,
        kpis: [...document.querySelectorAll('.q-kpi-v')].map((e) => e.innerText),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    const file = `/downloads/qayd-vat-year-${lang}-${w}.png`;
    await p.screenshot({ path: file, fullPage: true });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
// The printed copy, at page width.
await p.setViewport({ width: 900, height: 1400 });
await p.goto(`${base}/reports/vat-year/print?year=2026`, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 800));
const pinfo = await p.evaluate(() => ({ rows: document.querySelectorAll('tbody tr').length, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 240) }));
await p.screenshot({ path: '/downloads/qayd-vat-year-print.png', fullPage: true });
console.log('print', JSON.stringify(pinfo));
await b.close();
