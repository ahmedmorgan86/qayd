import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const id = process.argv[2];
const base = 'http://127.0.0.1:3332';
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
    await p.goto(`${base}/invoices/${id}`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      const card = [...document.querySelectorAll('.card')].find((c) => /التحصيل|Payment/.test(c.innerText));
      return {
        dir: document.documentElement.dir,
        card: !!card,
        paid: flat.includes('2,000.00'),
        remaining: flat.includes('3,700.00'),
        note: flat.includes('دفعة أولى') || flat.includes('First instalment'),
        form: !!document.querySelector('form[action$="/pay"]'),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    const file = `/downloads/qayd-pay-${lang}-${w}.png`;
    if (w === 1280) await p.screenshot({ path: file, fullPage: true });
    else { await p.evaluate(() => { const c = [...document.querySelectorAll('.card')].find((x) => /التحصيل|Payment/.test(x.innerText)); c && c.scrollIntoView(); }); await p.screenshot({ path: file }); }
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
