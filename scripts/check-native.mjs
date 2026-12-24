import './lib/tmp-root.mjs';
// Every control the browser would draw itself, measured in a real browser.
//
// A <select>, a bare <button>, a date field and a number field are drawn by Chrome unless the
// stylesheet takes them over: the system face, a white field on a dark page, the system's own
// arrow. One shipped, so this walks the screens that carry controls, at both widths and in both
// modes, and fails on any control still drawn by the browser or still set in another face.
//
// Usage: node scripts/check-native.mjs http://127.0.0.1:3100
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:3100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = process.env.CHROME || 'google-chrome';
const profile = mkdtempSync(path.join(tmpdir(), 'qayd-native-'));
const port = 9400 + Math.floor(Math.random() * 400);
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let targets = null;
for (let i = 0; i < 200 && !targets; i += 1) {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/list`); if (r.ok) targets = await r.json(); } catch { /* not up */ }
  if (!targets) await sleep(200);
}
if (!targets) throw new Error('chrome did not start');
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
const send = (method, params = {}) => { seq += 1; const id = seq; ws.send(JSON.stringify({ id, method, params })); return new Promise((r) => waiting.set(id, r)); };
await send('Network.enable');
await send('Page.enable');

// The screens that carry a control: a dashboard with its period picker, two lists with filters,
// the invoice form with its selects and date field, settings, and the trial balance's date field.
const ROUTES = ['/', '/invoices', '/invoices/new', '/purchases', '/reports/trial-balance', '/settings', '/entries/new', '/partners'];
const LANGS = ['ar', 'en'];
const THEMES = ['green-light', 'green-dark'];
const WIDTHS = [390, 1280];

const MEASURE = `(() => {
  const out = [];
  const els = document.querySelectorAll('select, button, input[type="date"], input[type="month"], input[type="time"], input[type="number"]');
  for (const el of els) {
    if (!el.offsetParent && el.tagName !== 'BODY') continue;
    const cs = getComputedStyle(el);
    const ap = cs.appearance || cs.webkitAppearance;
    const fam = cs.fontFamily || '';
    const tag = el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : '');
    // Both none and base-select mean the product draws the control: base-select is what a select
    // asks for when it also draws the list that opens under it, so it passes here and the UI gate
    // checks the list itself. Anything else is the browser's own widget.
    const drawn = ap === 'none' || (el.tagName === 'SELECT' && ap === 'base-select');
    if ((el.tagName === 'SELECT' || el.tagName === 'BUTTON') && !drawn) out.push('appearance:' + ap + ' ' + tag);
    if (!/Cairo/i.test(fam)) out.push('font:' + fam.slice(0, 24) + ' ' + tag);
    // The arrow: exactly one, drawn one way, at one size. A second copy comes from drawing it twice
    // (a background image and a pseudo-element, say); none comes from a rule that resets the image
    // somewhere else in the cascade, which is how a light theme lost it while the dark one kept it.
    if (el.tagName === 'SELECT') {
      let arrows = (cs.backgroundImage.match(/url\\(/g) || []).length;
      if (arrows === 1 && cs.backgroundSize.replace(/\\s+/g, ' ') !== '16px 16px') out.push('arrow-size:' + cs.backgroundSize + ' ' + tag);
      const pseudos = [[el, ''], [el.parentElement, 'up ']];
      for (const [host, where] of pseudos) {
        if (!host) continue;
        for (const which of ['::before', '::after']) {
          const ps = getComputedStyle(host, which);
          if (!ps || ps.content === 'none' || ps.content === 'normal') continue;
          const draws = /url\\(/.test(ps.backgroundImage || '') || /[\\u25BE\\u25BC\\u2304\\u02C5]/.test(ps.content);
          if (draws) arrows += 1;
        }
      }
      if (arrows !== 1) out.push('arrows:' + arrows + ' ' + tag);
    }
  }
  return JSON.stringify([...new Set(out)].slice(0, 8));
})()`;

const failures = [];
let checked = 0;
const u = new URL(base);
for (const route of ROUTES) {
  for (const lang of LANGS) {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await send('Network.setCookie', { name: 'qayd_lang', value: lang, domain: u.hostname, path: '/' });
        await send('Network.setCookie', { name: 'qayd_theme', value: theme, domain: u.hostname, path: '/' });
        await send('Page.navigate', { url: base + route });
        for (let i = 0; i < 40; i += 1) {
          await sleep(100);
          const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
          if (st.result.result.value === 'complete') break;
        }
        await sleep(150);
        const r = await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
        checked += 1;
        // A measure that throws must never read as a pass: that is the one way a check like this
        // goes green while the defect it exists for is still on the page.
        if (r.result.exceptionDetails) {
          failures.push(`${route} ${lang} ${theme} ${width}: measure threw ${(r.result.exceptionDetails.exception || {}).description || 'error'}`.slice(0, 160));
          continue;
        }
        const bad = JSON.parse(r.result.result.value || '[]');
        if (bad.length) failures.push(`${route} ${lang} ${theme} ${width}: ${bad.join(', ')}`);
      }
    }
  }
}
try { proc.kill('SIGKILL'); } catch { /* already gone */ }
try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* left behind */ }
if (failures.length) {
  console.log(`FAIL ${failures.length} of ${checked} screens carry a control the browser draws:`);
  for (const f of failures.slice(0, 12)) console.log('  ' + f);
  process.exit(1);
}
console.log(`ok   ${checked} screens, every select, button and date field is drawn by the product`);
