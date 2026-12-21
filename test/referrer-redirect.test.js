// A refused form goes back to the page it came from, and the referer is how it knows. The referer is
// the browser's to set, so following it blindly turned the product into a hand-off: a link to our own
// form carrying `Referer: https://elsewhere.example/x` sent the person to that site the moment the
// form was refused, with our name on the click that did it.
//
// Only a same-host path is followed now. The two places that used the header are checked here, because
// a helper that is fixed in one call site and not the other is the same defect twice.
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-referrer-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const EVIL = 'https://elsewhere.example/steal';

test('a refused form does not follow a referer from another site', { timeout: 30000 }, async () => {
  const res = await fetch(`${base()}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'referrer@qayd.example', password: 'referrer-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const cookie = res.headers.getSetCookie().map((c) => String(c).split(';')[0]).join('; ');

  // A form that fails: one line is not an entry. The route answers with a redirect carrying the error.
  const body = new URLSearchParams({ date: '2027-12-15', memo: 'سطر واحد', client_token: randomUUID() });
  body.append('account_code', '1100');
  body.append('debit', '100.00');
  body.append('credit', '');
  body.append('description', 'سطر');
  const bad = await fetch(`${base()}/entries`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, Referer: EVIL },
    body: body.toString(),
  });
  assert.equal(bad.status, 302);
  const back = bad.headers.get('location') || '';
  assert.ok(back.startsWith('/'), `the refusal sent the browser off this site: ${back}`);
  assert.doesNotMatch(back, /elsewhere\.example/, `the refusal followed a referer from another site: ${back}`);
  assert.match(back, /err=/, 'the refusal still carries its message');

  // The same header on the theme switch.
  const swap = await fetch(`${base()}/switch?theme=console`, {
    redirect: 'manual', headers: { Cookie: cookie, Referer: EVIL },
  });
  const to = swap.headers.get('location') || '';
  assert.doesNotMatch(to, /elsewhere\.example/, `the theme switch followed a referer from another site: ${to}`);

  // And a referer from this site is still followed, because that is the ordinary case.
  const here = await fetch(`${base()}/switch?theme=console`, {
    redirect: 'manual', headers: { Cookie: cookie, Referer: `${base()}/reports/vat` },
  });
  assert.equal(here.headers.get('location'), '/reports/vat', 'a same-site referer is still the way back');
});
