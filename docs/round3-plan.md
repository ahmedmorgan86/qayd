# Round three: the remaining items, in the owner's order

The order is the owner's: each item lands with its own before/after, and the whole round ships
as one deploy at the end. Nothing here goes to main on its own.

Done and proved (branch qayd/round3-visual):

1. Targets: a control is 44x44, a link in text or in a table cell is 24x24 with space. The gate
   measures both classes and fails per page. 123 -> 0 under-floor targets on the 12 measured
   screens, and 226 gate pages green.
2. Radius: one scale, `--r-out:24px` outside and `--r-in:16px` inside. 59 declarations moved onto
   the tokens. Measured in the DOM: `.q-card` 24, `.q-table tr` 16, `button.q-btn` 16.
3. One shadow: `--shadow`, and `--sh-1/2/3` resolve to it.
4. Field height: every field is 50 high (a select was 57 because of the browser's arrow box);
   fields on the older screens moved from 44 to 48. The 44 stays the floor, not the size.
5. The bottom bar: the gate scrolls every phone page to its end and fails if anything visible is
   drawn under the bar, on both shells (`.bottomnav` and `.q-bottom`). `QAYD_GATE_BAR_SELFTEST=1`
   takes the room away to prove the check bites: 34 pages fail, by name.

Still to do:

6. Brand versus status colour. The brand green may not carry a status meaning: success, warning,
   error and neutral each need their own colour, and the contrast test has to cover the four on
   their own surfaces in both modes.
7. Spacing, settled 2026-12-18 by the owner: 8 inside a group, 24 outside, and the 8px scale keeps
   exactly 8/16/24/32 with no 12 step. The 12 in the round-three list was an example of the
   principle, not a new token, and the scale's failing test stays as it is. Do not reopen this.
8. The eight UX rules: label above the field with every field on one line; a button whose text
   says the verb; every search box with a placeholder that says what it searches; OTP in
   separate boxes; long option lists become type-and-scroll pickers; padding inside buttons;
   12 inside a group and 24-32 outside; inner radius smaller than outer (done in item 2).
9. Layout, phone only: the six filter fields on /invoices stack and cost a full screen before
   the first row. On 390 they belong in a "فلترة" sheet behind one button that shows how many
   filters are active, and the screen opens on the data. On 1280 they stay visible.
10. Then: screenshots per item, the full suite, and one deploy for the round.
