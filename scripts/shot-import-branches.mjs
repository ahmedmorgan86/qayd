import './lib/tmp-root.mjs';
// The branches sheet on the stock screen: two good rows, a one-letter code, and a row with no name.
import puppeteer from 'puppeteer-core';
import { writeXlsx } from '../src/xlsx.js';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:3364';
const { ENTITIES } = await import('../src/import.js');
const cols = ENTITIES.branches.columns;
const rows = [
  { code: 'ALX', name_ar: 'فرع الإسكندرية', name_en: 'Alexandria' },
  { code: 'CAI-2', name_ar: 'فرع مدينة نصر', name_en: 'Nasr City' },
  { code: 'X', name_ar: 'فرع بحرف واحد', name_en: 'One letter' },
  { code: 'ASW', name_ar: '', name_en: 'No Arabic name' },
];
const path = '/tmp/imp-branches.xlsx';
fs.writeFileSync(path, writeXlsx([cols.map((c) => `${c.ar} / ${c.en}`), ...rows.map((r) => cols.map((c) => r[c.key] ?? ''))]));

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

for (const lang of ['ar', 'en']) {
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/inventory')}`, { waitUntil: 'networkidle0' });
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1600 });
    await p.goto(`${base}/inventory`, { waitUntil: 'networkidle0' });
    const input = await p.$('.q-import-file');
    await input.uploadFile(path);
    await p.click('.q-import [data-act="preview"]');
    await p.waitForSelector('.q-import-table tbody tr', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 700));
    const info = await p.evaluate(() => {
      const root = document.querySelector('.q-import');
      const wrap = root.querySelector('.q-import-tablewrap');
      const hint = root.querySelector('.q-import-scrollhint');
      return {
        sum: root.querySelector('.q-import-sum').innerText.replace(/\s+/g, ' '),
        rows: root.querySelectorAll('.q-import-table tbody tr').length,
        bad: root.querySelectorAll('.q-import-bad').length,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        clientWidth: wrap.clientWidth,
        scrollWidth: wrap.scrollWidth,
        scrollable: wrap.scrollWidth > wrap.clientWidth + 1,
        hintShown: hint ? !hint.hidden : null,
      };
    });
    const panel = await p.$('.q-import');
    await panel.screenshot({ path: `/downloads/qayd-import-branches-${lang}-${w}.png` });
    if (info.scrollable) {
      // The far columns, reached the way a reader reaches them: by dragging the box to its end.
      await p.evaluate(() => {
        const wrap = document.querySelector('.q-import-tablewrap');
        const rtl = getComputedStyle(wrap).direction === 'rtl';
        wrap.scrollLeft = rtl ? -wrap.scrollWidth : wrap.scrollWidth;
      });
      await new Promise((r) => setTimeout(r, 300));
      const far = await p.$('.q-import');
      await far.screenshot({ path: `/downloads/qayd-import-branches-${lang}-${w}-end.png` });
      info.reachedScrollLeft = await p.evaluate(() => document.querySelector('.q-import-tablewrap').scrollLeft);
    }
    console.log(lang, w, JSON.stringify(info));
  }
}
await b.close();
