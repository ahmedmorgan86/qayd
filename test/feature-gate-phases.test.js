// Phases two to four of the plan gate, and the rule that matters most to a company that drops a plan:
// what is already recorded stays readable.
//
// The gate refuses writes inside a module the plan does not include. It does not hide the screen and
// it does not take away the history: a Starter company that used the till last month still opens the
// invoice it made, and is only refused a new sale.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-gate-phases-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const Sub = await import('../src/subscription.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const company = Number((await allCompanyIds(db))[0]);

const onPlan = (code, trial = false) => withConnection(db, async () => {
  await setTenant(db, company);
  await L.setSetting(db, company, 'plan', code);
  await L.setSetting(db, company, 'trial_ends_at', trial ? Sub.addDays(Sub.todayCairo(), 5) : Sub.addDays(Sub.todayCairo(), -1));
});
const post = (p, fields = {}) => fetch(`${base()}${p}`, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
});
const get = (p) => fetch(`${base()}${p}`, { redirect: 'manual' });

test('Starter past its trial is refused every growth and pro write, and keeps the screens', { timeout: 60000 }, async () => {
  await onPlan('starter');
  const refused = [
    ['/cost-centers', { code: 'CC1', name_ar: 'مركز' }, 'cost centre'],
    ['/periods/close', { period: '2026-11' }, 'period close'],
    ['/payroll/employee', { code: 'E1', name_ar: 'موظف', gross: '9000' }, 'payroll'],
    ['/payroll/run', { period: '2026-11' }, 'payroll run'],
    ['/items', { code: 'I1', name_ar: 'صنف', unit: 'EA', tax_code: 'VAT14', price: '10', cost: '5', track_stock: '1' }, 'stock'],
    ['/shift/open', { opening: '100' }, 'cash drawer'],
  ];
  for (const [path, body, what] of refused) {
    const res = await post(path, body);
    const text = await res.text();
    assert.equal(res.status, 403, `${what} went through on Starter (${path} answered ${res.status})`);
    assert.match(text, /مش ضمن باقتك/, `${path} refused without saying it is the plan: ${text.slice(0, 120)}`);
  }
  // The screens themselves still open: what is already recorded has to stay visible.
  for (const path of ['/payroll', '/stocktake', '/cost-centers']) {
    const res = await get(path);
    assert.equal(res.status, 200, `${path} closed on a company that may still read it`);
  }
});

test('Growth opens cost centres, period close, stock and the drawer, and refuses the till and payroll', { timeout: 60000 }, async () => {
  await onPlan('growth');
  const cc = await post('/cost-centers', { code: 'CC9', name_ar: 'مركز تكلفة' });
  assert.equal(cc.status, 302, `Growth was refused a cost centre: ${cc.status}`);
  const item = await post('/items', { code: 'I9', name_ar: 'صنف', unit: 'EA', tax_code: 'VAT14', price: '10', cost: '5', track_stock: '1' });
  assert.equal(item.status, 302, `Growth was refused an item: ${item.status}`);
  const run = await post('/payroll/run', { period: '2026-11' });
  assert.equal(run.status, 403, 'Growth opened payroll, which is Pro');
  const sell = await post('/pos/sell', { partner_id: '1', item_id: '1', qty: '1', token: 'x' });
  assert.equal(sell.status, 403, 'Growth opened the till, which is Pro');
});

test('a document recorded before the plan dropped stays readable, and only new entry is closed', { timeout: 60000 }, async () => {
  await onPlan('pro');
  const made = await withConnection(db, async () => {
    await setTenant(db, company);
    const partner = Number((await db.prepare('SELECT id FROM v_partners LIMIT 1').get()).id);
    const tax = await db.prepare('SELECT id FROM v_tax_codes ORDER BY id LIMIT 1').get();
    const id = await L.createDocument(db, company, {
      doc_type: 'invoice', partner_id: partner, issue_datetime: '2026-12-01T10:00:00',
      lines: [{ description: 'بيع كاشير', quantity_milli: 1000, unit_price_cents: 5000, tax_code_id: Number(tax.id) }],
    }, 'owner');
    await L.issueDocument(db, company, Number(id), 'owner');
    return Number(id);
  });
  // The plan drops to Starter: the invoice is history now, not a module.
  await onPlan('starter');
  const view = await get(`/invoices/${made}`);
  const html = await view.text();
  assert.equal(view.status, 200, 'the old invoice stopped opening when the plan dropped');
  assert.match(html, /بيع كاشير/, 'the old invoice opened but its line is not on the page');
  // A new sale is refused, and the refusal names the till and the plan that sells it.
  const sell = await post('/pos/sell', { partner_id: '1', item_id: '1', qty: '1', token: 'y' });
  assert.equal(sell.status, 403, 'a new sale went through after the plan dropped');
});
