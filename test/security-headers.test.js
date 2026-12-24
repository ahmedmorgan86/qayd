// The headers a browser needs from the server, because a page cannot set them for itself: no frame
// (clickjacking on an owner's buttons), no type sniffing, no referer to other origins, no device
// permissions. The verifier measured the live site on 21 Dec and found none of them, so an iframe on
// any other site could put a Qayd page under its own buttons.
//
// The CSP is Report-Only in this release: every page here is built with inline styles and inline
// scripts, and enforcing before the report is empty would break screens in production to prove a
// point. What is asserted here is that the policy is sent, that it names frame-ancestors 'none', and
// that the report endpoint answers instead of erroring.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-headers-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = () => `http://127.0.0.1:${mod.server.address().port}`;

test('every answer carries the security headers, and HSTS only over https', { timeout: 30000 }, async () => {
  const page = await fetch(`${base()}/landing`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-frame-options'), 'DENY', 'the page can be framed');
  // Enforcing since 2026-12-24: the policy names every script the page ships, so it can be enforced
  // without breaking a screen. Both names are accepted here so the assertion is about the policy,
  // not about which header carries it.
  assert.match(page.headers.get('content-security-policy') || page.headers.get('content-security-policy-report-only') || '',
    /frame-ancestors 'none'/, 'no CSP is sent, so nothing reports a framing attempt');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  assert.match(page.headers.get('permissions-policy') || '', /camera=\(\)/);
  assert.equal(page.headers.get('strict-transport-security'), null, 'HSTS was sent over plain http');

  // The same page behind the proxy, which is how it reaches a browser in production.
  const https = await fetch(`${base()}/landing`, { headers: { 'x-forwarded-proto': 'https' } });
  // A year, not five minutes: a browser that saw five minutes once a week had forgotten it in
  // between, so the fence protected almost nothing. preload is deliberately absent - it ships the
  // value inside browsers, and taking it back is not in our hands.
  const hsts = https.headers.get('strict-transport-security') || '';
  assert.match(hsts, /max-age=31536000/, `HSTS is too short to protect anything: "${hsts}"`);
  assert.match(hsts, /includeSubDomains/, 'HSTS does not cover the subdomains');
  assert.doesNotMatch(hsts, /preload/, 'preload was shipped without a way to take it back');

  // And the JSON answers carry them too: a header that only the HTML pages have is half a fence.
  const health = await fetch(`${base()}/api/health`);
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
});

test('a preflight is answered, not broken', { timeout: 30000 }, async () => {
  const res = await fetch(`${base()}/api/health`, { method: 'OPTIONS' });
  assert.equal(res.status, 204, `OPTIONS answered ${res.status}`);
  assert.match(res.headers.get('allow') || '', /GET/);
});

test('a CSP report is accepted and answered', { timeout: 30000 }, async () => {
  const res = await fetch(`${base()}/csp-report`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 'csp-report': { 'violated-directive': 'script-src', 'document-uri': 'https://qayd.example/' } }),
  });
  assert.equal(res.status, 204, `the report endpoint answered ${res.status}`);
});
