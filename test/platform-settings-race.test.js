// The platform page reads every company's settings in one pass, and it used to do it with
// Promise.all: three getSetting calls started together, each of which sets the tenant before it
// reads. On one connection - which is what a request holds - the three interleave, the last tenant
// set wins for every read, and the page shows one company's plan on every card. Measured on the live
// installation on 21 Dec: companies 11, 12 and 14, none of which has a single settings row, all
// showed "Pro plan · Trial ends 04/01/2027".
//
// A single company read in a clean context cannot see this, which is why the isolation test passed
// while the page was wrong. This one asks the page itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-platform-race-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const post = (p, fields, cookie) => {
  const f = form(fields);
  if (cookie) f.headers.cookie = cookie;
  return fetch(base + p, f);
};

test('every card on the platform page carries its own company\'s settings', { timeout: 30000 }, async () => {
  // Three companies, one owner. The owner signs up first and is promoted; the other two sign up
  // afterwards so they are the newest rows.
  const owner = await post('/signup', { name: 'أحمد', company: 'شركة النيل', email: 'race-owner@qayd.example', password: 'race-owner-1' });
  assert.equal(owner.status, 302);
  const cookie = (owner.headers.get('set-cookie') || '').split(';')[0];
  await db.prepare("UPDATE users SET is_platform_owner = 1 WHERE email = 'race-owner@qayd.example'").run();
  for (const [name, email] of [['شركة دلتا', 'race-b@qayd.example'], ['شركة أسوان', 'race-c@qayd.example']]) {
    const r = await post('/signup', { name: 'سمير', company: name, email, password: 'race-long-password' });
    assert.equal(r.status, 302);
  }
  // The three newest companies are the three the three sign-ups just made.
  const all = (await db.prepare('SELECT id FROM companies ORDER BY id').all()).map((r) => Number(r.id));
  const ids = all.slice(-3);
  assert.equal(ids.length, 3, 'three companies are needed for this test');
  const paid = ids[0];
  // Signup gives every company a trial, so the two that must read as empty are emptied first - the
  // same shape as the three companies on the live installation, which were made by hand.
  for (const id of ids.slice(1)) {
    await setTenant(db, id);
    await db.prepare('DELETE FROM company_settings WHERE company_id = ?').run(id);
    // The trial is a row of its own now, so emptying the settings no longer empties the trial. A
    // company with nothing at all has neither.
    await db.prepare('DELETE FROM trials WHERE company_id = ?').run(id);
  }
  // One company with a plan; the other two have nothing at all.
  await setTenant(db, paid);
  await L.setSetting(db, paid, 'plan', 'pro');
  await L.setSetting(db, paid, 'trial_ends_at', '2027-01-04');
  await db.prepare(`INSERT INTO trials (company_id, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT (company_id) DO UPDATE SET ends_at = excluded.ends_at`)
    .run(paid, '2026-12-21', '2027-01-04', new Date().toISOString());

  const page = await fetch(`${base}/platform`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(page.status, 200);
  const html = await page.text();
  // The state the card is drawn from, not the words: the page speaks Arabic by default, and a test
  // that counts an English phrase would pass by finding nothing.
  const count = (re) => (html.match(re) || []).length;
  const trial = count(/data-sub-state="trial"/g);
  const untracked = count(/data-sub-state="untracked"/g);
  assert.equal(trial, 1, `the trial is drawn on ${trial} cards, not one`);
  // Every company on the page except the one with a record: the page lists the whole installation.
  assert.equal(untracked, all.length - 1, `${untracked} of ${all.length} cards say "no subscription record", not ${all.length - 1}`);

});
