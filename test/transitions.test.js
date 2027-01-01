// One file decides the motion, and a page cannot quietly disagree with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MOTION, TRANSITIONS_CSS } from '../src/transitions.js';
import { PUBLIC_CSS } from '../src/public-ui.js';

test('the approved motion is one place, with one curve and two durations', () => {
  assert.equal(MOTION.interaction, '200ms');
  assert.equal(MOTION.entrance, '280ms');
  assert.equal(MOTION.ceiling, '300ms');
  assert.match(TRANSITIONS_CSS, /--ease:cubic-bezier\(\.16,1,\.3,1\)/);
  assert.match(TRANSITIONS_CSS, /prefers-reduced-motion: reduce/);
});

test('the public stylesheet carries the approved motion, and only approved properties', () => {
  assert.ok(PUBLIC_CSS.includes(TRANSITIONS_CSS), 'the public pages load it');
  for (const decl of TRANSITIONS_CSS.matchAll(/transition\s*:\s*([^;}]+)/g)) {
    const props = decl[1].split(',').map((p) => p.trim().split(/\s+/)[0]);
    for (const prop of props) {
      if (prop === 'none!important' || prop === 'none') continue;
      assert.ok(MOTION.properties.includes(prop), `${prop} is not on the approved list`);
    }
  }
  for (const banned of MOTION.never) {
    assert.ok(!new RegExp(`transition:[^;}]*${banned}`).test(TRANSITIONS_CSS), `${banned} is never animated`);
  }
});

test('a new agent is told where the motion lives', () => {
  const guide = fs.readFileSync(new URL('../AGENT.md', import.meta.url), 'utf8');
  assert.match(guide, /src\/transitions\.js/);
  assert.match(guide, /Never animate box-shadow/);
  assert.match(guide, /One effect per screen/);
});
