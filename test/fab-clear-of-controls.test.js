// The assistant circle sits over whatever scrolls beneath it, so the two things that make that safe
// are checked here: every page reserves room at its end for the circle, and the one screen whose
// interactive grid is full width on a phone takes the circle off entirely.
//
// Measured on the live build 3beb905 at 390 on /settings: the circle sat on the purple swatch, and a
// tap there opened the assistant instead of choosing the colour. A shortcut is not worth covering a
// control.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const fab = fs.readFileSync(path.join(root, 'src/assistant-fab.js'), 'utf8');
const shell = fs.readFileSync(path.join(root, 'src/shell.js'), 'utf8');

test('every page keeps room at its end for the circle', () => {
  assert.match(fab, /\.q-body,\.main\{padding-bottom:calc\(88px \+ env\(safe-area-inset-bottom\)\)\}/,
    'desktop reserves the circle footprint at the end of the document');
  const phone = fab.slice(fab.indexOf('@media (max-width:900px)'));
  assert.match(phone, /\.q-body,\.main\{padding-bottom:calc\(148px \+ env\(safe-area-inset-bottom\)\)\}/,
    'the phone reserves the bottom bar and the circle above it');
});

test('the settings screen takes the circle off at every width', () => {
  // Not only the phone: the swatch grid is a row of controls at 1280 too, and the circle covered the
  // edge of the card beside it. Settings is one tap from the navigation, so nothing is lost.
  assert.match(fab, /\[data-page="\/settings"\] \.q-fab-wrap\{display:none\}/,
    'the circle steps aside on settings');
  const rule = fab.slice(fab.indexOf('[data-page="/settings"]'));
  assert.ok(!rule.startsWith('[data-page="/settings"] .q-fab-wrap{display:none}\n@media'),
    'and the rule is not hidden inside a media query');
});

test('both frames say which page they drew, so the rule has something to match', () => {
  // /settings is still drawn by the older frame in ui.js, so the marker has to be in both: the
  // shell's root for the screens it draws, and the body for the ones ui.js draws.
  assert.match(shell, /class="q-shell" data-page="\$\{esc\(String\(active \|\| "\/"\)\)\}"/,
    'the shell root carries the active path');
  const ui = fs.readFileSync(path.join(root, 'src/ui.js'), 'utf8');
  assert.match(ui, /<body data-dev="\$\{[^}]*\}" data-page="\$\{esc\(String\(active \|\| '\/'\)\)\}">/,
    'and so does the body of the frame that draws settings');
});
