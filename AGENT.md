# For any agent or developer working on Qayd

Read this before you touch a screen.

## Motion

There is one set of approved transitions, in `src/transitions.js`. Use it.

- 200ms for a control answering a hand (hover, press, tab, row). 280ms for a block arriving.
  Nothing anywhere is longer than 300ms.
- One curve: `cubic-bezier(.16,1,.3,1)`, read as `var(--ease)`. Do not add a second one.
- Animate only colour, background-colour, border-colour, opacity, transform.
- Never animate box-shadow, filter, backdrop-filter, blur, or a layout property
  (width, height, top, left, margin, padding). They repaint or reflow.
- One effect per screen. If the hero arrives, the illustration inside it stays still.
- Every rule respects `prefers-reduced-motion: reduce`, and nothing is hidden unless the motion
  module has decided the page may animate. The page must be complete with scripting off.
- Do not invent an animation because a page feels plain. A plain page is a design question; a new
  animation is a rule broken.

`test/motion.test.js` and `test/transitions.test.js` hold these numbers. If you need a different
duration, change it in `src/transitions.js` and say why in the commit - not in one page's stylesheet.

## The rest of the design

- `DESIGN-RULES.md` for the rules a gate checks (native controls, integer columns, the Postgres suite).
- `docs/design/` for the design decisions.
- `src/sections.js` for the public site's section library: a page is a list of sections.
- `src/design-lab.js` (`/__design` with `QAYD_DEV_HARNESS=1`) to look at a colour, the type ramp, or a
  section before a page uses it.
