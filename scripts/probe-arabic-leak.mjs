import './lib/tmp-root.mjs';
// Every element in the English UI that still shows Arabic, with its selector and its text.
// A language leak is measured, not spotted: the brand mark, a tagline and a stray label all
// look the same in a screenshot and different in the DOM.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';
process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-leak-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const route of ['/invoices', '/', '/settings']) {
  await p.setViewport({ width: 1280, height: 900 });
  await p.setCookie({ name: 'qayd_lang', value: 'en', domain: '127.0.0.1', path: '/' });
  await p.goto(base + route, { waitUntil: 'networkidle0' });
  const out = await p.evaluate(() => {
    const AR = /[\u0600-\u06FF]/;
    const hits = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.children.length) continue;
      const t = (el.textContent || '').trim();
      if (!t || !AR.test(t)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      hits.push({ sel: el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : ''), text: t.slice(0, 40) });
    }
    const brand = document.querySelector('.brand-mini, .brand, .q-brand, aside .mark');
    return { hits: hits.slice(0, 12), brand: brand ? brand.innerText.replace(/\s+/g, ' ').trim() : '', brandHtml: brand ? brand.outerHTML.slice(0, 220) : '' };
  });
  console.log(route, JSON.stringify(out, null, 1));
}
await b.close(); mod.server.close();
