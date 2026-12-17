// The component library is checked, not trusted: every primitive is rendered here, and the
// stylesheet is searched for the classes the markup actually uses. A component that renders a
// class nothing styles, or that loses its accessible wiring in a refactor, fails this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/components.js';

const { COMPONENT_CSS } = C;

test('every class the components render is a class the stylesheet defines', () => {
  const html = [
    C.button({ label: 'حفظ', icon: 'q-plus' }),
    C.button({ label: 'حذف', kind: 'danger', size: 'sm', disabled: true }),
    C.button({ label: 'رجوع', href: '/x', kind: 'ghost', size: 'lg' }),
    C.iconButton({ label: 'إغلاق', icon: 'q-plus' }),
    C.field({ id: 'f1', label: 'الاسم', hint: 'اكتب الاسم', error: 'مطلوب', required: true }),
    C.field({ id: 'f2', label: 'ملاحظة', rows: 3, value: 'نص' }),
    C.selectField({ id: 'f3', label: 'الفرع', options: [{ value: 1, label: 'الرئيسي' }], value: 1 }),
    C.badge({ label: 'مدفوعة', tone: 'ok' }),
    C.card({ title: 'بطاقة', body: 'جسم', actions: C.button({ label: 'x' }) }),
    C.kpi({ label: 'الإيرادات', value: '1,000', unit: 'EGP', note: 'هذا الشهر' }),
    C.pageHeader({ title: 'الفواتير', subtitle: 'كل الفواتير', actions: C.button({ label: 'جديد' }) }),
    C.breadcrumbs({ items: [{ label: 'الرئيسية', href: '/' }, { label: 'الفواتير' }] }),
    C.alert({ tone: 'error', title: 'خطأ', body: 'لم يتم الحفظ' }),
    C.emptyState({ title: 'لا يوجد شيء', body: 'ابدأ بإضافة فاتورة', action: C.button({ label: 'إضافة' }) }),
    C.skeleton({ lines: 2 }),
    C.table({ caption: 'فواتير', columns: [{ key: 'no', label: 'الرقم' }, { key: 'total', label: 'الإجمالي', num: true, sortable: true }], rows: [['INV-1', '100']] }),
    C.pagination({ page: 2, pages: 5, href: (n) => `/p/${n}` }),
    C.dialog({ id: 'd1', title: 'تأكيد', body: 'هل أنت متأكد؟', actions: C.button({ label: 'نعم' }) }),
    C.tabs({ items: [{ key: 'a', label: 'أ' }], active: 'a', href: (k) => `?t=${k}` }),
    C.tooltip({ label: 'صافي', text: 'بعد الخصم', id: 't1' }),
    C.dropdown({ label: 'خيارات', items: [{ label: 'تصدير', href: '/e' }] }),
  ].join('\n');
  const classes = new Set();
  for (const m of html.matchAll(/class="([^"]+)"/g)) {
    for (const c of m[1].split(/\s+/)) if (c) classes.add(c);
  }
  const missing = [...classes].filter((c) => !COMPONENT_CSS.includes('.' + c));
  assert.deepEqual(missing, [], 'a rendered class with no rule in the stylesheet');
});

test('every field the reader types into is labelled and every error is announced', () => {
  const html = C.field({ id: 'email', label: 'البريد', error: 'بريد غير صحيح', hint: 'بريد العمل' });
  assert.match(html, /<label for="email">/, 'a label bound to the control');
  assert.match(html, /aria-describedby="email-hint email-error"/, 'the hint and the error are both described');
  assert.match(html, /aria-invalid="true"/, 'an invalid control says so');
  assert.match(html, /id="email-error"/, 'and the sentence it points at exists');
  assert.match(C.field({ id: 'email', label: 'البريد', required: true }), /required/, 'a required field says it is required');
  assert.ok(!/ required/.test(html), 'and a field that is not required does not say it is');
});

