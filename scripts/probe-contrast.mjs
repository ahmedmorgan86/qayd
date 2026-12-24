import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';
process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-probe-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const route of ['/invoices', '/purchases', '/reports/aging']) {
  await p.setCookie({ name: 'qayd_theme', value: 'console', domain: '127.0.0.1', path: '/' });
  await p.setCookie({ name: 'qayd_lang', value: 'ar', domain: '127.0.0.1', path: '/' });
  await p.setViewport({ width: 1280, height: 900 });
  await p.goto(base + route, { waitUntil: 'networkidle0' });
  const bad = await p.evaluate(() => {
    const chan = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    const lum = (c) => 0.2126 * chan(c[0]) + 0.7152 * chan(c[1]) + 0.0722 * chan(c[2]);
    const parse = (v) => { const t = String(v); if (!t || t === 'transparent') return null; const q = t.replace(/[^0-9.,]/g, '').split(',').map(Number).filter((n) => !Number.isNaN(n)); if (q.length < 3) return null; return { rgb: q.slice(0, 3), a: q.length > 3 ? q[3] : 1 }; };
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.children.length) continue;
      const text = el.textContent.trim(); if (!text) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) < 1) continue;
      if (s.webkitTextFillColor === 'transparent') continue;
      const fg = parse(s.color); if (!fg || fg.a < 0.9) continue;
      let bg = null, from = '';
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0.9) { bg = c.rgb; from = n.tagName + '.' + String(n.className || '').split(' ')[0]; break; }
      }
      if (!bg) bg = [255, 255, 255];
      const a = lum(fg.rgb), d = lum(bg);
      const r = (Math.max(a, d) + 0.05) / (Math.min(a, d) + 0.05);
      const size = parseFloat(s.fontSize); const bold = Number(s.fontWeight) >= 700;
      const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
      if (r < need) out.push({ sel: el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : ''), text: text.slice(0, 40), ratio: Number(r.toFixed(2)), fg: fg.rgb.join(','), bg: bg.join(','), on: from, size });
    }
    return out;
  });
  const chips = await p.evaluate(() => [...document.querySelectorAll('a.chip')].map((a) => { const r = a.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); }));
  console.log(route, 'contrast:', JSON.stringify(bad), 'chips:', JSON.stringify(chips));
}
await b.close(); mod.server.close();
