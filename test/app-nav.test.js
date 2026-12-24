// The navigation layer swaps <main> instead of reloading the document. What can go wrong without a
// browser is the marking: a control that must rebuild the session - signing out, switching company -
// has to say so, and every other form must not, or a press that should reload quietly keeps a stale
// page. That is what this checks, on the pages the server actually renders.
//
// The behaviour itself (a link leaves the DOM in place, a marked control reloads) needs a browser
// and is measured by scripts/measure-nav2.mjs and by the ui gate, which walks every page at both
// widths in both languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createCompany } from './support/tenant.js';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-nav-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { NAV_JS } = await import('../src/app-nav.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const get = async (u) => (await fetch(`${base()}${u}`, { redirect: 'manual' })).text();

// A company has to exist before a page can be rendered: on Postgres there is no demo seed, and the
// request answers "no company seeded" before it reaches the navigation. No user is made, so the
// installation is still in its first-run state and every page stays open, which is what these
// checks are about.
await createCompany(mod.db, { name_ar: 'شركة التنقل', name_en: 'Nav Co' });

test('the layer is on the page, and it knows the two rules it must not break', () => {
  assert.match(NAV_JS, /__qaydNav/, 'it refuses to attach twice');
  assert.match(NAV_JS, /data-full-nav/, 'a control can opt out');
  assert.match(NAV_JS, /defaultPrevented/, 'a page handler that took the submit keeps it');
  assert.match(NAV_JS, /text\/html/, 'a response that is not HTML is a real navigation');
  assert.match(NAV_JS, /multipart/, 'a file upload is a real navigation');
});

test('signing out is marked as a full reload, on both frames', async () => {
  for (const route of ['/invoices', '/settings']) {
    const html = await get(route);
    assert.match(html, /<form[^>]+action="\/signout"[^>]*data-full-nav/, `${route}: sign out must rebuild the session`);
  }
});

test('switching company is marked as a full reload', async () => {
  const html = await get('/invoices');
  for (const m of html.matchAll(/<a[^>]+href="\/switch\?company=\d+"[^>]*>/g)) {
    assert.match(m[0], /data-full-nav/, 'a company switch must reload the document');
  }
});

test('nothing else opts out of the layer by accident', async () => {
  // One page with many forms: a form that quietly gained the marker would reload the document and
  // look like the layer had stopped working, which is the failure nobody would think to look for.
  const html = await get('/invoices');
  const marked = [...html.matchAll(/<form[^>]*data-full-nav[^>]*>/g)].map((m) => m[0]);
  assert.ok(marked.length >= 1, 'the sign-out form is there');
  for (const tag of marked) assert.match(tag, /action="\/signout"/, `only sign out reloads: ${tag.slice(0, 80)}`);
});