test('a disabled control cannot be used or focused, and says it is disabled', () => {
  const b = C.button({ label: 'حفظ', disabled: true });
  assert.match(b, /<button[^>]*disabled/, 'a disabled button is a disabled button');
  assert.match(b, /aria-disabled="true"/);
  const f = C.field({ id: 'x', label: 'x', disabled: true });
  assert.match(f, /disabled/, 'and so is a field');
  // A disabled link would still navigate, so the component refuses to build one.
  const link = C.button({ label: 'حفظ', href: '/save', disabled: true });
  assert.ok(!link.includes('href'), 'a disabled button must not keep its href');
});

test('text that comes from a person is escaped, never interpolated', () => {
  const evil = '<script>alert(1)</script>';
  for (const html of [
    C.button({ label: evil }),
    C.badge({ label: evil }),
    C.card({ title: evil, body: '' }),
    C.alert({ title: evil, body: evil }),
    C.field({ id: 'a', label: evil, value: evil, hint: evil, error: evil }),
    C.table({ caption: evil, columns: [{ key: 'a', label: evil }], rows: [] }),
    C.emptyState({ title: evil, body: evil }),
    C.pageHeader({ title: evil, subtitle: evil }),
    C.breadcrumbs({ items: [{ label: evil, href: '/' }, { label: evil }] }),
    C.dialog({ id: 'd', title: evil, body: '' }),
  ]) {
    assert.ok(!html.includes('<script>'), 'an unescaped value reached the markup');
    assert.ok(html.includes('&lt;script&gt;'), 'the value is still shown, escaped');
  }
});

test('the table is a real table, with headers a screen reader can bind to its cells', () => {
  const html = C.table({
    caption: 'الفواتير',
    columns: [{ key: 'no', label: 'الرقم' }, { key: 'total', label: 'الإجمالي', num: true }],
    rows: [['INV-1', '100']],
  });
  assert.match(html, /<caption>/, 'a caption names the table');
  assert.match(html, /<th scope="col"/, 'column headers are scoped');
  assert.match(html, /data-label="الإجمالي"/, 'each cell carries its own label for the stacked phone view');
  assert.match(html, /class="q-num"/, 'and a money column keeps its numeric alignment');
});

test('sorting is announced with aria-sort rather than an arrow alone', () => {
  const html = C.table({
    caption: 'c',
    columns: [{ key: 'no', label: 'الرقم', sortable: true }],
    rows: [['1']],
    sort: { by: 'no', dir: 'asc', href: (k) => `?sort=${k}` },
  });
  assert.match(html, /aria-sort="ascending"/);
  assert.match(html, /href="\?sort=no"/);
});

test('the overlay is the native dialog, and its title is bound to it', () => {
  const html = C.dialog({ id: 'confirm', title: 'تأكيد الحذف', body: 'لا يمكن الرجوع', actions: '' });
  assert.match(html, /<dialog/, 'the browser owns focus trapping and Escape');
  assert.match(html, /aria-labelledby="confirm-title"/);
  assert.match(html, /id="confirm-title"/);
});

test('the stylesheet moves in logical directions only, so Arabic needs no second copy', () => {
  const physical = [...COMPONENT_CSS.matchAll(/(?:^|[;{\s])(margin|padding|border)-(left|right)\s*:/g)].map((m) => m[0].trim());
  assert.deepEqual(physical, [], 'a physical side that would not mirror in Arabic');
});

test('motion in the library is optional: reduced motion turns it off', () => {
  assert.match(COMPONENT_CSS, /@media\(prefers-reduced-motion:reduce\)/, 'the library honours the setting');
  const animated = [...COMPONENT_CSS.matchAll(/animation:\s*([^;}]+)/g)].map((m) => m[1].trim());
  assert.ok(animated.length > 0, 'there is a skeleton animation to guard');
  // The guard has to come after the animation it cancels, so it is the last word in the cascade.
  assert.ok(COMPONENT_CSS.lastIndexOf('prefers-reduced-motion') > COMPONENT_CSS.indexOf('animation:'), 'the reduced-motion block comes after the animation');
});

