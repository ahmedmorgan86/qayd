import './lib/tmp-root.mjs';
// The banks screen with the month's movements, both widths, both languages.
import puppeteer from 'puppeteer-core';
const acct = process.argv[2] || '1';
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
    await p.goto(`${base}/banks?period=2026-12&acct=${acct}`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      return {
        dir: document.documentElement.dir,
        movements: /حركة الشهر على الحساب البنكي|month's movements/i.test(flat),
        tick: !!document.querySelector('form[action="/banks/tick"]'),
        closing: /2,000\.00/.test(flat),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    await p.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => /حركة الشهر|month's movements/i.test(c.innerText));
      if (card) card.scrollIntoView({ block: 'start' });
    });
    await new Promise((r) => setTimeout(r, 1200));
    const file = `/downloads/qayd-banks-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
