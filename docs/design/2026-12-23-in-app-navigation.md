# Navigating inside the app without reloading the document

Counted 23 Dec 2026, from the source: **102 `<form method="post">` + 50 `<a href="/...">` = 152
controls**, every one of them a full document navigation, and **220 `redirect(res, ...)`** in
`src/server.js`, so a button is: POST, 302, a fresh HTML document, the stylesheet, the shell script,
the theme CSS, the icons. There is no client-side router and there should not be one: the product is
server-rendered on purpose, and the server is the only thing that knows what a page may show.

The owner's sentence was «ليه كل زرار في قيد بيحمل الصفحة كلها». The answer is not a rewrite. It is
one small script that keeps the server rendering and stops throwing the document away.

## What it does

A progressive-enhancement layer, loaded once by the shell, that intercepts two things:

1. **A same-origin `<a href>` click** (no modifier keys, no `target`, no `download`).
2. **A same-origin `<form method="post">` submit** (no `enctype="multipart/form-data"`).

Both become a `fetch` of the destination with `Accept: text/html`, `redirect: 'follow'`, and the
form's own body. The answer is parsed with `DOMParser`, the new `document.querySelector('main')` is
swapped into the old one, `document.title` is set from the answer, and `history.pushState` puts the
URL in the bar. The stylesheet, the theme, and the shell stay where they are.

Two details that decide whether this works at all:

- **Inline scripts in the swapped content must run again.** Screens carry their own `<script>`
  (the WhatsApp QR poller, the chart mounts, the POS keypad). A `<script>` inserted with
  `innerHTML` never executes; the swap has to find each one, create a fresh element, copy its text,
  and append it. A script that ran before and holds a `setInterval` must be stopped first, so each
  screen's script gets one chance to register a teardown on `window.__qaydTeardown`.
- **Focus and scroll are part of the page.** After a swap: `scrollTo(0, 0)`, move focus to the new
  `<h1>`'s container for a screen reader, and leave the back/forward buttons working by handling
  `popstate` with the same swap.

## When it must NOT intercept (the full reload is the correct answer)

- Sign out, and switching company: both rebuild the session and every cached thing with it.
- Any response that is not `text/html`: a PDF, a CSV export, a print view, a file download.
- Any non-2xx after redirects, and any network failure: fall back to `location.assign(href)` so the
  person sees the server's own error page instead of a blank screen.
- Any control marked `data-full-nav` (a deliberate opt-out, for a screen that knows better).
- Anything cross-origin, and any link with a modifier key held.

## The marker

`<html data-nav="on">` is set by the shell only after the script is attached, so a page that failed
to load it still behaves like today's app. The ui gate keeps walking pages with a real browser and
measures layout, so the layer cannot hide a page from it: the gate's first click on every screen
must produce the same `<main>` it gets today.

## How it will be proven

Before: one live click measured on `/invoices` (a filter form) and one link to `/reports/vat`:
document requests, bytes transferred, time from press to the new content painted.
After: the same two, with the layer on. The number that matters is bytes, because the payload is the
shell + theme CSS + icons, and it is the same bytes on every press today.
