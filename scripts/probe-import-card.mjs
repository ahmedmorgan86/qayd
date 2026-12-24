import './lib/tmp-root.mjs';
// The Import from Excel card, measured: the three download links (size, the gap between them and
// what a screen reader reads as one string), the preview button's own styling, and whether the
// heading sits above its explanation on a phone instead of beside it.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';
process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-imp-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const lang of ['ar', 'en']) for (const w of [1280, 390]) {
  await p.setViewport({ width: w, height: 1000 });
  await p.setCookie({ name: 'qayd_lang', value: lang, domain: '127.0.0.1', path: '/' });
  await p.goto(base + '/accounts', { waitUntil: 'networkidle0' });
  const out = await p.evaluate(() => {
    const links = [...document.querySelectorAll('.q-import-link')].map((a) => { const r = a.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; });
    const first = document.querySelector('.q-import-link');
    const second = document.querySelectorAll('.q-import-link')[1];
    const gap = first && second ? Math.round(second.getBoundingClientRect().left - first.getBoundingClientRect().right) : null;
    const list = document.querySelector('.q-import-links');
    const btn = document.querySelector('[data-act=preview]');
    const bs = btn ? getComputedStyle(btn) : null;
    const head = document.querySelector('.q-import .q-card-head');
    const note = document.querySelector('.q-import-note');
    const h2 = document.querySelector('.q-import h2');
    return {
      links, gapBetweenFirstTwo: gap,
      accessibleText: list ? list.innerText.replace(/\s+/g, ' ').trim() : '',
      button: bs ? { tag: btn.tagName, radius: bs.borderRadius, bg: bs.backgroundColor, height: Math.round(btn.getBoundingClientRect().height), cls: btn.className } : null,
      headStacked: head && note && h2 ? Math.round(note.getBoundingClientRect().top) >= Math.round(h2.getBoundingClientRect().bottom) - 1 : null,
    };
  });
  console.log(lang, w, JSON.stringify(out));
}
await b.close(); mod.server.close();
