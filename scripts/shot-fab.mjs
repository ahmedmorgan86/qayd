import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://127.0.0.1:4173';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
const out = [];
for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390]) {
    for (const theme of ['console', 'console-light']) {
      await p.setViewport({ width: w, height: 1200 });
      await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
      await p.goto(`${base}/theme/${theme}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
      await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
      const signin = await p.evaluate(() => !!document.querySelector('input[name=email]'));
      if (signin) {
        await p.type('input[name=email]', 'shot@qayd.example');
        await p.type('input[name=password]', 'a-long-password');
        await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
      }
      await p.goto(`${base}/invoices`, { waitUntil: 'networkidle0' });
      await new Promise((r) => setTimeout(r, 600));
      const before = await p.evaluate(() => {
        const fab = document.querySelector('.q-fab-wrap');
        const panel = document.querySelector('.q-ap');
        const bar = document.querySelector('.q-bottom');
        const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
        const fr = fab && fab.getBoundingClientRect();
        const hit = [];
        if (fr) {
          for (const el of document.querySelectorAll('a.btn,button,input,select,textarea,.q-card,.card')) {
            if (fab.contains(el)) continue;
            const b = el.getBoundingClientRect();
            if (b.width && b.height && b.left < fr.right && b.right > fr.left && b.top < fr.bottom && b.bottom > fr.top) {
              hit.push((el.tagName + '.' + (el.className || '')).slice(0, 40));
            }
          }
        }
        return { dir: document.documentElement.dir, theme: document.documentElement.dataset.theme,
          fab: r(fab && fab.querySelector('.q-fab')), panelHidden: panel ? panel.hidden : 'no-panel',
          bar: r(bar), covered: hit.slice(0, 6), overflow: document.documentElement.scrollWidth - window.innerWidth };
      });
      await p.screenshot({ path: `/downloads/qayd-fab-${lang}-${w}-${theme}.png` });
      // open it and ask one question
      await p.click('.q-fab');
      await new Promise((r) => setTimeout(r, 400));
      await p.type('.q-ap-form input', lang === 'ar' ? 'إزاي أعمل فاتورة بيع؟' : 'How do I issue an invoice?');
      await p.click('.q-ap-form button');
      await new Promise((r) => setTimeout(r, 1200));
      const after = await p.evaluate(() => {
        const panel = document.querySelector('.q-ap');
        const log = document.querySelector('[data-log]');
        const bar = document.querySelector('.q-bottom');
        const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
        const pr = panel.getBoundingClientRect();
        const br = bar ? bar.getBoundingClientRect() : null;
        return { panel: r(panel), bar: r(bar), coversBar: br ? (pr.bottom > br.top && pr.left < br.right && pr.right > br.left) : false,
          answer: (log.innerText || '').replace(/\s+/g, ' ').slice(0, 160) };
      });
      await p.screenshot({ path: `/downloads/qayd-fab-${lang}-${w}-${theme}-open.png` });
      out.push({ lang, w, theme, before, after });
      console.log(JSON.stringify({ lang, w, theme, before, after }));
    }
  }
}
await b.close();
