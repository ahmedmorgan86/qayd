// The cash drawer: one shift at a time, expected = float plus cash in, and a difference that
// cannot be closed without a reason.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-shift-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_SEED = '1';
process.env.QAYD_BACKUP_SCHEDULE = 'off';
delete process.env.DATABASE_URL;

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const S = await import('../src/shift.js');
const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');

const COMPANY = 1;
before(async () => { await setTenant(db, COMPANY); });

after(async () => {
  try { await db.close?.(); } catch { /* gone */ }
  mod.server.closeAllConnections?.();
  await new Promise((r) => mod.server.close(r));
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

const post = (p, fields) => fetch(base + p, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
});

async function cashPayment(amountCents, method = 'cash') {
  const partner = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code)
                                    VALUES (?, 'customer', 'عميل', 'Customer', '123456789', '4669')`).run(COMPANY);
  const tax = await db.prepare("SELECT id FROM tax_codes WHERE company_id = ? AND code = 'VAT14'").get(COMPANY);
  const draftId = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice', partner_id: Number(partner.lastInsertRowid), issue_datetime: new Date().toISOString(),
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: amountCents, tax_code_id: tax.id }],
  }, 'owner');
  await L.issueDocument(db, COMPANY, draftId, 'owner');
  // The account follows the method here: cash into النقدية, a card into البنوك. The drawer counts
  // the account, so the fixture has to post the way a real collection does.
  const { ACCOUNTS } = await import('../src/accounts.js');
  const account = method === 'cash' ? ACCOUNTS.cash : ACCOUNTS.banks;
  await db.prepare(`INSERT INTO payments (company_id, document_id, paid_on, method, account_code, amount_cents, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(COMPANY, draftId, new Date().toISOString().slice(0, 10), method, account, amountCents, new Date().toISOString());
  return draftId;
}

test('a shift opens with a float, and a second one is refused', async () => {
  const id = await S.openShift(db, COMPANY, { openingCents: 50000 });
  assert.ok(id > 0);
  const open = await S.currentShift(db, COMPANY);
  assert.equal(Number(open.opening_cents), 50000);
  await assert.rejects(() => S.openShift(db, COMPANY, { openingCents: 100 }),
    (err) => err.code === 'shift_already_open');
});

test('expected is the float plus cash in, and card money is not in the drawer', async () => {
  const open = await S.currentShift(db, COMPANY);
  await cashPayment(30000, 'cash');
  await cashPayment(20000, 'card');
  const totals = await S.shiftTotals(db, COMPANY, open);
  assert.equal(totals.cashIn, 30000);
  assert.equal(totals.otherIn, 20000);
  assert.equal(totals.expectedCents, 80000);
  assert.ok(totals.movements.length >= 2);
});

test('a difference cannot be closed without a reason', async () => {
  const open = await S.currentShift(db, COMPANY);
  await assert.rejects(() => S.closeShift(db, COMPANY, { id: open.id, countedCents: 70000 }),
    (err) => err.code === 'shift_note_required');
  const stillOpen = await S.currentShift(db, COMPANY);
  assert.ok(stillOpen, 'the shift is still open after the refusal');
});

test('closing keeps both numbers and the difference', async () => {
  const open = await S.currentShift(db, COMPANY);
  const done = await S.closeShift(db, COMPANY, { id: open.id, countedCents: 78000, note: 'بقشيش مش مسجل' });
  assert.equal(done.expectedCents, 80000);
  assert.equal(done.countedCents, 78000);
  assert.equal(done.differenceCents, -2000);
  const closed = await S.listShifts(db, COMPANY);
  assert.equal(closed[0].status, 'closed');
  assert.equal(Number(closed[0].difference_cents), -2000);
  assert.equal(closed[0].note, 'بقشيش مش مسجل');
  assert.equal(await S.currentShift(db, COMPANY), undefined);
});

test('the drawer can be opened again after a close, and starts from zero', async () => {
  const id = await S.openShift(db, COMPANY, { openingCents: 0 });
  const open = await S.currentShift(db, COMPANY);
  assert.equal(Number(open.id), id);
  const totals = await S.shiftTotals(db, COMPANY, open);
  assert.equal(totals.cashIn, 0, 'the previous shift\'s cash is not carried into this one');
  await S.closeShift(db, COMPANY, { id, countedCents: 0 });
});

test('the screen opens a shift and closes it over HTTP', async () => {
  const page = await fetch(`${base}/shift`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /افتح وردية/);
  assert.match(html, /ورديات سابقة/);

  const opened = await post('/shift/open', { opening: '250.00' });
  assert.equal(opened.status, 302);
  const afterOpen = await (await fetch(`${base}/shift`)).text();
  assert.match(afterOpen, /وردية مفتوحة/);
  assert.match(afterOpen, /250\.00/);

  const openRow = await S.currentShift(db, COMPANY);
  const closed = await post('/shift/close', { id: String(openRow.id), counted: '250.00', note: '' });
  assert.equal(closed.status, 302);
  const afterClose = await (await fetch(`${base}/shift`)).text();
  assert.match(afterClose, /وردية مفتوحة|افتح وردية/);
});

// ---- who may touch the drawer

const Perm = await import('../src/permissions.js');
const Auth = await import('../src/auth.js');

async function makeUser(role, email) {
  const info = await db.prepare(`INSERT INTO users (email, name, password_hash, is_platform_owner, created_at)
                                 VALUES (?, ?, 'x', 0, ?)`).run(email, role, new Date().toISOString());
  const userId = Number(info.lastInsertRowid);
  await setTenant(db, COMPANY);
  await db.prepare(`INSERT INTO memberships (user_id, company_id, role, perms, created_at)
                    VALUES (?, ?, ?, NULL, ?)`).run(userId, COMPANY, role, new Date().toISOString());
  const { token } = await Auth.createSession(db, userId);
  return { userId, cookie: `qayd_session=${token}` };
}

const postAs = (cookie, p, fields) => fetch(base + p, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
  body: new URLSearchParams(fields).toString(),
});

