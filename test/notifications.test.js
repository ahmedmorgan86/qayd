// Notifications are records. This holds them to that: a real event writes one, the count
// the bell shows is a count of unread rows, opening the list shows the records themselves,
// marking one read clears exactly that one, and one person never sees another's.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

const dbFile = path.join(os.tmpdir(), `qayd-notif-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
// The server keeps the process alive, so a file that starts it has to stop it: without this
// the tests all pass and the runner never exits, which reads as a hang.
test.after(() => { try { mod.server.closeAllConnections?.(); mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields, cookie) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (cookie) headers.cookie = cookie;
  return { method: 'POST', headers, body: body.toString(), redirect: 'manual' };
};

const owner = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة النيل', email: 'owner@nile.example', password: 'a-long-password', plan: 'growth' }));
const ownerCookie = cookieOf(owner);
assert.equal(owner.status, 302);

const rowsFor = async (cookie) => (await (await fetch(base + '/notifications', { headers: { cookie } })).text());

test('a new invoice writes a notification record for the other people in the company', async () => {
  // a second person in the company, so there is somebody to notify
  const mate = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة دلتا', email: 'mate@nile.example', password: 'a-long-password' }));
  assert.equal(mate.status, 302);
  const mateId = (await mod.db.prepare('SELECT id FROM users WHERE email = ?').get('mate@nile.example')).id;
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  // The membership is written inside the company it belongs to: the row is tenant-scoped, and
  // the database refuses a membership written from another company's session.
  const { setTenant } = await import('../src/db.js');
  await setTenant(mod.db, company.id);
  await mod.db.prepare('INSERT INTO memberships (user_id, company_id, role, created_at) VALUES (?, ?, ?, ?)')
    .run(mateId, company.id, 'accountant', new Date().toISOString());
  const partner = await fetch(base + '/partners', form({ kind: 'customer', name_ar: 'شركة الأمل' }, ownerCookie));
  assert.equal(partner.status, 302);

  const newest = await mod.db.prepare('SELECT id FROM partners WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company.id);
  // a company created by a sign-up has the default accounts but no tax code yet
  let tax = await mod.db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(company.id);
  if (!tax) {
    await mod.db.prepare(`INSERT INTO tax_codes (company_id, code, eta_type, name_ar, name_en, rate_bp, effective_from)
        VALUES (?, 'VAT14', 'T1', 'ض.ق.م 14%', 'VAT 14%', 1400, '2026-01-01')`).run(company.id);
    tax = await mod.db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(company.id);
  }
  const doc = await fetch(base + '/invoices', form({
    partner_id: String(newest.id), item_id: '', tax_code_id: String(tax.id),
    issue_date: '2026-12-16', description: 'خدمة', qty: '1', price: '100',
  }, ownerCookie));
  assert.ok([302, 200].includes(doc.status));
  assert.doesNotMatch(String(doc.headers.get('location') || ''), /err=/, `the invoice was saved: ${decodeURIComponent(String(doc.headers.get('location') || ''))}`);

  const all = await mod.db.prepare('SELECT kind, ref, read_at FROM notifications WHERE company_id = ?').all(company.id);
  const kinds = all.map((r) => r.kind).sort();
  assert.ok(kinds.includes('partner'), 'the new customer wrote a record');
  assert.ok(kinds.includes('invoice'), 'the new invoice wrote a record');
  assert.equal(all.filter((r) => !r.read_at).length, all.length, 'every new record starts unread');
  // the actor is never notified of their own action
  const mine = await mod.db.prepare('SELECT count(*) AS n FROM notifications WHERE user_id = (SELECT id FROM users WHERE email = ?)').get('owner@nile.example');
  assert.equal(Number(mine.n), 0, 'the person who did it is not notified of it');
  // The list escapes what it shows, so a body carrying markup would appear as markup.
  const bodies = await mod.db.prepare('SELECT body_ar, body_en FROM notifications WHERE company_id = ?').all(company.id);
  for (const b of bodies) {
    assert.doesNotMatch(b.body_ar, /[<>]/, 'an Arabic body carries no markup');
    assert.doesNotMatch(b.body_en, /[<>]/, 'an English body carries no markup');
  }
});

test('a new member joining is a notification, and one event never notifies twice', async () => {
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  const before = Number((await mod.db.prepare('SELECT count(*) AS n FROM notifications WHERE company_id = ? AND kind = ?').get(company.id, 'member')).n);
  const join = await fetch(base + '/people/add', form({ email: 'mate@nile.example', role: 'accountant' }, ownerCookie));
  assert.equal(join.status, 302);
  const after = Number((await mod.db.prepare('SELECT count(*) AS n FROM notifications WHERE company_id = ? AND kind = ?').get(company.id, 'member')).n);
  assert.equal(after, before + 1, 'joining wrote one record');
  const again = await fetch(base + '/people/add', form({ email: 'mate@nile.example', role: 'accountant' }, ownerCookie));
  assert.equal(again.status, 302);
  const twice = Number((await mod.db.prepare('SELECT count(*) AS n FROM notifications WHERE company_id = ? AND kind = ?').get(company.id, 'member')).n);
  assert.equal(twice, after, 'the same event does not notify again');
});

test('the bell counts unread records, and the list shows the records', async () => {
  const home = await (await fetch(base + '/', { headers: { cookie: ownerCookie } })).text();
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  const mateId = (await mod.db.prepare('SELECT id FROM users WHERE email = ?').get('mate@nile.example')).id;
  const unread = Number((await mod.db.prepare('SELECT count(*) AS n FROM notifications WHERE company_id = ? AND user_id = ? AND read_at IS NULL').get(company.id, mateId)).n);
  assert.ok(unread > 0, 'there is something unread for that person');
  // the bell's number in the page for that person is that count
  const mateSignin = await fetch(base + '/signin', form({ email: 'mate@nile.example', password: 'a-long-password' }));
  const mateCookie = cookieOf(mateSignin);
  const mateHome = await (await fetch(base + '/', { headers: { cookie: mateCookie } })).text();
  assert.match(mateHome, new RegExp(`class="tb-badge">${unread}<`), 'the badge is the unread count');
  const list = await (await fetch(base + '/notifications', { headers: { cookie: mateCookie } })).text();
  assert.match(list, /فاتورة بيع جديدة|عميل جديد|عضو جديد في الشركة/, 'the list shows what happened');
  assert.match(mateHome, /href="\/notifications"/, 'the bell opens the list');
});

test('marking read clears exactly that record, and mark-all clears the rest', async () => {
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  const mateId = (await mod.db.prepare('SELECT id FROM users WHERE email = ?').get('mate@nile.example')).id;
  const mateCookie = cookieOf(await fetch(base + '/signin', form({ email: 'mate@nile.example', password: 'a-long-password' })));
  // Opening the list clears this person's records, so an earlier test may have left none unread.
  await mod.db.prepare('UPDATE notifications SET read_at = NULL WHERE company_id = ? AND user_id = ?').run(company.id, mateId);
  const one = await mod.db.prepare('SELECT id FROM notifications WHERE company_id = ? AND user_id = ? AND read_at IS NULL ORDER BY id LIMIT 1').get(company.id, mateId);
  const read = await fetch(base + '/notifications/read', form({ id: String(one.id) }, mateCookie));
  assert.equal(read.status, 302);
  const row = await mod.db.prepare('SELECT read_at FROM notifications WHERE id = ?').get(one.id);
  assert.ok(row.read_at, 'that record is read');
  const left = Number((await mod.db.prepare('SELECT count(*) AS n FROM notifications WHERE company_id = ? AND user_id = ? AND read_at IS NULL').get(company.id, mateId)).n);
  assert.ok(left > 0, 'the other records are untouched');
  const all = await fetch(base + '/notifications/read-all', form({}, mateCookie));
  assert.equal(all.status, 302);
  const none = Number((await mod.db.prepare('SELECT count(*) AS n FROM notifications WHERE company_id = ? AND user_id = ? AND read_at IS NULL').get(company.id, mateId)).n);
  assert.equal(none, 0, 'mark all clears the count');
  const home = await (await fetch(base + '/', { headers: { cookie: mateCookie } })).text();
  assert.doesNotMatch(home, /class="tb-badge"/, 'no badge when nothing is unread');
});

// The bell counts records the person has not looked at. Opening the list is looking at them, so the
// badge is gone on the very next render - proved by reading the next page, not by a state flag.
test('opening the notifications list clears the badge', async () => {
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  const mateId = (await mod.db.prepare('SELECT id FROM users WHERE email = ?').get('mate@nile.example')).id;
  const mateCookie = cookieOf(await fetch(base + '/signin', form({ email: 'mate@nile.example', password: 'a-long-password' })));
  await mod.db.prepare('UPDATE notifications SET read_at = NULL WHERE company_id = ? AND user_id = ?').run(company.id, mateId);
  const before = await (await fetch(base + '/', { headers: { cookie: mateCookie } })).text();
  assert.match(before, /class="tb-badge"/, 'the bell shows a count to start with');
  const list = await (await fetch(base + '/notifications', { headers: { cookie: mateCookie } })).text();
  assert.doesNotMatch(list, /class="tb-badge"/, 'the list itself no longer shows a count');
  const after = await (await fetch(base + '/', { headers: { cookie: mateCookie } })).text();
  assert.doesNotMatch(after, /class="tb-badge"/, 'and the next screen has no badge');
  const left = Number((await mod.db.prepare('SELECT count(*) AS n FROM notifications WHERE company_id = ? AND user_id = ? AND read_at IS NULL').get(company.id, mateId)).n);
  assert.equal(left, 0, 'every record that was listed is read');
});

test('one person cannot mark another person\'s notification read', async () => {
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  const mateId = (await mod.db.prepare('SELECT id FROM users WHERE email = ?').get('mate@nile.example')).id;
  await mod.db.prepare("UPDATE notifications SET read_at = NULL WHERE company_id = ? AND user_id = ?").run(company.id, mateId);
  const target = await mod.db.prepare('SELECT id FROM notifications WHERE company_id = ? AND user_id = ? LIMIT 1').get(company.id, mateId);
  // the owner posts the mate's notification id
  const out = await fetch(base + '/notifications/read', form({ id: String(target.id) }, ownerCookie));
  assert.equal(out.status, 302);
  const row = await mod.db.prepare('SELECT read_at FROM notifications WHERE id = ?').get(target.id);
  assert.equal(row.read_at, null, 'it stayed unread for its owner');
});

test('the filing deadline follows the Tax Authority rule and becomes one record', async () => {
  const { deadlineFor, daysUntil, syncDeadlines, DEADLINE_WINDOW_DAYS } = await import('../src/notifications.js');
  // The rule from eta.gov.eg: filed monthly, due during the month after the tax period.
  assert.equal(deadlineFor('2026-09').toISOString().slice(0, 10), '2026-10-31');
  assert.equal(deadlineFor('2026-12').toISOString().slice(0, 10), '2027-01-31');
  assert.equal(deadlineFor('2027-01').toISOString().slice(0, 10), '2027-02-28');
  assert.equal(deadlineFor('2027-02').toISOString().slice(0, 10), '2027-03-31');
  assert.equal(daysUntil(deadlineFor('2026-09'), new Date('2026-10-17T10:00:00Z')), 14);

  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النيل'").get();
  const mateId = (await mod.db.prepare('SELECT id FROM users WHERE email = ?').get('mate@nile.example')).id;
  // far from the deadline: nothing is written
  const far = await syncDeadlines(mod.db, company.id, [mateId], '2026-12', new Date('2026-10-01T10:00:00Z'));
  assert.equal(far, 0, 'no record when the deadline is months away');
  // inside the window: one record, and the same filing does not notify twice
  const near = await syncDeadlines(mod.db, company.id, [mateId], '2026-09', new Date('2026-10-17T10:00:00Z'));
  assert.equal(near, 1, 'one record when the deadline is inside the window');
  const again = await syncDeadlines(mod.db, company.id, [mateId], '2026-09', new Date('2026-10-18T10:00:00Z'));
  assert.equal(again, 0, 'the same filing never notifies twice');
  const row = await mod.db.prepare("SELECT title_ar, body_ar FROM notifications WHERE company_id = ? AND user_id = ? AND kind = 'tax_deadline'").get(company.id, mateId);
  assert.ok(row, 'the record exists');
  assert.match(row.body_ar, /2026-10-31/, 'the body carries the real due date');
  assert.match(row.body_ar, /14 يوم|باقي 13 يوم|باقي/, 'the body carries the days left');
  assert.ok(DEADLINE_WINDOW_DAYS === 14);
});
