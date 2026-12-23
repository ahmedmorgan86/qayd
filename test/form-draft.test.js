// A form that refuses one value must not throw away the rest.
//
// This is the defect Ahmed named in GymEG («الدفع الزيادة بيفضي الفورم»): one wrong field, and the
// twenty lines around it are gone. Here the refusal is real - the server refuses, redirects to the
// page that holds the fields, and the page comes back carrying what was typed. The tests post a bad
// value to a real form, follow the redirect the app actually issues, and read the page a person lands
// on. Nothing here greps the source: if the values do not come back, the assertion fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-draft-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
const { valuesOf } = await import('../src/form-draft.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;

test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const get = async (p) => (await fetch(base + p)).text();
// A line is several fields with the same name, the way a browser sends them: the form's own arrays,
// not one comma-joined string.
const encode = (body) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(body)) {
    if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
    else q.append(k, v);
  }
  return q.toString();
};
const post = async (p, body) => {
  const res = await fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: encode(body),
  });
  return { status: res.status, html: await res.text(), finalUrl: res.url };
};

const firstOption = (html, name) => {
  const at = html.indexOf(`name="${name}"`);
  assert.ok(at > -1, `${name} is on the form`);
  const tail = html.slice(at, html.indexOf('</select>', at));
  const m = tail.match(/value="(\d+)"/);
  assert.ok(m, `${name} has an option`);
  return m[1];
};
const fieldValue = (html, name) => {
  const at = html.indexOf(`name="${name}"`);
  if (at === -1) return null;
  const tag = html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1);
  const m = tag.match(/value="([^"]*)"/);
  return m ? m[1] : '';
};
const selectedOption = (html, name, after = '') => {
  const from = after ? html.indexOf(after) : 0;
  const at = html.indexOf(`name="${name}"`, from > -1 ? from : 0);
  const tail = html.slice(at, html.indexOf('</select>', at));
  const m = tail.match(/<option value="([^"]*)" selected/);
  return m ? m[1] : null;
};

test('a refused invoice comes back with its lines, its partner, its date and its notes', async () => {
  const form = await get('/invoices/new');
  const partner = firstOption(form, 'partner_id');
  const item = firstOption(form, 'item_id');
  // A date the ledger refuses: 31 February is not a day, and the whole form used to come back empty.
  const { status, html, finalUrl } = await post('/invoices', {
    partner_id: partner,
    issue_date: '31/02/2027',
    notes: 'ملاحظة اتكتبت ومش عايز أكتبها تاني',
    item_id: [item, item],
    description: ['بند أول', 'بند تاني'],
    qty: ['3', '2'],
    price: ['125.50', '80'],
    discount: ['0.00', '5.00'],
    tax_code_id: ['1', '1'],
  });
  assert.equal(status, 200);
  assert.match(finalUrl, /\/invoices\/new\?err=/, 'the refusal lands on the page that holds the fields');
  assert.match(finalUrl, /draft=/, 'and carries a key for what was typed');
  assert.equal(selectedOption(html, 'partner_id'), partner, 'the customer is still chosen');
  assert.equal(fieldValue(html, 'issue_date'), '31/02/2027', 'the date is still there to correct');
  assert.equal(fieldValue(html, 'notes'), 'ملاحظة اتكتبت ومش عايز أكتبها تاني', 'the notes survived');
  // The empty row in the page's own <template> is not a line that came back.
  const descriptions = [...html.matchAll(/name="description"[^>]*value="([^"]*)"/g)].map((m) => m[1]).filter(Boolean);
  assert.deepEqual(descriptions, ['بند أول', 'بند تاني'], 'both lines came back, in order');
  const qty = [...html.matchAll(/name="qty"[^>]*value="([^"]*)"/g)].map((m) => m[1]).slice(0, 2);
  assert.deepEqual(qty, ['3', '2'], 'with their quantities');
  const price = [...html.matchAll(/name="price"[^>]*value="([^"]*)"/g)].map((m) => m[1]).slice(0, 2);
  assert.deepEqual(price, ['125.50', '80'], 'and their prices');
});

