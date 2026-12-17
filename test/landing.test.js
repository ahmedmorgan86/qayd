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
  assert.match(html, /What it does/, 'with the English copy');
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
  const { html } = await get('/landing');
  for (const plan of PLANS) {
    const price = plan.egpPerMonth.toLocaleString('en-US');
    assert.ok(html.includes(price), `the page shows the ${plan.code} price from the plans`);
    assert.ok(html.includes(plan.nameAr), `and its name`);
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

test('motion is an enhancement: the page is styled to hide nothing until a script says so', async () => {
  const source = fs.readFileSync(new URL('../src/pages-landing.js', import.meta.url), 'utf8');
  // The hidden state only applies under the class the script adds, so with scripting off the page
  // is complete. Reduced motion turns the whole thing off again.
  assert.match(source, /\.js \.reveal\{opacity:0/, 'the reveal hides only under .js');
  assert.match(source, /@media \(prefers-reduced-motion:reduce\)/, 'reduced motion is honoured');
  assert.match(source, /classList\.add\('js'\)/, 'the script adds the class');
  assert.match(source, /matchMedia\(.\(prefers-reduced-motion: reduce\).\)/, 'and asks before adding it');
  // The number each figure shows is in the markup, so it is the number a reader without a script
  // sees: the animation only counts up to it.
  const { html } = await get('/landing');
  assert.match(html, /data-count="14"/, 'the figures carry their real values in the markup');
});

test('the figures are true ones, and nothing on the page contradicts another line', async () => {
  const { html } = await get('/landing');
  assert.match(html, /data-count="6"/, 'six working modules');
  assert.match(html, /data-count="14"/, 'and the general VAT rate');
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
