import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const base = process.argv[2];
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
const violations = [];
p.on('console', (m) => { const t = m.text(); if (/Content Security Policy|Refused to/i.test(t)) violations.push(t.slice(0, 160)); });
p.on('pageerror', (e) => violations.push('pageerror: ' + String(e.message).slice(0, 120)));
await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
if (await p.$('input[name=email]')) {
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
}
const signedIn = !p.url().includes('/signin');
const out = { signedIn, violations: [] };
const paths = ['/', '/invoices', '/settings/whatsapp', '/pos', '/reports/vat', '/reports/vat-year/export?format=print', '/partners/1/portal'];
for (const path of paths) {
  violations.length = 0;
  const res = await p.goto(base + path, { waitUntil: 'networkidle0' });
  const interactive = await p.evaluate(() => {
    const fab = document.querySelector('.q-fab');
    if (fab) fab.click();
    const panel = document.querySelector('.q-ap');
    return { fab: Boolean(fab), panelOpen: panel ? !panel.hasAttribute('hidden') : null,
      printBtn: Boolean(document.querySelector('[data-print]')), scripts: document.querySelectorAll('script:not([src])').length };
  });
  await new Promise((r) => setTimeout(r, 300));
  out.violations.push({ path, status: res.status(), csp: violations.slice(0, 2), ...interactive });
}
console.log(JSON.stringify(out, null, 1));
await b.close();
