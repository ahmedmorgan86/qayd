import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const base = process.argv[2];
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.evaluateOnNewDocument(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
if (await p.$('input[name=email]')) {
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
}
const out = [];
for (const path of ['/invoices/1/print', '/partners/1/print', '/reports/vat-year/print']) {
  const res = await p.goto(base + path, { waitUntil: 'networkidle0' });
  if (!res || res.status() >= 400) { out.push({ path, status: res && res.status() }); continue; }
  const before = p.url();
  const btn = await p.$('[data-print]');
  const hasOnclick = await p.evaluate(() => [...document.querySelectorAll('*')].some((e) => [...e.attributes].some((a) => a.name.startsWith('on'))));
  let clicked = false;
  if (btn) { await btn.click(); clicked = true; }
  await new Promise((r) => setTimeout(r, 300));
  const printed = await p.evaluate(() => window.__printed);
  const paper = await p.evaluate(() => ({
    text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 80),
    sheets: document.querySelectorAll('.sheet, .receipt, .page').length,
  }));
  out.push({ path, status: res.status(), button: Boolean(btn), clicked, printed, stayed: p.url() === before, hasOnclick, paper });
}
console.log(JSON.stringify(out, null, 1));
await b.close();
