import './lib/tmp-root.mjs';
// One press, measured on a throttled CPU: how long until the new screen is painted.
// The wire size barely differs (the document carries the whole app either way, and Cloudflare
// compresses it to about 16KB on the live site), so the cost that changes is the parse and paint.
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://127.0.0.1:4173';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const off = process.argv[3] === 'off';
const p = await b.newPage();
// The layer returns early when window.__qaydNav is already set, which is exactly the off switch
// this measurement needs: same build, same server, one press with the layer and one without.
if (off) await p.evaluateOnNewDocument(() => { window.__qaydNav = 1; });
await p.setViewport({ width: 390, height: 900 });
await p.goto(`${base}/lang/ar?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
if (await p.evaluate(() => !!document.querySelector('input[name=email]'))) {
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
}
const client = await p.createCDPSession();
await client.send('Network.enable');
await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });

for (const [from, to] of [['/invoices', '/reports/vat'], ['/reports/vat', '/invoices'], ['/invoices', '/settings']]) {
  await p.goto(`${base}${from}`, { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 500));
  let bytes = 0, requests = 0;
  const onDone = (e) => { bytes += e.encodedDataLength || 0; requests += 1; };
  client.on('Network.loadingFinished', onDone);
  const t0 = Date.now();
  await p.evaluate((target) => { const a = [...document.querySelectorAll(`a[href="${target}"]`)][0]; a.click(); }, to);
  // Wait for the destination, whichever way it got there: a swapped <main> keeps the execution
  // context, a full reload replaces it, and waitForFunction survives both.
  await p.waitForFunction((target) => location.pathname === target && document.readyState === 'complete', { timeout: 30000 }, to);
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const ms = Date.now() - t0;
  client.off('Network.loadingFinished', onDone);
  console.log(JSON.stringify({ from, to, ms, requests, kb: Math.round(bytes / 1024), nav: await p.evaluate(() => document.documentElement.getAttribute('data-nav')) }));
}
await b.close();
