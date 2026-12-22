# Design rules

Rules that a test or a gate holds us to, so they are checked instead of remembered.

## A control is drawn by the product, never by the browser

A `<select>`, a bare `<button>`, and `input[type=date|month|time|number]` are drawn by Chrome
unless the stylesheet takes them over: the system face, a white field on a dark page, and the
system's own arrow. One shipped that way on the dashboard — two selects beside our own inputs,
in another font and another shape.

So:

1. `appearance` is reset on every `select` and every `button` (`appearance:none`).
2. The face is Cairo (`font-family:inherit` under a Cairo body), never the system default.
3. A select's arrow is ours: an inline SVG in `background-image`, flipped with the direction.
4. `option` and `optgroup` carry an explicit background and ink, because Chrome on Windows
   otherwise paints them with the system's own colours.
5. `color-scheme` follows the theme, so the popup, the caret, the scrollbar and the calendar
   glyph belong to the page they are on.
6. The rules live in both stylesheets — `src/ui.js` (the console shell) and `src/components.js`
   (the `q-*` system) — because a page uses one or the other, and a reset in one leaves the
   other native.

**Checked by** `node scripts/check-native.mjs <base-url>`: it walks the screens that carry
controls, at 390 and 1280, in both languages and both modes, and fails on any select or button
whose computed `appearance` is not `none`, and on any control not set in Cairo.
