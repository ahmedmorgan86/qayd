import './lib/tmp-root.mjs';
// The archive card on the company settings screen: the offer, the archived state, and the refusal
// a write gets while the company is archived. Both widths, both languages, signed in as the owner
// of a company made for the shot.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = Number(process.argv[2] || 4401);
const base = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(path.join(os.tmpdir(), 'qayd-shot-'));
const dbFile = path.join(dir, 'shot.db');
const srv = spawn('node', ['src/server.js'], {
  env: { ...process.env, QAYD_SEED: '1', QAYD_DB: dbFile, PORT: String(port) },
  stdio: 'ignore',
});
const stop = () => { try { srv.kill(); } catch { /* gone */ } };
process.on('exit', stop);

for (let i = 0; i < 60; i += 1) {
  try { if ((await fetch(base + '/')).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 500));
}

const email = `archive-${Date.now()}@qayd.local`;
const password = 'Archive-Shot-1';
const signup = await fetch(base + '/signup', {
  method: 'POST',
  body: new URLSearchParams({ email, password, name: 'Archive Shot', company: 'شركة الأرشفة', plan: 'starter' }),
  redirect: 'manual',
});
const cookie = (signup.headers.getSetCookie ? signup.headers.getSetCookie() : [])
  .find((c) => c.startsWith('qayd_session='));
console.log('signup', signup.status, cookie ? 'session' : 'no session');

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
const jar = cookie.split(';')[0].split('=');
await b.setCookie({ name: jar[0], value: jar.slice(1).join('='), domain: '127.0.0.1', path: '/' });

const shoot = async (lang, w, name) => {
  await p.setViewport({ width: w, height: 1000 });
  await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/settings')}`, { waitUntil: 'networkidle0' });
  await p.goto(`${base}/settings`, { waitUntil: 'networkidle0' });
  const info = await p.evaluate(() => ({
    dir: document.documentElement.dir,
    archiveCard: /أرشفة الشركة|Archive the company/.test(document.body.innerText),
    archivedCard: /الشركة مؤرشفة|This company is archived/.test(document.body.innerText),
    restore: /إرجاع الشركة|Restore the company/.test(document.body.innerText),
    flash: (document.querySelector('.q-flash, .flash, [role=alert]') || {}).innerText || '',
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }));
  const file = `/downloads/qayd-archive-${name}-${lang}-${w}.png`;
  await p.screenshot({ path: file });
  // The switcher has to keep an archived company reachable, so the label is part of the proof.
  if (w === 1280) {
    await p.evaluate(() => { const d = document.querySelector('.q-co'); if (d) d.open = true; });
    const sw = await p.evaluate(() => {
      const d = document.querySelector('.q-co');
      return { open: !!(d && d.open), text: d ? d.innerText.replace(/\s+/g, ' ').slice(0, 200) : '' };
    });
    await p.screenshot({ path: `/downloads/qayd-archive-${name}-${lang}-${w}-switcher.png` });
    console.log('switcher', name, lang, JSON.stringify(sw));
  }
  console.log(name, lang, w, JSON.stringify(info), file);
};

for (const lang of ['ar', 'en']) for (const w of [1280, 390]) await shoot(lang, w, 'before');

const arch = await fetch(base + '/settings/company/archive', { method: 'POST', headers: { cookie: cookie.split(';')[0] }, redirect: 'manual' });
console.log('archive POST', arch.status, arch.headers.get('location') || '');

for (const lang of ['ar', 'en']) for (const w of [1280, 390]) await shoot(lang, w, 'after');

// A write while archived has to be refused by the server, not only hidden by the screen.
const write = await fetch(base + '/settings/company', {
  method: 'POST',
  headers: { cookie: cookie.split(';')[0], 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ name_ar: 'اسم جديد', name_en: 'New name', rin: '', activity_code: '6201' }),
  redirect: 'manual',
});
console.log('write while archived', write.status, decodeURIComponent(write.headers.get('location') || ''));

await b.close();
stop();
