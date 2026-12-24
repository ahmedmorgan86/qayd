import './lib/tmp-root.mjs';
// Numbers for the design review, not opinions: which generation each page is drawn in, the gap
// between an icon and its label in the navigation, and any element that overflows its own box on
// the two screens the review named.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = Number(process.argv[2] || 4405);
const base = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(path.join(os.tmpdir(), 'qayd-measure-'));
const srv = spawn('node', ['src/server.js'], { env: { ...process.env, QAYD_SEED: '1', QAYD_DB: path.join(dir, 'm.db'), PORT: String(port) }, stdio: 'ignore' });
process.on('exit', () => { try { srv.kill(); } catch { /* gone */ } });
for (let i = 0; i < 60; i += 1) { try { if ((await fetch(base + '/')).ok) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }

const { PAGE_ROUTES } = await import('../src/page-routes.js');
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 1000 });

const bg = async () => p.evaluate(() => {
  const el = document.querySelector('main, .q-main, body');
  return getComputedStyle(el).backgroundColor;
});

const gens = {};
const statuses = {};
for (const route of PAGE_ROUTES) {
  if (route.startsWith('/signin') || route.startsWith('/signup') || route === '/landing') { continue; }
  const res = await p.goto(base + route, { waitUntil: 'domcontentloaded' });
  statuses[route] = res ? res.status() : 0;
  const c = await bg();
  gens[c] = (gens[c] || 0) + 1;
}

// The navigation: the space between the icon and its word, measured, not estimated.
await p.goto(base + '/', { waitUntil: 'domcontentloaded' });
const navGaps = await p.evaluate(() => [...document.querySelectorAll('.q-nav a')].map((a) => {
  const svg = a.querySelector('svg'); const span = a.querySelector('span');
  if (!svg || !span) return null;
  const s = svg.getBoundingClientRect(); const t = span.getBoundingClientRect();
  return Math.round(Math.abs(t.left - s.right) || Math.abs(s.left - t.right));
}).filter((x) => x !== null));

// Overflow: an element whose own content is wider than the box it was given.
const overflowOn = async (route) => {
  await p.goto(base + route, { waitUntil: 'networkidle0' });
  return p.evaluate(() => {
    const out = [];
    document.querySelectorAll('*').forEach((el) => {
      if (el.scrollWidth - el.clientWidth > 1 && el.clientWidth > 0) {
        const st = getComputedStyle(el);
        if (st.overflowX === 'visible' || st.overflowX === 'hidden') {
          out.push({ tag: el.tagName.toLowerCase(), cls: el.className && String(el.className).slice(0, 30), over: el.scrollWidth - el.clientWidth });
        }
      }
    });
    return { count: out.length, worst: out.sort((a, b) => b.over - a.over).slice(0, 5), docOver: document.documentElement.scrollWidth - window.innerWidth };
  });
};
const inv = await overflowOn('/invoices/1');
const set = await overflowOn('/settings');

console.log(JSON.stringify({ backgrounds: gens, statuses: { platform: statuses['/platform'], backup: statuses['/settings/backup'] }, navGaps: { count: navGaps.length, min: Math.min(...navGaps), zero: navGaps.filter((g) => g === 0).length }, invoice: inv, settings: set }, null, 1));
await b.close();
try { srv.kill(); } catch { /* gone */ }
