// The accounts screen folds a level by hiding its child rows. It used to hide them in the page only,
// so a reload put every row back and the screen forgot what the person had just done. This runs the
// page's own script against a stub table twice, the second time as a fresh page load, and checks the
// fold survives and that two companies do not share one fold state.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fold-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_DEV_HARNESS = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = `http://127.0.0.1:${mod.server.address().port}`;

const rows = [
  { code: '1', level: 0 },
  { code: '11', level: 1 },
  { code: '111', level: 2 },
  { code: '2', level: 0 },
  { code: '21', level: 1 },
];

function stubTable(companyAttr) {
  const attrs = new Map();
  const buttons = new Map();
  const rowObjs = rows.map((r) => {
    const a = new Map([['data-code', r.code], ['data-level', String(r.level)]]);
    const row = {
      getAttribute: (k) => (a.has(k) ? a.get(k) : null),
      setAttribute: (k, v) => a.set(k, String(v)),
      removeAttribute: (k) => a.delete(k),
      hasAttribute: (k) => a.has(k),
      get hidden() { return a.has('hidden'); },
    };
    return row;
  });
  const listeners = [];
  const table = {
    getAttribute: (k) => (k === 'data-acc-table' ? companyAttr : null),
    querySelectorAll: (sel) => (sel === 'tbody tr' ? rowObjs : []),
    querySelector: (sel) => {
      const m = /^\[data-fold="(.+)"\]$/.exec(sel);
      return m ? (buttons.get(m[1]) || null) : null;
    },
    addEventListener: (type, fn) => { if (type === 'click') listeners.push(fn); },
  };
  for (const r of rows) {
    const a = new Map([['data-fold', r.code], ['aria-expanded', 'true']]);
    const b = {
      getAttribute: (k) => (a.has(k) ? a.get(k) : null),
      setAttribute: (k, v) => a.set(k, String(v)),
      closest: () => b,
    };
    buttons.set(r.code, b);
  }
  return { table, buttons, rowObjs, click: (code) => { for (const fn of listeners) fn({ target: buttons.get(code) }); } };
}

function storage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

async function foldScript() {
  const res = await fetch(`${base}/accounts`, { redirect: 'follow' });
  assert.equal(res.status, 200, '/accounts answers 200');
  const body = await res.text();
  const scripts = [...body.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const found = scripts.filter((s) => s.includes('data-acc-table'));
  assert.equal(found.length, 1, 'the accounts page carries exactly one fold script');
  return found[0];
}

const companyAttr = async () => {
  const res = await fetch(`${base}/accounts`, { redirect: 'follow' });
  const body = await res.text();
  const m = /<table class="account-table" data-acc-table="([^"]*)"/.exec(body);
  assert.ok(m, 'the table names the company its fold state belongs to');
  return m[1];
};

test('a folded level stays folded after the page is loaded again', async () => {
  const src = await foldScript();
  const store = storage();
  const first = stubTable(await companyAttr());
  vm.runInNewContext(src, { document: { querySelector: (s) => (s === '[data-acc-table]' ? first.table : null) }, localStorage: store, window: {} });
  first.click('1');
  assert.ok(first.rowObjs[1].hidden && first.rowObjs[2].hidden, 'folding 1 hides its children');
  assert.equal(first.buttons.get('1').getAttribute('aria-expanded'), 'false', 'the button reads closed');
  assert.ok(!first.rowObjs[4].hidden, 'a row outside the folded level stays visible');
  assert.deepEqual(JSON.parse(store.getItem('qayd.folded.' + (await companyAttr()))), ['1'], 'the fold is written on this device');

  // A second run is a fresh page load with the same device storage.
  const second = stubTable(await companyAttr());
  vm.runInNewContext(src, { document: { querySelector: (s) => (s === '[data-acc-table]' ? second.table : null) }, localStorage: store, window: {} });
  assert.ok(second.rowObjs[1].hidden && second.rowObjs[2].hidden, 'the fold is put back when the page opens again');
  assert.equal(second.buttons.get('1').getAttribute('aria-expanded'), 'false', 'the button reads closed on the reload');
  assert.ok(!second.rowObjs[3].hidden, 'nothing else is hidden on the reload');

  second.click('1');
  assert.ok(!second.rowObjs[1].hidden, 'opening the level shows its children again');
  assert.deepEqual(JSON.parse(store.getItem('qayd.folded.' + (await companyAttr()))), [], 'opening the level clears the stored fold');
});

test('the stored fold belongs to one company, so a second company starts unfolded', async () => {
  const src = await foldScript();
  const store = storage();
  const a = stubTable('11');
  vm.runInNewContext(src, { document: { querySelector: () => a.table }, localStorage: store, window: {} });
  a.click('1');
  assert.ok(a.rowObjs[1].hidden);
  assert.ok(store.getItem('qayd.folded.11'), 'company 11 keeps its own fold');
  const b = stubTable('12');
  vm.runInNewContext(src, { document: { querySelector: () => b.table }, localStorage: store, window: {} });
  assert.ok(!b.rowObjs[1].hidden, 'company 12 is not folded by company 11');
});
