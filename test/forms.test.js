// Rule four: a form that refuses a value says so at the field that holds it, not only in a banner
// at the top of the page. A banner on a long form tells the user something is wrong and then makes
// them hunt; the message belongs within reach of the control it is about.
//
// Each case posts one bad value to a real form, follows the redirect the app actually issues, and
// checks three things in the page that comes back: the control is marked invalid, the sentence sits
// immediately after that control, and the same sentence is still in the summary at the top.
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-forms-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const port = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const url = (p) => `http://127.0.0.1:${port}${p}`;

const get = async (p) => (await fetch(url(p))).text();

// The app answers a failed form with a redirect carrying the sentence and the field it belongs to;
// following it is what a browser does, so the test reads the page the user would land on.
async function post(p, body) {
  const res = await fetch(url(p), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
  return { status: res.status, html: await res.text(), finalUrl: res.url };
}

// The sentence must sit inside the field that owns it: same block, immediately after the control.
function assertMessageAtField(html, field, where) {
  const at = html.indexOf(`name="${field}"`);
  assert.ok(at > -1, `${where}: ${field} is on the page`);
  const tagStart = html.lastIndexOf('<', at);
  const tagEnd = html.indexOf('>', at) + 1;
  const tag = html.slice(tagStart, tagEnd);
  assert.match(tag, /aria-invalid="true"/, `${where}: ${field} is marked invalid`);
  assert.match(tag, /aria-describedby="ferr-/, `${where}: ${field} points at its message`);
  const near = html.slice(tagEnd, tagEnd + 240);
  const m = near.match(/class="field-err"[^>]*>([^<]+)</);
  assert.ok(m, `${where}: a message follows ${field} in the same block`);
  const sentence = m[1].trim();
  assert.ok(sentence.length > 0, `${where}: the message is not empty`);
  const summaryAt = html.indexOf(sentence);
  assert.ok(summaryAt > -1 && summaryAt < at, `${where}: the summary at the top still carries the sentence`);
  return sentence;
}

// No other field wears the message: a wrong value marks the field it is in, not the whole form.
function assertOnlyOneFieldMessage(html, where) {
  assert.equal((html.match(/class="field-err"/g) || []).length, 1, `${where}: exactly one field shows the message`);
}

const firstOption = (html, name) => {
  const at = html.indexOf(`name="${name}"`);
  assert.ok(at > -1, `${name} select is on the page`);
  const tail = html.slice(at, html.indexOf('</select>', at));
  const m = tail.match(/value="(\d+)"/);
  assert.ok(m, `${name} has at least one option`);
  return m[1];
};

test('an account with a bad code says so at the code field', async () => {
  const { html } = await post('/accounts', { code: '1A', type: 'asset', name_ar: 'حساب اختبار', name_en: 'Test' });
  assertMessageAtField(html, 'code', 'accounts');
  assertOnlyOneFieldMessage(html, 'accounts');
});

test('an account with no Arabic name says so at the name field', async () => {
  const { html } = await post('/accounts', { code: '4411', type: 'asset', name_ar: '', name_en: 'Test' });
  assertMessageAtField(html, 'name_ar', 'accounts name');
});

test('an item with no Arabic name says so at the name field', async () => {
  const { html } = await post('/items', { code: 'QA-1', name_ar: '', unit: 'قطعة', price: '10', cost: '5', tax_code: 'VAT14' });
  assertMessageAtField(html, 'name_ar', 'items');
  assertOnlyOneFieldMessage(html, 'items');
});

test('a branch with no Arabic name says so at the name field', async () => {
  const { html } = await post('/inventory/branch', { code: 'T1', name_ar: '', name_en: 'Test branch' });
  assertMessageAtField(html, 'name_ar', 'branch');
});

test('a stock movement of zero says so at the quantity field', async () => {
  const page = await get('/inventory');
  const item = firstOption(page, 'item_id');
  const { html } = await post('/inventory/move', {
    item_id: item, branch_id: firstOption(page, 'branch_id'), kind: 'in', ref_type: 'opening',
    quantity: '0', unit_cost: '0', moved_on: '17/12/2026', note: 'test',
  });
  assertMessageAtField(html, 'quantity', 'stock movement');
});

test('an employee with no gross says so at the gross field', async () => {
  const { html } = await post('/payroll/employee', { code: 'EMP-T1', name_ar: 'موظف اختبار', gross: '0' });
  assertMessageAtField(html, 'gross', 'payroll employee');
});

// The payroll run is not covered here on purpose: with the rates unconfirmed it refuses before it
// ever looks at the month, so a bad month cannot be reached from a form until the rates are in.

test('a cost centre with no Arabic name says so at the name field', async () => {
  const { html } = await post('/cost-centers', { code: 'TCC', name_ar: '', name_en: 'Test centre' });
  assertMessageAtField(html, 'name_ar', 'cost centre');
});

test('a party with a malformed registration number says so at the RIN field', async () => {
  const { html } = await post('/partners', { kind: 'customer', name_ar: 'طرف اختبار', rin: '123' });
  assertMessageAtField(html, 'rin', 'partners');
});

test('a journal entry with an impossible date says so at the date field', async () => {
  // The form carries a token and the route requires one; this case is about the date field.
  const { html } = await post('/entries', { date: 'not-a-date', memo: 'اختبار', account_code: ACCOUNTS.cash, debit: '10', credit: '', client_token: randomUUID() });
  assertMessageAtField(html, 'date', 'entry');
});

test('an invoice with an impossible issue date says so at the issue date', async () => {
  const page = await get('/invoices/new');
  const partner = firstOption(page, 'partner_id');
  const item = firstOption(page, 'item_id');
  const { html } = await post('/invoices', {
    partner_id: partner, issue_date: 'not-a-date',
    item_id: item, description: '', qty: '1', price: '10', discount: '0', tax_code_id: firstOption(page, 'tax_code_id'),
  });
  assertMessageAtField(html, 'issue_date', 'invoice');
});

// The invitation form renders only for someone who may manage people, so a test without a session
// cannot reach it; its handler names the email field and the same shared rule places the message.

test('a company with a malformed registration number says so at the RIN field', async () => {
  const { html } = await post('/settings/company', { name_ar: 'شركة النيل للتجارة والتوريدات', rin: '123' });
  assertMessageAtField(html, 'rin', 'settings company');
});

test('a company with no Arabic name says so at the name field', async () => {
  const { html } = await post('/settings/company', { name_ar: '', rin: '100200300' });
  assertMessageAtField(html, 'name_ar', 'settings company name');
});

test('an empty cart puts its message on the cart', async () => {
  const { html } = await post('/pos/sell', { payload: '[]', partner_id: '1', branch_id: '1', method: 'cash', cart_token: 'forms-cart-1' });
  const at = html.indexOf('data-field="lines"');
  assert.ok(at > -1, 'the cart is marked as the field');
  assert.match(html.slice(at, at + 300), /class="field-err"[^>]*>[^<]+</, 'the message sits at the cart');
});

// What the authority requires of the issuer cannot be blank on a document: the activity code, the
// branch, and the address. Each refusal names its own field.
test('a company with no activity code says so at the activity code', async () => {
  const { html } = await post('/settings/company', { name_ar: 'شركة النيل للتجارة والتوريدات', activity_code: '' });
  assertMessageAtField(html, 'activity_code', 'settings activity code');
});

test('a company with no street says so at the street field', async () => {
  const { html } = await post('/settings/company', { name_ar: 'شركة النيل للتجارة والتوريدات', street: '' });
  assertMessageAtField(html, 'street', 'settings street');
});

test('a company with an activity code that is not a number says so there', async () => {
  const { html } = await post('/settings/company', { name_ar: 'شركة النيل للتجارة والتوريدات', activity_code: 'AB12' });
  assertMessageAtField(html, 'activity_code', 'settings activity code format');
});

test('an unbalanced entry puts its message on the lines, not on a field that is fine', async () => {
  const { html } = await post('/entries', {
    date: '17/12/2026', memo: 'قيد غير متوازن', account_code: [ACCOUNTS.cash, ACCOUNTS.sales], debit: ['10', ''], credit: ['', '5'],
    client_token: randomUUID(),
  });
  const at = html.indexOf('data-field="lines"');
  assert.ok(at > -1, 'the lines block is marked');
  const near = html.slice(at, at + 300);
  assert.match(near, /class="field-err"[^>]*>[^<]+</, 'the message sits at the lines');
  assert.equal((html.match(/class="field-err"/g) || []).length, 1, 'and not against a field that is fine');
});

test('the browser and the server word an unbalanced entry the same way', async () => {
  const { unbalancedParts, unbalancedText } = await import('../src/ledger.js');
  // One source: the server's refusal, and the sentence the form assembles, are built from the same
  // three pieces. If either side ever gets its own copy, this fails.
  for (const lang of ['ar', 'en']) {
    const p = unbalancedParts(lang);
    const built = p.pre + '100.00' + p.mid + '50.00' + p.post;
    assert.equal(built, unbalancedText(lang, 10000, 5000), `${lang}: the two sentences differ`);
  }
  assert.match(unbalancedText('ar', 10000, 5000), /^القيد غير متوازن: مدين 100\.00 ودائن 50\.00$/);
  assert.match(unbalancedText('en', 10000, 5000), /^Entry is not balanced: debit 100\.00 vs credit 50\.00$/);
  // The form carries those pieces to the page, and the server's own throw uses the helper.
  const page = fs.readFileSync(new URL('../src/pages-core.js', import.meta.url), 'utf8');
  const ledger = fs.readFileSync(new URL('../src/ledger.js', import.meta.url), 'utf8');
  assert.match(page, /data-unbalanced="\$\{esc\(JSON\.stringify\(parts\)\)\}"/, 'the form ships the pieces');
  assert.match(ledger, /new DomainError\('unbalanced', unbalancedText\('ar'/, 'the server uses the helper');
  assert.ok(!/القيد غير متوازن/.test(page), 'the form does not carry a second copy of the wording');
});
