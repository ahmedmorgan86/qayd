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
