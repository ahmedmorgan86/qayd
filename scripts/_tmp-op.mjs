import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.goto('http://127.0.0.1:4183/landing', { waitUntil: 'networkidle0' });
const read = () => p.evaluate(() => {
  const el = document.querySelector('.side-item.active');
  const cs = getComputedStyle(el);
  const parent = el.closest('[data-intro]');
  return { color: cs.color, bg: cs.backgroundColor, opacity: cs.opacity, parentOpacity: parent ? getComputedStyle(parent).opacity : 'n/a', anims: document.getAnimations().length };
});
console.log('now', JSON.stringify(await read()));
await new Promise((r) => setTimeout(r, 2000));
console.log('2s ', JSON.stringify(await read()));
await b.close();
