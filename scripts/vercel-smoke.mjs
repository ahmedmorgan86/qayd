#!/usr/bin/env node
// Proves the Vercel entry point answers without binding a port: it imports api/index.js
// with VERCEL=1 (so the app never calls listen) and drives the exported handler with a
// request object shaped like the one the Node runtime passes in.
//
//   DATABASE_URL=postgres://... node scripts/vercel-smoke.mjs
process.env.VERCEL = '1';

const { default: handler } = await import('../api/index.js');

let finish;
const done = new Promise((resolve) => { finish = resolve; });
const res = {
  statusCode: 0,
  headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  writeHead(status, headers = {}) { this.statusCode = status; Object.assign(this.headers, headers); },
  write(chunk) { this.body = (this.body || '') + chunk; },
  end(body) { this.body = (this.body || '') + (body == null ? '' : String(body)); finish(this); },
};

const req = { url: '/?lang=en', method: 'GET', headers: { host: 'localhost' }, on() {}, destroy() {} };
handler(req, res);
const timeout = new Promise((r) => setTimeout(() => r(res), 15000));

const out = await Promise.race([done, timeout]);
const body = out.body || '';
const ok = out.statusCode === 200 && /Qayd|قيد/.test(body) && body.length > 1000;
console.log(`status ${out.statusCode}, ${body.length} bytes, port bound: no`);
console.log(ok ? 'vercel entry: ok' : 'vercel entry: FAILED');
process.exit(ok ? 0 : 1);
