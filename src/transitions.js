// The approved motion, in one file, for every screen and every agent.
//
// The owner's rule (the design videos, Jan 2027): motion is a decision made once. A screen does not
// invent its own timing, and an agent does not add "a nice animation" to a page. What may move, for
// how long, and on which curve is written here and nowhere else, and a test holds it to the budget.
//
//   interactions   200ms   a control answering a hand: hover, press, a tab, a row
//   entrances      280ms   a block arriving on a screen
//   the ceiling    300ms   nothing on any page is timed longer than this
//   one curve      cubic-bezier(.16,1,.3,1)
//
// What may animate: colour, background-colour, border-colour, opacity, transform.
// What may never animate: box-shadow, filter, backdrop-filter, blur, and any layout property
// (width, height, top, left, margin, padding). Those repaint or reflow the page, and a page that
// reflows to say "hello" is a page that stutters on a phone.
//
// One effect per screen. The hero arrives, or a list staggers in - not both in the same place.
// A reader who asked for less motion gets none of it: every rule below is inside a query that
// respects prefers-reduced-motion, and the hidden state only exists once the script has decided
// the page may animate.
export const MOTION = {
  interaction: '200ms',
  entrance: '280ms',
  ceiling: '300ms',
  ease: 'cubic-bezier(.16,1,.3,1)',
  properties: ['color', 'background-color', 'border-color', 'opacity', 'transform'],
  never: ['box-shadow', 'filter', 'backdrop-filter', 'blur', 'width', 'height', 'top', 'left', 'margin', 'padding'],
};

// The tokens, for a stylesheet that may not declare them. The public sheet declares them in its own
// block already; the app and the shell declare --dur at 240ms, and the approved number is 200ms, so
// they are given the token block too - that is the one place where wiring this file changes a
// number, and it is the point of the exercise: one duration in every interface.
export const MOTION_TOKENS_CSS = `
:root{--dur:${MOTION.interaction};--dur-in:${MOTION.entrance};--ease:${MOTION.ease}}
`;

// The rules, without the tokens: a stylesheet that already declares the tokens appends only this.
export const MOTION_RULES_CSS = `
/* ---------- the approved motion ---------- */

/* A control answering a hand: colour and a small movement, never a shadow. */
.q-transition,.btn,.q-btn,a.q-link{transition:color var(--dur) var(--ease),background-color var(--dur) var(--ease),
  border-color var(--dur) var(--ease),opacity var(--dur) var(--ease),transform var(--dur) var(--ease)}

/* A block arriving: opacity and transform, at the entrance duration. */
.q-enter{transition:opacity var(--dur-in) var(--ease),transform var(--dur-in) var(--ease)}

/* A reader who asked for less motion gets the page without any of it. */
@media (prefers-reduced-motion: reduce){
  .q-transition,.btn,.q-btn,a.q-link,.q-enter{transition:none!important;animation:none!important}
}
`;

// What a page loads: the tokens and the rules together.
export const TRANSITIONS_CSS = MOTION_TOKENS_CSS + MOTION_RULES_CSS;
