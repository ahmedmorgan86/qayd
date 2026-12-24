import './lib/tmp-root.mjs';
// One party's record, both widths, both languages.
import puppeteer from 'puppeteer-core';
const id = process.argv[2];
const base = process.argv[3] || 'http://127.0.0.1:3332';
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
    await p.goto(`${base}/partners/${id}`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      return {
        dir: document.documentElement.dir,
        billed: flat.includes('5,700.00'),
        paid: flat.includes('2,000.00'),
        open: flat.includes('3,700.00'),
        form: !!document.querySelector('form[action$="/fix"]'),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        title: (document.querySelector('h1') || {}).innerText || '',
      };
    });
    const file = `/downloads/qayd-partner-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
