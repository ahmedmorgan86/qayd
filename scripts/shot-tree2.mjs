import './lib/tmp-root.mjs';
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.goto('http://127.0.0.1:3311/signin', { waitUntil: 'networkidle0' });
await p.type('input[name=email]', 'test@test.com');
await p.type('input[name=password]', '1234567890');
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
for (const w of [1280, 390]) {
  await p.setViewport({ width: w, height: 900 });
  await p.goto('http://127.0.0.1:3311/accounts', { waitUntil: 'networkidle0' });
  const m = await p.evaluate(() => {
    const rows = [...document.querySelectorAll('table tbody tr')];
    const one = (code) => {
      const r = rows.find((x) => (x.querySelector('td') || {}).textContent.trim() === code);
      if (!r) return null;
      const cell = r.querySelectorAll('td')[1];
      const step = r.querySelector('.acc-step');
      const cs = step ? getComputedStyle(step, '::after') : null;
      return { level: r.dataset.level, pad: getComputedStyle(cell).paddingInlineStart,
        lines: Math.round(cell.getBoundingClientRect().height / 22), chips: !!r.querySelector('.acc-meta') && getComputedStyle(r.querySelector('.acc-meta')).display,
        connector: !!step, connectorW: cs ? cs.width : null, text: cell.innerText.replace(/\n/g, ' ').slice(0, 46) };
    };
    return { rows: rows.length, header: (document.body.innerText.match(/(\d+) حساب/) || [])[1], p5105: one('5105'), c510501: one('510501'), overflow: document.documentElement.scrollWidth - window.innerWidth,
      glyph: /↳|└|├/.test(document.body.innerText) };
  });
  console.log(w, JSON.stringify(m));
  await p.screenshot({ path: `/downloads/r6b-tree-${w}.png` });
}
await b.close();
