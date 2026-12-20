// A company with no cost centres cannot make a project: the screen says why and points at the page
// that fixes it, instead of showing an empty list to choose from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { projectsBody } from '../src/pages-projects.js';

test('with no cost centres the form says so and links to the cost centres screen', () => {
  const html = projectsBody({ lang: 'ar', projects: [], centres: [], today: '2026-12-20' });
  assert.match(html, /مفيش مراكز تكلفة عندك لسه/, 'the reason is on the screen');
  assert.match(html, /href="\/cost-centers"/, 'and the way to fix it');
  assert.ok(!/<select name="cost_center"/.test(html), 'no empty list to pick from');
  assert.match(html, /<button type="submit" disabled>/, 'the form cannot be sent with nothing to pick');
});

test('with a cost centre the form is the normal one', () => {
  const html = projectsBody({ lang: 'ar', projects: [], centres: [{ code: 'CC-100', name_ar: 'الفرع الجديد' }], today: '2026-12-20' });
  assert.match(html, /<select name="cost_center" required><option value="CC-100">/, 'the centre is offered');
  assert.ok(!/disabled>/.test(html), 'and the button works');
  assert.ok(!/مفيش مراكز تكلفة/.test(html), 'the empty-state line is gone');
});

test('the English screen says the same thing in English', () => {
  const html = projectsBody({ lang: 'en', projects: [], centres: [], today: '2026-12-20' });
  assert.match(html, /You have no cost centres yet/);
  assert.match(html, /the cost centres screen/);
});
