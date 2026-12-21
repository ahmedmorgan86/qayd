#!/usr/bin/env node
// What to check after a deploy, in one command, with a number on every line.
//
//   node scripts/verify-live.mjs --base https://qayd-w27m.onrender.com --expect-sha <sha> \
//        --email probe-proof-mxuarjnz@example.invalid --password <from the vault>
//
// Every check runs even when an earlier one failed, because one run has to give the whole picture:
// stopping at the first failure hides whether the rest of the deploy is sound. The exit code is 1 if
// any check failed.
//
// What this cannot see from outside: the triggers themselves. A trigger that refuses an UPDATE has no
// read route, and firing one to prove it exists would write to the books. The objects are covered by
// /api/health, which lists every migration object it cannot find; a 200 with an empty
// missing_schema_objects is the outside evidence that 007, 008 and 010 landed.
const args = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i > -1 && args[i + 1] ? args[i + 1] : fallback;
};

const BASE = (arg('base') || 'https://qayd-w27m.onrender.com').replace(/\/$/, '');
const EXPECT_SHA = arg('expect-sha');
const EMAIL = arg('email') || 'probe-proof-mxuarjnz@example.invalid';
const PASSWORD = arg('password') || process.env.QAYD_PROBE_PASSWORD;
const INVOICE_AMOUNT = Number(arg('amount') || 100);
const HTTPS = BASE.startsWith('https://');
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

