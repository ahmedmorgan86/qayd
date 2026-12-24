import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
import { PAGE_ROUTES } from '../src/page-routes.js';
const base = process.argv[2];
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
if (await p.$('input[name=email]')) {
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
}
const hits = [];
for (const path of PAGE_ROUTES) {
  const res = await p.goto(base + path, { waitUntil: 'domcontentloaded' }).catch(() => null);
  if (!res || res.status() >= 400) continue;
  const n = await p.evaluate(() => document.querySelectorAll('[data-print]').length);
  if (n) hits.push({ path, n });
}
console.log(JSON.stringify(hits));
await b.close();
