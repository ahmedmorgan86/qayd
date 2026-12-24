import './lib/tmp-root.mjs';
// Measures the page in a real browser at a phone width and reports anything that makes the
// page wider than the screen, plus every label that is cut by its own box. A page that
// scrolls sideways on a phone has a control off the edge; a label clipped inside its box
// says something other than what it means. Both are checked here rather than eyeballed.
//
// Usage: node scripts/overflow-check.mjs http://127.0.0.1:3100 390 /,/?theme=ledger
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:3100';
const width = Number(process.argv[3] || 390);
const routes = process.argv.slice(4);
if (!routes.length) routes.push('/');

const chrome = process.env.CHROME || 'google-chrome';
const profile = mkdtempSync(path.join(tmpdir(), 'qayd-chrome-'));
const port = 9222 + Math.floor(Math.random() * 500);
const proc = spawn(chrome, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  `--window-size=${width},900`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function json(pathname) {
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}${pathname}`);
      if (r.ok) return r.json();
    } catch { /* chrome not up yet */ }
    await sleep(200);
  }
  throw new Error('chrome did not start');
}

const targets = await json('/json/list');
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
});
function send(method, params = {}) {
  id += 1;
  const mine = id;
  ws.send(JSON.stringify({ id: mine, method, params }));
  return new Promise((r) => waiting.set(mine, r));
}

const measure = `(() => {
  const doc = document.documentElement;
  // An element parked outside the screen is only a defect when nothing clips it: a closed
  // drawer inside an overflow:hidden panel is content put away on purpose. Anything whose
  // box pokes out past the screen with no clipping ancestor is content the user cannot reach.
  const clipped = (el) => {
    const r = el.getBoundingClientRect();
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.overflow === 'visible' && s.overflowX === 'visible') continue;
      const a = n.getBoundingClientRect();
      if (r.left >= a.left - 1 && r.right <= a.right + 1 && r.top >= a.top - 1 && r.bottom <= a.bottom + 1) return true;
    }
    return false;
  };
  const name = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim()
    ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  const wide = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || (r.right <= innerWidth + 1 && r.left >= -1)) continue;
    if (clipped(el)) continue;
    wide.push(name(el) + ' [' + Math.round(r.left) + '..' + Math.round(r.right) + ']');
  }
  const cut = [];
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || !el.textContent.trim()) continue;
    if (el.children.length) continue;
    if (el.scrollWidth > el.clientWidth + 1 && s.overflow !== 'visible') {
      cut.push(el.textContent.trim().slice(0, 24) + ' (' + el.scrollWidth + '>' + el.clientWidth + ')');
    }
  }
  return { scrollWidth: doc.scrollWidth, innerWidth, wide: [...new Set(wide)].slice(0, 12), cut: [...new Set(cut)].slice(0, 12) };
})()`;

// Headless Chrome keeps its own default viewport unless it is told the size explicitly.
await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: true });

let bad = 0;
for (const route of routes) {
  await send('Page.navigate', { url: base + route });
  await sleep(1200);
  const r = await send('Runtime.evaluate', { expression: measure, returnByValue: true });
  const v = r.result.result.value;
  const ok = v.scrollWidth <= width && v.wide.length === 0 && v.cut.length === 0;
  if (!ok) bad += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${route}  scrollWidth=${v.scrollWidth} viewport=${v.innerWidth}`);
  for (const w of v.wide) console.log(`     wider than the screen: ${w}`);
  for (const c of v.cut) console.log(`     label cut by its box: ${c}`);
}

ws.close();
proc.kill();
rmSync(profile, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
