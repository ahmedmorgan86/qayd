// The UI gate: every page, at both widths, in both languages, in every direction.
//
// Two defects it exists to catch, because both were shipped once and both are invisible in
// a green unit-test run:
//   1. a page wider than the screen, which pushes a control off the edge on a phone;
//   2. a label or an icon that is half hidden, either cut by its own box or hanging off the
//      edge of the screen. A word rendered at a size where it stops saying what it means is
//      the same defect as a logo drawn backwards.
//
// It drives a real Chrome, because only the browser knows the real widths.
//
// Usage: node scripts/gate-ui.mjs http://127.0.0.1:3100 [--themes=clean,words,ledger,console]
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:3100';
const themesArg = (process.argv.find((a) => a.startsWith('--themes=')) || '').split('=')[1];
const THEMES = themesArg ? themesArg.split(',') : ['clean', 'words', 'ledger', 'console'];
const LANGS = ['ar', 'en'];
const WIDTHS = [390, 1280];

// Every page a signed-in person can open. The check below refuses a list that misses a
// route in the server, so a new page cannot quietly stay out of the gate.
const ROUTES = [
  '/', '/accounts', '/cost-centers', '/entries', '/entries/new', '/entries/1',
  '/invoices', '/invoices/new', '/invoices/credit', '/invoices/1',
  '/purchases', '/purchases/new', '/documents/1',
  '/people', '/people/add', '/partners/1',
  '/reports/balance-sheet', '/reports/cost-centers', '/reports/income',
  '/reports/trial-balance', '/reports/vat', '/reports/account/4100',
  '/settings', '/settings/company', '/settings/eta',
  '/platform', '/platform/new', '/signin', '/signup',
];

// The pages that carry every kind of layout, repeated for each direction: a dashboard, a
// table and a form. Running the whole matrix in every theme would take a quarter of an hour
// and tell us the same thing.
const THEME_SAMPLE = ['/', '/invoices', '/settings/eta'];

function checkRouteCoverage() {
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const literals = [...server.matchAll(/url\.pathname === '(\/[^']*)'/g)].map((m) => m[1]);
  // Action routes: they answer with a redirect, so there is no page to measure.
  const skip = new Set(['/lang/ar', '/lang/en', '/signout', '/switch', '/manifest.webmanifest',
    '/__frame', '/people/remove', '/periods/close', '/periods/reopen', '/platform/enter']);
  const missing = [...new Set(literals)]
    .filter((r) => !skip.has(r))
    .filter((r) => !ROUTES.some((x) => x === r || x.startsWith(r + '/')));
  return missing;
}

const chrome = process.env.CHROME || 'google-chrome';
const profile = mkdtempSync(path.join(tmpdir(), 'qayd-gate-'));
const port = 9300 + Math.floor(Math.random() * 500);
const proc = spawn(chrome, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listTargets() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) return r.json();
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('chrome did not start');
}

const targets = await listTargets();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
});
const send = (method, params = {}) => {
  seq += 1;
  const mine = seq;
  ws.send(JSON.stringify({ id: mine, method, params }));
  return new Promise((r) => waiting.set(mine, r));
};

// One expression, run in the page: it reports the page width and names anything that is
// half hidden. Elements inside a fixed panel are skipped: a drawer that is off the screen
// because it is closed was put away on purpose.
const MEASURE = `(() => {
  const inFixed = (el) => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (getComputedStyle(n).position === 'fixed') return true;
    }
    return false;
  };
  const name = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim()
    ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
  const off = [];
  const cut = [];
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0') continue;
    if (inFixed(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > innerWidth + 1 || r.left < -1)) {
      off.push(name(el) + ' [' + Math.round(r.left) + '..' + Math.round(r.right) + ']');
    }
    if (!el.children.length && el.textContent.trim() && s.overflow !== 'visible'
        && el.scrollWidth > el.clientWidth + 1) {
      cut.push(el.textContent.trim().slice(0, 24) + ' (' + el.scrollWidth + '>' + el.clientWidth + ')');
    }
  }
  return { scrollWidth: document.documentElement.scrollWidth, innerWidth, off: [...new Set(off)].slice(0, 8), cut: [...new Set(cut)].slice(0, 8) };
})()`;

async function cookiesFor(lang, theme) {
  const u = new URL(base);
  await send('Network.setCookie', { name: 'qayd_lang', value: lang, domain: u.hostname, path: '/' });
  await send('Network.setCookie', { name: 'qayd_theme', value: theme, domain: u.hostname, path: '/' });
}

const failures = [];
let checked = 0;

async function check(route, lang, theme, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, theme);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  const r = await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
  const v = r.result.result.value;
  const landed = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true });
  const at = landed.result.result.value;
  checked += 1;
  const where = `${route} ${lang} ${theme} ${width}`;
  // A page that redirected was never measured. Landing on the sign-in page means the gate
  // is looking at one screen 30 times and calling it a pass.
  if (at !== route) {
    failures.push(`${where}: landed on ${at}, so this page was not checked`);
    return;
  }
  if (v.scrollWidth > width) failures.push(`${where}: the page is ${v.scrollWidth} wide, wider than the ${width} screen`);
  if (v.off.length) failures.push(`${where}: half hidden off the edge -> ${v.off.join(', ')}`);
  if (v.cut.length) failures.push(`${where}: cut by its own box -> ${v.cut.join(', ')}`);
}

const missing = checkRouteCoverage();
if (missing.length) {
  console.log(`FAIL routes missing from the gate: ${missing.join(', ')}`);
  failures.push(`routes missing from the gate: ${missing.join(', ')}`);
}

for (const route of ROUTES) {
  for (const lang of LANGS) {
    for (const width of WIDTHS) await check(route, lang, THEMES[0], width);
  }
}
for (const theme of THEMES.slice(1)) {
  for (const route of THEME_SAMPLE) {
    for (const lang of LANGS) {
      for (const width of WIDTHS) await check(route, lang, theme, width);
    }
  }
}

ws.close();
proc.kill();
rmSync(profile, { recursive: true, force: true });

for (const f of failures.slice(0, 40)) console.log(`FAIL ${f}`);
console.log(`${failures.length ? 'FAIL' : 'ok  '} ${checked} pages checked at ${WIDTHS.join('/')} in ${LANGS.join('/')}, themes ${THEMES.join('/')}`);
process.exit(failures.length ? 1 : 0);
