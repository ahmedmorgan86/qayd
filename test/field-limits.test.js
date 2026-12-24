// Nothing a person types is unlimited. The verifier posted an item name of 5,000 characters and the
// page answered 200: the row renders wrong, the export breaks, and nobody can read it. The ceilings
// are per field because a company name and a note are not the same kind of thing, and the refusal
// names the limit so the person can cut it to fit instead of guessing.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-limits-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { setTenant, withConnection } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const LONG = 'x'.repeat(5000);

test('a field longer than its limit is refused by name, and nothing is written', { timeout: 30000 }, async () => {
  const res = await fetch(`${base()}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'limits@qayd.example', password: 'limits-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const companyId = await withConnection(db, () => companyIdOf(db, 'limits@qayd.example'));

  await withConnection(db, async () => {
    await setTenant(db, companyId);
    // An item name.
    await assert.rejects(
      () => L.createItem(db, companyId, { code: 'LONG1', name_ar: LONG }, 'owner'),
      (err) => {
        assert.equal(err.status, 422, `an over-long item name answered ${err.status}`);
        assert.match(err.en, /120/, `the refusal does not name the limit: ${err.en}`);
        return true;
      },
      'an item name of 5,000 characters was accepted',
    );
    // A party name.
    await assert.rejects(
      () => L.createPartner(db, companyId, { kind: 'customer', name_ar: LONG }, 'owner'),
      (err) => { assert.equal(err.status, 422); return true; },
      'a partner name of 5,000 characters was accepted',
    );
    // A code.
    await assert.rejects(
      () => L.createItem(db, companyId, { code: 'C'.repeat(200), name_ar: 'صنف' }, 'owner'),
      (err) => { assert.equal(err.status, 422); return true; },
      'an item code of 200 characters was accepted',
    );
    // The memo on a manual entry.
    const accounts = await db.prepare('SELECT code FROM v_accounts WHERE postable = 1 ORDER BY code LIMIT 2').all();
    await assert.rejects(
      () => L.postEntry(db, companyId, {
        date: '2027-12-15', memo: LONG,
        lines: [
          { account_code: accounts[0].code, debit_cents: 1000 },
          { account_code: accounts[1].code, credit_cents: 1000 },
        ],
      }, 'owner'),
      (err) => { assert.equal(err.status, 422); return true; },
      'a memo of 5,000 characters was accepted',
    );
  });

  const items = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return Number((await db.prepare('SELECT count(*) AS n FROM v_items').get()).n);
  });
  assert.equal(items, 0, 'a refused item was still written');
});

test('a company name longer than its limit is refused at sign-up', { timeout: 30000 }, async () => {
  const res = await fetch(`${base()}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: LONG, email: 'limits2@qayd.example', password: 'limits-pass-2' }).toString(),
  });
  assert.equal(res.status, 422, `a 5,000-character company name answered ${res.status}`);
});
