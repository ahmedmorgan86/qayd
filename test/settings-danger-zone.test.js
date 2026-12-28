// A settings screen follows one shape everywhere: the actions that change how the product looks or
// what it holds come first, and the action that closes the company comes last, alone, in red. The
// card used to sit third in the grid beside the theme and the second factor, where a reader meets it
// while looking for something else and a wrong click is one card away from a harmless one.
import test from 'node:test';
import assert from 'node:assert/strict';

const { settingsBody } = await import('../src/pages-docs.js');

const company = { name_ar: 'شركة النيل', name_en: 'Nile Co', rin: '100200300', activity_code: '0111' };
const render = (lang, extra = {}) => settingsBody({
  lang, company, etaCfg: { enabled: false }, periods: [], callback: null, missing: [], ...extra,
});

test('the archive action comes last, alone, and red', () => {
  for (const lang of ['ar', 'en']) {
    const html = render(lang);
    const archive = html.indexOf('/settings/company/archive');
    assert.ok(archive > 0, `the archive form is on the ${lang} page`);
    assert.equal(html.split('/settings/company/archive').length - 1, 1, 'and it is the only one');
    // Everything else on the page is above it: the cards a reader comes here for.
    for (const other of ['/settings/whatsapp', '/settings/company"', '/account/two-factor']) {
      const at = html.indexOf(other);
      assert.ok(at > 0, `${other} is on the ${lang} page`);
      assert.ok(at < archive, `${other} sits above the archive action on the ${lang} page`);
    }
    assert.match(html, /<button class="btn danger" type="submit">/, `the ${lang} button is the danger button`);
    assert.match(html, lang === 'ar' ? /منطقة الخطر/ : /Danger zone/, `the ${lang} page names the section`);
  }
});

test('a platform owner gets the backup card above the archive action too', () => {
  const html = render('ar', { platform: true });
  const backup = html.indexOf('/settings/backup');
  const archive = html.indexOf('/settings/company/archive');
  assert.ok(backup > 0 && backup < archive, 'backup is above the archive action');
});

test('an archived company is restored from the same place, and the restore is not dressed as danger', () => {
  const html = render('ar', { archivedAt: '2026-12-19' });
  assert.ok(html.indexOf('/settings/company/unarchive') > 0, 'the restore form is there');
  assert.ok(html.indexOf('/settings/company/archive') < 0, 'and the archive form is not');
  assert.match(html, /<button class="btn" type="submit">/, 'restoring is not a destructive-looking button');
});

test('the danger section is outside the grid, not a cell in it', () => {
  // The grid lays its children out side by side. A destructive action that sits in the grid is a
  // card beside the harmless ones however late it comes, which is what this test exists to stop.
  for (const lang of ['ar', 'en']) {
    const html = render(lang);
    const at = html.indexOf('<section class="danger-zone"');
    assert.ok(at > 0, `the ${lang} page has the section`);
    const before = html.slice(0, at);
    let depth = 0;
    for (const tag of before.match(/<div\b|<\/div>/g) || []) depth += tag === '</div>' ? -1 : 1;
    assert.equal(depth, 0, `the ${lang} section sits outside every open div, so it is not a grid cell`);
    const grid = before.indexOf('<div class="sec-grid">');
    assert.ok(grid >= 0 && grid < at, `and the grid comes before it on the ${lang} page`);
  }
});

test('a console page paints the danger button in the danger colour, not the brand colour', async () => {
  // .console .btn is as specific as .btn.danger and later in the sheet, so the danger colour lost on
  // every console page. Measured on the deployed settings screen: the archive button computed to
  // rgb(25, 99, 77), the brand green, while --bad is #a5342c.
  const { CSS } = await import('../src/ui.js');
  const css = CSS;
  assert.match(css, /\.console \.btn\.danger\{[^}]*var\(--bad\)/, 'the console sheet carries a danger rule');
  const at = css.indexOf('.console .btn.danger{');
  const brand = css.indexOf('.console .btn{');
  assert.ok(brand >= 0 && brand < at, 'and it comes after the rule it has to beat');
});

test('the two-column block spans the settings grid instead of being squeezed into one column', async () => {
  // Measured on the deployed page at 1600px before this rule: .sec-grid gave the .two block 635 of
  // 1294 px and its two children 371 and 240, so the periods table sat in a narrow strip.
  const { CSS } = await import('../src/ui.js');
  assert.match(CSS, /\.sec-grid>\.two\{grid-column:1\/-1\}/, 'the grid lets the two-column block span');
  const { settingsBody } = await import('../src/pages-docs.js');
  const html = settingsBody({ lang: 'ar', company: { name_ar: 'أ', name_en: 'A', rin: '1', activity_code: '1' }, etaCfg: { enabled: false }, periods: [], callback: null, missing: [] });
  assert.match(html, /<div class="two">/, 'and settings still uses that block');
});
