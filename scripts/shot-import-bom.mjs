import './lib/tmp-root.mjs';
// Bills of materials on the manufacturing screen. A new company has no items, so the items sheet
// goes in first, then the bill: two components for one finished item, an unknown component and an
// item made of itself.
import puppeteer from 'puppeteer-core';
import { writeXlsx } from '../src/xlsx.js';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:3380';
const { ENTITIES } = await import('../src/import.js');

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 1400 });
await p.goto(`${base}/lang/ar?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
await p.goto(`${base}/signup`, { waitUntil: 'networkidle0' });
await p.type('input[name=name]', 'أحمد مرجان');
await p.type('input[name=company]', 'شركة النيل للتجارة');
await p.type('input[name=email]', 'shot@qayd.example');
await p.type('input[name=password]', 'a-long-password');
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);

{
  const cols = ENTITIES.items.columns;
  const rows = [
    { code: 'FG-100', name_ar: 'كرتونة تغليف', name_en: 'Packing carton', unit: 'EA', price: '40', cost: '28' },
    { code: 'RM-1', name_ar: 'ورق كرتون', name_en: 'Carton board', unit: 'EA', price: '0', cost: '12' },
    { code: 'RM-2', name_ar: 'شريط لاصق', name_en: 'Tape', unit: 'EA', price: '0', cost: '3' },
  ];
  const path = '/tmp/imp-items-bom.xlsx';
  fs.writeFileSync(path, writeXlsx([cols.map((c) => `${c.ar} / ${c.en}`), ...rows.map((r) => cols.map((c) => r[c.key] ?? ''))]));
  await p.goto(`${base}/items`, { waitUntil: 'networkidle0' });
  const input = await p.$('.q-import-file');
  await input.uploadFile(path);
  await p.click('.q-import [data-act="preview"]');
  await p.waitForSelector('.q-import [data-act="commit"]', { timeout: 15000 });
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('.q-import [data-act="commit"]')]);
}

const cols = ENTITIES.bom.columns;
const rows = [
  { finished: 'FG-100', component: 'RM-1', qty: '1' },
  { finished: 'FG-100', component: 'RM-2', qty: '0.05' },
  { finished: 'FG-100', component: 'NOPE-9', qty: '1' },
  { finished: 'RM-2', component: 'RM-2', qty: '1' },
];
const path = '/tmp/imp-bom.xlsx';
fs.writeFileSync(path, writeXlsx([cols.map((c) => `${c.ar} / ${c.en}`), ...rows.map((r) => cols.map((c) => r[c.key] ?? ''))]));

for (const lang of ['ar', 'en']) {
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/manufacturing')}`, { waitUntil: 'networkidle0' });
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1700 });
    await p.goto(`${base}/manufacturing`, { waitUntil: 'networkidle0' });
    const panel = await p.$('.q-import[data-entity="bom"]');
    const input = await panel.$('.q-import-file');
    await input.uploadFile(path);
    await panel.$eval('[data-act="preview"]', (el) => el.click());
    await p.waitForSelector('.q-import[data-entity="bom"] .q-import-table tbody tr', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 700));
    const info = await p.evaluate(() => {
      const root = document.querySelector('.q-import[data-entity="bom"]');
      const wrap = root.querySelector('.q-import-tablewrap');
      const hint = document.getElementById('q-import-scrollhint-bom');
      return {
        sum: root.querySelector('.q-import-sum').innerText.replace(/\s+/g, ' '),
        rows: root.querySelectorAll('.q-import-table tbody tr').length,
        bad: root.querySelectorAll('.q-import-bad').length,
        clientWidth: wrap.clientWidth, scrollWidth: wrap.scrollWidth,
        scrollable: wrap.scrollWidth > wrap.clientWidth + 1,
        hintShown: hint ? !hint.hidden : null,
      };
    });
    await panel.screenshot({ path: `/downloads/qayd-import-bom-${lang}-${w}.png` });
    if (info.scrollable) {
      await p.evaluate(() => {
        const wrap = document.querySelector('.q-import[data-entity="bom"] .q-import-tablewrap');
        const rtl = getComputedStyle(wrap).direction === 'rtl';
        wrap.scrollLeft = rtl ? -wrap.scrollWidth : wrap.scrollWidth;
      });
      await new Promise((r) => setTimeout(r, 300));
      const far = await p.$('.q-import[data-entity="bom"]');
      await far.screenshot({ path: `/downloads/qayd-import-bom-${lang}-${w}-end.png` });
    }
    console.log(lang, w, JSON.stringify(info));
  }
}
await b.close();
