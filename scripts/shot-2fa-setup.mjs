import './lib/tmp-root.mjs';
// The setup screen, photographed the way a person walks it: sign in, open the screen, start, prove
// the code, and land on the recovery codes. Two widths, two languages.
import puppeteer from 'puppeteer-core';
import { codeAt } from '../src/totp.js';

const base = process.argv[2] || 'http://127.0.0.1:3323';
const email = process.argv[3];
const password = process.argv[4];

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
const shot = async (name) => {
  const file = `/downloads/qayd-2fa-setup-${name}.png`;
  await p.screenshot({ path: file });
  const m = await p.evaluate(() => ({ title: document.querySelector('h2')?.innerText || '', dir: document.documentElement.dir,
    overflow: document.documentElement.scrollWidth - window.innerWidth }));
  console.log(name, JSON.stringify(m), file);
};

for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 900 });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    await p.type('input[name=email]', email);
    await p.type('input[name=password]', password);
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);

    // The screen before anything is switched on.
    await p.goto(`${base}/account/two-factor`, { waitUntil: 'networkidle0' });
    if (w === 1280) await shot(`${lang}-${w}-off`);

    // Start: the secret and the confirm field.
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('form[action="/account/two-factor/start"] button')]);
    const secret = await p.evaluate(() => {
      const cell = [...document.querySelectorAll('td.mono')].find((td) => /^[A-Z2-7]{16,}$/.test(td.innerText.trim()));
      return cell ? cell.innerText.trim() : '';
    });
    // The secret on the screen is a real one for this throwaway database, and a seed does not belong
    // in a picture. The layout is what is under review, so a dummy of the same length stands in.
    await p.evaluate(() => {
      const dummy = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
      for (const td of document.querySelectorAll('td.mono')) {
        if (/^[A-Z2-7]{16,}$/.test(td.innerText.trim())) td.innerText = dummy;
      }
      for (const div of document.querySelectorAll('div.mono')) {
        div.innerText = div.innerText.replace(/secret=[A-Z2-7]+/, `secret=${dummy}`);
      }
    });
    await shot(`${lang}-${w}-secret`);

    // Prove the app works: type the code for the secret that was just issued.
    await p.type('input[name=code]', codeAt(secret, Date.now()));
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('form[action="/account/two-factor/confirm"] button')]);
    // Same rule for the recovery codes: a working code does not go into a picture.
    await p.evaluate(() => {
      const cells = [...document.querySelectorAll('td.mono')];
      cells.forEach((td, i) => { td.innerText = `DEMO${i + 1}-00000`; });
    });
    await shot(`${lang}-${w}-codes`);

    // Put it back so the next language starts from the same place.
    await p.goto(`${base}/account/two-factor`, { waitUntil: 'networkidle0' });
    await p.type('input[name=code]', codeAt(secret, Date.now()));
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('form[action="/account/two-factor/off"] button')]);
  }
}
await b.close();
