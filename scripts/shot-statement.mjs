import './lib/tmp-root.mjs';
// The printed statement for one party, at A4 width, in both languages.
import puppeteer from 'puppeteer-core';
const id = process.argv[2];
const base = process.argv[3] || 'http://127.0.0.1:3332';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
await p.type('input[name=email]', 'shot@qayd.example');
await p.type('input[name=password]', 'a-long-password');
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
for (const lang of ['ar', 'en']) {
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
  await p.goto(`${base}/partners/${id}/print`, { waitUntil: 'networkidle0' });
  const info = await p.evaluate(() => {
    const flat = document.body.innerText.replace(/\s+/g, ' ');
    return {
      dir: document.documentElement.dir,
      party: flat.includes('شركة الأمل') || flat.includes('Al Amal'),
      open: flat.includes('3,700.00'),
      rows: document.querySelectorAll('tbody tr').length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  const file = `/downloads/qayd-statement-${lang}.png`;
  await p.screenshot({ path: file });
  console.log(lang, JSON.stringify(info), file);
}
await b.close();
