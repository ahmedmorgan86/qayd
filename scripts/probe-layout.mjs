import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 1000 });
await p.goto('http://127.0.0.1:3332/signin', { waitUntil: 'networkidle0' });
await p.type('input[name=email]', 'shot@qayd.example');
await p.type('input[name=password]', 'a-long-password');
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
for (const url of ['/partners/8', '/invoices/4']) {
  await p.goto('http://127.0.0.1:3332' + url, { waitUntil: 'networkidle0' });
  const out = await p.evaluate(() => {
    const pick = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { sel, x: Math.round(r.x), w: Math.round(r.width) }; };
    const widest = [...document.querySelectorAll('body *')].map((el) => ({ el, r: el.getBoundingClientRect() }))
      .sort((a, b) => b.r.right - a.r.right)[0];
    return {
      bodyW: document.body.scrollWidth, htmlW: document.documentElement.scrollWidth, inner: window.innerWidth,
      shell: pick('.console') || pick('.shell') || pick('main') || pick('.wrap'),
      nav: pick('.nav') || pick('.sidebar') || pick('.bottomnav'),
      widest: widest ? { tag: widest.el.tagName, cls: widest.el.className, right: Math.round(widest.r.right), w: Math.round(widest.r.width) } : null,
      first: (document.querySelector('h1') || {}).innerText || '',
    };
  });
  console.log(url, JSON.stringify(out));
}
await b.close();
