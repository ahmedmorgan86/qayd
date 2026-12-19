// Foreign currency: a rate is entered by a person on a date, a document is converted with the latest
// rate on or before its own date, and a missing or stale rate stops the document instead of guessing.
// These tests fix the arithmetic and the refusals; the screen that enters the rates comes after.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-fx-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const FX = await import('../src/fx.js');

// One company row, made directly: the module under test needs a tenant and nothing else, and the
// screen that creates companies is covered by its own tests.
const companyId = Number((await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
  VALUES ('شركة العملات', 'Currency co', '123456789', '4620', ?) RETURNING id`).get(new Date().toISOString())).id);

test('a currency is three letters, registered once, and a base currency is unique', async () => {
  const usd = await FX.addCurrency(db, companyId, { code: 'usd', name_ar: 'دولار', name_en: 'Dollar' });
  assert.equal(usd.code, 'USD');
  // A DomainError carries a code the screens translate, so the code is what the test holds.
  await assert.rejects(() => FX.addCurrency(db, companyId, { code: 'USD', name_ar: 'دولار' }), (e) => e.code === 'currency_exists');
  await assert.rejects(() => FX.addCurrency(db, companyId, { code: 'US', name_ar: 'دولار' }), (e) => e.code === 'currency_code_invalid');
  const list = await FX.listCurrencies(db, companyId);
  assert.ok(list.some((c) => c.code === 'USD'));
});

test('the rate on a date is the latest one on or before it', async () => {
  await FX.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-01', rate_to_egp: '48.50' });
  await FX.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-10', rate_to_egp: '50.25' });
  const onFifth = await FX.rateOn(db, companyId, 'USD', '2026-12-05');
  assert.equal(onFifth.rate, 48.5);
  assert.equal(onFifth.rate_date, '2026-12-01');
  const onTwelfth = await FX.rateOn(db, companyId, 'USD', '2026-12-12');
  assert.equal(onTwelfth.rate, 50.25);
  // A rate entered for the same day replaces the old one instead of stacking.
  await FX.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-10', rate_to_egp: '50.00' });
  assert.equal((await FX.rateOn(db, companyId, 'USD', '2026-12-10')).rate, 50);
});

test('a missing rate stops the conversion, and a rate that is too old stops it too', async () => {
  await assert.rejects(() => FX.rateOn(db, companyId, 'USD', '2026-11-30'), (e) => e.code === 'fx_rate_missing');
  await FX.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-10', rate_to_egp: '50.00' });
  // 2026-12-25 is fifteen days after the last rate, past the seven-day allowance.
  await assert.rejects(() => FX.toEgp(db, companyId, 1000, 'USD', '2026-12-25'), (e) => e.code === 'fx_rate_stale');
  // The same amount on a day the rate still covers converts.
  // 1,000 minor units of a two-decimal currency is 10.00 dollars; at 50.00 that is 500.00 pounds,
  // which is 50,000 piastres.
  const near = await FX.toEgp(db, companyId, 1000, 'USD', '2026-12-12');
  assert.equal(near.egp_cents, 50000, '10.00 dollars at 50.00 is 500.00 pounds');
});

test('the conversion rounds to the piastre, half away from zero', async () => {
  await FX.setRate(db, companyId, { currency_code: 'USD', rate_date: '2026-12-15', rate_to_egp: '48.3333' });
  // 1.00 dollar at 48.3333 is 48.3333 pounds: 4,833 piastres, rounded from .33.
  assert.equal((await FX.toEgp(db, companyId, 100, 'USD', '2026-12-15')).egp_cents, 4833);
  // A refund converts the same way, with the sign kept.
  assert.equal((await FX.toEgp(db, companyId, -100, 'USD', '2026-12-15')).egp_cents, -4833);
  // A currency with three decimals is scaled, not assumed to be two.
  await FX.addCurrency(db, companyId, { code: 'KWD', name_ar: 'دينار', name_en: 'Dinar', decimals: 3 });
  await FX.setRate(db, companyId, { currency_code: 'KWD', rate_date: '2026-12-15', rate_to_egp: '160.00' });
  // 1.000 dinar is 160.00 pounds: 16,000 piastres.
  assert.equal((await FX.toEgp(db, companyId, 1000, 'KWD', '2026-12-15')).egp_cents, 16000);
});

test('the WhatsApp screen says sending is off when no provider is set up', async () => {
  // "Disconnected" reads like a button away from working. With no provider on the server nothing can
  // be connected, and the screen has to say so before it says anything else.
  const { whatsappBody } = await import('../src/pages-whatsapp.js');
  const body = whatsappBody({ lang: 'ar', session: { state: 'disconnected', session_name: 'qayd-c1' }, messages: [], configured: false });
  assert.match(body, /الإرسال مش شغال/, 'the screen must say sending is off');
  assert.match(body, /مفيش مزوّد واتساب على السيرفر/);
  assert.doesNotMatch(body, /action="\/settings\/whatsapp\/start"/, 'no connect button when nothing can connect');
  const withProvider = whatsappBody({ lang: 'ar', session: { state: 'disconnected', session_name: 'qayd-c1' }, messages: [], configured: true });
  assert.match(withProvider, /action="\/settings\/whatsapp\/start"/, 'with a provider the button is there');
});
