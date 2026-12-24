import './lib/tmp-root.mjs';
// The projects sheet: two good rows, a cost centre that is not in the chart, and a date the
// calendar does not have. Arabic and English, desktop and phone.
import puppeteer from 'puppeteer-core';
import { writeXlsx } from '../src/xlsx.js';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:3351';
const path = '/tmp/imp-projects.xlsx';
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

// A new company starts with no cost centres, and a project needs one: the sheet that gives them
// comes first, through the cost-centres page's own panel, exactly as a person would do it.
const ccPath = '/tmp/imp-centres.xlsx';
{
  const { ENTITIES } = await import('../src/import.js');
  const cols = ENTITIES['cost-centers'].columns;
  const rows = [
    { code: 'CC-100', name_ar: 'الفرع الجديد', name_en: 'New branch' },
    { code: 'CC-200', name_ar: 'التسويق', name_en: 'Marketing' },
  ];
  fs.writeFileSync(ccPath, writeXlsx([cols.map((c) => `${c.ar} / ${c.en}`), ...rows.map((r) => cols.map((c) => r[c.key] ?? ''))]));
  await p.goto(`${base}/cost-centers`, { waitUntil: 'networkidle0' });
  const ci = await p.$('.q-import-file');
  await ci.uploadFile(ccPath);
  await p.click('.q-import [data-act="preview"]');
  await p.waitForSelector('.q-import [data-act="commit"]', { timeout: 15000 });
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('.q-import [data-act="commit"]')]);
}
await p.goto(`${base}/projects`, { waitUntil: 'networkidle0' });
const cc = await p.evaluate(() => {
  const sel = document.querySelector('select[name=cost_center]');
  return sel ? [...sel.options].map((o) => o.value).filter(Boolean) : [];
});
const { ENTITIES } = await import('../src/import.js');
const cols = ENTITIES.projects.columns;
const rows = [
  { code: 'PRJ-100', name_ar: 'تطوير الفرع الجديد', name_en: 'New branch fit-out', cost_center: cc[0], budget: '150000', starts_on: '01/01/2026', ends_on: '31/12/2026' },
  { code: 'PRJ-101', name_ar: 'حملة رمضان', name_en: 'Ramadan campaign', cost_center: cc[1] || cc[0], budget: '48000', starts_on: '01/02/2026', ends_on: '15/04/2026' },
  { code: 'PRJ-102', name_ar: 'مشروع بمركز غلط', name_en: 'Wrong centre', cost_center: 'CC-NOPE', budget: '9000', starts_on: '01/03/2026' },
  { code: 'PRJ-103', name_ar: 'تاريخ غلط', name_en: 'Bad date', cost_center: cc[0], budget: '7000', starts_on: '31/02/2026' },
];
fs.writeFileSync(path, writeXlsx([cols.map((c) => `${c.ar} / ${c.en}`), ...rows.map((r) => cols.map((c) => r[c.key] ?? ''))]));

for (const lang of ['ar', 'en']) {
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/projects')}`, { waitUntil: 'networkidle0' });
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1600 });
    await p.goto(`${base}/projects`, { waitUntil: 'networkidle0' });
    const input = await p.$('.q-import-file');
    await input.uploadFile(path);
    await p.click('.q-import [data-act="preview"]');
    await p.waitForSelector('.q-import-table tbody tr', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 700));
    const info = await p.evaluate(() => {
      const root = document.querySelector('.q-import');
      return {
        sum: root.querySelector('.q-import-sum').innerText.replace(/\s+/g, ' '),
        rows: root.querySelectorAll('.q-import-table tbody tr').length,
        bad: root.querySelectorAll('.q-import-bad').length,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    const panel = await p.$('.q-import');
    await panel.screenshot({ path: `/downloads/qayd-import-projects-${lang}-${w}.png` });
    console.log(lang, w, JSON.stringify(info));
  }
}
await b.close();