test('a refused journal entry comes back with its rows and its memo', async () => {
  const form = await get('/entries/new');
  const code = (form.match(/<option value="([\d]+)"[^>]*>/) || [])[1];
  assert.ok(code, 'the form has an account');
  const { html, finalUrl } = await post('/entries', {
    client_token: 'draft-test-1',
    date: '31/02/2027',
    memo: 'بيان القيد اللي مش عايز أكتبه تاني',
    account_code: [code, code, ''],
    debit: ['250', '', ''],
    credit: ['', '200', ''],
    cost_center: ['', '', ''],
    description: ['سطر أول', 'سطر تاني', ''],
  });
  assert.match(finalUrl, /\/entries\/new\?err=/, 'back on the entry form');
  assert.equal(fieldValue(html, 'memo'), 'بيان القيد اللي مش عايز أكتبه تاني');
  assert.equal(fieldValue(html, 'date'), '31/02/2027');
  const debit = [...html.matchAll(/name="debit"[^>]*value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(debit.filter(Boolean), ['250'], 'the amount that was typed is still on its row');
  const credit = [...html.matchAll(/name="credit"[^>]*value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(credit.filter(Boolean), ['200']);
  const desc = [...html.matchAll(/name="description"[^>]*value="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(desc.includes('سطر أول') && desc.includes('سطر تاني'), 'both descriptions are back');
});

test('a refused party comes back with its names and its registration number', async () => {
  const { html, finalUrl } = await post('/partners', {
    kind: 'supplier', name_ar: 'مورد اختبار', name_en: 'Test Supplier', rin: '12',
  });
  assert.match(finalUrl, /\/partners\?err=/, 'back on the parties page');
  assert.equal(fieldValue(html, 'name_ar'), 'مورد اختبار');
  assert.equal(fieldValue(html, 'name_en'), 'Test Supplier');
  assert.equal(fieldValue(html, 'rin'), '12', 'the number that was wrong is there to fix');
  assert.equal(selectedOption(html, 'kind'), 'supplier', 'and the kind stayed a supplier');
});

test('a refused item comes back with its code and its price', async () => {
  const { html, finalUrl } = await post('/items', {
    code: 'QA-DRAFT-1', name_ar: '', name_en: 'Draft item', unit: 'قطعة', price: '42.75', cost: '20', tax_code: 'VAT14',
  });
  assert.match(finalUrl, /\/items\?err=/, 'back on the items page');
  assert.equal(fieldValue(html, 'code'), 'QA-DRAFT-1');
  assert.equal(fieldValue(html, 'name_en'), 'Draft item');
  assert.equal(fieldValue(html, 'price'), '42.75');
});

test('a password or a code never crosses into the draft', () => {
  const kept = valuesOf({
    name_ar: 'شركة', password: 'hunter2', new_password: 'x', pin: '1234',
    client_token: 'abc', confirm: 'yes', otp: '654321', api_secret: 's',
  });
  assert.deepEqual(Object.keys(kept), ['name_ar'], 'only what a person would type again');
});

test('a draft is used once: a reload after the message is a fresh form', async () => {
  const form = await get('/invoices/new');
  const partner = firstOption(form, 'partner_id');
  const item = firstOption(form, 'item_id');
  const first = await post('/invoices', {
    partner_id: partner, issue_date: '31/02/2027', notes: 'مرة واحدة',
    item_id: [item], description: ['بند'], qty: ['1'], price: ['10'], discount: ['0'], tax_code_id: ['1'],
  });
  const again = await fetch(first.finalUrl);
  const second = await again.text();
  assert.equal(fieldValue(second, 'notes'), '', 'the second read is an empty form, not the same refusal replayed');
});

test('a refused account comes back with its code, its names and its type', async () => {
  const { html, finalUrl } = await post('/accounts', {
    code: '1A', type: 'revenue', name_ar: 'حساب تجريبي', name_en: 'Trial account', parent_code: '', postable: '1', normal_side: 'credit',
  });
  assert.match(finalUrl, /\/accounts\?err=/, 'back on the chart');
  assert.equal(fieldValue(html, 'code'), '1A', 'the code that was refused is there to fix');
  assert.equal(fieldValue(html, 'name_ar'), 'حساب تجريبي');
  assert.equal(fieldValue(html, 'name_en'), 'Trial account');
  assert.equal(selectedOption(html, 'type', 'id="new-account"'), 'revenue', 'and the type did not fall back to asset');
});

test('a refused cost centre comes back with its code and its names', async () => {
  const { html, finalUrl } = await post('/cost-centers', { code: 'CC-DRAFT', name_ar: '', name_en: 'Draft centre' });
  assert.match(finalUrl, /\/cost-centers\?err=/, 'back on the cost centres');
  assert.equal(fieldValue(html, 'code'), 'CC-DRAFT');
  assert.equal(fieldValue(html, 'name_en'), 'Draft centre');
});

test('a refused branch comes back with its code and its names', async () => {
  const { html, finalUrl } = await post('/inventory/branch', { code: 'BR-DRAFT', name_ar: '', name_en: 'Draft branch' });
  assert.match(finalUrl, /\/inventory\?err=/, 'back on stock, where the branch form is');
  assert.equal(fieldValue(html, 'code'), 'BR-DRAFT');
  assert.equal(fieldValue(html, 'name_en'), 'Draft branch');
});

test('a refused employee comes back with the code, the salary and the hire date', async () => {
  const { html, finalUrl } = await post('/payroll/employee', {
    code: 'EMP-DRAFT', gross: '7500', name_ar: '', name_en: 'Draft person', hired_on: '01/03/2026',
  });
  assert.match(finalUrl, /\/payroll\?err=/, 'back on payroll');
  assert.equal(fieldValue(html, 'code'), 'EMP-DRAFT');
  assert.equal(fieldValue(html, 'gross'), '7500');
  assert.equal(fieldValue(html, 'hired_on'), '01/03/2026', 'the date is still the one that was typed');
});

test('a refusal on the people page keeps the values for the form that holds them', async () => {
  // The add form on that page is drawn for an owner only, so this run cannot see the fields come
  // back; what it holds is the mechanism - the refusal carries a key, and the key holds the email
  // that was typed. The eight page-level checks above are the ones that read the fields.
  const { finalUrl } = await post('/people/add', { email: 'not-an-email', role: 'accountant' });
  assert.match(finalUrl, /\/people\?err=/, 'back on the people page with the sentence');
  assert.match(finalUrl, /draft=/, 'and with the values kept under a key');
});

test('a refused company form comes back with the company details that were typed', async () => {
  const form = await get('/settings');
  const name = fieldValue(form, 'name_ar');
  const { html, finalUrl } = await post('/settings/company', {
    name_ar: 'اسم جديد للشركة', name_en: 'New company name', rin: '12',
    activity_code: fieldValue(form, 'activity_code'), branch_id: fieldValue(form, 'branch_id'),
    governate: fieldValue(form, 'governate'), region_city: fieldValue(form, 'region_city'),
    street: fieldValue(form, 'street'), building_number: fieldValue(form, 'building_number'),
  });
  assert.match(finalUrl, /\/settings\?err=/, 'back on settings');
  assert.equal(fieldValue(html, 'name_ar'), 'اسم جديد للشركة', 'the new name is not lost with the bad number');
  assert.equal(fieldValue(html, 'rin'), '12');
  assert.notEqual(fieldValue(html, 'name_ar'), name, 'and it is what was typed, not the stored record');
});
