import './lib/tmp-root.mjs';
// The design lab, the section library on the real pages, and the theme preview before it is kept.
//
//   node scripts/shot-design-lab.mjs            # writes /downloads/qayd-lab-*.png
//
// It runs its own server on a throwaway SQLite file with the demo seed, and it signs up a company
// of its own so the appearance card can be photographed - nothing here touches a hosted database.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = Number(process.argv[2] || 3131);
const base = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(path.join(os.tmpdir(), 'qayd-lab-'));
const srv = spawn('node', ['src/server.js'], {
  env: { ...process.env, QAYD_SEED: '1', QAYD_DEV_HARNESS: '1', QAYD_DB: path.join(dir, 'lab.db'), PORT: String(port) },
  stdio: 'ignore',
});
process.on('exit', () => { try { srv.kill(); } catch { /* gone */ } });
for (let i = 0; i < 60; i += 1) { try { if ((await fetch(`${base}/landing`)).ok) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
const shot = async (name, opts = {}) => {
  const file = `/downloads/qayd-lab-${name}.png`;
  await page.screenshot({ path: file, ...opts });
  console.log(name, file);
};
const go = async (url, wait = 'networkidle0') => page.goto(base + url, { waitUntil: wait });

// ---- the design lab ----
await page.setViewport({ width: 1280, height: 1180 });
await go('/__design');
await shot('design-colours-ar-1280');
const lab = await page.evaluate(() => ({
  boards: document.querySelectorAll('.lab-tile').length,
  sections: document.querySelectorAll('.lab-section').length,
  dir: document.documentElement.dir,
  overflow: document.documentElement.scrollWidth - window.innerWidth,
}));
console.log('lab', JSON.stringify(lab));

await page.evaluate(() => document.getElementById('type').scrollIntoView());
await new Promise((r) => setTimeout(r, 400));
await shot('design-type-ar-1280');

await page.evaluate(() => document.getElementById('sections').scrollIntoView());
await new Promise((r) => setTimeout(r, 600));
await shot('design-sections-ar-1280');

await page.setViewport({ width: 390, height: 900 });
await go('/__design');
await shot('design-colours-ar-390');
console.log('lab mobile overflow', await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth));

// ---- the library on the real pages ----
await page.setViewport({ width: 1280, height: 1000 });
await go('/landing');
await new Promise((r) => setTimeout(r, 1200));
await shot('landing-ar-1280');
console.log('landing', JSON.stringify(await page.evaluate(() => ({
  dir: document.documentElement.dir,
  motion: document.documentElement.className,
  overflow: document.documentElement.scrollWidth - window.innerWidth,
  bars: getComputedStyle(document.querySelector('.preview .graph g:nth-of-type(2)')).transform,
}))));

await page.setViewport({ width: 390, height: 900 });
await go('/landing');
await new Promise((r) => setTimeout(r, 1200));
await shot('landing-ar-390');
console.log('landing 390 overflow', await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth));

await page.setViewport({ width: 1280, height: 1000 });
await go('/landing');
await page.evaluate(() => { document.cookie = 'qayd_lang=en; Path=/'; });
await go('/landing');
await new Promise((r) => setTimeout(r, 1200));
await shot('landing-en-1280');
await page.evaluate(() => { document.cookie = 'qayd_lang=ar; Path=/'; });

await go('/pricing');
await shot('pricing-ar-1280');

// ---- the appearance card: a colour seen before it is kept ----
await page.setViewport({ width: 1280, height: 1100 });
await go('/signup');
const stamp = Date.now();
await page.type('input[name=name]', 'Ahmed Morgan');
await page.type('input[name=company]', `معمل التصميم ${stamp}`);
await page.type('input[name=email]', `lab-${stamp}@example.com`);
await page.type('input[name=password]', 'Lab-Design-2027!');
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('#auth-form button[type=submit]')]);
console.log('after signup at', page.url());
await go('/settings');
const before = await page.evaluate(() => ({
  theme: document.documentElement.getAttribute('data-theme'),
  cookie: document.cookie,
  bar: !document.querySelector('[data-theme-preview-bar]').hidden,
}));
const card = await page.$('.theme-card');
await card.screenshot({ path: '/downloads/qayd-lab-appearance-before-ar-1280.png' });
console.log('appearance before', JSON.stringify(before));

await page.click('[data-theme-preview="violet-light"]');
await new Promise((r) => setTimeout(r, 500));
const after = await page.evaluate(() => ({
  theme: document.documentElement.getAttribute('data-theme'),
  cookie: document.cookie,
  bar: !document.querySelector('[data-theme-preview-bar]').hidden,
  name: document.querySelector('[data-theme-preview-name]').textContent,
  apply: document.querySelector('[data-theme-preview-apply]').getAttribute('href'),
}));
await (await page.$('.theme-card')).screenshot({ path: '/downloads/qayd-lab-appearance-preview-ar-1280.png' });
console.log('appearance preview', JSON.stringify(after));

await page.click('[data-theme-preview-cancel]');
await new Promise((r) => setTimeout(r, 300));
console.log('after undo', JSON.stringify(await page.evaluate(() => ({
  theme: document.documentElement.getAttribute('data-theme'),
  bar: !document.querySelector('[data-theme-preview-bar]').hidden,
}))));

// ---- the dashboard, where the figures arrive as one band ----
await page.setViewport({ width: 1280, height: 1000 });
await go('/');
await new Promise((r) => setTimeout(r, 700));
await shot('dashboard-ar-1280');

await browser.close();
srv.kill();
