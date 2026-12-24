import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const AXE = readFileSync('/tmp/qayd2/node_modules/axe-core/axe.min.js', 'utf8');
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.goto('http://127.0.0.1:4182/landing', { waitUntil: 'networkidle0' });
await p.evaluate(AXE);
const out = await p.evaluate(async () => {
  const r = await window.axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] } });
  return r.violations.flatMap((v) => v.nodes.map((n) => ({ html: n.html.slice(0, 90), msg: (n.any[0] && n.any[0].message || '').slice(0, 160) })));
});
console.log(JSON.stringify(out, null, 1));
await b.close();
