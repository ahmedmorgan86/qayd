import './lib/tmp-root.mjs';
// The live check: the deployed site, measured in a real browser, the way a visitor sees it.
//
// The UI gate walks a server this machine started. That is not the site: the site is a different
// build, a different database and a different bundle, and a rule that works locally can resolve to
// nothing there (an open list lost its padding exactly that way). This check reads the deployed
// pages and fails when the deployed page differs from what the product is supposed to be.
//
// Usage: node scripts/live-check.mjs https://qayd-w27m.onrender.com
// Exit code 1 on any failure, so a deploy job can turn red on it.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const base = (process.argv[2] || 'https://qayd-w27m.onrender.com').replace(/\/$/, '');
// Public pages, the ones a visitor reaches without an account. A signed-in page needs a session
// this script does not hold; the UI gate is what covers those, on the tree, before the push.
const PAGES = ['/', '/landing', '/pricing', '/signin', '/signup'];
const WIDTHS = [1280, 390];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(path.join(tmpdir(), 'qayd-live-'));
const port = 9910 + Math.floor(Math.random() * 60);
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox',
  '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let targets = null;
for (let i = 0; i < 200 && !targets; i += 1) {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/list`); if (r.ok) targets = await r.json(); } catch { /* not up */ }
  if (!targets) await sleep(200);
}
if (!targets) { console.log('FAIL chrome did not start'); process.exit(1); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let id = 0;
const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable');
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
// The reveal animations on the public pages start elements at zero opacity; measuring before they
// run would report a gap that is only an animation that has not happened yet.
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

const MEASURE = `(() => {
  const out = { failures: [], measured: {} };
  const seen = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  // 1. a control the browser paints itself
  for (const el of document.querySelectorAll('button,a[class*="btn"],[role="button"],input[type="submit"]')) {
    if (!seen(el)) continue;
    if (getComputedStyle(el).backgroundColor === 'rgb(239, 239, 239)') {
      out.failures.push('browser-painted control: ' + el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ')[0] + ' "' + (el.textContent || '').trim().slice(0, 16) + '"');
    }
  }
  // 2. a gradient or a glow anywhere, including on a pseudo element
  for (const el of document.querySelectorAll('*')) {
    for (const p of [null, '::before', '::after']) {
      const bi = getComputedStyle(el, p).backgroundImage || '';
      if (bi.includes('gradient')) {
        out.failures.push('gradient on ' + (p || 'self') + ' ' + el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ')[0]);
      }
    }
  }
  // 3. the open list, wherever a select exists on the page
  const selects = [...document.querySelectorAll('select')].filter(seen);
  out.measured.selects = selects.length;
  for (const s of selects) {
    const cs = getComputedStyle(s);
    if (cs.appearance !== 'base-select') out.failures.push('select whose list the browser draws: appearance:' + cs.appearance);
    const pk = getComputedStyle(s, '::picker(select)');
    if (pk.padding === '0px') out.failures.push('open list has no padding');
    if (!pk.boxShadow || pk.boxShadow === 'none') out.failures.push('open list has no shadow');
    if (cs.backgroundImage && !/16px 16px/.test(cs.backgroundSize)) out.failures.push('select arrow is not 16px: ' + cs.backgroundSize);
  }
  // 4. the hero of a public page carries its own vertical room.
  // Deliberate exception, and the only check here with no counterpart in gate-ui.mjs: the screens
  // behind sign-in have no hero, so there is nothing there to measure. It stays here on purpose -
  // do not read its absence from the tree gate as an oversight.
  const hero = document.querySelector('section') || document.body.firstElementChild;
  if (hero) {
    const hs = getComputedStyle(hero);
    out.measured.heroPaddingTop = hs.paddingTop;
    if (parseFloat(hs.paddingTop) < 8) out.failures.push('the hero has no top padding: ' + hs.paddingTop);
  }
  // 5. running text must not sit on top of a card
  const cards = [...document.querySelectorAll('.plan,.card,[class*="plan"],[class*="price"],[class*="kcard"]')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 120 && r.height > 120; });
  const texts = [...document.querySelectorAll('p,li,small,h1,h2,h3')].filter((e) => e.textContent.trim().length > 24);
  for (const t of texts) {
    const tr = t.getBoundingClientRect();
    for (const c of cards) {
      if (c.contains(t) || t.contains(c)) continue;
      const cr = c.getBoundingClientRect();
      const ox = Math.min(tr.right, cr.right) - Math.max(tr.left, cr.left);
      const oy = Math.min(tr.bottom, cr.bottom) - Math.max(tr.top, cr.top);
      if (ox > 4 && oy > 4) out.failures.push('text on a card: "' + t.textContent.trim().slice(0, 20) + '" over .' + String(c.className).split(' ')[0]);
    }
  }
  // 6. the page fits the screen
  out.measured.pageWidth = document.documentElement.scrollWidth;
  out.measured.viewport = innerWidth;
  if (document.documentElement.scrollWidth > innerWidth) out.failures.push('the page is ' + document.documentElement.scrollWidth + ' wide on a ' + innerWidth + ' screen');
  return JSON.stringify(out);
})()`;

const failures = [];
let pages = 0;
let controls = 0;
for (const width of WIDTHS) {
  for (const page of PAGES) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Page.navigate', { url: base + page });
    for (let i = 0; i < 60; i += 1) {
      await sleep(100);
      const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
      if (st.result?.result?.value === 'complete') break;
    }
    await sleep(300);
    const r = await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
    pages += 1;
    let v = null;
    try { v = JSON.parse(r.result.result.value); } catch { failures.push(`${page} @${width}: the page could not be measured`); continue; }
    controls += v.measured.selects || 0;
    for (const f of v.failures) failures.push(`${page} @${width}: ${f}`);
  }
}
ws.close();
chrome.kill();
console.log(`live ${base}: ${pages} page loads, ${failures.length} failures`);
for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
process.exit(failures.length ? 1 : 0);
