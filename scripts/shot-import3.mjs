import './lib/tmp-root.mjs';
// The three import panels a business needs when it moves onto the books: fixed assets, banks, and
// the opening trial balance. The file goes in through the page's own control, the preview is what
// the browser renders, and the opening sheet is committed and then read back on the journal.
import puppeteer from 'puppeteer-core';
import { writeXlsx } from '../src/xlsx.js';

const base = process.argv[2] || 'http://127.0.0.1:3335';
const dir = '/tmp';
const header = (cols) => cols.map(([ar, en]) => `${ar} / ${en}`);
const sheet = (name, cols, rows) => {
  const buf = writeXlsx([header(cols), ...rows]);
  return { path: `${dir}/imp-${name}.xlsx`, buf };
};

const assets = [
  { file: sheet('assets', [['الكود', 'Code'], ['الاسم بالعربية', 'Name (Arabic)'], ['الاسم بالإنجليزية', 'Name (English)'],
    ['المجموعة (مباني/أصول معنوية/حاسبات/أخرى)', 'Group (buildings/intangible/computers/other)'], ['التكلفة', 'Cost'],
    ['تاريخ التشغيل', 'In service from'], ['حساب الأصل', 'Asset account'], ['حساب مجمع الإهلاك', 'Accumulated depreciation account'],
    ['حساب مصروف الإهلاك', 'Depreciation expense account']], [
    ['FA-001', 'أجهزة حاسب للمكتب', 'Office computers', 'حاسبات', '48000', '01/03/2026', '120402', '120504', '510404'],
    ['FA-002', 'أثاث الاستقبال', 'Reception furniture', 'أخرى', '21500', '15/04/2026', '120401', '120504', '530601'],
    ['FA-003', 'سيارة نقل', 'Delivery van', 'أخرى', '260000', '01/06/2026', '120301', '120503', '510404'],
  ]), url: '/assets' }];
const banks = [
  { file: sheet('banks', [['الكود', 'Code'], ['الاسم بالعربية', 'Name (Arabic)'], ['الاسم بالإنجليزية', 'Name (English)'],
    ['حساب البنك في الدليل', 'Account in the chart'], ['العملة', 'Currency']], [
    ['BNK-1', 'البنك الأهلي المصري - جاري', 'NBE current', '110201', 'EGP'],
    ['BNK-2', 'بنك مصر - جاري', 'Banque Misr current', '110202', 'EGP'],
  ]), url: '/banks' }];
const opening = [
  { file: sheet('opening', [['التاريخ', 'Date'], ['كود الحساب', 'Account code'], ['مدين', 'Debit'], ['دائن', 'Credit'],
    ['البيان', 'Description']], [
    ['01/01/2026', '110101', '32500', '', 'خزينة أول المدة'],
    ['01/01/2026', '110201', '184000', '', 'البنك الأهلي أول المدة'],
    ['01/01/2026', '110509', '96000', '', 'مخزون أول المدة'],
    ['01/01/2026', '210112', '', '42500', 'موردون - أرصدة افتتاحية'],
    ['01/01/2026', '310101', '', '270000', 'رأس المال'],
  ]), url: '/entries', commit: true }];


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

const fs = await import('node:fs');
for (const item of [...assets, ...banks, ...opening]) {
  fs.writeFileSync(item.file.path, item.file.buf);
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1500 });
    await p.goto(`${base}${item.url}`, { waitUntil: 'networkidle0' });
    const input = await p.$('.q-import-file');
    await input.uploadFile(item.file.path);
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
    const name = item.url.replace('/', '');
    // The panel itself, so the picture is the thing under review and not a page with a fixed
    // sidebar drawn over it by a full-page capture.
    const panel = await p.$('.q-import');
    await panel.screenshot({ path: `/downloads/qayd-import-${name}-${w}.png` });
    console.log(name, w, JSON.stringify(info));
  }
  if (item.commit) {
    await p.setViewport({ width: 1280, height: 1500 });
    await p.goto(`${base}${item.url}`, { waitUntil: 'networkidle0' });
    const input = await p.$('.q-import-file');
    await input.uploadFile(item.file.path);
    await p.click('.q-import [data-act="preview"]');
    await p.waitForSelector('.q-import [data-act="commit"]', { timeout: 15000 });
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('.q-import [data-act="commit"]')]);
    await new Promise((r) => setTimeout(r, 900));
    const after = await p.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 200));
    await p.evaluate(() => window.scrollTo(0, 0));
    await new Promise((r) => setTimeout(r, 500));
    await p.screenshot({ path: '/downloads/qayd-import-entries-after.png' });
    console.log('committed', after);
  }
}
await b.close();