const results = [];
const check = async (name, fn) => {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`ok   ${name}: ${detail}`);
  } catch (err) {
    const detail = String((err && err.message) || err);
    results.push({ name, ok: false, detail });
    console.log(`FAIL ${name}: ${detail}`);
  }
};

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach((one) => body.append(k, one));
    else body.append(k, v);
  }
  return body.toString();
};
const token = () => `verify-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

let cookie = '';
const get = (path, headers = {}) => fetch(`${BASE}${path}`, { redirect: 'manual', headers: { ...headers, ...(cookie ? { cookie } : {}) } });
const post = (path, fields, headers = {}) => fetch(`${BASE}${path}`, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}), ...headers },
  body: form(fields),
});

await check('version', async () => {
  const res = await get('/api/version');
  const body = await res.json();
  const served = String(body.commit || '');
  if (EXPECT_SHA && !served.startsWith(EXPECT_SHA)) {
    throw new Error(`serving ${served}, expected ${EXPECT_SHA}`);
  }
  return EXPECT_SHA ? `${served} (expected ${EXPECT_SHA})` : `${served} (no expected sha given)`;
});

await check('health', async () => {
  const res = await get('/api/health');
  const body = await res.json();
  const missing = (body.missing_schema_objects || []).length;
  if (res.status !== 200 || body.ok !== true || body.blocking !== 'none') {
    throw new Error(`status ${res.status}, ok=${body.ok}, blocking=${body.blocking}, missing objects ${missing}`);
  }
  return `status ${res.status}, ok=true, blocking=none, missing objects ${missing}`;
});

await check('sign in as the probe', async () => {
  if (!PASSWORD) throw new Error('no password: pass --password or set QAYD_PROBE_PASSWORD');
  const res = await post('/signin', { email: EMAIL, password: PASSWORD });
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')];
  cookie = (set || []).filter(Boolean).map((c) => String(c).split(';')[0]).join('; ');
  if (res.status !== 302 || !/qayd_session=/.test(cookie)) {
    throw new Error(`status ${res.status}, session cookie ${cookie ? 'present' : 'missing'}`);
  }
  return `status ${res.status}, session cookie present`;
});

await check('/shift answers', async () => {
  const res = await get('/shift');
  if (res.status !== 200) throw new Error(`status ${res.status}`);
  const html = await res.text();
  if (/Server error/i.test(html)) throw new Error('the page rendered a server error');
  return `status 200, ${html.length} bytes`;
});

// One invoice, reused. A verification script that makes a new invoice every run leaves a hundred behind
// it and turns the probe company into noise, so the run finds the invoice it made last time and only
// makes another when that one is paid. The partner is the marker: it is created once, by name, and
// every verification invoice belongs to it.
const kpi = (html, label) => {
  const m = html.match(new RegExp(`class="k">${label}</div><div class="v">(-?[0-9][0-9,]*\\.[0-9]{2})`));
  return m ? Number(m[1].replace(/,/g, '')) : null;
};

const PROBE_PARTNER = 'فحص النشر';
const INVOICE_CAP = 20;
let invoiceId = 0;
const invoiceIdsOn = (html) => [...new Set([...html.matchAll(/\/invoices\/(\d+)/g)].map((m) => Number(m[1])))];

await check('find or make the verification invoice', async () => {
  // The verification partner, by name, made once.
  const partnersHtml = await (await get('/partners')).text();
  let partner = null;
  for (const m of partnersHtml.matchAll(/\/partners\/(\d+)/g)) {
    const page = await (await get(`/partners/${m[1]}`)).text();
    if (page.includes(PROBE_PARTNER)) { partner = m[1]; break; }
  }
  if (!partner) {
    const made = await post('/partners', { name_ar: PROBE_PARTNER, kind: 'customer' });
    if (made.status !== 302 || /err=/.test(decodeURIComponent(made.headers.get('location') || ''))) {
      throw new Error(`adding the verification partner answered ${made.status} ${decodeURIComponent(made.headers.get('location') || '')}`);
    }
    const after = await (await get('/partners')).text();
    for (const m of after.matchAll(/\/partners\/(\d+)/g)) {
      const page = await (await get(`/partners/${m[1]}`)).text();
      if (page.includes(PROBE_PARTNER)) { partner = m[1]; break; }
    }
  }
  if (!partner) throw new Error('the verification partner did not appear on /partners');

  // Its invoices, newest first: the first one with something still owed is reused as it is.
  const partnerPage = await (await get(`/partners/${partner}`)).text();
  const mine = invoiceIdsOn(partnerPage).reverse();
  for (const id of mine) {
    const page = await (await get(`/invoices/${id}`)).text();
    const left = kpi(page, 'المتبقي');
    if (left != null && left >= 1) {
      invoiceId = id;
      return `reused invoice ${id} (${left.toFixed(2)} still owed), ${mine.length} verification invoice(s) so far`;
    }
  }
  if (mine.length >= INVOICE_CAP) {
    throw new Error(`the probe company holds ${mine.length} verification invoices (cap ${INVOICE_CAP}); clean up before running again`);
  }
  // The tax code is a row in the company's own table, so it is read from the form rather than
  // assumed: an id that is not this company's is a refusal, not a default.
  const formPage = await (await get('/invoices/new')).text();
  const tax = (formPage.match(/<select name="tax_code_id"[^>]*>\s*<option value="(\d+)"/) || [])[1];
  if (!tax) throw new Error('no tax code on the invoice form to use');
  // One line, sent as the form sends it: the route reads each field as a list, so a line with no
  // item_id at all is a line the form never saw and the invoice comes back empty.
  const created = await post('/invoices', {
    partner_id: partner, issue_date: today, item_id: '', description: 'verify-live', qty: '1',
    price: INVOICE_AMOUNT.toFixed(2), discount: '0', tax_code_id: tax,
  });
  const location = created.headers.get('location') || '';
  const id = Number((location.match(/\/invoices\/(\d+)/) || [])[1]);
  if (created.status !== 302 || !id) throw new Error(`create answered ${created.status} ${location}`);
  invoiceId = id;
  const issued = await post(`/documents/${id}/issue`, {});
  if (issued.status !== 302 || /err=/.test(decodeURIComponent(issued.headers.get('location') || ''))) {
    throw new Error(`issue answered ${issued.status} ${decodeURIComponent(issued.headers.get('location') || '')}`);
  }
  return `made and issued invoice ${id} (${mine.length + 1} verification invoice(s) so far)`;
});

const needInvoice = () => {
  if (!invoiceId) throw new Error('no invoice was created, so this check measured nothing');
};

await check('a payment with no token is refused', async () => {
  needInvoice();
  const res = await post(`/documents/${invoiceId}/pay`, { amount: '1.00', method: 'cash' }, { Accept: 'application/json' });
  const body = await res.text();
  if (res.status !== 400 || !/token_required/.test(body)) {
    throw new Error(`status ${res.status}, body ${body.slice(0, 120)}`);
  }
  return `status ${res.status}, token_required`;
});

await check('a payment with a token is recorded', async () => {
  needInvoice();
  const before = await (await get(`/invoices/${invoiceId}`)).text();
  const res = await post(`/documents/${invoiceId}/pay`, {
    amount: '1.00', method: 'cash', token: token(),
  });
  const where = decodeURIComponent(res.headers.get('location') || '');
  if (res.status !== 302 || /err=/.test(where)) throw new Error(`status ${res.status} ${where.slice(0, 160)}`);
  const after = await (await get(`/invoices/${invoiceId}`)).text();
  const beforePaid = kpi(before, 'مدفوع');
  const afterPaid = kpi(after, 'مدفوع');
  const beforeLeft = kpi(before, 'المتبقي');
  const afterLeft = kpi(after, 'المتبقي');
  if (beforePaid == null || afterPaid == null || beforeLeft == null || afterLeft == null) {
    throw new Error(`could not read the figures: paid ${beforePaid} -> ${afterPaid}, remaining ${beforeLeft} -> ${afterLeft}`);
  }
  if (afterPaid !== beforePaid + 1) throw new Error(`paid went ${beforePaid} -> ${afterPaid}, expected +1.00`);
  if (afterLeft !== beforeLeft - 1) throw new Error(`remaining went ${beforeLeft} -> ${afterLeft}, expected -1.00`);
  return `status 302, paid ${beforePaid} -> ${afterPaid}, remaining ${beforeLeft} -> ${afterLeft}`;
});

await check('the six objects the migrations add', async () => {
  needInvoice();
  // What is visible from outside: the health answer's missing list, plus the one object whose absence
  // has a behaviour - payment_tokens, whose guard refuses a replay.
  const health = await (await get('/api/health')).json();
  const missing = health.missing_schema_objects || [];
  if (missing.length) throw new Error(`health lists missing objects: ${missing.join('; ').slice(0, 200)}`);
  const first = token();
  const a = await post(`/documents/${invoiceId}/pay`, { amount: '1.00', method: 'cash', token: first }, { Accept: 'application/json' });
  const b = await post(`/documents/${invoiceId}/pay`, { amount: '1.00', method: 'cash', token: first }, { Accept: 'application/json' });
  const body = await b.text();
  if (!(b.status === 409 && /already_recorded/.test(body))) {
    throw new Error(`the replay answered ${b.status} ${body.slice(0, 120)} (first ${a.status})`);
  }
  return `health missing 0; replay refused 409 already_recorded`;
});

await check('the referer is not a destination', async () => {
  const evil = await get('/switch?theme=console', { Referer: 'https://example.org/' });
  const to = evil.headers.get('location') || '';
  if (/example\.org/.test(to)) throw new Error(`sent the browser to ${to}`);
  const ours = await get('/switch?theme=console', { Referer: `${BASE}/reports/vat` });
  const back = ours.headers.get('location') || '';
  if (!back.startsWith('/reports/vat')) throw new Error(`a same-site referer went to ${back}`);
  return `external referer -> ${to}; same-site -> ${back}`;
});

await check('the security headers', async () => {
  const res = await get('/landing');
  const need = {
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
  };
  for (const [name, want] of Object.entries(need)) {
    const got = res.headers.get(name);
    if (got !== want) throw new Error(`${name}: ${got}`);
  }
  const hsts = res.headers.get('strict-transport-security');
  // HSTS only means anything over TLS; asking a plain-http instance for it would be a check that
  // can only ever fail, and asking it to be absent would be a check that measures nothing.
  if (HTTPS && !hsts) throw new Error('no Strict-Transport-Security on an https response');
  const csp = res.headers.get('content-security-policy-report-only') || res.headers.get('content-security-policy') || '';
  if (!/frame-ancestors 'none'/.test(csp)) throw new Error('no frame-ancestors in the CSP');
  return `XFO DENY, nosniff, Referrer-Policy same-origin, HSTS ${hsts || 'not asked for over http'}, CSP frame-ancestors 'none'`;
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} checks, ${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  console.log('failed:');
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
  process.exit(1);
}
