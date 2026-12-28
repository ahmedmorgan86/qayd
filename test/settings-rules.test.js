// Four rules the settings screen follows: titled sections, one icon at one size in one colour, the
// label at the start of a row and its value at the end, and a chevron for anything that opens another
// screen rather than a button dressed like a form submit. The page is markup, so the rules are tested
// on the markup instead of on a screenshot nobody re-takes.
import test from 'node:test';
import assert from 'node:assert/strict';

const { settingsBody } = await import('../src/pages-docs.js');
const { CSS } = await import('../src/ui.js');

const company = { name_ar: 'شركة النيل', name_en: 'Nile Co', rin: '100200300', activity_code: '0111' };
const render = (lang, extra = {}) => settingsBody({
  lang, company, etaCfg: { enabled: false }, periods: [], callback: null, missing: [], ...extra,
});

test('every section names itself with a heading', () => {
  for (const lang of ['ar', 'en']) {
    const html = render(lang);
    const cards = html.split('<div class="card').slice(1);
    assert.ok(cards.length >= 4, 'the page is a set of cards');
    for (const card of cards) {
      assert.match(card.slice(0, 400), /<h2>/, `a card on the ${lang} page opens with an h2`);
    }
  }
});

test('one icon, one size, one line: the rows carry the chevron and nothing else', () => {
  for (const lang of ['ar', 'en']) {
    const html = render(lang);
    const svgs = html.match(/<svg[^>]*>/g) || [];
    assert.ok(svgs.length > 0, `the ${lang} page uses the chevron`);
    for (const svg of svgs) {
      // Two line icons live on this screen: the row chevron, and the tick on the selected theme
      // swatch, which is white because it sits on the swatch's own colour. Nothing is filled and
      // nothing is a tile.
      assert.match(svg, /class="(set-chev|theme-check)"/, `a ${lang} icon is one of the two line icons`);
      assert.ok(!/fill="(?!none)/.test(svg), 'and no icon is filled');
    }
  }
  assert.match(CSS, /\.set-chev\{[^}]*width:16px[^}]*height:16px[^}]*stroke:var\(--muted\)/, 'the chevron is 16px and --muted');
  assert.match(CSS, /\.theme-check\{[^}]*width:16px/, 'and the swatch tick is the same 16px');
});

test('a row reads label first and value last', () => {
  const html = render('ar');
  const rows = html.match(/<div class="set-row">[\s\S]*?<\/div>/g) || [];
  assert.ok(rows.length > 0, 'there is at least one label/value row');
  for (const row of rows) {
    const t = row.indexOf('set-t');
    const v = row.indexOf('set-v');
    assert.ok(t > 0 && v > t, 'the label comes before the value, so it sits at the start of the row');
  }
});

test('anything that opens another screen is a chevron row, not a submit-looking button', () => {
  for (const lang of ['ar', 'en']) {
    const html = render(lang, { platform: true });
    for (const href of ['/settings/whatsapp', '/settings/backup', '/account/two-factor', '/account/sessions']) {
      const at = html.indexOf(`href="${href}"`);
      assert.ok(at > 0, `${href} is on the ${lang} page`);
      const tag = html.slice(html.lastIndexOf('<a', at), at + href.length + 2);
      assert.match(tag, /class="set-row"/, `${href} is a row with a chevron on the ${lang} page`);
      assert.match(html.slice(at, at + 400), /set-chev/, `and it carries the chevron (${lang})`);
    }
  }
});

test('no raw checkbox stands in for a switch', () => {
  for (const lang of ['ar', 'en']) {
    const html = render(lang, { platform: true });
    assert.ok(!/type="checkbox"/.test(html), `the ${lang} settings screen has no bare checkbox`);
  }
});
