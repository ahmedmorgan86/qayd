import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 390, height: 780 });
await p.goto('http://127.0.0.1:4173/signin', { waitUntil: 'networkidle0' });
if (await p.evaluate(() => !!document.querySelector('input[name=email]'))) {
  await p.type('input[name=email]', 'shot@qayd.example');
  await p.type('input[name=password]', 'a-long-password');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
}
await p.goto('http://127.0.0.1:4173/pos', { waitUntil: 'networkidle0' });
await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await new Promise((r) => setTimeout(r, 400));
console.log(JSON.stringify(await p.evaluate(() => {
  const pay = document.querySelector('.pos-pay');
  const fab = document.querySelector('.q-fab');
  const pr = pay.getBoundingClientRect(), fr = fab.getBoundingClientRect();
  const cs = getComputedStyle(pay);
  let anc = pay.parentElement, ancInfo = [];
  while (anc && anc !== document.body) { const s = getComputedStyle(anc); if (s.position !== 'static') ancInfo.push(anc.className + ':' + s.position); anc = anc.parentElement; }
  return { pay: { y: Math.round(pr.y), h: Math.round(pr.h || pr.height), pos: cs.position }, fab: { y: Math.round(fr.y) },
    docH: document.documentElement.scrollHeight, inner: innerHeight, scrolled: Math.round(scrollY), positioned: ancInfo.slice(0, 4) };
})));
await b.close();
