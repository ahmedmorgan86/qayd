// The record of a company deletion is written inside that company's tenant, and the company is gone
// from every list the platform page can read. So the row existed and no screen could reach it: the
// audit log filtered by the session's companies, and /platform no longer offered the id. This walks
// the way the operator actually does it - delete, then follow the link on the confirmation - and
// requires the delete row to be on the page that comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-deltrail-${Date.now()}.db`);
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
import { withPlatform } from './support/tenant.js';
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = `http://127.0.0.1:${mod.server.address().port}`;
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});
const get = (p, cookie) => fetch(base + p, { headers: cookie ? { cookie } : {}, redirect: 'manual' });

const owner = await post('/signup', { name: 'أحمد', company: 'الشركة الأم', email: 'plat@qayd.example', password: 'plat-password-1' });
assert.equal(owner.status, 302);
await db.prepare("UPDATE users SET is_platform_owner = 1 WHERE email = 'plat@qayd.example'").run();
const session = cookieOf(await post('/signin', { email: 'plat@qayd.example', password: 'plat-password-1' }));
assert.ok(session, 'the platform owner could not sign in');

test('the platform owner can reach the trail of a company it just deleted', async () => {
  const made = await post('/platform/new', { name_ar: 'شركة تتحذف', name_en: 'Doomed Co', rin: '123456789', activity_code: '62010' }, session);
  assert.equal(made.status, 302, `creating a company answered ${made.status}`);
  // A platform owner's question about a company that is about to be deleted: the row is read through
  // the grant the policy names for it, not from inside a tenant the test does not have yet.
  const row = await withPlatform(db, () => db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة تتحذف'").get());
  assert.ok(row, 'the company was not created');
  const id = Number(row.id);

  const deleted = await post('/platform/company/delete', { company_id: String(id), confirm_name: 'شركة تتحذف' }, session);
  assert.equal(deleted.status, 302, `deleting answered ${deleted.status}`);
  const back = String(deleted.headers.get('location'));
  assert.match(back, new RegExp(`deleted=${id}`), `the confirmation carries no link to the trail: ${back}`);

  const platform = await get(back, session);
  assert.equal(platform.status, 200, `the confirmation page answered ${platform.status}`);
  const platformHtml = await platform.text();
  assert.match(platformHtml, new RegExp(`/audit\\?company=${id}`), 'the confirmation page offers no link to the deleted company trail');

  const trail = await get(`/audit?company=${id}`, session);
  assert.equal(trail.status, 200, `the trail answered ${trail.status}`);
  const html = await trail.text();
  assert.match(html, /companies/, 'the trail does not mention the company record');
  assert.match(html, /delete|حذف/, 'the trail does not show the delete action');
});
