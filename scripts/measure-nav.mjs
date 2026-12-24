import './lib/tmp-root.mjs';
// How much does one press cost? Bytes and requests, before and after the navigation layer.
// Measured in a real browser, because the answer is "the document, the stylesheet and the shell
// again", and only a browser knows what it actually re-downloaded.
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://127.0.0.1:4173';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.goto(`${base}/lang/ar?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
if (await p.evaluate(() => !!document.querySelector('input[name=email]'))) {
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
}

const client = await p.createCDPSession();
await client.send('Network.enable');

async function press(label, from, act) {
  await p.goto(`${base}${from}`, { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 400));
  let bytes = 0; let requests = 0;
  const onDone = (e) => { bytes += e.encodedDataLength || 0; requests += 1; };
  client.on('Network.loadingFinished', onDone);
  const t0 = Date.now();
  await act();
  await p.waitForFunction(() => true);
  await new Promise((r) => setTimeout(r, 900));
  client.off('Network.loadingFinished', onDone);
  const ms = Date.now() - t0;
  const url = p.url();
  console.log(JSON.stringify({ label, ms, requests, bytes, kb: Math.round(bytes / 1024), url: url.replace(base, '') }));
  return { label, ms, requests, bytes };
}

await press('link /reports/vat', '/invoices', () => p.evaluate(() => {
  const a = [...document.querySelectorAll('a[href="/reports/vat"]')][0];
  a.click();
}));
await press('form filter on /invoices', '/invoices', () => p.evaluate(() => {
  const f = document.querySelector('form[method="post"]');
  if (f) f.requestSubmit ? f.requestSubmit() : f.submit();
}));
await b.close();
