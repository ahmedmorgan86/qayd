import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const base = 'http://127.0.0.1:4173';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 720 });
await p.goto(`${base}/lang/en?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
if (await p.evaluate(() => !!document.querySelector('input[name=email]'))) {
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
}
for (const [w, h] of [[1280, 720], [390, 780]]) {
  await p.setViewport({ width: w, height: h });
  await p.goto(`${base}/pos`, { waitUntil: 'networkidle0' });
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await new Promise((r) => setTimeout(r, 400));
  const out = await p.evaluate(() => {
    const fab = document.querySelector('.q-fab');
    if (!fab) return { fab: null };
    const fr = fab.getBoundingClientRect();
    const hits = [];
    for (const el of document.querySelectorAll('button, .btn, a.btn, input, select, td, .q-kpi')) {
      const b = el.getBoundingClientRect();
      if (b.width && b.height && b.left < fr.right && b.right > fr.left && b.top < fr.bottom && b.bottom > fr.top) hits.push((el.tagName + '.' + String(el.className || '')).slice(0, 34));
    }
    const pay = document.querySelector('.pos-pay');
    const pr = pay ? pay.getBoundingClientRect() : null;
    return { fab: { x: Math.round(fr.x), y: Math.round(fr.y) }, underFab: hits,
      payClear: pr ? Math.round(Math.min(fr.bottom, pr.bottom) - Math.max(fr.top, pr.top)) : null,
      overflow: document.documentElement.scrollWidth - innerWidth };
  });
  console.log(JSON.stringify({ w, h, ...out }));
  await p.screenshot({ path: `/downloads/qayd-pos-${w}.png` });
}
await b.close();
