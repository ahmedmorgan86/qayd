import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 390, height: 1400 });
await p.goto('http://127.0.0.1:3332/signin', { waitUntil: 'networkidle0' });
await p.type('input[name=email]', 'shot@qayd.example');
await p.type('input[name=password]', 'a-long-password');
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
await p.goto('http://127.0.0.1:3332/banks?period=2026-12&acct=1', { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 1500));
const out = await p.evaluate(() => {
  const t = [...document.querySelectorAll('table')].find((x) => x.querySelector('form[action="/banks/tick"]'));
  const tr = t.querySelector('tbody tr');
  const td = tr.children[1];
  const cs = getComputedStyle(td);
  const range = document.createRange(); range.selectNodeContents(td);
  const r = range.getBoundingClientRect();
  const tableRect = t.getBoundingClientRect();
  return {
    text: td.textContent, color: cs.color, opacity: cs.opacity, fontSize: cs.fontSize,
    textRect: { x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height) },
    tableRect: { x: Math.round(tableRect.x), w: Math.round(tableRect.width) },
    rowOpacity: getComputedStyle(tr).opacity,
    tdChildren: [...td.childNodes].map((n) => n.nodeName + ':' + (n.textContent || '').slice(0, 20)),
  };
});
console.log(JSON.stringify(out, null, 1));
await b.close();
