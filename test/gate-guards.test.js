// The gate is a program, and a program can be edited into something that passes. Two checks
// that were once shipped broken are guarded here at the source level, because the browser gate
// is too slow to run in a unit test and a quiet removal of one of its probes would look like a
// green build.
//
//   1. Two floors, not one: a control is aimed at (44x44) and a link inside text is read and
//      then clicked (24x24). One number for both either passes a 30px button or fails a link
//      in a sentence.
//   2. The bottom bar: at the end of a phone scroll, nothing may be drawn underneath it. The
//      check has to be able to fail, so the gate keeps a switch that takes the room away on
//      purpose, and this test refuses a gate without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const gate = fs.readFileSync(new URL('../scripts/gate-ui.mjs', import.meta.url), 'utf8');

test('the gate measures two kinds of target, and the floors are 44 and 24', () => {
  assert.match(gate, /const floor = control\(el\) \? 44 : 24;/,
    'the gate must measure a control at 44 and a link in text at 24');
  assert.match(gate, /el\.getAttribute\('role'\) === 'button'/, 'a role=button is a control');
  assert.match(gate, /checkbox\|radio/, 'a checkbox or radio is not measured as a control');
});

test('the gate checks the bottom bar at the end of the scroll', () => {
  assert.match(gate, /querySelectorAll\('\.bottomnav, \.q-bottom'\)/,
    'the probe must know both bars: the console draws .bottomnav and the report shell .q-bottom');
  assert.match(gate, /getComputedStyle\(el\)\.position !== 'fixed'/,
    'and it must fall back to any fixed strip at the bottom edge, so a third shell is not unchecked');
  assert.match(gate, /if \(width < 600\) \{/, 'the bar only exists on a phone width');
  assert.match(gate, /covered by the bottom bar/, 'a covered element has to be named in the failure');
  assert.match(gate, /atEnd/, 'a page that cannot reach its end is its own failure, not an overlap');
});

test('the bar check can fail: the self-test switch is present', () => {
  assert.match(gate, /QAYD_GATE_BAR_SELFTEST/, 'without the self-test nobody has seen the check fail');
  assert.match(gate, /padding-bottom:0 !important/, 'the self-test removes the room the page owes the bar');
});

test('every stylesheet that draws a screen carries the floor for a link that is a button', () => {
  const sheets = ['src/ui.js', 'src/shell.js', 'src/public-ui.js'];
  for (const file of sheets) {
    const src = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    const rule = src.split('\n').find((line) => line.startsWith('a.btn.btn,button.btn.btn,.q-btn.q-btn{')
      || line.startsWith('a.btn.btn{'));
    assert.ok(rule, `${file} must keep a floor rule for a.btn`);
    assert.match(rule, /min-height:(48|44)px/, `${file}: a button that is a link keeps its height floor`);
    assert.match(rule, /min-width:44px/, `${file}: and 44 wide, or an icon-sized one passes as a link`);
  }
});

test('the gate starts Chrome again instead of failing the build on a cold start', () => {
  // Run 234 failed with "chrome did not start" after sixteen seconds and nothing measured. A
  // gate that reports a red build because the browser was slow is a gate people stop trusting.
  assert.match(gate, /for \(let attempt = 1; attempt <= 3 && !targets; attempt \+= 1\)/,
    'the gate must try the browser more than once');
  assert.match(gate, /opened no debugging port on attempt/, 'each failed attempt must be named in the log');
  assert.match(gate, /lastWords\(chromeLog\)/, 'and carry Chrome\'s own last words, not one bare line');
  assert.match(gate, /chrome did not start after 3 attempts/, 'giving up must say how many attempts were made');
});

test('the gate measures a cut from below, a clamp and tight Arabic leading', () => {
  // A width check never sees the defect Ahmed saw on the chart months: Arabic carries its depth
  // under the baseline, so a box that is too short cuts the word from below.
  assert.match(gate, /el\.scrollHeight > el\.clientHeight \+ 1/, 'the vertical cut must be measured');
  assert.match(gate, /webkitLineClamp \|\| s\.lineClamp/, 'a line clamp must be named');
  assert.match(gate, /lh < fs \* 1\.35/, 'Arabic leading under 1.35x the type size is a defect');
  assert.match(gate, /rg\.getClientRects\(\)\.length/, 'only text that runs to two lines can collide');
  assert.match(gate, /QAYD_GATE_CLIP_SELFTEST/, 'without the self-test nobody has seen these probes fail');
});

test('the gate measures the ink of the text, not only the box it sits in', () => {
  // Cairo's glyphs stand above the line box and hang below it. The company name drew 24px of ink
  // in a 21px box and overflow:hidden cut two pixels off the top while every box measurement said
  // it fitted.
  assert.match(gate, /rgi\.selectNodeContents\(el\)/, 'the text rectangle is measured');
  assert.match(gate, /ink\.top < box\.top - 1 \|\| ink\.bottom > box\.bottom \+ 1/, 'ink outside the box is the defect');
  assert.match(gate, /ink outside its clipping box/, 'and it is named in the failure');
});
