import './lib/tmp-root.mjs';
// The projects screen of a company that has no cost centres yet: the reason and the way to fix it,
// instead of an empty list to pick from.
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://127.0.0.1:3397';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 1400 });
await p.goto(`${base}/lang/ar?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
await p.goto(`${base}/signup`, { waitUntil: 'networkidle0' });
await p.type('input[name=name]', 'أحمد مرجان');
await p.type('input[name=company]', 'شركة النيل للتجارة');
await p.type('input[name=email]', 'shot@qayd.example');
await p.type('input[name=password]', 'a-long-password');
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
for (const lang of ['ar', 'en']) {
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/projects')}`, { waitUntil: 'networkidle0' });
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1500 });
    await p.goto(`${base}/projects`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const link = document.querySelector('a[href="/cost-centers"]');
      const btn = document.querySelector('form[action="/projects"] button[type=submit]');
      const sel = document.querySelector('select[name=cost_center]');
      return { hasLink: !!link, submitDisabled: btn ? btn.disabled : null, hasSelect: !!sel,
        overflow: document.documentElement.scrollWidth - window.innerWidth };
    });
    const card = await p.$('.two');
    await card.screenshot({ path: `/downloads/qayd-projects-empty-${lang}-${w}.png` });
    console.log(lang, w, JSON.stringify(info));
  }
}
await b.close();
