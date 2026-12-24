import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const base = 'http://127.0.0.1:4173';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 1200 });
for (const lang of ['ar', 'en']) {
  for (const theme of ['console', 'console-light']) {
    await p.setCookie({ name: 'qayd_theme', value: theme, domain: '127.0.0.1', path: '/' });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    if (await p.evaluate(() => !!document.querySelector('input[name=email]'))) {
      await p.type('input[name=email]', 'shot@qayd.example');
      await p.type('input[name=password]', 'a-long-password');
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
    }
    await p.goto(`${base}/reports/vat?period=2026-12`, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 500));
    const info = await p.evaluate(() => {
      const t = document.body.innerText;
      const month = t.includes('ديسمبر 2026') ? 'ديسمبر 2026' : 'December 2026';
      return { theme: document.documentElement.dataset.theme, dir: document.documentElement.dir,
        monthTimes: t.split(month).length - 1, overflow: document.documentElement.scrollWidth - window.innerWidth };
    });
    console.log(JSON.stringify({ lang, theme, ...info }));
    await p.screenshot({ path: `/downloads/qayd-vat-${lang}-${theme}.png` });
  }
}
await b.close();
