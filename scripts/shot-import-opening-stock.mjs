import './lib/tmp-root.mjs';
// Opening stock on the stock screen. A new company has no items, so the items sheet goes in first
// through the items page's own panel, then the opening sheet: two good rows, an unknown item, a
// zero quantity and a date the calendar does not have.
import puppeteer from 'puppeteer-core';
import { writeXlsx } from '../src/xlsx.js';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:3371';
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

// The items, so the opening sheet has something to point at.
{
  const cols = ENTITIES.items.columns;
  const rows = [
    { code: 'SKU-100', name_ar: 'ورق تصوير A4', name_en: 'A4 paper', unit: 'EA', price: '85', cost: '62' },
    { code: 'SKU-200', name_ar: 'حبر طابعة', name_en: 'Printer ink', unit: 'EA', price: '450', cost: '310' },
  ];
  const path = '/tmp/imp-items.xlsx';
  fs.writeFileSync(path, writeXlsx([cols.map((c) => `${c.ar} / ${c.en}`), ...rows.map((r) => cols.map((c) => r[c.key] ?? ''))]));
  await p.goto(`${base}/items`, { waitUntil: 'networkidle0' });
  const input = await p.$('.q-import-file');
  await input.uploadFile(path);
  await p.click('.q-import [data-act="preview"]');
  await p.waitForSelector('.q-import [data-act="commit"]', { timeout: 15000 });
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('.q-import [data-act="commit"]')]);
}

const cols = ENTITIES['opening-stock'].columns;
const rows = [
  { item_code: 'SKU-100', branch: 'MAIN', moved_on: '01/01/2026', qty: '120', cost: '62', note: 'جرد أول المدة' },
  { item_code: 'SKU-200', branch: 'MAIN', moved_on: '01/01/2026', qty: '18', cost: '310', note: 'جرد أول المدة' },
  { item_code: 'NOPE-1', branch: 'MAIN', moved_on: '01/01/2026', qty: '5', cost: '10', note: '' },
  { item_code: 'SKU-100', branch: 'MAIN', moved_on: '01/01/2026', qty: '0', cost: '62', note: '' },
  { item_code: 'SKU-200', branch: 'MAIN', moved_on: '31/02/2026', qty: '3', cost: '310', note: '' },
];
const path = '/tmp/imp-opening.xlsx';
fs.writeFileSync(path, writeXlsx([cols.map((c) => `${c.ar} / ${c.en}`), ...rows.map((r) => cols.map((c) => r[c.key] ?? ''))]));

for (const lang of ['ar', 'en']) {
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/inventory')}`, { waitUntil: 'networkidle0' });
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1700 });
    await p.goto(`${base}/inventory`, { waitUntil: 'networkidle0' });
    const panel = await p.$('.q-import[data-entity="opening-stock"]');
    const input = await panel.$('.q-import-file');
    await input.uploadFile(path);
    await panel.$eval('[data-act="preview"]', (el) => el.click());
    await p.waitForSelector('.q-import[data-entity="opening-stock"] .q-import-table tbody tr', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 700));
    const info = await p.evaluate(() => {
      const root = document.querySelector('.q-import[data-entity="opening-stock"]');
      const wrap = root.querySelector('.q-import-tablewrap');
      const hint = document.getElementById('q-import-scrollhint-opening-stock');
      return {
        sum: root.querySelector('.q-import-sum').innerText.replace(/\s+/g, ' '),
        rows: root.querySelectorAll('.q-import-table tbody tr').length,
        bad: root.querySelectorAll('.q-import-bad').length,
        clientWidth: wrap.clientWidth,
        scrollWidth: wrap.scrollWidth,
        scrollable: wrap.scrollWidth > wrap.clientWidth + 1,
        hintShown: hint ? !hint.hidden : null,
      };
    });
    await panel.screenshot({ path: `/downloads/qayd-import-opening-${lang}-${w}.png` });
    if (info.scrollable) {
      await p.evaluate(() => {
        const wrap = document.querySelector('.q-import[data-entity="opening-stock"] .q-import-tablewrap');
        const rtl = getComputedStyle(wrap).direction === 'rtl';
        wrap.scrollLeft = rtl ? -wrap.scrollWidth : wrap.scrollWidth;
      });
      await new Promise((r) => setTimeout(r, 300));
      const far = await p.$('.q-import[data-entity="opening-stock"]');
      await far.screenshot({ path: `/downloads/qayd-import-opening-${lang}-${w}-end.png` });
      info.reachedScrollLeft = await p.evaluate(() => document.querySelector('.q-import[data-entity="opening-stock"] .q-import-tablewrap').scrollLeft);
    }
    console.log(lang, w, JSON.stringify(info));
  }
}
await b.close();
