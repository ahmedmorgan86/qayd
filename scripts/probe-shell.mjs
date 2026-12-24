import './lib/tmp-root.mjs';
// What the shell actually paints, page by page: the page background, the brand green, the logo
// block's own text, the number of navigation links and the width of the sidebar. Measured, because
// "every page looks different" is a claim that needs a list behind it.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';
process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-shell-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const { PAGE_ROUTES, NOT_PAGES } = await import('../src/page-routes.js');
const routes = PAGE_ROUTES.filter((r) => !NOT_PAGES.has(r));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
const lang = process.argv[2] || 'ar';
const rows = [];
for (const route of routes) {
  await p.setViewport({ width: 1280, height: 900 });
  await p.setCookie({ name: 'qayd_lang', value: lang, domain: '127.0.0.1', path: '/' });
  await p.setCookie({ name: 'qayd_theme', value: 'console-light', domain: '127.0.0.1', path: '/' });
  let status = 0;
  try {
    const res = await p.goto(base + route, { waitUntil: 'domcontentloaded' });
    status = res ? res.status() : 0;
  } catch { status = -1; }
  const info = await p.evaluate(() => {
    const bg = getComputedStyle(document.body).backgroundColor;
    const side = document.querySelector('aside, .side, .q-side, nav.side');
    const links = document.querySelectorAll('aside a[href], nav a[href]');
    const logo = document.querySelector('.brand, .logo, .brand-mini, .q-brand, header .brand');
    const green = (() => { const a = document.querySelector('.btn, .q-btn, a.btn'); return a ? getComputedStyle(a).backgroundColor : ''; })();
    const title = document.querySelector('h1');
    return {
      bg, green,
      logo: logo ? logo.innerText.replace(/\s+/g, ' ').trim().slice(0, 40) : '',
      links: links.length,
      sideW: side ? Math.round(side.getBoundingClientRect().width) : 0,
      title: title ? title.innerText.replace(/\s+/g, ' ').trim().slice(0, 30) : '',
    };
  }).catch(() => ({}));
  rows.push({ route, status, ...info });
}
const counts = {};
for (const r of rows) counts[`${r.bg}|${r.green}`] = (counts[`${r.bg}|${r.green}`] || 0) + 1;
console.log('== background|green, count ==');
for (const [k, v] of Object.entries(counts).sort((a, b2) => b2[1] - a[1])) console.log(v, k);
const common = Object.entries(counts).sort((a, b2) => b2[1] - a[1])[0][0];
console.log('== pages not on the common pair ==');
for (const r of rows) if (`${r.bg}|${r.green}` !== common) console.log(' ', r.route, '|', r.bg, '|', r.green, '| links', r.links, '| side', r.sideW);
console.log('== link count / sidebar width spread ==');
const byLinks = {};
for (const r of rows) byLinks[`${r.links}/${r.sideW}`] = (byLinks[`${r.links}/${r.sideW}`] || 0) + 1;
for (const [k, v] of Object.entries(byLinks).sort((a, b2) => b2[1] - a[1])) console.log(v, k);
console.log('== logo text spread ==');
const byLogo = {};
for (const r of rows) byLogo[r.logo] = (byLogo[r.logo] || 0) + 1;
for (const [k, v] of Object.entries(byLogo)) console.log(v, JSON.stringify(k));
console.log('== pages with no h1 title ==');
console.log(rows.filter((r) => !r.title).map((r) => r.route).join(' '));
await b.close(); mod.server.close();
