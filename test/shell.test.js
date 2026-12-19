// The shell is the frame every signed-in screen will be drawn inside. It must not need the old
// application stylesheet, and it must carry the same destinations the old frame carried: a
// screen that loses a link in the move is a screen that quietly changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { appShell, SHELL_CSS } from '../src/shell.js';

const html = appShell({ lang: 'ar', company: { id: 1, name_ar: 'شركة النيل', name_en: 'Nile', rin: '100200300' }, active: '/entries', title: 'القيود اليومية', body: '<p>x</p>', theme: 'console', people: true });

test('the shell imports nothing from the application stylesheet', () => {
  const src = fs.readFileSync(new URL('../src/shell.js', import.meta.url), 'utf8');
  assert.ok(!/from '\.\/ui\.js'/.test(src), 'no import from ui.js');
  assert.match(src, /from '\.\/html\.js'/, 'escaping comes from the shared module');
});

test('every destination the old frame carried is still here', () => {
  for (const href of ['/', '/accounts', '/inventory', '/cost-centers', '/payroll', '/entries', '/pos', '/invoices', '/purchases', '/partners', '/reports/vat', '/reports/trial-balance', '/reports/income', '/reports/balance-sheet', '/settings', '/people']) {
    assert.ok(html.includes(`href="${href}"`), `the shell links to ${href}`);
  }
});

test('the current page is marked for the screen reader and for the eye', () => {
  assert.match(html, /href="\/entries"[^>]*aria-current="page"/);
  // A destination the phone bar also carries is marked in both places; one it does not carry
  // is marked only in the rail, which is correct rather than a missing state.
  const home = appShell({ lang: 'ar', active: '/', title: 'x', body: '' }).replace(/<style>[\s\S]*?<\/style>/, '');
  assert.equal((home.match(/aria-current="page"/g) || []).length, 2, 'the dashboard is marked in the rail and in the phone bar');
});

test('the shell draws from the library tokens, in both themes', () => {
  assert.match(SHELL_CSS, /var\(--c-bg\)/);
  assert.ok(!/#[0-9a-f]{6}/i.test(SHELL_CSS), 'no colour is typed into the shell: it comes from the tokens');
});

test('the phone bar replaces the rail below 900px, and the labels truncate rather than widen the page', () => {
  assert.match(SHELL_CSS, /@media \(max-width:900px\)\{[\s\S]*\.q-shell-side\{display:none\}/);
  // Five slots: the four places a person goes all day, and the menu that holds the rest.
  assert.match(SHELL_CSS, /grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(SHELL_CSS, /text-overflow:ellipsis/);
});

test('the shell carries the twenty-four themes, built from its own stylesheet', async () => {
  // The dashboard is where the tokens are painted, so a theme the shell does not carry is a theme
  // the dashboard ignores: the first 24-theme run found the dashboard drawing its light surface with
  // a green accent on top, because the generated blocks lived only in the application stylesheet.
  const { shellPage } = await import('../src/shell.js');
  const html = shellPage({ lang: 'ar', company: { name_ar: 'شركة' }, active: '/', title: 'لوحة التحكم', body: '', theme: 'green-dark' });
  for (const key of ['green-dark', 'blue-light', 'slate-dark']) {
    assert.ok(html.includes(`[data-theme="${key}"]`), `the shell is missing ${key}`);
  }
  assert.ok(html.includes('--scroll-thumb'), 'the shell is missing the scrollbar tokens');
});
