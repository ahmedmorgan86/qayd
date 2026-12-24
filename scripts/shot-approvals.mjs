import './lib/tmp-root.mjs';
// The approvals screen, both widths, both languages.
import puppeteer from 'puppeteer-core';

const base = process.argv[2] || 'http://127.0.0.1:3350';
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
    await p.goto(`${base}/approvals`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      return {
        dir: document.documentElement.dir,
        pending: flat.includes('12,500.00'),
        decided: /معتمد|Approved/.test(flat),
        rule: /5,000\.00/.test(flat),
        buttons: document.querySelectorAll('button[name=decision]').length,
        rows: document.querySelectorAll('tbody tr').length,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    const file = `/downloads/qayd-approvals-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
