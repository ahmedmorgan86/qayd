// The public landing page: the front door for someone who has no account. These checks are the
// ones a server can make - what the page says, where it points, and that its motion is an
// enhancement rather than the page itself. Whether it is visible with motion off and scripting
// off is a browser question, and the gate asks it at 390, 768 and 1280 in both languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-landing-${Date.now()}.db`);
process.env.QAYD_SEED = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const { PLANS } = await import('../src/plans.js');
const port = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const url = (p) => `http://127.0.0.1:${port}${p}`;
const get = async (p) => { const res = await fetch(url(p)); return { status: res.status, html: await res.text() }; };

test('the landing page answers at its own address, in both languages', async () => {
  const ar = await get('/landing');
  assert.equal(ar.status, 200);
  assert.match(ar.html, /class="lp-hero"/, 'the hero is there');
  assert.match(ar.html, /<html lang="ar" dir="rtl"/, 'Arabic first');
  const en = await get('/landing');
  assert.equal(en.status, 200);
  const res = await fetch(url('/landing'), { headers: { cookie: 'qayd_lang=en' } });
  const html = await res.text();
  assert.match(html, /<html lang="en" dir="ltr"/, 'and an English version of the same page');
  assert.match(html, /Start now/, 'with the English copy');
});

test('it says what Qayd is, who for, and what it does', async () => {
  const { html } = await get('/landing');
  assert.match(html, /نظام محاسبة وERP للمنشآت المصرية/, 'what it is, in the owner’s words');
  for (const feature of ['فاتورة إلكترونية للمصلحة', 'مخزون على الفروع', 'عملاء وموردون', 'رواتب', 'الإقرار الضريبي', 'القوائم المالية']) {
    assert.ok(html.includes(feature), `the page names ${feature}`);
  }
});

test('it offers both ways in, and both work as links', async () => {
  const { html } = await get('/landing');
  assert.match(html, /href="\/signup"/, 'a way to start');
  assert.match(html, /href="\/signin"/, 'a way back in');
  assert.match(html, /href="\/pricing"/, 'and the pricing detail');
});

test('the price on the page is the product’s own record, not a number typed here', async () => {
  // The owner's rule, 2026-12-18: a price is shown only once it has been confirmed. Until then the
  // slot says so in words, and it is still the plan record that decides, never the page.
  const { html } = await get('/landing');
  for (const plan of PLANS) {
    if (plan.priceConfirmed) {
      const price = plan.egpPerMonth.toLocaleString('en-US');
      assert.ok(html.includes(price), `the page shows the ${plan.code} price from the plans`);
    }
    assert.ok(html.includes(plan.nameAr), `and its name`);
  }
  if (PLANS.some((p) => !p.priceConfirmed)) {
    assert.ok(html.includes('السعر لم يُحدَّد بعد'), 'an unconfirmed price says so instead of showing a number');
    for (const plan of PLANS.filter((p) => !p.priceConfirmed)) {
      assert.ok(!html.includes(plan.egpPerMonth.toLocaleString('en-US')), `the ${plan.code} price is not shown before it is confirmed`);
    }
  }
  // Nothing in the landing module types a price of its own.
  const source = fs.readFileSync(new URL('../src/pages-landing.js', import.meta.url), 'utf8');
  assert.ok(!/egpPerMonth\s*[:=]\s*\d/.test(source), 'no price is written into the landing page');
});

