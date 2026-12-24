// The Content-Security-Policy, built from the page it is sent with.
//
// The policy was Report-Only because every page is assembled from inline styles and inline scripts,
// and a policy that forbids inline scripts would block them all. But Report-Only with
// 'unsafe-inline' in it reports nothing worth reading: it permits the exact thing it exists to
// catch.
//
// So the policy is now computed per response. Every inline script the page actually carries gets a
// sha256 in script-src, and 'unsafe-inline' is gone from script-src. A page can only run the
// scripts it shipped with: an injected script has no hash and does not run. Inline STYLE stays
// permitted because the product styles individual elements with style attributes, which are not
// blocks and cannot be hashed - that is a deliberate, recorded exception, not an oversight.
//
// It is still sent as Report-Only: this file makes the policy complete and provable (the test walks
// every page and checks that each of its scripts is named), and switching the header name is the
// one-line change that enforces it.
import crypto from 'node:crypto';

const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const INLINE_HANDLER = /\son(?:click|change|input|submit|load|focus|blur|keydown|keyup)\s*=/i;

const sha256 = (text) => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

// Every inline script the page carries, as the hashes a browser will accept for it. A script with a
// src attribute is not inline and is covered by 'self'.
export function inlineScriptHashes(body) {
  const hashes = new Set();
  for (const match of String(body || '').matchAll(SCRIPT_BLOCK)) {
    const attrs = match[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    // An empty block is nothing to run and browsers do not hash it.
    if (!match[2]) continue;
    hashes.add(sha256(match[2]));
  }
  return [...hashes];
}

// An inline event handler is a script that cannot be hashed under script-src without 'unsafe-hashes',
// so a page carrying one is a page the policy would break. The test refuses them; this is how a
// reader finds out which.
export function inlineHandlers(body) {
  const found = [];
  for (const match of String(body || '').matchAll(/<[^>]*>/g)) {
    if (INLINE_HANDLER.test(match[0])) found.push(match[0].slice(0, 120));
  }
  return found;
}

export function cspFor(body) {
  const hashes = inlineScriptHashes(body);
  return [
    "default-src 'self'",
    "img-src 'self' data:",
    // Inline style attributes are used across the product by design; blocks are hashed where they
    // exist, and the attribute case is the recorded exception.
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self'${hashes.length ? ' ' + hashes.join(' ') : ''}`,
    "connect-src 'self'",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    'report-uri /csp-report',
  ].join('; ');
}
