import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const AXE = readFileSync('/tmp/qayd2/node_modules/axe-core/axe.min.js', 'utf8');
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
await p.goto('http://127.0.0.1:4186/landing', { waitUntil: 'networkidle0' });
await p.evaluate(AXE);
const out = await p.evaluate(async () => {
  const r = await window.axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] } });
  return r.violations.flatMap((v) => v.nodes.slice(0, 2).map((n) => ({ html: n.html.slice(0, 70), msg: (n.any[0] && n.any[0].message || '').slice(0, 200) })));
});
const info = await p.evaluate(() => {
  const el = document.querySelector('.step strong');
  const cs = getComputedStyle(el);
  const sec = el.closest('section');
  return { color: cs.color, size: cs.fontSize, weight: cs.fontWeight, sectionBg: sec ? getComputedStyle(sec).backgroundColor : 'n/a', bodyBg: getComputedStyle(document.body).backgroundColor };
});
console.log(JSON.stringify({ info, out }, null, 1));
await b.close();