test('the library reads its own colour tokens and no surface palette', () => {
  // A component that reaches for the page's palette inherits whichever stylesheet loaded first.
  // That is how a violet button appeared in a green system: the app's old --brand won the cascade.
  const legacy = ['--brand', '--green', '--ink', '--muted', '--line', '--card', '--surface', '--ok', '--warn', '--error'];
  for (const name of legacy) {
    const hit = new RegExp('var\\(\\s*' + name + '\\b').test(COMPONENT_CSS);
    assert.ok(!hit, `a component rule reads the surface's ${name}, which the library must not depend on`);
  }
  assert.ok(COMPONENT_CSS.includes('var(--c-brand)'), 'the action colour comes from a component token');
});

test('every component token is declared in every theme, so nothing falls back to an old value', () => {
  const used = new Set([...COMPONENT_CSS.matchAll(/var\((--c-[a-z0-9-]+)/g)].map((m) => m[1]));
  assert.ok(used.size >= 12, `the library should be reading a real token set, found ${used.size}`);
  const blocks = { 'public :root': /:root\{([\s\S]*?)\}/, 'console': /\[data-theme="console"[^{]*\{([\s\S]*?)\}/, 'console-light': /\[data-theme="console-light"[^{]*\{([\s\S]*?)\}/ };
  for (const [name, re] of Object.entries(blocks)) {
    const body = (COMPONENT_CSS.match(re) || [])[1] || '';
    const declared = new Set([...body.matchAll(/(--c-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const missing = [...used].filter((tok) => !declared.has(tok));
    assert.deepEqual(missing, [], `${name} does not declare ${missing.join(', ')}`);
  }
});

test('the console action colour is the system green, not the palette it replaced', () => {
  const console_ = (COMPONENT_CSS.match(/\[data-theme="console"[^{]*\{([\s\S]*?)\}/) || [])[1] || '';
  assert.match(console_, /--c-brand:#baf4d3/, 'the dark console takes the mint accent');
  assert.match(console_, /--c-brand-ink:#103c2b/, 'and its label ink, so the button text stays readable');
  assert.ok(!/#3730a3|#433cd6|#6366f1/i.test(COMPONENT_CSS), 'none of the old violet survives in the library');
  // Absence of violet is not enough: a link inside a component inherits the page's own `a` rule
  // unless the library paints it, which is how violet ids appeared in a green table.
  assert.match(COMPONENT_CSS, /:where\(\.q-table[^{]*\) a\{color:var\(--c-link\)/, 'the library paints its own links, at element weight');
  // A link rule written at class weight outranks .q-btn and paints a button's label the colour of
  // its own background - the same failure as the violet ids, one level deeper. So a button inside
  // a component must be given its own ink explicitly, whatever any link rule says.
  assert.match(COMPONENT_CSS, /a\.q-btn\{color:var\(--c-brand-ink\)\}/, 'a button inside a component keeps its own ink');
});

test('the KPI grid actually lays out in columns', () => {
  const css = COMPONENT_CSS;
  assert.match(css, /\.q-grid-4\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)\}/, 'four KPIs on one row, with a zero minimum so a long figure cannot widen the card');
  assert.match(css, /max-width:900px\)\{\.q-grid-3,\.q-grid-4\{grid-template-columns:repeat\(2/, 'two across on a tablet');
  assert.match(css, /max-width:520px\)\{\.q-grid-2,\.q-grid-3,\.q-grid-4\{grid-template-columns:minmax\(0,1fr\)/, 'one across on a phone');
});

test('kpi escapes its value, so markup is printed as text, not rendered', () => {
  const html = C.kpi({ label: 'x', value: '<span class="mono">1.00</span>' });
  assert.match(html, /&lt;span/, 'the caller must pass a plain figure');
});
