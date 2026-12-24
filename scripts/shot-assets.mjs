import './lib/tmp-root.mjs';
// The fixed assets register, both widths, both languages.
import puppeteer from 'puppeteer-core';

const base = process.argv[2] || 'http://127.0.0.1:3332';
const email = process.argv[3];
const password = process.argv[4];

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1000 });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    await p.type('input[name=email]', email);
    await p.type('input[name=password]', password);
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
    await p.goto(`${base}/assets`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      return {
        dir: document.documentElement.dir,
        hasAsset1: flat.includes('FA-001'),
        hasAsset2: flat.includes('FA-002'),
        monthly: (flat.match(/5,000\.00/g) || []).length,
        total: flat.includes('7,500.00'),
        posted: flat.includes('2026-12'),
        rows: document.querySelectorAll('tbody tr').length,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    const file = `/downloads/qayd-assets-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
