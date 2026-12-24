// A phone's primary action must sit above the tab bar, not under it.
//
// It did sit under it once: the button was pinned at bottom:8 and the bar is 82 tall, so the
// button that sends the page was drawn behind the bar on every form in the product. The fix
// moved it to bottom: calc(var(--tabbar-h) + var(--s1) + safe-area). That keeps the two in step
// only while --tabbar-h happens to equal the bar's real height: 82 is written by hand, and the
// bar's height is the sum of its own padding, its link's min-height and a border. Change --s1 or
// the link height and the bar grows while the button stays put - silently, every test still green.
//
// The payment button is measured first: it is the one that takes money. The form button saves a
// draft. Both are fixed at the bottom on a phone and both are covered by the same rule.
//
// Measured in a real Chrome at 390, the only width that has a tab bar.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-tabbar-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;

const chromePath = process.env.CHROME || 'google-chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A promise with a deadline. The timer does not keep the process alive, so a test that finishes
// early still exits.
function withDeadline(promise, ms, what) {
  let timer = null;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the browser did not answer within ${ms}ms: ${what}`)), ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

let chrome = null;
let profile = '';
const profiles = [];
after(() => {
  try { mod.server.close(); } catch { /* already closed */ }
  try { if (chrome) chrome.kill('SIGKILL'); } catch { /* already gone */ }
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch { /* left behind */ }
});

// A killed run never reaches after(), so its profile is left behind - 4.6 MB each, and the box filled
// up with them (196 of them, 904 MB, on 24 Dec). Nothing cleans up a process that was killed from
// outside, so the next run sweeps what an earlier one left: anything older than an hour cannot belong
// to a test that is still running.
function sweepStaleProfiles(maxAgeMs = 60 * 60 * 1000) {
  let removed = 0;
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (!name.startsWith('qayd-tabbar-')) continue;
      const full = path.join(os.tmpdir(), name);
      try {
        if (Date.now() - fs.statSync(full).mtimeMs < maxAgeMs) continue;
        fs.rmSync(full, { recursive: true, force: true });
        removed += 1;
      } catch { /* another test may hold it; leave it */ }
    }
  } catch { /* no tmpdir listing: nothing to sweep */ }
  return removed;
}
sweepStaleProfiles();

// --test-force-exit ends the process the moment the tests finish, so after() can be cut off before
// its rmSync runs: the profile is then left behind even on a passing run (22 of them after 10 runs).
// This is synchronous on purpose and runs at the end of the test body, before the force-exit.
function dropProfile() {
  // Every subtest opens its own Chrome, so the last profile is not the only one: each run leaves one
  // per subtest behind when only the last is removed.
  for (const dir of profiles.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    } catch (err) {
      // Say it rather than swallow it: a profile that survives its own cleanup is the leak coming back.
      console.error(`left behind: ${dir} (${err && err.code ? err.code : err})`);
    }
  }
  profile = '';
}

async function openChrome() {
  const port = 9300 + Math.floor(Math.random() * 500);
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-tabbar-'));
  profiles.push(profile);
  let log = '';
  const p = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log = (log + d).slice(-4000); });
  p.stderr.on('data', (d) => { log = (log + d).slice(-4000); });
  chrome = p;
  let targets = null;
  for (let i = 0; i < 200 && !targets; i += 1) {
    if (p.exitCode !== null) break;
    try { const r = await fetch(`http://127.0.0.1:${port}/json/list`); if (r.ok) targets = await r.json(); } catch { /* not up yet */ }
    if (!targets) await sleep(200);
  }
  if (!targets) throw new Error(`chrome did not start: ${log.split('\n').filter(Boolean).slice(-3).join(' | ')}`);
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  // A browser that accepts the socket and then never answers used to hang this test until the
  // runner killed it with no message at all, which is what turned main red for ten minutes on
  // 23 Dec. Every step below now has a deadline of its own, so a stuck browser fails by name.
  await withDeadline(new Promise((r, j) => {
    ws.addEventListener('open', r, { once: true });
    ws.addEventListener('error', () => j(new Error('the browser refused the debugging socket')), { once: true });
  }), 15000, 'the debugging socket to open');
  let seq = 0;
  const waiting = new Map();
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
  });
  return (method, params = {}) => {
    seq += 1;
    const mine = seq;
    ws.send(JSON.stringify({ id: mine, method, params }));
    return withDeadline(new Promise((r) => waiting.set(mine, r)), 15000, `${method}`);
  };
}

// A session, the way a person gets one, before any page is measured.
const signup = await fetch(`${base}/signup`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
  body: new URLSearchParams({
    name: 'مراجع', company: 'شركة القياس', email: `tabbar-${Date.now()}@qayd.example`, password: 'tabbar-pass-1',
  }).toString(),
});
if (signup.status !== 302) throw new Error(`signup answered ${signup.status}`);
const rawCookies = typeof signup.headers.getSetCookie === 'function' ? signup.headers.getSetCookie() : [signup.headers.get('set-cookie')];
const cookie = rawCookies.filter(Boolean).map((c) => c.split(';')[0]).join('; ');
if (!cookie) throw new Error('signup set no cookie');

const MEASURE = (selector) => `(() => {
  const btn = document.querySelector(${JSON.stringify(selector)});
  const nav = document.querySelector('.bottomnav');
  if (!btn || !nav) return { found: false, hasButton: !!btn, hasNav: !!nav };
  const b = btn.getBoundingClientRect();
  const n = nav.getBoundingClientRect();
  return { found: true, viewport: [innerWidth, innerHeight],
    button: { top: Math.round(b.top), bottom: Math.round(b.bottom) },
    nav: { top: Math.round(n.top), bottom: Math.round(n.bottom) },
    gap: Math.round(n.top - b.bottom),
    onScreen: b.top >= 0 && b.bottom <= innerHeight };
})()`;

async function measure(pagePath, selector) {
  const send = await openChrome();
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const [name, value] = cookie.split('=');
  await send('Network.enable');
  await send('Network.setCookie', { name, value, domain: '127.0.0.1', path: '/' });
  await send('Page.enable');
  await send('Page.navigate', { url: `${base}${pagePath}` });
  await sleep(1500);
  const out = await send('Runtime.evaluate', { expression: MEASURE(selector), returnByValue: true });
  const m = out.result && out.result.result && out.result.result.value;
  try { chrome.kill('SIGKILL'); } catch { /* already gone */ }
  return m;
}

for (const { pagePath, selector, what } of [
  { pagePath: '/pos', selector: '.pos-pay', what: 'the payment button' },
  { pagePath: '/invoices/new', selector: '.form-primary', what: 'the form save button' },
]) {
  test(`${what} sits above the tab bar on a phone`, { timeout: 120000 }, async () => {
    const m = await measure(pagePath, selector);
    // Not a skip: this test exists to measure those two elements, so their absence is the failure.
    // A skip here would let the page lose its primary button - or its tab bar - and stay green.
    assert.ok(m && m.found, `${pagePath} no longer has both ${selector} and a tab bar: ${JSON.stringify(m)}`);
    assert.ok(m.button.bottom <= m.nav.top,
      `${what} runs under the tab bar on ${pagePath}: button bottom ${m.button.bottom}, tab bar top ${m.nav.top}, gap ${m.gap}`);
    assert.ok(m.onScreen, `${what} is off screen at 390x844 on ${pagePath}: ${JSON.stringify(m.button)}`);
    dropProfile();
  });
}
