import './lib/tmp-root.mjs';
// The currencies sheet: a base currency, a foreign currency with two rate dates, and one row the
// page refuses. Captured in Arabic and English at desktop and phone widths.
import puppeteer from 'puppeteer-core';
import { writeXlsx } from '../src/xlsx.js';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:3347';
const cols = [['كود العملة', 'Currency code'], ['الاسم بالعربية', 'Name (Arabic)'], ['الاسم بالإنجليزية', 'Name (English)'],
  ['عدد الكسور', 'Decimals'], ['أساسية؟ (نعم/لا)', 'Base? (yes/no)'], ['تاريخ السعر', 'Rate date'],
  ['السعر بالجنيه', 'Rate in EGP'], ['المصدر', 'Source']];
const rows = [
  ['EGP', 'جنيه مصري', 'Egyptian pound', '2', 'نعم', '', '', ''],
  ['USD', 'دولار أمريكي', 'US dollar', '2', 'لا', '01/01/2026', '48.25', 'البنك المركزي'],
  ['USD', 'دولار أمريكي', 'US dollar', '2', 'لا', '15/02/2026', '49.10', 'البنك المركزي'],
  ['EUR', 'يورو', 'Euro', '2', 'لا', '15/02/2026', '52.40', 'البنك المركزي'],
  ['US', 'دولار', 'Dollar', '2', 'لا', '15/02/2026', '49.10', ''],
];
const path = '/tmp/imp-currencies.xlsx';
fs.writeFileSync(path, writeXlsx([cols.map(([ar, en]) => `${ar} / ${en}`), ...rows]));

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
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/currencies')}`, { waitUntil: 'networkidle0' });
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1500 });
    await p.goto(`${base}/currencies`, { waitUntil: 'networkidle0' });
    const input = await p.$('.q-import-file');
    await input.uploadFile(path);
    await p.click('.q-import [data-act="preview"]');
    await p.waitForSelector('.q-import-table tbody tr', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 700));
    const info = await p.evaluate(() => {
      const root = document.querySelector('.q-import');
      const sum = root.querySelector('.q-import-sum').innerText.replace(/\s+/g, ' ');
      const rows = root.querySelectorAll('.q-import-table tbody tr').length;
      const bad = root.querySelectorAll('.q-import-bad').length;
      return { sum, rows, bad, overflow: document.documentElement.scrollWidth - window.innerWidth };
    });
    const panel = await p.$('.q-import');
    await panel.screenshot({ path: `/downloads/qayd-import-currencies-${lang}-${w}.png` });
    // Ten columns do not fit a phone or the panel; the table itself is captured whole so every
    // column under review (the rate date and the rate) is visible in one picture.
    if (w === 1280) {
      await p.evaluate(() => { const wrap = document.querySelector('.q-import-tablewrap'); wrap.scrollLeft = -wrap.scrollWidth; });
      await new Promise((r) => setTimeout(r, 300));
      const far = await p.$('.q-import');
      await far.screenshot({ path: `/downloads/qayd-import-currencies-${lang}-1280-rates.png` });
    }
    console.log(lang, w, JSON.stringify(info));
  }
}
await b.close();
