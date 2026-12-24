import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 900, height: 1200 });
await p.goto('http://127.0.0.1:3332/signin', { waitUntil: 'networkidle0' });
await p.type('input[name=email]', 'shot@qayd.example');
await p.type('input[name=password]', 'a-long-password');
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
await p.goto('http://127.0.0.1:3332/partners/8/print', { waitUntil: 'networkidle0' });
const out = await p.evaluate(() => {
  const s = document.querySelector('.sheet');
  const r = s.getBoundingClientRect();
  const wide = [...document.querySelectorAll('body *')].map((el) => ({ t: el.tagName, c: el.className, w: Math.round(el.getBoundingClientRect().width), right: Math.round(el.getBoundingClientRect().right) })).sort((a, b) => b.right - a.right).slice(0, 3);
  return { sheet: { x: Math.round(r.x), w: Math.round(r.width), right: Math.round(r.right) }, bodyW: document.body.scrollWidth, htmlW: document.documentElement.scrollWidth, inner: window.innerWidth, wide };
});
console.log(JSON.stringify(out, null, 1));
await b.close();
