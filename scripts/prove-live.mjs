#!/usr/bin/env node
// What the live service is actually serving, checked from outside it: which commit, which screens
// answer, whether the sidebar carries the links to them, and whether the dashboard and the income
// statement open on the same month.
//
//   QAYD_PROBE_EMAIL=... QAYD_PROBE_PASSWORD=... node scripts/prove-live.mjs https://qayd-w27m.onrender.com
//
// It prints one line per check and exits non-zero if any of them fails, so it can be run by hand and
// by a wake without a human reading the output. Nothing here writes to the product: it signs in as a
// probe company and reads pages.
const base = (process.argv[2] || process.env.QAYD_LIVE || '').replace(/\/+$/, '');
const email = process.env.QAYD_PROBE_EMAIL || '';
const password = process.env.QAYD_PROBE_PASSWORD || '';
if (!base) {
  console.error('usage: node scripts/prove-live.mjs https://host  (with QAYD_PROBE_EMAIL and QAYD_PROBE_PASSWORD)');
  process.exit(2);
}

let failed = 0;
const line = (ok, what, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ` — ${detail}` : ''}`);
};

const version = await (await fetch(`${base}/api/version?t=${Date.now()}`)).json();
line(true, 'version', `${version.commit.slice(0, 7)} on ${version.branch}`);

const health = await (await fetch(`${base}/api/health?t=${Date.now()}`)).json();
line(health.ok === true && health.blocking === 'none', 'health', `blocking ${health.blocking}`);
// A green health that compared no views is not the check that would have caught the stale
// v_documents. The count is read, not assumed: zero means the view check did not run.
line(Number(health.views_checked) > 0, 'views compared', `${health.views_checked} view(s)`);

const jar = new Map();
const cookie = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
const remember = (res) => {
  for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
    const [pair] = c.split(';');
    const [k, ...rest] = pair.split('=');
    jar.set(k, rest.join('='));
  }
};
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const get = async (path) => {
  const res = await fetch(base + path, { headers: { cookie: cookie() }, redirect: 'manual' });
  remember(res);
  return res;
};

if (email && password) {
  const signin = await fetch(`${base}/signin`, form({ email, password }));
  remember(signin);
  line(signin.status === 302 && cookie().includes('qayd_session'), 'signed in', `status ${signin.status}`);
}

// The screens that were built and then not linked anywhere. Each has to answer and each has to be in
// the sidebar of the signed-in application.
const SCREENS = ['/banks', '/currencies', '/stocktake', '/recurring', '/fifo', '/manufacturing', '/projects'];
const home = await get('/currencies');
const homeHtml = await home.text();
line(home.status === 200, 'GET /currencies', `status ${home.status}`);
for (const href of SCREENS) {
  const res = await get(href);
  const html = await res.text();
  line(res.status === 200, `GET ${href}`, `status ${res.status}`);
  line(homeHtml.includes(`href="${href}"`), `sidebar links to ${href}`);
}

// The month a screen opens on. The dashboard and the income statement have to agree, one of them has
// to mark the month as chosen, and neither may open on a month in the future.
const chosenIn = (html, id) => {
  const re = id
    ? new RegExp(`<select[^>]*id="${id}"[^>]*>([\\s\\S]*?)</select>`)
    : /<select[^>]*name="period"[^>]*>([\s\S]*?)<\/select>/;
  const m = html.match(re);
  if (!m) return null;
  const c = m[1].match(/<option value="([^"]*)"[^>]*selected/);
  return c ? c[1] : null;
};
const nowMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit' }).format(new Date());
const dash = await (await get('/')).text();
const income = await (await get('/reports/income')).text();
const dashMonth = chosenIn(dash, 'dash-period');
const incomeMonth = chosenIn(income, null);
line(Boolean(dashMonth), 'the dashboard marks a month as chosen', dashMonth || 'none');
line(Boolean(incomeMonth), 'the income statement marks a month as chosen', incomeMonth || 'none');
line(dashMonth === incomeMonth, 'the two screens agree on the month', `${dashMonth} vs ${incomeMonth}`);
line(dashMonth === nowMonth, 'and it is this month in Cairo', `${dashMonth} vs ${nowMonth}`);

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
