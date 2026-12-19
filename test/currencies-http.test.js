// The currencies screen over HTTP: register a currency, record a rate on a date, convert an amount,
// and - the part that matters - refuse to convert when there is no rate or when the only rate on
// record is too old. A wrong rate is worse than a stopped document, so the refusal is the feature.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-currencies-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة العملات', email: 'owner@fx.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const today = new Date().toISOString().slice(0, 10);
const daysFrom = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

test('the screen opens and says what is missing before anything is registered', async () => {
  const res = await get('/currencies');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /العملات/, 'the page title is missing');
  assert.match(html, /سجّل العملة|تم تسجيل/, 'the add form is missing');
});

test('a currency code is three letters, and a bad one is refused by name', async () => {
  const bad = await post('/currencies', { code: 'US', name_ar: 'دولار ناقص' });
  assert.equal(bad.status, 302);
  assert.match(flashOf(bad), /ثلاث حروف/, 'a two letter code has to be refused in words');
  const ok = await post('/currencies', { code: 'USD', name_ar: 'دولار أمريكي', name_en: 'US dollar', decimals: '2' });
  assert.equal(ok.status, 302);
  assert.match(flashOf(ok), /USD/, 'the currency was added');
  const again = await post('/currencies', { code: 'USD', name_ar: 'دولار تاني' });
  assert.match(flashOf(again), /مسجلة بالفعل/, 'and the same code twice is refused');
});

test('a rate is recorded on a date and the conversion uses it', async () => {
  const rate = await post('/currencies/rate', { currency_code: 'USD', rate_date: today, rate_to_egp: '48.25', source: 'البنك المركزي' });
  assert.equal(rate.status, 302);
  assert.match(flashOf(rate), /48\.25/, 'the rate was recorded');
  const html = await (await get(`/currencies?convert=1&amount=100&currency=USD&on=${today}`)).text();
  assert.match(html, /4,?825\.00/, '100 dollars at 48.25 is 4,825.00 pounds');
});

test('a currency with no rate stops the conversion instead of guessing', async () => {
  await post('/currencies', { code: 'EUR', name_ar: 'يورو' });
  const html = await (await get(`/currencies?convert=1&amount=10&currency=EUR&on=${today}`)).text();
  assert.match(html, /مفيش سعر مسجل/, 'the screen has to say there is no rate');
  assert.doesNotMatch(html, /التحويل متوقف[\s\S]{0,80}جنيه بسعر/, 'and must not show a converted amount');
});

test('a rate older than a week stops the conversion', async () => {
  const old = daysFrom(-40);
  await post('/currencies/rate', { currency_code: 'EUR', rate_date: old, rate_to_egp: '52.10' });
  const html = await (await get(`/currencies?convert=1&amount=10&currency=EUR&on=${today}`)).text();
  assert.match(html, /أقدم من 7 يوم|قديم/, 'the refusal names the age of the rate');
});

test('a rate of zero is not a rate', async () => {
  const zero = await post('/currencies/rate', { currency_code: 'EUR', rate_date: daysFrom(-1), rate_to_egp: '0' });
  assert.equal(zero.status, 302);
  assert.match(flashOf(zero), /أكبر من صفر/, 'zero is refused in words');
});
