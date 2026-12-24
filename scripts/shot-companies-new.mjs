import './lib/tmp-root.mjs';
// The two faces of the new-company screen, from real sessions: the form for a plan with room, and
// the refusal for one without. Sessions are made over HTTP and handed to the browser as a cookie,
// so the sign-up form's own fields never stand between the screenshot and the page.
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://127.0.0.1:4173';

const signup = async (email, plan, name) => {
  const body = new URLSearchParams({ name, company: name, email, password: 'a-long-password', plan });
  const res = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(), redirect: 'manual',
  });
  const raw = res.headers.get('set-cookie') || '';
  const m = /qayd_session=([^;]+)/.exec(raw);
  if (!m) throw new Error(`no session for ${email}: ${res.status}`);
  return m[1];
};

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 1000 });

for (const lang of ['ar', 'en']) {
  for (const theme of ['console', 'console-light']) {
    for (const [kind, plan] of [['form', 'pro'], ['refused', 'starter']]) {
      const value = await signup(`${kind}-${plan}-${lang}-${theme}@shot.example`, plan, `${kind} ${plan} ${lang}`);
      await p.setCookie({ name: 'qayd_session', value, domain: '127.0.0.1', path: '/' });
      await p.setCookie({ name: 'qayd_theme', value: theme, domain: '127.0.0.1', path: '/' });
      await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/companies/new')}`, { waitUntil: 'networkidle0' });
      await p.goto(`${base}/companies/new`, { waitUntil: 'networkidle0' });
      const info = await p.evaluate(() => ({
        hasForm: !!document.querySelector('form[action="/companies/new"]'),
        theme: document.documentElement.dataset.theme,
        dir: document.documentElement.dir,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        line: (document.querySelector('main') || document.body).innerText.replace(/\s+/g, ' ').slice(0, 150),
      }));
      await p.screenshot({ path: `/downloads/qayd-companies-${kind}-${lang}-${theme}.png` });
      console.log(JSON.stringify({ lang, theme, kind, ...info }));
      await p.deleteCookie({ name: 'qayd_session', domain: '127.0.0.1', path: '/' });
    }
  }
}
await b.close();
