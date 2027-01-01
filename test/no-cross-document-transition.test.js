// The site does not opt in to the browser's automatic cross-document view transition.
//
// `@view-transition{navigation:auto}` made every navigation a cross-fade. A form POST that answers
// with a redirect - sign-up and sign-in are both exactly that - is then a navigation the browser
// tries to animate, and it cancels the transition and logs InvalidStateError on the one path every
// new customer walks. The at-rule is gone, and this test keeps it gone: it fails if the stylesheet
// opts in again, and it fails if any screen starts a view transition by hand, because then the
// ::view-transition rules and the reduced-motion promise would matter again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('no stylesheet opts the site into cross-document view transitions', () => {
  const files = fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.js'));
  const offenders = [];
  for (const f of files) {
    const text = read(path.join('src', f));
    if (/@view-transition\s*\{/.test(text)) offenders.push(`src/${f}`);
  }
  assert.deepEqual(offenders, [],
    'the automatic cross-document transition is what breaks a POST that redirects, which is sign-in');
});

test('nothing starts a view transition by hand either', () => {
  const files = fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.js'));
  const offenders = [];
  for (const f of files) {
    const text = read(path.join('src', f));
    if (/startViewTransition/.test(text)) offenders.push(`src/${f}`);
  }
  assert.deepEqual(offenders, [], 'no script opens a transition the browser would then have to finish');
});
