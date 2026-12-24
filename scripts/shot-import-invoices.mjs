import './lib/tmp-root.mjs';
// The invoice import, through the page's own control: a sheet with two sales invoices and a line
// each, the preview, the save, and the two drafts in the list afterwards.
import puppeteer from 'puppeteer-core';
import { writeXlsx } from '../src/xlsx.js';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:3336';
const cols = [
  ['رقم الفاتورة / Invoice number'], ['كود العميل أو اسمه / Customer code or name'],
  ['تاريخ الفاتورة / Invoice date'], ['كود الصنف / Item code'], ['البيان / Description'],
  ['الكمية / Quantity'], ['سعر الوحدة / Unit price'], ['الخصم / Discount'], ['كود الضريبة / Tax code'],
];
const CUSTOMER = 'شركة الأمل للتوريدات';
const rows = [
  ['OLD-1001', CUSTOMER, '10/03/2026', '', 'ورق طباعة A4', '10', '250', '', 'VAT14'],
  ['OLD-1001', CUSTOMER, '10/03/2026', '', 'أحبار طابعات', '2', '900', '', 'VAT14'],
  ['OLD-1002', CUSTOMER, '12/03/2026', '', 'خدمة تركيب وتشغيل', '1', '1500', '', 'VAT14'],
];
const file = '/tmp/imp-sales-invoices.xlsx';
fs.writeFileSync(file, writeXlsx([cols.flat(), ...rows]));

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

// The sheet names a customer, so the company has to have one: created through the product's own
// form, in the same session, before the file is uploaded.
await p.evaluate(async (name) => {
  const body = new URLSearchParams({
    kind: 'customer', name_ar: name, name_en: 'Al Amal Supplies', rin: '100000001',
    governate: 'القاهرة', region_city: 'المعادي', street: 'شارع 9', building_number: '12',
  });
  await fetch('/partners', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
}, CUSTOMER);

for (const w of [1280, 390]) {
  await p.setViewport({ width: w, height: 1500 });
  await p.goto(`${base}/invoices`, { waitUntil: 'networkidle0' });
  const input = await p.$('.q-import-file');
  await input.uploadFile(file);
  await p.click('.q-import [data-act="preview"]');
  await p.waitForSelector('.q-import-table tbody tr', { timeout: 15000 });
  await new Promise((r) => setTimeout(r, 600));
  const info = await p.evaluate(() => {
    const root = document.querySelector('.q-import');
    return {
      sum: root.querySelector('.q-import-sum').innerText.replace(/\s+/g, ' '),
      rows: root.querySelectorAll('.q-import-table tbody tr').length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  const panel = await p.$('.q-import');
  await panel.screenshot({ path: `/downloads/qayd-import-invoices-${w}.png` });
  console.log('preview', w, JSON.stringify(info));
}

// Save, then look at the list the drafts landed in.
await p.setViewport({ width: 1280, height: 1400 });
await p.goto(`${base}/invoices`, { waitUntil: 'networkidle0' });
const input = await p.$('.q-import-file');
await input.uploadFile(file);
await p.click('.q-import [data-act="preview"]');
await p.waitForSelector('.q-import [data-act="commit"]', { timeout: 15000 });
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('.q-import [data-act="commit"]')]);
await new Promise((r) => setTimeout(r, 900));
await p.evaluate(() => window.scrollTo(0, 0));
await new Promise((r) => setTimeout(r, 400));
const after = await p.evaluate(() => ({
  flash: (document.querySelector('.q-flash, .flash') || {}).innerText || '',
  rows: [...document.querySelectorAll('tbody tr')].slice(0, 4).map((r) => r.innerText.replace(/\s+/g, ' ')),
}));
await p.screenshot({ path: '/downloads/qayd-import-invoices-after.png' });
console.log('after', JSON.stringify(after));
await b.close();
