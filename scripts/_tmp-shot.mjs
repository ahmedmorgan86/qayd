import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
await p.goto('http://127.0.0.1:4187/landing', { waitUntil: 'networkidle0' });
await p.evaluate(() => { const s = document.querySelector('.steps'); if (s) s.scrollIntoView({ block: 'center' }); });
await new Promise((r) => setTimeout(r, 400));
await p.screenshot({ path: '/downloads/qayd-landing-steps.png' });
const bg = await p.evaluate(() => {
  const el = document.querySelector('.step strong');
  let n = el, out = [];
  while (n && out.length < 5) { const cs = getComputedStyle(n); out.push([n.tagName + '.' + String(n.className).slice(0,20), cs.backgroundColor, cs.backgroundImage.slice(0, 60)]); n = n.parentElement; }
  return out;
});
console.log(JSON.stringify(bg, null, 1));
await b.close();
