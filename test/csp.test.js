// The policy is only worth having if it names every script the page ships. This walks the pages and
// checks exactly that: each inline script on a page is one of the hashes in that page's own header,
// and no page carries an inline event handler the policy could not allow.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-csp-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const C = await import('../src/csp.js');

test('an inline script is named by its own hash, and unsafe-inline is gone from script-src', () => {
  const body = '<div></div><script>console.log(1)</script><script src="/app.js"></script>';
  const policy = C.cspFor(body);
  assert.match(policy, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
  assert.ok(!/script-src[^;]*unsafe-inline/.test(policy), 'script-src must not permit any inline script');
  // A script with a src is covered by 'self' and is not hashed.
  assert.equal(C.inlineScriptHashes(body).length, 1);
  // The style exception is deliberate and stays visible in the policy itself.
  assert.match(policy, /style-src 'self' 'unsafe-inline'/);
});

test('two different scripts get two different hashes, and the same script twice gets one', () => {
  const a = C.inlineScriptHashes('<script>a()</script><script>b()</script><script>a()</script>');
  assert.equal(a.length, 2);
});

test('an inline event handler is reported, because no hash can allow it', () => {
  assert.equal(C.inlineHandlers('<button onclick="window.print()">x</button>').length, 1);
  assert.equal(C.inlineHandlers('<button data-print>x</button>').length, 0);
});

test('every page the gate walks names all of its own scripts', async () => {
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const jar = new Map();
  const cookie = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const remember = (res) => {
    for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
      const [pair] = c.split(';');
      const [k, ...rest] = pair.split('=');
      jar.set(k, rest.join('='));
    }
  };
  const signin = await fetch(`${base}/signin`, { redirect: 'manual' });
  remember(signin);
  const page = await signin.text();
  const token = (page.match(/name="csrf" value="([^"]+)"/) || [])[1] || '';
  const res = await fetch(`${base}/signin`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: cookie() },
    body: new URLSearchParams({ email: 'shot@qayd.example', password: 'a-long-password', csrf: token }).toString(),
  });
  remember(res);
  const paths = ['/', '/invoices', '/settings', '/pos', '/reports/vat'];
  let checked = 0;
  for (const p of paths) {
    const r = await fetch(base + p, { headers: { cookie: cookie() }, redirect: 'manual' });
    if (r.status !== 200) continue;
    remember(r);
    const html = await r.text();
    // The header is enforcing now, so the name is the plain one; the test reads it the same way it
    // would read a report-only one.
    const header = r.headers.get('content-security-policy') || r.headers.get('content-security-policy-report-only') || '';
    assert.ok(header, `${p} answers without a policy`);
    for (const hash of C.inlineScriptHashes(html)) {
      assert.ok(header.includes(hash), `${p} ships a script its own policy does not name: ${hash}`);
    }
    assert.deepEqual(C.inlineHandlers(html), [], `${p} carries an inline handler the policy cannot allow`);
    checked += 1;
  }
  assert.ok(checked >= 3, `only ${checked} pages were actually measured`);
});

test('the till receipt carries the same delegated print button as the other printable pages', async () => {
  const { receiptBody } = await import('../src/pages-pos.js');
  const html = receiptBody({ lang: 'ar', company: { name_ar: 'شركة', rin: '1' }, doc: { doc_no: 'INV-1', issue_datetime: '2026-12-24T00:00:00Z', total_cents: 100, tax_cents: 14, subtotal_cents: 86, status: 'issued' }, lines: [], payment: { method: 'cash', amount_cents: 100 } });
  assert.match(html, /data-print/, 'the receipt has a print control');
  assert.ok(!/onclick=/.test(html), 'and it is not an inline handler the policy cannot allow');
  const hashes = C.inlineScriptHashes(html);
  assert.equal(hashes.length, 1, 'the receipt ships one inline script, the delegated one');
  assert.ok(C.cspFor(html).includes(hashes[0]), 'and the policy names it');
});
