import './lib/tmp-root.mjs';
// Screenshots of the wordmark, in both languages, at both widths: the header on a real page, the
// sign-in screen, and the public pricing page. The mark is the one thing on the screen a person
// reads before anything else, and "it looks the same weight" is a claim that needs the picture.
// Usage: node scripts/shot-mark.mjs http://127.0.0.1:PORT /downloads
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:4173';
const outDir = process.argv[3] || '/downloads';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = process.env.CHROME || 'google-chrome';

const profile = mkdtempSync(path.join(tmpdir(), 'qayd-shot-'));
const port = 9800 + Math.floor(Math.random() * 400);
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
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
});
const send = (method, params = {}) => {
  seq += 1; const mine = seq;
  ws.send(JSON.stringify({ id: mine, method, params }));
  return new Promise((r) => waiting.set(mine, r));
};
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });

const SHOTS = [
  ['/invoices', 1280, 420, 'header'],
  ['/invoices', 390, 420, 'header'],
  ['/signin', 1280, 520, 'signin'],
  ['/signin', 390, 520, 'signin'],
  ['/pricing', 1280, 420, 'pricing'],
];
const files = [];
for (const lang of ['ar', 'en']) {
  const u = new URL(base);
  await send('Network.setCookie', { name: 'qayd_lang', value: lang, domain: u.hostname, path: '/' });
  await send('Network.setCookie', { name: 'qayd_theme', value: 'console', domain: u.hostname, path: '/' });
  for (const [route, width, height, name] of SHOTS) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Page.navigate', { url: base + route });
    for (let i = 0; i < 40; i += 1) {
      await sleep(100);
      const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
      if (st.result.result.value === 'complete') break;
    }
    await sleep(250);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(outDir, `mark-${lang}-${name}-${width}.png`);
    writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
    files.push(file);
  }
}
ws.close();
try { proc.kill('SIGTERM'); } catch { /* gone */ }
try { rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 }); } catch { /* left behind */ }
console.log(files.join('\n'));