test('the drawer is a permission of its own, given to a cashier and not to a viewer', () => {
  const cashier = Perm.defaultPerms('cashier');
  assert.equal(Perm.can(cashier, 'cash', 'view'), true);
  assert.equal(Perm.can(cashier, 'cash', 'create'), true, 'a cashier can open a shift');
  assert.equal(Perm.can(cashier, 'cash', 'edit'), true, 'and close it');
  const viewer = Perm.defaultPerms('viewer');
  assert.equal(Perm.can(viewer, 'cash', 'create'), false);
  assert.equal(Perm.areaFor('/shift/close'), 'cash');
  assert.equal(Perm.actionFor('POST', '/shift/close'), 'edit');
  assert.equal(Perm.actionFor('POST', '/shift/open'), 'create');
});

test('a cashier opens and closes the drawer, and is still refused anywhere else', async () => {
  const cashier = await makeUser('cashier', `cashier-${Date.now()}@example.com`);
  const opened = await postAs(cashier.cookie, '/shift/open', { opening: '100.00' });
  assert.equal(opened.status, 302, 'a cashier may open a shift');
  const openRow = await S.currentShift(db, COMPANY);
  assert.ok(openRow, 'the shift is open');
  const closed = await postAs(cashier.cookie, '/shift/close', { id: String(openRow.id), counted: '100.00', note: '' });
  assert.equal(closed.status, 302, 'a cashier may close a shift');

  // A cashier has no settings permission at all, so this is the same floor everyone else has.
  const elsewhere = await postAs(cashier.cookie, '/settings/company', { name_ar: 'س', name_en: 'S', rin: '123456789', activity_code: '4669', branch_id: '0' });
  assert.equal(elsewhere.status, 403, 'the exception covers the drawer and nothing else');
});

test('a viewer cannot touch the drawer', async () => {
  const viewer = await makeUser('viewer', `viewer-${Date.now()}@example.com`);
  const res = await postAs(viewer.cookie, '/shift/open', { opening: '10.00' });
  assert.equal(res.status, 403);
});

test('opening and closing are written to the audit log with the difference', async () => {
  const rows = await db.prepare(`SELECT action, actor, at, details FROM audit_log
                                  WHERE company_id = ? AND entity = 'cash_shift' ORDER BY id`).all(COMPANY);
  assert.ok(rows.length >= 2, 'the drawer has history');
  const close = rows.filter((r) => r.action === 'close').pop();
  const details = JSON.parse(close.details);
  assert.equal(typeof details.expected_cents, 'number');
  assert.equal(typeof details.counted_cents, 'number');
  assert.equal(typeof details.difference_cents, 'number');
  assert.ok(close.at);
  const people = await fetch(`${base}/people`);
  const html = await people.text();
  assert.match(html, /فتح وردية|إقفال وردية/, 'the history reads as words on the people screen');
});

test('the account decides what is in the drawer, not the method label', async () => {
  // A collection labelled cash but posted to another account never entered this drawer, and one
  // labelled card but posted to the cash account did. The label is what a person picked; the
  // account is where the money went.
  const { ACCOUNTS } = await import('../src/accounts.js');
  const { default: Shift } = { default: await import('../src/shift.js') };
  // This test needs a shift that is open now, so it opens its own if the earlier ones left none.
  let shift = await db.prepare('SELECT * FROM cash_shifts WHERE company_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1').get(COMPANY);
  if (!shift) {
    const id = await Shift.openShift(db, COMPANY, { openingCents: 0, actor: 'owner' });
    shift = await db.prepare('SELECT * FROM cash_shifts WHERE company_id = ? AND id = ?').get(COMPANY, id);
  }
  const partner = await db.prepare("SELECT id FROM partners WHERE company_id = ? AND kind = 'customer' LIMIT 1").get(COMPANY);
  const tax = await db.prepare("SELECT id FROM tax_codes WHERE company_id = ? AND code = 'VAT14'").get(COMPANY);
  const draft = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice', partner_id: Number(partner.id), issue_datetime: new Date().toISOString(),
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: tax.id }],
  }, 'owner');
  await L.issueDocument(db, COMPANY, draft, 'owner');
  const before = (await Shift.shiftTotals(db, COMPANY, shift)).cashIn;
  // labelled cash, posted to the bank account: not in the drawer
  await db.prepare(`INSERT INTO payments (company_id, document_id, paid_on, method, account_code, amount_cents, created_at)
                    VALUES (?, ?, ?, 'cash', ?, 7000, ?)`)
    .run(COMPANY, draft, new Date().toISOString().slice(0, 10), ACCOUNTS.banks, new Date().toISOString());
  assert.equal((await Shift.shiftTotals(db, COMPANY, shift)).cashIn, before, 'a cash label on a bank account is not cash in the drawer');
  // labelled card, posted to the cash account: in the drawer
  await db.prepare(`INSERT INTO payments (company_id, document_id, paid_on, method, account_code, amount_cents, created_at)
                    VALUES (?, ?, ?, 'card', ?, 9000, ?)`)
    .run(COMPANY, draft, new Date().toISOString().slice(0, 10), ACCOUNTS.cash, new Date().toISOString());
  assert.equal((await Shift.shiftTotals(db, COMPANY, shift)).cashIn, before + 9000, 'money in the cash account is cash');
});
