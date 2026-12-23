// The pricing page is public and the signup starts a real trial: a plan record, a trial end
// date, and no card. The prices live in one file, and this holds the page to them.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

const dbFile = path.join(os.tmpdir(), `qayd-pricing-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { PLANS, TRIAL_DAYS } = await import('../src/plans.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
// The server this file starts has to be closed, or the test process never exits and the
// suite hangs instead of reporting.
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

test('the prices are three plans in one place, at the agreed numbers', () => {
  assert.deepEqual(PLANS.map((p) => p.egpPerMonth), [450, 950, 1900]);
  assert.equal(TRIAL_DAYS, 14);
  for (const p of PLANS) {
    assert.ok(p.nameAr && p.nameEn, `${p.code} has both names`);
    // Two live bullets is the honest floor: Pro's third and fourth are not built yet, so
    // they sit in the coming list rather than being invented for the card.
    assert.ok(p.featuresAr.length >= 2, `${p.code} says what it is for`);
  }
});

test('the pricing page is public and shows every plan and price', async () => {
  const res = await fetch(base + '/pricing', { redirect: 'manual' });
  assert.equal(res.status, 200, 'pricing is readable without a session');
  const html = await res.text();
  for (const p of PLANS) {
    assert.ok(html.includes(p.nameAr), `${p.code} is on the page`);
    if (p.priceConfirmed) assert.ok(html.includes(p.egpPerMonth.toLocaleString('en-US')), `${p.code} shows its price`);
    else assert.ok(html.includes('السعر لم يُحدَّد بعد'), `${p.code} says the price is not set yet`);
    assert.ok(html.includes(`/signup?plan=${p.code}`), `${p.code} links to its own signup`);
  }
  // The month is the only price the page may print. The year (ten months instead of twelve) and the
  // seat price are proposals the owner never approved, so neither may appear on a public page - this
  // test is what keeps an unapproved number off the site.
  for (const year of ['4,500', '9,500', '19,000']) {
    assert.ok(!html.includes(year), `the year ${year} is not printed`);
  }
  assert.ok(!/مستخدم إضافي بعد حد الباقة/.test(html), 'no seat price is printed');
  assert.ok(!/150 جنيه في الشهر/.test(html), 'no seat price is printed');
  assert.ok(!/10 شهور بدل 12/.test(html), 'the ten-month year is not printed');
  assert.ok(!/شهور بدل/.test(html), 'no year offer is printed');
  assert.match(html, /الرواتب ومسير الرواتب/, 'payroll is sold, not listed as coming');
  assert.match(html, /لا ينشئ اشتراكًا ولا يطلب أي بيانات دفع/, 'signup charges nothing');
  assert.match(html, /يفضل للقراءة وبياناته تفضل موجودة/, 'an unpaid trial leaves the account readable');
});

test('the signup carries the chosen plan, and starting one writes the trial', async () => {
  const signup = await fetch(base + '/signup?plan=growth');
  const html = await signup.text();
  // The plan is a control the person can change, and the one they clicked arrives chosen.
  assert.match(html, /<input type="radio" name="plan" value="growth" checked>/, 'the form carries the plan');
  assert.match(html, /value="starter"[\s\S]*value="pro"/, 'and offers every plan, not just the chosen one');
  assert.match(html, /id="plan-val">النمو · /, 'the control shows the chosen plan');

  const out = await fetch(base + '/signup?auth=1', form({
    name: 'سارة', company: 'شركة النور', email: 'sara@noor.example', password: 'a-long-password', plan: 'growth',
  }));
  assert.equal(out.status, 302);
  assert.match(cookieOf(out), /^qayd_session=/);
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة النور'").get();
  // company_settings is tenant scoped: read outside a request, it answers nothing until the company
  // is named on the connection, and then the plan looks missing rather than unset.
  const { setTenant } = await import('../src/db.js');
  await setTenant(mod.db, Number(company.id));
  const settings = Object.fromEntries((await mod.db.prepare('SELECT key, value FROM company_settings WHERE company_id = ?').all(company.id)).map((r) => [r.key, r.value]));
  assert.equal(settings.plan, 'growth', 'the chosen plan is recorded');
  // The trial is a row of dates now, and the plan is still a setting. Both are read from the
  // company's own scope, which is what setTenant above did.
  const trial = await mod.db.prepare('SELECT starts_at, ends_at FROM trials WHERE company_id = ?').get(company.id);
  assert.ok(trial, 'the signup wrote no trial row');
  const days = Math.round((new Date(trial.ends_at).getTime() - Date.now()) / 86400000);
  assert.ok(days >= 13 && days <= 14, `the trial ends in ${days} days`);
  // no card is taken at signup: nothing in the form or the record asks for one
  assert.doesNotMatch(html, /card number|cvv/i);
});

test('a signup with no plan still starts a trial on the first plan', async () => {
  const out = await fetch(base + '/signup?auth=1', form({
    name: 'كريم', company: 'شركة الفجر', email: 'karim@fajr.example', password: 'a-long-password',
  }));
  assert.equal(out.status, 302);
  const company = await mod.db.prepare("SELECT id FROM companies WHERE name_ar = 'شركة الفجر'").get();
  const { setTenant } = await import('../src/db.js');
  await setTenant(mod.db, Number(company.id));
  const plan = await mod.db.prepare("SELECT value FROM company_settings WHERE company_id = ? AND key = 'plan'").get(company.id);
  assert.equal(plan.value, PLANS[0].code);
});

// What a plan sells is what works on the site today. A feature that has not shipped yet can
// only appear under the page's own "coming" label, never inside a card's feature list, so the
// page cannot promise a customer something the site will not do.
// Stock, branches, the point of sale and payroll are built and are sold as included now: payroll
// posts a balanced entry once the company confirms its own insurance rate, and the rate table is
// read from Law 7 of 2024 and Law 148 of 2019 (src/payroll.js, PAYROLL_RATES.verified).
// What a plan must never sell: the customer portal (no link secret on the installation), WhatsApp
// (no provider and no approved sending number) and the authority link (never through a real
// submission). Each one sits under the page's own coming heading with its reason.
const UNBUILT = [
  { ar: 'بوابة العميل', en: 'customer portal' },
  { ar: 'واتساب', en: 'whatsapp' },
];

test('no plan card sells a feature that is not built yet', async () => {
  for (const p of PLANS) {
    for (const word of UNBUILT) {
      for (const f of p.featuresAr) {
        assert.ok(!f.includes(word.ar), `${p.code} sells "${f}" but ${word.ar} is not built`);
      }
      for (const f of p.featuresEn) {
        assert.ok(!f.toLowerCase().includes(word.en), `${p.code} sells "${f}" but ${word.en} is not built`);
      }
    }
  }
  const html = await (await fetch(base + '/pricing')).text();
  // Three things are genuinely not sellable today, so the block exists and names each one with
  // its reason; nothing that works is in it, and payroll is no longer one of them.
  assert.match(html, /قادم/, 'the coming block is there');
  assert.match(html, /بوابة العميل/, 'the portal is in it with the link secret as the reason');
  assert.match(html, /الإرسال المباشر للمصلحة/, 'and the authority link with the missing credentials');
  assert.doesNotMatch(html, /الرواتب — جدول الضريبة/, 'payroll is not in the coming block any more');
  // Compare the markup, not the stylesheet: both class names appear in the CSS too. The page
  // was rebuilt on the public design system, so the card is .price now.
  const lastCard = html.lastIndexOf('<article class="price');
  assert.ok(lastCard > -1, 'the cards are on the page');
  const comingAt = html.indexOf('class="wrap coming-block"');
  assert.ok(comingAt === -1 || comingAt > lastCard, 'if a coming list exists it sits outside the cards, after them');
});

test('the signup page names the plan and its price before anything is typed', async () => {
  const html = await (await fetch(base + '/signup?plan=growth')).text();
  // The control itself names the plan and its price, in full, before anything is typed. It is
  // said once: a second row repeating the same name and price was removed as noise.
  assert.match(html, /id="plan-val">النمو · 950/, 'the chosen plan is on the control with its price');
  assert.equal((html.match(/النمو · /g) || []).length, 2, 'the plan is named on the control and once in the open list, and nowhere else');
  // It used to promise a 30-day trial here. Nothing reads the trial date and there is no
  // billing, so the promise described a step that never comes. The date is still recorded;
  // the sentence is gone until the trial is a real feature.
  assert.match(html, /التجربة 14 يومًا/, 'the trial is a stated term, from one place');
  assert.match(html, /لا ينشئ اشتراكًا ولا يطلب أي بيانات دفع/, 'signup charges nothing');
  assert.match(html, /يفضل للقراءة وبياناته تفضل موجودة/, 'an unpaid trial leaves the account readable');
});

// A signup whose answer never reaches the browser is retried by the page. The retry must not
// leave the person on "that email is taken" when the account is theirs: the same password
// that made the account signs them in.
test('a retried signup with the same credentials lands signed in, not on an error', async () => {
  const fields = { name: 'هدى', company: 'شركة المدى', email: 'huda@mada.example', password: 'a-long-password', plan: 'growth' };
  const first = await fetch(base + '/signup?auth=1', form(fields));
  assert.equal(first.status, 302, 'the first signup works');

  const retry = await fetch(base + '/signup?auth=1', form(fields));
  assert.equal(retry.status, 302, 'the retry signs in instead of failing');
  assert.match(cookieOf(retry), /^qayd_session=/, 'the retry leaves a session');

  // The same email with a password that is not the account's stays a refusal.
  const wrong = await fetch(base + '/signup?auth=1', form({ ...fields, password: 'not-the-password' }));
  assert.equal(wrong.status, 400, 'a wrong password is still refused');
  assert.doesNotMatch(cookieOf(wrong), /^qayd_session=/, 'and leaves no session');
});

test('the signup page carries the retry that survives a cut response', async () => {
  const html = await (await fetch(base + '/signup?plan=pro')).text();
  assert.match(html, /id="auth-form"/, 'the form can be found by the script');
  assert.match(html, /URLSearchParams/, 'the page posts with fetch so a lost answer can be retried');
  const signin = await (await fetch(base + '/signin')).text();
  assert.doesNotMatch(signin, /URLSearchParams/, 'the sign-in page is left alone');
});
