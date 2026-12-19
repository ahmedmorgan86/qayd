// Foreign currency: no rate means no conversion, the latest rate on or before the document date wins,
// an old rate is refused rather than used, and the EGP amount is rounded to the piastre.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fx-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const { setTenant } = await import('../src/db.js');
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const F = await import('../src/fx.js');
const company = (await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id;
// On Postgres the tenant is part of the connection's state, so a test that reads the tables
// directly has to say whose rows it means, exactly as a request does before it reads anything.
await setTenant(db, Number(company));

test('a currency code must be three letters, and there is one base currency', async () => {
  await assert.rejects(() => F.addCurrency(db, company, { code: 'US', name_ar: 'دولار' }), /currency_code_invalid/);
  const egp = await F.addCurrency(db, company, { code: 'EGP', name_ar: 'جنيه مصري', name_en: 'Egyptian pound', is_base: true });
  assert.equal(egp.code, 'EGP');
  await assert.rejects(() => F.addCurrency(db, company, { code: 'USD', name_ar: 'دولار', is_base: true }), /base_currency_exists/);
  await F.addCurrency(db, company, { code: 'USD', name_ar: 'دولار أمريكي', name_en: 'US dollar' });
  await assert.rejects(() => F.addCurrency(db, company, { code: 'USD', name_ar: 'دولار' }), /currency_exists/);
});

test('the base currency needs no rate and converts one to one', async () => {
  const r = await F.toEgp(db, company, 12345, 'EGP', '2026-12-19');
  assert.equal(r.egp_cents, 12345);
  assert.equal(r.rate, 1);
  await assert.rejects(() => F.setRate(db, company, { currency_code: 'EGP', rate_date: '2026-12-19', rate_to_egp: 1 }), /rate_for_base/);
});

test('no rate on record is a refusal, not a rate of one', async () => {
  await assert.rejects(() => F.rateOn(db, company, 'USD', '2026-12-01'), /fx_rate_missing/);
  await assert.rejects(() => F.setRate(db, company, { currency_code: 'USD', rate_date: '2026-12-01', rate_to_egp: 0 }), /rate_invalid/);
  await assert.rejects(() => F.setRate(db, company, { currency_code: 'USD', rate_date: '', rate_to_egp: 48 }), /rate_date_required/);
});

test('the latest rate on or before the date wins, and a later rate is not used early', async () => {
  await F.setRate(db, company, { currency_code: 'USD', rate_date: '2026-12-10', rate_to_egp: 48.25, source: 'entered by the owner' }, 'owner');
  await F.setRate(db, company, { currency_code: 'USD', rate_date: '2026-12-18', rate_to_egp: 48.5, source: 'entered by the owner' }, 'owner');
  const on15 = await F.rateOn(db, company, 'USD', '2026-12-15');
  assert.equal(on15.rate, 48.25);
  assert.equal(on15.rate_date, '2026-12-10');
  const on18 = await F.rateOn(db, company, 'USD', '2026-12-18');
  assert.equal(on18.rate, 48.5);
  const on20 = await F.rateOn(db, company, 'USD', '2026-12-20');
  assert.equal(on20.rate, 48.5, 'the newest rate on or before the day is used');
});

test('the conversion is EGP for one unit, rounded to the piastre', async () => {
  const r = await F.toEgp(db, company, 10000, 'USD', '2026-12-18'); // 100.00 USD at 48.50
  assert.equal(r.egp_cents, 485000);
  assert.equal(r.rate_date, '2026-12-18');
  const odd = await F.toEgp(db, company, 333, 'USD', '2026-12-18'); // 3.33 USD
  assert.equal(odd.egp_cents, Math.round(333 * 48.5));
});

test('a rate older than the allowed age is refused instead of used quietly', async () => {
  await assert.rejects(() => F.toEgp(db, company, 1000, 'USD', '2026-12-19', { maxAgeDays: 0 }), /fx_rate_stale/);
  const ok = await F.toEgp(db, company, 1000, 'USD', '2026-12-19', { maxAgeDays: 7 });
  assert.equal(ok.rate, 48.5);
});