test('nothing on the page claims something we cannot show', async () => {
  const { html } = await get('/landing');
  // No customers, no testimonials, no logos we do not have, no counts of users.
  for (const word of ['testimonial', 'شهادة عميل', 'عملاؤنا', 'our customers', 'trusted by', 'يثق بنا']) {
    assert.ok(!html.toLowerCase().includes(word.toLowerCase()), `the page does not claim: ${word}`);
  }
  assert.ok(!/logo-|partner-logo|clients\//.test(html), 'no customer logos');
});

test('motion is an enhancement: nothing on the page is hidden behind a script', async () => {
  // The stylesheet lives in the public design system now; the page carries the markup and the
  // one script. Both are read, so a rule cannot escape by moving between them.
  const source = ['../src/pages-landing.js', '../src/public-ui.js', '../public/static/motion.js']
    .map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  // The page used to fade its sections in on scroll with no guard, which meant a reader without a
  // script, or a screenshot taken before the scroll, saw a blank page. The motion phase brings a
  // hidden state back, but only behind html.motion: the class exists only when motion.js has
  // decided the page may animate, so without a script there is no rule that hides anything.
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rule of clean.split('}')) {
    if (!/opacity\s*:\s*0(?![.\d])/.test(rule)) continue;
    if (/@keyframes/.test(rule) || /^\s*(from|to)\s*\{/.test(rule)) continue;
    assert.match(rule, /html\.motion /, `a rule that hides content must be scoped to html.motion: ${rule.trim().slice(0, 70)}`);
  }
  assert.match(source, /@media\(prefers-reduced-motion:reduce\)/, 'reduced motion is honoured');
  assert.match(source, /matchMedia\(.\(prefers-reduced-motion: reduce\).\)/, 'the script asks before animating');
  // The number each figure shows is in the markup, so it is the number a reader without a script
  // sees: the animation only counts up to it.
  const { html } = await get('/landing');
  assert.ok(!/data-count=/.test(html), 'no figure on the page counts up any more');
  assert.match(html, />14%</, 'and the value itself is printed, not left to the script');
  assert.ok(!/وحدات شغّالة|working modules/.test(html), 'no module count: a hand-typed tally drifted from the six cards under it');
});

test('the figures are true ones, and nothing on the page contradicts another line', async () => {
  const { html } = await get('/landing');
  assert.match(html, /<b class="num">14%<\/b>/, 'the rate is the figure under the hero');
  assert.match(html, />14%</, 'and the general VAT rate is printed');
  // The "nothing waits on the authority" figure went: with submission off an invoice does wait,
  // and the e-invoicing card says so. Two sentences on one page must not disagree.
  assert.ok(!/بتستنى الاتصال|waiting on the authority/.test(html), 'no figure claims nothing waits on the authority');
});

test('the sections are in the markup in order, each with its own heading', async () => {
  const { html } = await get('/landing');
  const order = ['class="lp-hero"', 'id="what"', 'id="how"', 'id="price"'];
  let at = -1;
  for (const marker of order) {
    const next = html.indexOf(marker);
    assert.ok(next > at, `${marker} comes after the one before it`);
    at = next;
  }
  assert.ok(html.indexOf('class="lp-close') > at, 'and the closing call to action is last');
});

test('the hero does not promise that the figures on the page come from the entries', async () => {
  // They do not: the dashboard preview's revenue, expenses, profit, growth, chart and three
  // invoices are typed into the markup as an illustration, and the page says so beside them.
  // The reports inside the product are computed from posted entries; a sentence about the
  // marketing page cannot borrow that property.
  for (const lang of ['ar', 'en']) {
    const { html } = await get('/landing?lang=' + lang);
    assert.ok(!/كل رقم مالي/.test(html), 'no blanket claim about every financial figure');
    assert.ok(!/every financial figure/i.test(html), 'in English either');
    assert.match(html, /ليست بيانات حقيقية|not real data/, 'the preview says its figures are an illustration');
  }
});

test('the page does not claim every module reads the ledgers', async () => {
  // Stock, payroll and partners keep their own tables. What is true is narrower and still
  // worth saying: invoices, stock movements and payroll runs each post to the same entries,
  // and the financial reports read those entries.
  for (const lang of ['ar', 'en']) {
    const { html } = await get('/landing?lang=' + lang);
    assert.ok(!/كل وحدة بتقرأ/.test(html), 'no claim that every module reads the books');
    assert.ok(!/every module reads/i.test(html), 'in English either');
  }
});

test('the VAT card names the source the code actually uses', () => {
  // The card says the return is built from the invoices themselves. vatReport reads the
  // document tables and then reconciles the tax to the ledger, so the sentence holds and the
  // reconciliation is real rather than a promise.
  const ledger = fs.readFileSync(new URL('../src/ledger.js', import.meta.url), 'utf8');
  const body = ledger.slice(ledger.indexOf('export async function vatReport'), ledger.indexOf('export async function vatReport') + 6000);
  assert.match(body, /FROM v_documents/, 'the return is built from the documents');
  assert.match(body, /FROM v_journal_lines/, 'and reconciled to the entries');
  assert.match(body, /reconciles:/, 'the reconciliation is computed, not asserted');
});

test('the lead does not claim payroll posts, because a payroll run refuses to post', async () => {
  // PAYROLL_RATES.verified is false and the brackets are empty, so the run is refused. Payroll
  // therefore cannot sit in a sentence about what posts to the entries today.
  const { html } = await get('/landing');
  assert.ok(!/المرتبات بتترحّل|payroll all post/i.test(html), 'payroll is out of the lead');
  assert.match(html, /الفواتير والمخزون/, 'invoices and stock are the ones that do post');
});

test('the payroll card says what a run does, and names the rates it reads from the law', async () => {
  // 21 Dec: PAYROLL_RATES.verified is true and the brackets are filled from Law 7 of 2024. The
  // insurance share is not printed on this card: it is the row in force for the payroll month, and
  // the payroll screen names it with its source, so a landing page cannot be the place it goes
  // stale. A run posts one balanced entry once the company confirms its own rate.
  const { html } = await get('/landing');
  assert.match(html, /مسيّر مرتب شهري بيترحّل بقيد واحد في الدفاتر/, 'the module says what a run does');
  assert.match(html, /قانون 7 لسنة 2024/, 'and names the tax table it reads');
  assert.doesNotMatch(html, /قانون 148 لسنة 2019/, 'it does not name an insurance share it cannot keep current');
  assert.match(html, /نسبة التأمينات السارية بيقولها المسيّر بمصدرها وتاريخها/, 'it points at the screen that does');
  assert.match(html, /الرواتب ومسير الرواتب/, 'the card is not marked as coming');
  assert.doesNotMatch(html, /الرواتب — قادم/, 'payroll no longer reads as coming');
  const en = await (await fetch(url('/landing'), { headers: { cookie: 'qayd_lang=en' } })).text();
  assert.match(en, /Payroll and payslips/i, 'the same in English');
  assert.doesNotMatch(en, /Payroll — coming/i, 'and not as coming');
  // The pricing page sells it on Pro, and the condition is printed under the grid.
  const pricing = (await get('/pricing')).html;
  assert.match(pricing, /الرواتب ومسير الرواتب/, 'payroll is sold on the pricing page');
  assert.match(pricing, /مسير الرواتب بيترحّل بعد ما الشركة تأكد نسبة التأمينات بتاعتها/, 'with the step it waits for, in the open');
});

test('a statutory rate is never counted up', async () => {
  // The figures animate from zero to their value. For a count that is harmless; for a tax rate
  // it means the page shows 0%, 7% and 13% on the way to 14%, and each of those is a false
  // statement about the law. The rate is printed and left alone.
  const { html } = await get('/landing');
  assert.match(html, /<b class="num">14%<\/b>/, 'it is printed as a plain figure');
  assert.ok(!/data-count=/.test(html), 'nothing on the page counts up');
  assert.ok(!/وحدات شغّالة/.test(html), 'and there is no module tally to count');
});

test('a built module never carries a coming badge, and the unbuilt ones say why they wait', async () => {
  // The owner found four «قريبًا» badges on payroll and e-invoicing, both of which are built. On
  // 18 Dec he decided the three things that are genuinely not sellable go under their own
  // heading, each with what it is waiting for. So the rule is: a badge only on those three, and
  // never on a module that works.
  const BUILT = [/الفواتير الإلكترونية/, /الإقرار الضريبي/, /نقطة البيع/, /مراكز التكلفة/, /المخزون/];
  // The cards are where a badge would sit beside a sold feature; the landing page carries the
  // same list as running text, so the card pages are what this checks.
  for (const route of ['/pricing', '/plans']) {
    for (const lang of ['ar', 'en']) {
      const html = await (await fetch(url(route), { headers: { cookie: 'qayd_lang=' + lang } })).text();
      for (const built of BUILT) {
        const at = html.search(built);
        if (at === -1) continue;
        // The badge sits with the thing it badges: look at the text just after the module name.
        const after = html.slice(at, at + 240);
        assert.ok(!/قريبًا|Coming soon/.test(after), `${route} ${lang}: a built module is badged as coming`);
      }
    }
  }
  for (const route of ['/pricing', '/landing']) {
    const page = await (await fetch(url(route))).text();
    // Payroll left this list on 21 Dec (its rates are read from the law now); the three that
    // remain each still name what they wait for.
    for (const why of [/بوابة العميل/, /QAYD_LINK_SECRET/, /مزوّد/]) {
      assert.match(page, why, `${route}: every coming line names what it is waiting for`);
    }
  }
});

test('the share preview names the brand in Latin letters, not in Arabic', async () => {
  // The English site is Latin everywhere a visitor can see, and the first thing a club sees of a
  // shared link is this line. 21 Dec: the owner asked for QAYD alone.
  const html = (await get('/landing')).html;
  assert.match(html, /<meta property="og:site_name" content="QAYD">/, 'og:site_name is QAYD');
  assert.doesNotMatch(html, /og:site_name" content="[^"]*[\u0600-\u06FF]/, 'no Arabic in the share preview name');
});

test('the authority link reads as an option, never as a requirement', async () => {
  const { html } = await get('/landing');
  // 21 Dec: "switch it on when the credentials are ready" read as a working switch. There are no
  // credentials and no real run against the authority, so the card says that instead.
  assert.match(html, /الفاتورة شغّالة من غير أي ربط بالمصلحة/, 'the e-invoice card says the invoice works without the link');
  assert.match(html, /الإرسال المباشر لسه مش شغّال/, 'and that direct submission is not working yet');
  assert.match(html, /محتاج بيانات اعتماد من المصلحة/, 'naming what it needs first');
  // 18 Dec: the link is not sold at all until it has been run against the authority, so the
  // plan list does not carry it. What must still hold is that nothing claims it is required.
  const pricing = (await get('/pricing')).html;
  assert.ok(!/\(اختياري\)/.test(pricing), 'the plan list does not sell it while it is unproved');
  assert.match(pricing, /الإرسال المباشر للمصلحة/, 'and it is named under what is coming, with the reason');
  assert.ok(!/بدون الربط بالمصلحة لا|لازم تربط بالمصلحة|required for e-invoicing/i.test(html + pricing), 'nothing says the product needs it');
});
