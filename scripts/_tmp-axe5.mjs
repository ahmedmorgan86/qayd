import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { PAGE_ROUTES } from '../src/page-routes.js';
const AXE = readFileSync('/tmp/qayd2/node_modules/axe-core/axe.min.js', 'utf8');
const base = process.argv[2];
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
if (await p.$('input[name=email]')) {
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
}
const hits = [];
let n = 0;
for (const path of PAGE_ROUTES.slice(0, 60)) {
  const res = await p.goto(base + path, { waitUntil: 'domcontentloaded' }).catch(() => null);
  if (!res || res.status() >= 400) continue;
  n += 1;
  await p.evaluate(AXE);
  const v = await p.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] }, resultTypes: ['violations'] });
    return r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => x.id + ' @ ' + x.nodes[0].target.join(' '));
  });
  for (const h of v) hits.push({ page: path, rule: h });
}
console.log(JSON.stringify({ checked: n, hits: hits.slice(0, 12), total: hits.length }));
await b.close();
