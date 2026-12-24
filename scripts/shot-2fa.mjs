import './lib/tmp-root.mjs';
// Screenshots of the second-factor step, both widths, both languages. The step is reached the way a
// person reaches it: sign in with a real password, and let the server hand back the code screen.
import puppeteer from 'puppeteer-core';

const base = process.argv[2] || 'http://127.0.0.1:3321';
const email = process.argv[3];
const password = process.argv[4];

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 900 });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    await p.type('input[name=email]', email);
    await p.type('input[name=password]', password);
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
    const info = await p.evaluate(() => ({
      title: document.querySelector('h1')?.innerText || '',
      hasPending: !!document.querySelector('input[name=pending]'),
      dir: document.documentElement.dir,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    }));
    const file = `/downloads/qayd-2fa-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
