// The public site's section library, the design lab that shows it, and the preview that lets a
// theme be seen before it is kept.
//
// These are the checks a server can make: that a page is the sections it names, that a section
// renders in both languages without a second layout, that the lab draws every theme and every
// section, and that the preview never writes a choice on its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { SECTIONS, SECTION_KEYS, composeSections, publicNav, planCards } = await import('../src/sections.js');
const { landingPage, LANDING_SECTIONS } = await import('../src/pages-landing.js');
const { pricingPage } = await import('../src/pages-pricing.js');
const { designLab } = await import('../src/design-lab.js');
const { THEME_KEYS } = await import('../src/palette.js');
const { themeCard } = await import('../src/pages-docs.js');

test('every section renders, in both languages, and a page is the sections it names', () => {
  for (const key of SECTION_KEYS) {
    for (const lang of ['ar', 'en']) {
      const html = SECTIONS[key].render({ lang });
      assert.ok(html && html.trim().length > 40, `${key} renders in ${lang}`);
    }
  }
  assert.throws(() => composeSections(['hero', 'nope'], { lang: 'ar' }), /no section called nope/);
  const html = landingPage({ lang: 'ar' });
  const order = LANDING_SECTIONS.map((key) => {
    const anchor = SECTIONS[key].anchor;
    return anchor ? html.indexOf(`id="${anchor}"`) : html.indexOf(SECTIONS[key].render({ lang: 'ar' }).trim().slice(0, 40));
  });
  assert.ok(order.every((i) => i > -1), 'every named section is on the page');
  assert.deepEqual(order, order.slice().sort((a, b) => a - b), 'and they are in the order the page lists them');
});

test('a section is written for Arabic first: the layout is logical, not left-to-right', () => {
  const source = fs.readFileSync(new URL('../src/sections.js', import.meta.url), 'utf8');
  // A physical side in a section is a section that has to be written twice.
  for (const physical of ['margin-left', 'margin-right', 'padding-left', 'padding-right', 'text-align:left', 'text-align:right', 'left:0', 'right:0']) {
    assert.ok(!source.includes(physical), `sections.js carries no ${physical}`);
  }
  const ar = landingPage({ lang: 'ar' });
  const en = landingPage({ lang: 'en' });
  assert.match(ar, /<html lang="ar" dir="rtl"/);
  assert.match(en, /<html lang="en" dir="ltr"/);
  assert.match(ar, /المزايا/);
  assert.match(en, /Features/);
  // The same sections, not a second page: the anchors and the section classes are in both.
  for (const anchor of ['what', 'how', 'price']) {
    assert.ok(ar.includes(`id="${anchor}"`) && en.includes(`id="${anchor}"`), `${anchor} is in both directions`);
  }
});

test('the navigation is one component, and it says which page it is on', () => {
  const onLanding = publicNav({ lang: 'ar', current: '/landing', next: '/landing' });
  assert.match(onLanding, /href="#what"/, 'on the landing page the section links are in-page anchors');
  assert.ok(!onLanding.includes('aria-current'), 'the landing page is not one of the links');
  const onPricing = publicNav({ lang: 'ar', current: '/pricing', next: '/pricing' });
  assert.match(onPricing, /href="\/pricing" aria-current="page"/, 'the pricing page marks its own link');
  assert.match(onPricing, /href="\/landing#what"/, 'and its section links go back to the landing page');
  assert.match(onPricing, /\/lang\/en\?next=%2Fpricing/, 'the language switch returns to this page');
  assert.ok(landingPage({ lang: 'ar' }).includes(onLanding), 'the landing page uses it');
  assert.ok(pricingPage({ lang: 'ar' }).includes(onPricing), 'and so does the pricing page');
});

test('the plan cards are one function: the price is never typed on a page', async () => {
  const { PLANS } = await import('../src/plans.js');
  const landing = landingPage({ lang: 'ar' });
  const pricing = pricingPage({ lang: 'ar' });
  for (const plan of PLANS) {
    assert.ok(landing.includes(plan.nameAr), `the landing page names ${plan.nameAr}`);
    assert.ok(pricing.includes(plan.nameAr), `the pricing page names ${plan.nameAr}`);
  }
  assert.match(landing, /href="\/pricing">تفاصيل الخطة/, 'the landing page sends the reader to the comparison');
  assert.match(pricing, /href="\/signup\?plan=/, 'the pricing page sends them to sign-up');
  // The landing page keeps the "coming" lines inside each card; the pricing page lists them under
  // their own heading, so the same function is asked for them or not.
  assert.match(landing, /قريبًا/);
  assert.ok(!planCards({ lang: 'ar', coming: false }).includes('soon'), 'and can leave them out');
});

test('the design lab draws every theme and every section, and it is not a product page', () => {
  const html = designLab({ lang: 'ar' });
  for (const key of THEME_KEYS) assert.ok(html.includes(`data-theme="${key}"`), `the lab draws ${key}`);
  for (const key of SECTION_KEYS) assert.ok(html.includes(`id="section-${key}"`), `the lab draws the ${key} section`);
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/, 'a development screen asks not to be indexed');
  assert.match(html, /Cairo/, 'and it shows the type ramp the product uses');
  const en = designLab({ lang: 'en' });
  assert.match(en, /<html lang="en" dir="ltr"/);
});

test('the preview paints a theme without writing one', () => {
  const card = themeCard({ lang: 'ar', theme: 'green-light' });
  assert.match(card, /data-theme-preview="green-light"/, 'a swatch carries the theme it previews');
  assert.match(card, /href="\/switch\?theme=green-dark"/, 'and stays a plain link without scripting');
  assert.match(card, /data-theme-preview-bar hidden/, 'the bar starts out of the way');
  assert.match(card, /data-theme-preview-apply/, 'and offers to keep the choice');
  assert.match(card, /data-theme-preview-cancel/, 'or to put the old one back');
  // The theme is set on the document, never sent anywhere: no form, no fetch, no cookie written by
  // the preview itself. The only write is the link the person presses.
  const script = card.slice(card.indexOf('<script>'));
  assert.ok(!/fetch\(|XMLHttpRequest|document\.cookie|localStorage/.test(script), 'the preview does not save anything');
  assert.match(script, /root\.setAttribute\('data-theme', picked\)/, 'it paints the page');
  assert.ok(!/\son(click|change)=/.test(card), 'no inline handler: the CSP would block it');
});

test('the lab is served only with the development harness on', async () => {
  process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-lab-${Date.now()}.db`);
  process.env.QAYD_SEED = '1';
  process.env.PORT = '0';
  const mod = await import('../src/server.js');
  const port = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
  test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
  const get = async (p, headers = {}) => fetch(`http://127.0.0.1:${port}${p}`, { headers });

  delete process.env.QAYD_DEV_HARNESS;
  assert.equal((await get('/__design')).status, 404, 'closed by default');

  process.env.QAYD_DEV_HARNESS = '1';
  const open = await get('/__design?theme=violet-dark');
  assert.equal(open.status, 200);
  const html = await open.text();
  assert.match(html, /data-theme="violet-dark"/, 'and it draws the theme that was asked for');
  assert.match(html, /معمل التصميم/);
  const english = await get('/__design', { cookie: 'qayd_lang=en' });
  assert.equal(english.status, 200);
  assert.match(await english.text(), /Design lab/);
  delete process.env.QAYD_DEV_HARNESS;
});
