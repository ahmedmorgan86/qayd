import './lib/tmp-root.mjs';
// The cash-flow report, both widths, both languages.
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://127.0.0.1:3332';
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
    await p.goto(`${base}/reports/cash-flow`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      return {
        dir: document.documentElement.dir,
        title: (document.querySelector('h1') || {}).innerText || '',
        sections: /التشغيل|Operating/.test(flat) && /الاستثمار|Investing/.test(flat) && /التمويل|Financing/.test(flat),
        agrees: /مطابق|Agrees/.test(flat),
        closing: /2,000\.00/.test(flat),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    const file = `/downloads/qayd-cashflow-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
