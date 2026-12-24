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
const out = await p.evaluate(() => {
  const t = [...document.querySelectorAll('table')].find((x) => x.querySelector('form[action="/banks/tick"]'));
  const tr = t.querySelector('tbody tr');
  return {
    rowHtml: tr.outerHTML.replace(/\s+/g, ' ').slice(0, 700),
    cells: [...tr.children].map((td) => ({ text: td.innerText, label: td.getAttribute('data-label'), display: getComputedStyle(td).display, h: Math.round(td.getBoundingClientRect().height) })),
  };
});
console.log(JSON.stringify(out, null, 1));
await b.close();
