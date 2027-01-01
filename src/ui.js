// Layout, styles and small render helpers. Arabic first; English is a mirror.
//
// Three visual directions live here, switchable at runtime with no data change:
//   neutral    - near-white surfaces, soft shadow, one accent, line icons
//   dark       - charcoal console, elevation by lightness, green only for action
//   editorial  - hairline rules instead of cards, big numbers, strict grid
// They differ in palette, surface treatment, type scale and density; the markup
// and every number are the same in all three.
import { L, dir, fmtDate, fmtDayFirst, label, count, COUNT, DOC_TYPE_LABEL, STATUS_LABEL, ETA_STATE_LABEL, dateHint } from './i18n.js';
import { FAB_CSS, fabMarkup, FAB_JS } from './assistant-fab.js';
import { NAV_JS } from './app-nav.js';
import { SEARCH_CSS, SEARCH_JS } from './search-suggest.js';
import { fmtMoney } from './money.js';
// Escaping and money are shared with the shell and the component library; re-exported here so
// the screens that still import them from this file do not change while they wait their turn.
import { esc, money } from './html.js';
export { esc, money };
import { RULE, REASONS, reason } from './password-rule.js';

const rule = (lang) => (lang === 'en' ? RULE.en : RULE.ar);

import { PLANS, TRIAL_DAYS, planByCode, subscriptionTerms, priceLabel } from './plans.js';


// The product ships one design in two modes. The older names stay in the stylesheet so a
// stored value never renders unstyled, but nothing offers them any more.
export const THEMES = ['console', 'console-light', ...THEME_KEYS];
// The two variants the product actually offers. The earlier three (neutral, dark,
// editorial) stay in THEME_LABEL only so an old stored value still resolves to a name.
// What the picker offers: the twelve accents, each in a light and a dark version.
export const THEME_CHOICES = [...THEME_KEYS];

// Every theme the picker offers needs a name in both languages, or the picker draws a blank row.
const PALETTE_LABEL = Object.fromEntries(COLOURS.flatMap((c) => [
  [`${c.key}-light`, [`${c.ar} فاتح`, `${c.en} light`]],
  [`${c.key}-dark`, [`${c.ar} غامق`, `${c.en} dark`]],
]));

export const THEME_LABEL = {
  ...PALETTE_LABEL,
  clean: ['فاتح', 'Light'],
  glassy: ['داكن', 'Night'],
  neutral: ['فاتح', 'Light'],
  dark: ['داكن', 'Dark'],
  editorial: ['تحريري', 'Editorial'],
  console: ['داكن', 'Dark'],
  'console-light': ['فاتح', 'Light'],
};

// Line icons, 24x24, stroke currentColor. No icon font, no network.
const ICONS = {
  '/': '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  '/accounts': '<path d="M4 6h9M4 12h13M4 18h6"/><circle cx="18" cy="6" r="1.8"/><circle cx="20" cy="12" r="1.8"/>',
  '/cost-centers': '<path d="M4 5h16M4 12h16M4 19h16"/><circle cx="8" cy="5" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="10" cy="19" r="1.6"/>',
  '/inventory': '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/>',
  '/payroll': '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 20c0-3.1 2.5-5.5 5.5-5.5s5.5 2.4 5.5 5.5"/><path d="M16 6.5h5M16 11h5M16 15.5h3"/>',
  '/pos': '<path d="M4 4h16v5H4z"/><path d="M5 9v11h14V9"/><path d="M9 14h6"/>',
  '/entries': '<path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v20H7.5A2.5 2.5 0 0 0 5 19.5z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
  '/invoices': '<path d="M6 2.5h7.5L18 7v14.5H6z"/><path d="M13.5 2.5V7H18M9 12h6M9 16h6"/>',
  '/purchases': '<path d="M4 7.5h16L18.5 20h-13z"/><path d="M9 7.5V5.5a3 3 0 0 1 6 0v2"/>',
  '/purchase-orders': '<path d="M6 3.5h9l3 3V20.5H6z"/><path d="M9 9h6M9 12.5h6M9 16h4"/>',
  '/reports/vat': '<circle cx="8.5" cy="8.5" r="2.2"/><circle cx="15.5" cy="15.5" r="2.2"/><path d="M18.5 5.5 5.5 18.5"/>',
  '/reports/trial-balance': '<path d="M12 4v15M7.5 19h9M3.5 8h17M6.5 8 3.5 14h6zM17.5 8l-3 6h6z"/>',
  '/reports/income': '<path d="M4 4v16h16"/><path d="M7.5 14.5l3.5-4 3 2.5 4-5.5"/>',
  '/reports/balance-sheet': '<path d="M6 2.5h8L18 6.5v15H6z"/><path d="M9 11h6M9 15h4"/><path d="M13.5 2.5V7H18"/>',
  '/settings': '<path d="M4 7h9M18 7h2M4 17h3M11 17h9"/><circle cx="15.5" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  '/platform': '<path d="M4 20h16M6 20V9l6-4 6 4v11"/><path d="M10 20v-5h4v5"/>',
  '/partners': '<circle cx="9" cy="8" r="3.2"/><path d="M2.8 20c0-3.4 2.8-5.4 6.2-5.4s6.2 2 6.2 5.4"/><path d="M16 5.2a3 3 0 0 1 0 5.6M17.4 14.8c2.3.6 3.8 2.3 3.8 5.2"/>',
};

const icon = (href) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[href] || ''}</svg>`;

import { COMPONENT_CSS, demoBanner, subBanner } from './components.js';
import { PUBLIC_CSS, PUBLIC_THEME_CSS, BRAND_SPRITE } from './public-ui.js';
import { MOTION_TOKENS_CSS, MOTION_RULES_CSS } from './transitions.js';
import { showsSearch } from './page-routes.js';

import { themeCssFrom, THEME_KEYS, COLOURS } from './palette.js';


export const CSS = `
@font-face{
  font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
  src:url('/fonts/cairo-arabic.woff2') format('woff2');
  unicode-range:U+0600-06FF,U+0750-077F,U+0870-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC,U+102E0-102FB,U+10E60-10E7E,U+1EE00-1EEBB;
}
@font-face{
  font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
  src:url('/fonts/cairo-latin-ext.woff2') format('woff2');
  unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF;
}
@font-face{
  font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
  src:url('/fonts/cairo-latin.woff2') format('woff2');
  unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}


/* ---------- spacing scale ----------
   Every padding, gap and margin in this file uses one of these tokens. Nothing else
   is allowed: test/spacing.test.js fails the build if a raw px value shows up in any
   of those properties, in the stylesheet or in an inline style attribute.
   Rhythm: 8 / 16 / 24 / 32. Sections are further apart than cards; a number sits one
   step (8px) from its label. */
:root{
  /* one scale, three steps, nothing else: 8 inside a group, 16 between fields, 24 between groups */
  --s1:8px; --s2:16px; --s3:24px;
  --bar-clear:calc(var(--s3) * 3);   /* room under a fixed bottom action */
  /* The phone tab bar's own height, measured in the browser rather than assumed: 82 on a
     390x844 viewport (rect 762-844), where its links are 52 high, the bar pads 8, and the label
     under each icon adds the rest. Every fixed control at the foot of a phone clears it with
     this one number, so the bar and the controls above it cannot drift apart. */
  --tabbar-h:82px;
  --nav-pad-b:calc(var(--s1) + env(safe-area-inset-bottom,0px));  /* clears the home indicator */
  --nav-clear:calc(var(--bar-clear) + var(--s3));                 /* room under the bottom bar */
  --card-pad:var(--s3);      /* inside every card, identical everywhere */
  --card-gap:var(--s3);      /* between cards in a grid */
  --section-gap:var(--s3);   /* between groups */
  --num-gap:var(--s1);       /* a number and its label */
  --row-pad:var(--s1);       /* rhythm inside a row or list item */
  --tap:44px;                /* the smallest thing a finger can hit, on every screen */
  /* One radius scale, two numbers: 24 outside, 16 inside. A card is 24, and everything it holds
     is 16, so the inner corner is always tighter than the one around it. The old set had six
     values (14, 12, 10, 9, 8, 6) and no rule, which is how two cards a finger apart ended up
     with corners that did not belong to the same product. */
  --r-out:24px; --r-in:16px;
  --r-xs:var(--r-in); --r-sm:var(--r-in); --r-md:var(--r-in); --r-lg:var(--r-out); --r-2:var(--r-in);
  --r-pill:999px;

  /* type: one size ramp, one weight scale, one line-height scale, one tracking scale.
     Nothing outside these is allowed; test/tokens.test.js fails the build otherwise. */
  /* One type scale, four sizes: 14 for every piece of reading, 16 for a card title, 20 for a
     section or page title, 28 for the one figure a screen is about. Two weights: 400 for the
     text, 700 for a heading. Line height 1.5 for reading and 1.2 for a heading, nothing between. */
  --fs-2xs:14px; --fs-xs:14px; --fs-sm:14px; --fs-base:14px;
  --fs-md:16px; --fs-lg:20px; --fs-xl:20px; --fs-2xl:28px;
  --w-body:400; --w-label:400; --w-bold:700; --w-display:700;
  --lh-1:1.2; --lh-2:1.2; --lh-3:1.5; --lh-4:1.5;
  /* Two steps the Arabic face needs and the old scale did not have: 1.4 for a heading or a
     button label that runs to two lines, and 1.65 for one nowrap line inside a box that clips,
     because Cairo's ink box is taller than a 1.5 line and it was being cut off top and bottom. */
  --lh-5:1.4; --lh-6:1.86;
  --ls-num:-.02em;   /* the big numbers only */
  --ls-title:-.01em; /* page titles only */
  --ls-label:.01em;  /* small caps-ish labels */
  --ls-0:0;

  /* role aliases: the names the components use */
  --h1:var(--fs-xl); --h1-w:var(--w-bold);
  --h2:var(--fs-md); --h2-w:var(--w-bold);
  --body:var(--fs-base); --small:var(--fs-xs); --kpi:var(--fs-2xl); --kpi-w:var(--w-bold);

  /* depth: three steps and nothing in between. Cards sit on the page: step 1 plus a
     hairline border, never a float. */
  /* One shadow. Three elevations (1px, 12px, 32px) all said "this thing floats" in three
     different voices; a menu, a dialog and a tooltip are the same distance from the page, so
     they cast the same shadow. A surface that carries a border instead keeps none. */
  --shadow:0 4px 16px rgba(20,60,37,.10);
  --sh-1:var(--shadow); --sh-2:var(--shadow); --sh-3:var(--shadow);
  --sh-ring:0 0 0 3px var(--ring-soft, rgba(25,99,77,.18));
  --sh-underline:inset 0 -2px 0 currentColor;

  /* motion: one scale of durations, an ease-out curve for anything that enters or moves,
     a spring for the release of a press, and never a linear default */
  --dur-fast:200ms; --dur:240ms; --dur-slow:300ms;
  --ease:ease-out; --ease-out:cubic-bezier(.16,1,.3,1); --ease-spring:cubic-bezier(.34,1.56,.64,1);
}

/* ---------- theme: neutral (default) ---------- */
[data-theme="neutral"]{
  --bg:#f5f6f8; --card:#fdfcfa; --surface-2:#f8f9fb;
  --ink:#101828; --muted:#667085; --line:#e7eaf0; --line-strong:#cfd5e0;
  --brand:#19634d; --brand-ink:#fdfcfa; --brand-soft:#e8f3ed;
  /* The two colours of the approved Qayd mark: the indigo tile and the paper it sits on. They are
     tokens so the head tags and the web manifest read them from here instead of repeating a hex. */
  --icon-tile:#19634d; --icon-paper:#f6f5f2;
  --ok:#0b7285; --ok-soft:#e5f3f7; --warn:#b54708; --warn-soft:#fffaeb; --bad:#b42318; --bad-soft:#fef3f2; --info:#175cd3; --info-soft:#eff8ff;
  --side-bg:#fdfcfa; --side-ink:#475467; --side-strong:#101828; --side-active-bg:#eef3ff; --side-active-ink:#1d4ed8; --side-line:#e7eaf0;
  --card-border:0; --card-shadow:var(--shadow);
  --radius:var(--r-out); --pad:var(--card-pad); --r-inner:var(--r-in); --side-w:234px; --gap:var(--card-gap);
  --kpi-bg:#fdfcfa; --kpi-border:0; --kpi-shadow:var(--shadow);
  --nav-radius:9px; --ic-op:.9;
  --ring:#3f63d6; --ring-soft:rgba(37,99,235,.16); --row-hover:rgba(37,99,235,.04);
  --sk-base:#eceef2; --sk-hi:rgba(255,255,255,.7);
}
/* ---------- theme: dark console ---------- */
[data-theme="dark"]{
  --bg:#0a0c0f; --card:#12161c; --surface-2:#171d25;
  --ink:#e7ebf1; --muted:#8d9aad; --line:#212831; --line-strong:#2c3540;
  --brand:#34d399; --brand-ink:#05281a; --brand-soft:#0e2a1f;
  --ok:#22d3ee; --ok-soft:#0b2b33; --warn:#fdb022; --warn-soft:#2a2313; --bad:#f97066; --bad-soft:#2b1615; --info:#60a5fa; --info-soft:#132033;
  --side-bg:#0d1015; --side-ink:#8d9aad; --side-strong:#e7ebf1; --side-active-bg:#171d25; --side-active-ink:#34d399; --side-line:#1b222b;
  --card-border:1px solid #1e252e; --card-shadow:none;
  --radius:var(--r-out); --pad:var(--card-pad); --r-inner:var(--r-in); --side-w:230px; --gap:var(--card-gap);
  --kpi-bg:#171d25; --kpi-border:1px solid #1e252e; --kpi-shadow:none;
  --nav-radius:8px; --ic-op:.95;
  --ring:#34d399; --ring-soft:rgba(52,211,153,.28); --row-hover:rgba(255,255,255,.04);
  --sk-base:#1a212a; --sk-hi:rgba(255,255,255,.05);
}
/* ---------- theme: editorial ---------- */
[data-theme="editorial"]{
  --bg:#fdfcfa; --card:transparent; --surface-2:#fafafa;
  --ink:#0a0a0a; --muted:#5f5f5f; --line:#dcdcdc; --line-strong:#0a0a0a;
  --brand:#0f5132; --brand-ink:#fdfcfa; --brand-soft:#f2f5f3;
  --ok:#0b7285; --ok-soft:#e5f3f7; --warn:#8a4b00; --warn-soft:#fdf6ec; --bad:#8c1d1d; --bad-soft:#fbf1f1; --info:#1f4e79; --info-soft:#f1f5f9;
  --side-bg:#fdfcfa; --side-ink:#3f3f3f; --side-strong:#0a0a0a; --side-active-bg:transparent; --side-active-ink:#0a0a0a; --side-line:#0a0a0a;
  --card-border:0; --card-shadow:none;
  --radius:0; --pad:var(--card-pad); --r-inner:0; --side-w:222px; --gap:var(--card-gap);
  --kpi-bg:transparent; --kpi-border:0; --kpi-shadow:none;
  --nav-radius:0; --ic-op:.55;
  --ring:#0f5132; --ring-soft:rgba(15,81,50,.14); --row-hover:rgba(15,81,50,.04);
  --sk-base:#eeeeee; --sk-hi:rgba(255,255,255,.7);
}

/* Motion: one duration and one curve, on hover, focus and disclosure only. No bounce,
   no scale, nothing that moves twice. */
a,.btn,.nav a,.docrow,.theme-opt,.pill,.delta,input,select,textarea,details>summary,
tbody tr,.kcard,.theme-dot{transition:background-color var(--dur) var(--ease),border-color var(--dur) var(--ease),
  color var(--dur) var(--ease),opacity var(--dur) var(--ease)}
/* A shadow is not animated anywhere in the product: it is the most expensive thing on this list to
   repaint, and a shadow that fades is a shadow nobody asked to watch. It appears, or it does not. */

*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--ink);
  font-family:"Cairo","Segoe UI",Tahoma,"Noto Naskh Arabic",system-ui,-apple-system,sans-serif;
  font-size:var(--body);line-height:var(--lh-3);-webkit-font-smoothing:antialiased}
a{color:var(--brand);text-decoration:none}
a:hover{text-decoration:underline}
.app{display:flex;min-height:100vh}

/* ---------- sidebar ---------- */
.side{width:var(--side-w);flex:0 0 var(--side-w);background:var(--side-bg);color:var(--side-ink);
  padding:var(--s2) var(--s2);position:sticky;top:0;height:100vh;overflow:auto;border-inline-end:1px solid var(--side-line)}
[data-theme="editorial"] .side{border-inline-end:1px solid var(--line)}
[data-theme="dark"] .side{border-inline-end:1px solid var(--side-line)}
.brand{display:flex;align-items:center;gap:var(--s1);margin-bottom:var(--s3);padding-inline:var(--s1);color:var(--side-strong)}
.brand .mark{width:32px;height:32px;border-radius:var(--r-in);background:var(--brand);color:var(--brand-ink);
  display:grid;place-items:center;font-weight:var(--w-bold);font-size:var(--fs-lg)}
.brand .mark{background:currentColor;color:var(--brand);border-radius:0;display:block;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;
  mask:url('/static/qayd-mark.svg') center/contain no-repeat}
[data-theme="editorial"] .brand .mark{border-radius:0;background:var(--ink);color:#fdfcfa}
.brand b{font-size:var(--fs-md);letter-spacing:var(--ls-label);display:block;line-height:var(--lh-1)}
.brand span{display:block;font-size:var(--fs-2xs);color:var(--muted);font-weight:var(--w-body);margin-top:var(--s1)}
/* A permission switch has to read as on or off at a glance: a clear box, and a filled one
   when it is on. The native control with a dark colour scheme is the honest version. */
input[type=checkbox]{width:18px;height:18px;accent-color:#6366f1;color-scheme:inherit;cursor:pointer;vertical-align:middle}
/* A table on a phone is not a table. Below the mobile breakpoint (718px) a table marked
   .stack becomes one card per row, each cell on its own line with the column name beside it,
   so nothing is squeezed into a column two characters wide. */
@media (max-width:717px){
  .stack thead{display:none}
  /* A card per row needs no minimum width. The min-width some tables carry so the desktop grid has
     room would otherwise push the row's values off a phone screen, and the reader gets a card of
     labels with the numbers beside them cut away - which is what the bank movements table did. */
  .stack{min-width:0 !important}
  .stack,.stack tbody{display:block}
  .stack tr{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:var(--r-2,10px);
    padding:var(--s1);margin-bottom:var(--s1);background:var(--card-2,transparent)}
  .stack td{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s2);
    border:0;padding:0 0 var(--s1);text-align:start}
  .stack td::before{content:attr(data-label);color:var(--muted);font-size:var(--fs-2xs);flex:0 0 auto}
  .stack td:empty{display:none}
  /* The name of the thing leads the card even when the table puts a date or a code first:
     a card headed "05/12/2026" makes the person read three lines to find out what it is. */
  .stack td.stack-title{display:block;order:-1;font-weight:var(--w-bold);font-size:var(--fs-sm);
    padding-bottom:var(--s1);margin-bottom:var(--s1);border-bottom:1px solid var(--line)}
  .stack td.stack-title::before{content:none}
  /* A cell that holds controls rather than a value: on a phone the label column leaves the control
     about a hundred pixels, which cuts a select to "…-14" and a reason box to a few letters. The
     cell goes full width and the label sits above the control instead of beside it. */
  .stack td.stack-wide{display:block}
  .stack td.stack-wide::before{content:attr(data-label);display:block;margin-bottom:var(--s1)}
  .stack td.stack-wide > *{width:100%;max-width:none}
  /* A card's first line is the thing the card is about, even when it happens to be a code. A Latin
     string inside an RTL card otherwise takes its own direction and jumps to the far edge, so the
     one element that leads the card is the one element on the wrong side. */
  [dir="rtl"] .stack td.stack-title, [dir="rtl"] .stack td.stack-title > *{text-align:right}
  [dir="ltr"] .stack td.stack-title, [dir="ltr"] .stack td.stack-title > *{text-align:left}
  /* The primary action of a screen stays reachable at the top on a phone. */
  a.mobile-action{display:flex;margin-bottom:var(--s1)}
}
@media (min-width:718px){ a.mobile-action{display:none} }

/* A filter row on a phone: each control full width with its own label, and the button last
   and full width, instead of three controls wedged onto one line. */
@media (max-width:717px){
  .filters{flex-direction:column;align-items:stretch;gap:var(--s1);margin:0}
  .filters>label,.filters>.field{width:100%;margin:0}
  .filters select,.filters input{width:100%;max-width:none!important}
  .filters .btn,.filters button{width:100%}
}

/* A screen whose job is one commit (take payment, save the form) keeps that commit on screen
   at the bottom on a phone, so it is never below the fold. It is the same button, not a copy:
   the form around it submits exactly as before. */
@media (max-width:717px){
  /* Fixed, not sticky: a sticky button still sits below the fold until you scroll to it. */
  /* The primary action sits above the tab bar, never inside it: at bottom:8 it was drawn under
     the bar on every form in the product, so the button that sends the page was invisible. */
  /* It sits ON the tab bar with no space between them. Measured on the live build at 390, an 8px
     space there let the cart's own text scroll through it - "الفرع الرئيسي" appeared in the strip
     under the pay button, which reads as content drawn over the button even though the button was
     on top at every point of its own box. No space means nothing can leak. */
  .pos-pay,.form-primary{position:fixed;inset-inline:var(--s1);
    bottom:calc(var(--tabbar-h) + env(safe-area-inset-bottom,0px));
    z-index:6;width:auto;margin:0;box-shadow:var(--sh-2)}
  body{padding-bottom:var(--bar-clear)}
}
.nav{display:flex;flex-direction:column;gap:var(--s1)}
.nav a{display:flex;align-items:center;gap:var(--s1);padding:var(--s1) var(--s1);border-radius:var(--nav-radius);
  color:var(--side-ink);font-size:var(--fs-base);line-height:var(--lh-2)}
.nav a .ic{width:17px;height:17px;flex:0 0 17px;opacity:var(--ic-op)}
.nav a:hover{background:var(--side-active-bg);color:var(--side-strong);text-decoration:none}
.nav a.on{background:var(--side-active-bg);color:var(--side-active-ink);font-weight:var(--w-label)}
[data-theme="editorial"] .nav a.on{font-weight:var(--w-bold);box-shadow:var(--sh-underline)}
[data-theme="editorial"] .nav a{border-bottom:1px solid #efefef;padding:var(--s1) var(--s1)}
.side .who{margin-top:var(--s2);padding-top:var(--s2);border-top:1px solid var(--side-line);font-size:var(--fs-xs);color:var(--muted)}
[data-theme="editorial"] .side .who{border-top:1px solid var(--ink)}
.side .who b{display:block;color:var(--side-strong);font-size:var(--fs-sm);font-weight:var(--w-label);line-height:var(--lh-2)}
.who .rin{display:block;font-size:var(--fs-2xs);color:var(--muted);font-variant-numeric:tabular-nums;margin-top:var(--s1)}
.who-other{margin-top:var(--s1);font-size:var(--fs-xs)}
.who-other a{display:inline-block;color:var(--brand)}

/* theme switch */
.themes{display:flex;gap:var(--s1);margin-top:var(--s2);padding-top:var(--s2);border-top:1px solid var(--side-line)}
[data-theme="editorial"] .themes{border-top:1px solid var(--line)}
.themes a{flex:1;text-align:center;font-size:var(--fs-2xs);padding:var(--s1) var(--s1);border-radius:var(--r-in);
  border:1px solid var(--line);color:var(--muted);line-height:var(--lh-1)}
[data-theme="editorial"] .themes a{border-radius:0}
.themes a:hover{text-decoration:none;border-color:var(--line-strong);color:var(--ink)}
.themes a.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink);font-weight:var(--w-label)}

/* ---------- main ---------- */
.main{flex:1;min-width:0;padding:var(--s3) var(--s3) var(--s3)}
@media (min-width:1180px){.main{max-width:1240px;margin-inline:auto;width:100%}}
.top{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--s2);margin-bottom:var(--s2);flex-wrap:wrap}
/* A heading that runs to two lines needs leading that clears the Arabic glyph box. At 1.2 the
   descender of one line sat on the marks of the next, and the gate now measures that. */
h1{font-size:var(--h1);font-weight:var(--h1-w);margin:0 0 var(--s1);letter-spacing:var(--ls-title);line-height:var(--lh-5)}
.sub{color:var(--muted);font-size:var(--small)}
h2{font-size:var(--h2);font-weight:var(--h2-w);margin:0 0 var(--s1);line-height:var(--lh-5)}
[data-theme="editorial"] h1{letter-spacing:var(--ls-title)}
[data-theme="editorial"] h2{letter-spacing:var(--ls-label);text-transform:none}

/* ---------- surfaces ---------- */
.card{background:var(--card);border:var(--card-border);border-radius:var(--radius);
  padding:var(--pad);margin-bottom:var(--gap);box-shadow:var(--card-shadow);overflow-x:auto}
[data-theme="editorial"] .card{border-top:1px solid var(--ink);margin-bottom:var(--s3);overflow:visible}
[data-theme="editorial"] .card:first-child{border-top-width:2px}
.grid{display:grid;gap:var(--gap);grid-template-columns:repeat(auto-fit,minmax(196px,1fr))}
.kpi{background:var(--kpi-bg);border:var(--kpi-border);border-radius:var(--radius);
  padding:var(--s2) var(--s2);box-shadow:var(--kpi-shadow)}
[data-theme="editorial"] .kpi{border-top:2px solid var(--ink);padding:var(--s1) 0 0;border-radius:0}
.kpi .k{font-size:var(--small);color:var(--muted);margin-bottom:var(--s1);line-height:var(--lh-2)}
.kpi .v{font-size:var(--kpi);font-weight:var(--w-bold);font-variant-numeric:tabular-nums;
  font-feature-settings:"tnum" 1;letter-spacing:var(--ls-num);line-height:var(--lh-1);white-space:nowrap}
.kpi .n{font-size:var(--fs-xs);color:var(--muted);margin-top:var(--s1)}
.two{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:var(--gap);align-items:start}
.dash{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--gap);align-items:start}
.dash .wide{grid-column:1 / -1}
@media (max-width:760px){.dash{grid-template-columns:1fr}}
.two>*,.grid>*{min-width:0}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:var(--s2)}
/* Two fields side by side are a pair only when the screen is wide enough to show both
   labels and both boxes without squeezing either. Below 900 they are one column, which is
   the width a tablet in portrait actually has once the rail and the card padding are taken. */
@media (max-width:899px){.row2{grid-template-columns:minmax(0,1fr)}}
.row3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:var(--s2)}
/* A document's header fields are two columns, not three: a party name and a date want half the
   card each, and the third column only ever held a short branch name beside them. */
.doc-fields{grid-template-columns:1fr 1fr}
/* The lines and their total are one thing, so they sit side by side: the lines take the width
   and the total is a rail that stays in view while the rows are typed - sticky on a desktop,
   and at the foot of the screen on a phone, where the rail would be below the last row. */
.doc-grid{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:var(--s2);align-items:start}
.doc-lines{min-width:0}
.doc-totals{position:sticky;top:var(--s2);display:flex;flex-direction:column;gap:var(--s1);
  border:1px solid var(--line);border-radius:var(--r-inner);background:var(--card);padding:var(--s2)}
.doc-totals .btn{width:100%}
.tot-line{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s1);font-size:var(--fs-sm)}
.tot-line.tot-grand{border-top:1px solid var(--line);padding-top:var(--s1);font-size:var(--fs-md);font-weight:var(--w-bold)}
.tot-line.tot-grand .mono{font-size:var(--fs-md);font-weight:var(--w-bold)}
.doc-save-mobile{display:none}
@media (max-width:1100px){
  .doc-grid{grid-template-columns:minmax(0,1fr)}
  /* One bar, not two: the total and the button that sends it, pinned together above the tab bar.
     Two stacked bars would take 200 of the 844 a phone has; one takes 68. The bar carries the
     figure in bold and the button at its end, and the form keeps room for the bar so the last
     line is never behind it. */
  .doc-totals{position:fixed;top:auto;inset-inline:var(--s1);
    bottom:calc(var(--tabbar-h) + var(--s1) + env(safe-area-inset-bottom,0px));z-index:6;
    flex-direction:row;align-items:center;gap:var(--s1);padding:var(--s1);box-shadow:var(--shadow)}
  .doc-totals .tot-line{display:none}
  .doc-totals .tot-line.tot-grand{display:flex;flex:1;border:0;padding:0;align-items:center;gap:var(--s1);margin:0}
  .doc-totals p,.doc-totals>span.small{display:none}
  /* The button lives in the bar, so it stops being pinned itself and flows at the bar's end. */
  .doc-totals .btn{position:static;width:auto;margin:0;min-height:44px;padding:0 var(--s2);box-shadow:none}
  .doc-form{padding-bottom:calc(var(--tabbar-h) + 72px)}
}
.tot-line.tot-grand{border-top:1px solid var(--line);padding-top:var(--s1);font-size:var(--fs-md);font-weight:var(--w-bold)}
.tot-line.tot-grand .mono{font-size:var(--fs-md);font-weight:var(--w-bold)}
.doc-save-mobile{display:none}

}
.hr{height:1px;background:var(--line);margin:var(--s2) 0}

/* ---------- type helpers ---------- */
.muted{color:var(--muted)}
.small{font-size:var(--small)}
/* Sign-out is a POST, because a GET that ends a session can be fired by a prefetch,
   a crawler or an <img>. These rules let a submit button sit where a link used to,
   so the words and the place do not change, only the method. */
.inline-form{display:inline;margin:0}
.linkbtn{background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;cursor:pointer;text-decoration:underline}
.linkbtn:hover{text-decoration:underline}
.mono{font-family:"Cairo","Segoe UI",Tahoma,sans-serif;font-variant-numeric:tabular-nums;
  font-size:var(--fs-sm);direction:ltr;unicode-bidi:isolate}
/* The digits run left to right so "14%" keeps its percent beside the number, but that also
   makes text-align:start resolve to the left edge. A mono block belongs at the page's own
   start edge, which in Arabic is the right, under the label it belongs to. */
[dir="rtl"] :where(.mono){text-align:right}
[data-theme="dark"] .mono{color:#cfd8e3}

/* The platform's own two rules: a grid of companies, and the head of each card. */
.pf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:var(--gap)}
.co-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s1);flex-wrap:wrap}
.co-card form{margin-top:var(--s2)}
.co-card .btn{width:100%}
.pf-head{display:flex;align-items:center;justify-content:space-between;gap:var(--s2);flex-wrap:wrap;margin:0 0 var(--s2)}
.pf-head h2{margin:0;font-size:var(--fs-lg)}
.co-card{display:flex;flex-direction:column;gap:var(--s1)}
.co-top{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--s1);flex-wrap:wrap}
.co-nm{font-size:var(--fs-md);line-height:var(--lh-2)}
.co-meta{display:flex;align-items:center;flex-wrap:wrap;gap:var(--s1)}
/* A line of two dates has to be allowed to break: inside a pill it could not, and it ran past the
   card edge at 1440. */
.co-trial{display:flex;flex-direction:column;overflow-wrap:anywhere}
.co-actions{margin-top:auto;display:flex;flex-direction:column;gap:var(--s1);padding-top:var(--s1)}
.co-act>summary{list-style:none;cursor:pointer}
.co-act>summary::-webkit-details-marker{display:none}
.co-act[open]>summary{margin-bottom:var(--s1)}
.co-act-form{display:flex;flex-direction:column;gap:var(--s1);margin:0}
.pf-decide{display:flex;align-items:center;gap:var(--s1);flex-wrap:nowrap;margin:0}
.pf-decide input{width:10rem;min-width:0}
.q-table td .small{display:block}
@media(max-width:680px){
  .q-table td.pf-decide-cell{display:block;text-align:start}
  .q-table td.pf-decide-cell::before{display:block;margin-bottom:var(--s1)}
  .pf-decide{flex-wrap:wrap}
  .pf-decide input{width:100%}
}

/* ---------- tables ---------- */
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}

/* A row is the unit of work in this product, so a row is as short as the face allows and no
   shorter. 1.4 is that floor, not a preference: Cairo sets an ink box taller than its line, and
   at 1.2 a two-line cell closed up to where the UI gate refused it on twelve pages. The 8 above
   and below is the whole gap; a row carrying a control is set by the control's 44, which is the
   thumb's floor and the reason a row with a button in it is the only tall one. */
th,td{padding:var(--s1) var(--s1);border-bottom:1px solid var(--line);text-align:start;font-size:var(--body);
  line-height:var(--lh-5);vertical-align:middle;overflow-wrap:anywhere}
th{font-size:var(--fs-xs);color:var(--muted);font-weight:var(--w-label);background:var(--surface-2);
  letter-spacing:var(--ls-label);text-transform:uppercase}
[data-theme="editorial"] th{background:none;border-bottom:1px solid var(--ink);color:var(--ink);font-weight:var(--w-bold)}
[data-theme="dark"] th{background:var(--surface-2)}
tr:last-child td{border-bottom:none}
/* An amount is right-aligned in both directions so the decimal point is one column,
   and the figures are tabular so 1 and 8 take the same width. */
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1;white-space:nowrap}
tbody tr{transition:background-color var(--dur) var(--ease)}
tbody tr:hover td{background:var(--row-hover)}
tfoot th,tfoot td{font-weight:var(--w-bold)}
/* A long list scrolls inside its own box, so the head stays put while it moves. */
.tscroll{max-height:min(70vh,620px);overflow:auto;overscroll-behavior:contain}
.tscroll thead th{position:sticky;top:0;z-index:2}
.tscroll tfoot th,.tscroll tfoot td{position:sticky;bottom:0;z-index:2;background:var(--card)}

/* ---------- pills, buttons, forms ---------- */
.pill{display:inline-flex;align-items:center;gap:var(--s1);padding:0 var(--s1);min-height:24px;border-radius:999px;font-size:var(--fs-xs);line-height:var(--lh-2);
  border:1px solid var(--line);background:var(--surface-2);color:var(--muted);white-space:nowrap}
[data-theme="editorial"] .pill{border-radius:2px}
.pill::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;flex:0 0 6px;opacity:.9}
.pill.ok{background:var(--ok-soft);border-color:var(--ok-soft);color:var(--ok)}
.pill.warn{background:var(--warn-soft);border-color:var(--warn-soft);color:var(--warn)}
.pill.bad{background:var(--bad-soft);border-color:var(--bad-soft);color:var(--bad)}
.pill.info{background:var(--info-soft);border-color:var(--info-soft);color:var(--info)}
/* A button label needs air on both sides: 16 was a label touching its own edge on a two-word
   button. 20 inline, and the height does the vertical work. */
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;
  border-radius:var(--r-in);border:1px solid var(--brand);
  background:var(--brand);color:var(--brand-ink);font-size:var(--fs-sm);cursor:pointer;font-family:inherit;font-weight:var(--w-label);line-height:var(--lh-5)}
[data-theme="editorial"] .btn{border-radius:0}
.btn:hover{text-decoration:none;filter:brightness(1.06)}
/* One button height everywhere, and 8 between them, so a row of actions sits on one line. */
button.btn,button[type="submit"],button[type="button"]:not(.menu-btn):not(.menu-x):not(.linkbtn),
a.btn,.row-act,.seg a,.seg button{min-height:48px;min-width:44px;display:inline-flex;align-items:center;justify-content:center}
.btn+.btn,a.btn+a.btn,button+button.btn,.actions>.btn+.btn,.actions>a+.btn,.actions>button+button{margin-inline-start:0}
.actions{gap:var(--s1)}
.btn.ghost{background:transparent;color:var(--brand);border-color:var(--line-strong)}
.btn.sm{padding:var(--s1) var(--s1);font-size:var(--fs-xs)}
.btn.danger{background:transparent;border-color:var(--bad);color:var(--bad)}
input,select,textarea{font-family:inherit;font-size:var(--fs-sm);padding:var(--s1) var(--s1);border:1px solid var(--line-strong);
  border-radius:var(--r-in);background:var(--card);color:var(--ink);width:100%;font-variant-numeric:tabular-nums}
[data-theme="editorial"] input,[data-theme="editorial"] select,[data-theme="editorial"] textarea{border-radius:0;background:#fdfcfa}
[data-theme="dark"] input,[data-theme="dark"] select,[data-theme="dark"] textarea{background:#0f141a}
/* ---------- native controls ----------
   A select, a date field and a bare button are drawn by the browser unless they are told not
   to be, and the browser draws them with the system font, a white field and the system's own
   arrow - which is what a dark screen was showing beside our own inputs. Every one of them is
   reset here: the face is Cairo, the field is the card's own surface, the arrow is ours (an
   inline SVG, so it costs no request and flips with the direction), and color-scheme follows
   the theme so the popup a person opens is dark on a dark screen. */
select{appearance:none;-webkit-appearance:none;-moz-appearance:none;cursor:pointer;
  font-family:inherit;color:var(--c-ink);background-color:var(--c-surface);border:1px solid var(--c-border);
  border-radius:var(--r-in,16px);padding-inline:var(--s2) var(--s3);height:50px;
  background-image:url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%237d8c86' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E");
  background-repeat:no-repeat;background-size:16px 16px;background-position:right 6px center}
html[dir="rtl"] select{background-position:left 6px center}

/* ---------- the open list ----------
   Until now only the closed field was ours: the list that opens under it was the browser's white
   box with a blue highlight, which on a dark screen is the same defect as a browser-drawn button.
   base-select asks the browser to let the stylesheet draw the picker itself, so the list takes the
   card's surface, the product's radius, the token shadow and the brand's highlight. It is asked for
   inside @supports, so a browser without it keeps the list it has always drawn and nothing breaks;
   the field, the keyboard, the arrows, Enter/Escape and type-ahead stay the browser's own, because
   this is still a native select. The arrow stays the one we draw, so the browser's icon is hidden. */
@supports (appearance: base-select) {
  select,select::picker(select){appearance:base-select}
  select::picker-icon{display:none}
  /* The list a person opens is the product's too. Until this block it was the browser's white box
     with a blue highlight - the same defect as a browser-drawn button, and just as visible on a dark
     screen. base-select asks the browser to let the stylesheet draw the picker itself; a browser
     without it keeps the list it has always drawn, and the keyboard, the arrows, Enter, Escape and
     type-ahead stay the browser's own, because this is still a native select. The arrow stays the
     one we draw, so the browser's own icon is hidden.
     The steps are written as 8 and 16 rather than read from a token: the picker is drawn in both
     bundles, and one of them carries no spacing token at all, so a var() there resolves to nothing
     and the list came out with no padding. Both numbers are on the scale the spacing test enforces. */
  select::picker(select){background:var(--card);color:var(--ink);border:1px solid var(--line-strong);
    border-radius:var(--r-in);box-shadow:var(--shadow);padding:8px;margin-block:8px;
    font-family:inherit;max-height:min(60vh,420px);overflow-y:auto}
  select option{font-family:inherit;color:var(--ink);background:var(--card);
    padding:8px 16px;border-radius:var(--r-in);cursor:pointer}
  select option:checked{background:var(--brand-soft);color:var(--brand-deep)}
  select option:hover,select option:focus-visible{background:var(--brand-soft);color:var(--brand-deep)}
  select option:disabled{color:var(--muted);cursor:not-allowed}
}
/* Chrome on Windows paints an option with the system's own colours unless it is told both. */
option,optgroup{background:var(--card);color:var(--ink);font-family:inherit}
/* The calendar glyph and the number spinners belong to the field, so they follow its theme. */
input[type=date],input[type=month],input[type=time],input[type=datetime-local],input[type=number]{color-scheme:inherit}
input::-webkit-calendar-picker-indicator{cursor:pointer;opacity:.7}
[data-theme$="-dark"] input::-webkit-calendar-picker-indicator{filter:invert(1);opacity:.8}
input[type="number"]::-webkit-inner-spin-button{opacity:.6}
[data-theme$="-dark"] input[type="number"]::-webkit-inner-spin-button{filter:invert(1)}
/* color-scheme is the switch the browser reads for scrollbars, popups and the caret. */
[data-theme$="-dark"],:root{color-scheme:light}
[data-theme$="-dark"]{color-scheme:dark}
/* A button with no class of its own still gets the product's button, never the browser's. */
/* A button with no class of its own takes the ghost button's shape, not a grey system box: the
   same outline, the same ink, and it reads as ours on a light page and on a dark one. */
button{font-family:inherit;font-size:var(--fs-sm);color:var(--brand);background:transparent;
  border:1px solid var(--line-strong);border-radius:var(--r-in);padding:0 var(--s2);cursor:pointer;
  appearance:none;-webkit-appearance:none}
button:hover{background:var(--row-hover);border-color:var(--brand)}
button:disabled{opacity:.55;cursor:not-allowed}
/* One ring, visible on every interactive element, keyboard or not. */
/* A 2px ring and a soft halo, so the focused control is obvious on a dark surface as well as
   a light one: the ring carries the contrast, the halo carries the glow. */
:focus-visible{outline:2px solid var(--ring);outline-offset:2px;box-shadow:var(--sh-ring)}
/* The ring appears at once: a focus indicator that fades in over 240ms is a ring a person
   tabbing quickly never sees, so box-shadow is left out of the transition that every control
   carries. The colour and the background still ease. */
input:focus,select:focus,textarea:focus{outline:2px solid var(--ring);outline-offset:1px;border-color:var(--ring);box-shadow:var(--sh-ring);
  transition:background-color var(--dur) var(--ease),border-color var(--dur) var(--ease),opacity var(--dur) var(--ease)}
label{display:block;font-size:var(--fs-xs);color:var(--muted);margin-bottom:var(--s1)}
.field{margin-bottom:var(--s1)}
.field-err{color:var(--bad);font-size:var(--fs-xs);margin-top:var(--s1);line-height:var(--lh-2)}
.actions{display:flex;gap:var(--s1);flex-wrap:wrap;align-items:center}
.msg{padding:var(--s1) var(--s2);border-radius:var(--r-in);margin-bottom:var(--s2);font-size:var(--fs-sm);border:1px solid transparent}
.msg.err{background:var(--bad-soft);border-color:var(--bad-soft);color:var(--bad)}
.msg.ok{background:var(--ok-soft);border-color:var(--ok-soft);color:var(--ok)}
.msg.info{background:var(--info-soft);border-color:var(--info-soft);color:var(--info)}
/* The demo banner is a warning, and it had no rule of its own: it fell through to bare .msg, so the
   text sat in the page's own colour on the page's own background. A banner that says "these figures
   are not yours" has to be readable in every theme, so it takes the theme's warn pair, which is
   defined per theme and flips with it. Never a fixed colour here. */
.msg.warn{background:var(--warn-soft);border-color:var(--warn-soft);color:var(--warn)}
.chip{display:inline-flex;align-items:center;min-height:44px;padding:var(--s1) var(--s2);border-radius:var(--r-in);background:var(--surface-2);font-size:var(--fs-xs);color:var(--muted)}
[data-theme="editorial"] .chip{background:none;border:1px solid var(--line);border-radius:0}
.dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 var(--num-gap);font-size:var(--fs-sm);margin:0}
.dl dt{color:var(--muted);padding:var(--s1) 0;border-bottom:1px solid var(--line);font-size:var(--fs-sm)}
.dl dd{margin:0;padding:var(--s1) 0;border-bottom:1px solid var(--line);justify-self:stretch;text-align:start;
  font-weight:var(--w-label);display:flex;align-items:center;justify-content:flex-start;gap:var(--s1)}
.dl dt:last-of-type,.dl dd:last-of-type{border-bottom:none}
/* A link inside a line of text has to be told apart by more than its colour: a reader who cannot
   see the difference between two greens sees a number with no way to tell it is a link. */
.dl a,dd a,.ref-link{text-decoration:underline;text-underline-offset:2px}
.dl dt.span2{grid-column:1 / -1;display:flex;align-items:center;gap:var(--s1)}
.qrbox{background:#fdfcfa;padding:var(--s1);border-radius:var(--r-in);border:1px solid var(--line)}
.qrbox svg{display:block}
.pre{background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-in);padding:var(--s1);
  overflow:auto;max-height:340px;direction:ltr;text-align:left}
[data-theme="editorial"] .pre{border-radius:0}
.pre code{display:block;font-family:"Cairo","DejaVu Sans Mono",ui-monospace,Menlo,Consolas,monospace;
  font-size:var(--fs-xs);direction:ltr;unicode-bidi:isolate;white-space:pre;color:var(--ink);line-height:var(--lh-3)}

/* ---------- document list ---------- */
.doclist{display:flex;flex-direction:column}
.dochead,.docrow{display:grid;grid-template-columns:1.7fr 1.4fr .9fr .9fr;gap:var(--s1);align-items:center;
  padding:var(--s1) var(--s1);border-bottom:1px solid var(--line)}
.dochead{font-size:var(--fs-xs);color:var(--muted);letter-spacing:var(--ls-label);border-bottom:1px solid var(--line)}
[data-theme="editorial"] .dochead{border-bottom:1px solid var(--ink);color:var(--ink);font-weight:var(--w-bold)}
.docrow{color:inherit}
.docrow{transition:background-color var(--dur) var(--ease)}
.docrow:hover{text-decoration:none;background:var(--row-hover)}
.doclist.scroll{max-height:min(70vh,620px);overflow:auto;overscroll-behavior:contain}
.doclist.scroll .dochead{position:sticky;top:0;z-index:2;background:var(--card)}
.docrow small{display:block;font-size:var(--fs-xs);color:var(--muted);margin-top:var(--s1)}
.c-total{text-align:right;font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1;white-space:nowrap;font-weight:var(--w-bold)}
.pager{display:flex;align-items:center;justify-content:center;gap:var(--s1);padding:var(--s2) 0 var(--s1)}
.c-status{justify-self:start}
.doclist .docrow:last-child{border-bottom:none}

/* ---------- journal entry editor ---------- */
.entrylines{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:var(--r-in);overflow:hidden;margin:var(--s1) 0 var(--s1)}
.entryhead,.entryline{display:grid;grid-template-columns:1.6fr .8fr .8fr 1fr 1.2fr;gap:var(--s1);align-items:center;
  padding:var(--s1) var(--s1);border-bottom:1px solid var(--line)}
/* The account filter sits above its select: a 158-row list is a scroll, not a choice. It is a
   field like any other, so it keeps the 44 floor and the field height. */
.entryline .acc-filter{min-height:44px;width:100%;margin-bottom:var(--s1);font:inherit;font-size:var(--fs-xs);
  padding:0 var(--s1);border:1px solid var(--line);border-radius:var(--r-in);background:var(--surface);color:var(--ink)}
.entryhead{background:var(--surface-2);font-size:var(--fs-xs);color:var(--muted)}
.entryline:last-child{border-bottom:none}
.lines7 .entryhead,.lines7 .entryline{grid-template-columns:1.5fr 1.5fr .7fr .9fr .7fr 1fr .8fr}
/* The details control is only needed where the columns have to be thinned. */
.lines7 .entryline .line-more{display:none;background:var(--surface);color:var(--muted);
  border:1px solid var(--line);border-radius:var(--r-in);padding:var(--s1);font:inherit;font-size:var(--fs-2xs);cursor:pointer}
/* Between a phone and a wide tablet the seven columns of a line cannot all be typed in: the
   item name - the one field where a mistake costs money - gets squeezed to "د — SKU-001".
   Four columns are kept and the three that are rarely changed open per line. Nothing becomes
   unreachable, and a line whose discount or tax differs from the rest says so while closed. */
@media (min-width:718px) and (max-width:899px){
  .lines7 .entryhead,.lines7 .entryline{grid-template-columns:minmax(0,1.9fr) .55fr .8fr .8fr auto;
    grid-template-areas:"item qty price total more"}
  .lines7 .entryline{padding:var(--s1)}
  .lines7 .entryline .c-item{grid-area:item}
  .lines7 .entryline .c-qty{grid-area:qty}
  .lines7 .entryline .c-price{grid-area:price}
  .lines7 .entryline .c-total{grid-area:total}
  .lines7 .entryhead .h-item{grid-area:item}
  .lines7 .entryhead .h-qty{grid-area:qty}
  .lines7 .entryhead .h-price{grid-area:price}
  .lines7 .entryhead .h-total{grid-area:total}
  .lines7 .entryhead .h-more{grid-area:more}
  .lines7 .entryhead .h-desc,.lines7 .entryhead .h-disc,.lines7 .entryhead .h-tax{display:none}
  .lines7 .entryline .c-desc2,.lines7 .entryline .c-disc,.lines7 .entryline .c-tax{display:none}
  .lines7 .entryline.open{grid-template-areas:"item qty price total more" "desc desc disc disc tax"}
  .lines7 .entryline.open .c-desc2{grid-area:desc;display:block}
  .lines7 .entryline.open .c-disc{grid-area:disc;display:block}
  .lines7 .entryline.open .c-tax{grid-area:tax;display:block}
  /* A revealed field sits outside its column, so the column heading no longer names it: the
     description and the discount are then an empty box and a 0.00 box with nothing to tell
     them apart. Each carries its own short label on the line instead. */
  .lines7 .entryline.open .c-desc2 .fl,
  .lines7 .entryline.open .c-disc .fl,
  .lines7 .entryline.open .c-tax .fl{display:block;font-size:var(--fs-2xs);color:var(--muted);line-height:var(--lh-1)}
  .lines7 .entryline .line-more{display:inline-flex;align-items:center;gap:var(--s1)}
  .lines7 .entryline .line-more[aria-expanded="true"]{border-color:var(--ring);color:var(--ink)}
  /* A dot, not a colour change on the whole button: the closed row still has to read as a row. */
  .line-more .lm-dot{width:8px;height:8px;border-radius:50%;background:transparent;display:inline-block}
  .line-more.has-extra .lm-dot{background:var(--warn,#b45309)}
}
.fl{display:none}

/* ---------- invoice line block ---------- */
/* The line block is six columns of numbers, and the card it sits in is about 350px wide at 1280.
   Left to itself the grid divided that into slivers (one cell measured 1px) and every amount and
   description wrapped into three lines. The block keeps its real widths and scrolls inside its own
   box instead: the page still does not move sideways. */
/* Settings sections as a grid of cards: two across on a desktop screen, one on a phone. A card
   that opens a screen is a place to go, so it is read as a tile, not as a paragraph. */
.sec-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--gap);align-items:start}
.sec-grid>.card{margin:0;height:100%}
/* A .two block holds two columns of its own. Left in one grid column it is squeezed to half the
   page and its children to a third of that, which is how the periods table ended up in a narrow
   strip beside an empty card. It spans the grid instead. */
.sec-grid>.two{grid-column:1/-1}
/* Settings rows: the label at the start of the row and the value at the end, so the column reads down
   one edge. A row that opens a screen carries the one icon this screen has, a 16px grey chevron. */
.set-list{display:flex;flex-direction:column}
.set-row{display:flex;align-items:center;justify-content:space-between;gap:var(--s1);min-height:44px;padding:var(--s1) 0;border-top:1px solid var(--line);color:var(--ink);text-decoration:none}
.set-list>.set-row:first-child{border-top:0}
a.set-row{border-radius:var(--r-in)}
a.set-row:hover{background:var(--surface-2)}
.set-t{font-weight:var(--w-label)}
.set-v{color:var(--muted)}
.set-chev{width:16px;height:16px;flex:0 0 16px;fill:none;stroke:var(--muted);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
@media (max-width:900px){.sec-grid{grid-template-columns:minmax(0,1fr)}}
/* A report's controls are one toolbar, not a stack of rows above the table. */
.rep-bar{display:flex;align-items:center;justify-content:space-between;gap:var(--s2);flex-wrap:wrap;margin-bottom:var(--s1)}
.rep-bar form.actions{margin:0}
/* The lines scroll inside their own box on a desktop screen, so the head and the total stay
   put while a forty-line invoice moves under them: the two figures a person checks against are
   the column heads and the total, and neither may scroll away. */
.invlines{display:flex;flex-direction:column;overflow:auto}
@media (min-width:901px){.invlines{max-height:min(64vh,560px)}}
.invlines .invhead{position:sticky;top:0;z-index:2;background:var(--surface-2)}
.invlines .invtot{position:sticky;bottom:0;z-index:2;background:var(--card)}
/* The invoice's facts as one strip of cells: a label above its value, cells divided by the same
   hairline the table uses, and it folds to two and then one as the screen narrows. */
.doc-strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));margin:0;
  border:1px solid var(--line);border-radius:var(--r-inner);background:var(--card);overflow:hidden}
.doc-strip>div{padding:var(--s1) var(--s2);border-inline-end:1px solid var(--line);min-width:0}
.doc-strip>div:last-child{border-inline-end:0}
.doc-strip dt{font-size:var(--fs-xs);color:var(--muted);margin:0;line-height:var(--lh-2)}
.doc-strip dd{margin:0;font-size:var(--fs-sm);display:flex;flex-direction:column;gap:0;min-width:0}
@media (max-width:900px){.doc-strip>div{border-inline-end:0;border-bottom:1px solid var(--line)}
  .doc-strip>div:last-child{border-bottom:0}}
.invhead,.invline,.invtot{min-width:620px}
.invhead,.invline,.invtot{display:grid;grid-template-columns:1.7fr .6fr .9fr 1fr 1.25fr 1.1fr;gap:var(--s1);
  align-items:baseline;padding:var(--s1) var(--s1);border-bottom:1px solid var(--line)}
.invhead{font-size:var(--fs-xs);color:var(--muted);letter-spacing:var(--ls-label);border-bottom:1px solid var(--line)}
[data-theme="editorial"] .invhead{border-bottom:1px solid var(--ink);color:var(--ink);font-weight:var(--w-bold)}
.invtot{border-bottom:none;border-top:1px solid var(--line-strong);font-weight:var(--w-bold);padding-top:var(--s1)}
.invlines .num{text-align:right;font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1;white-space:nowrap}
.li-desc b{font-weight:var(--w-label)}
.li-code{display:block;font-size:var(--fs-xs);color:var(--muted);margin-top:var(--s1);white-space:nowrap}
.li-qx,.li-lbl{display:none}
.li-qx .op{margin:0 var(--s1)}
.li-vat{white-space:nowrap}


/* ---------- theme: clean (light, the default) ----------
   Warm neutral surfaces, one deep indigo accent, muted status colours, hairline
   borders and shadow step 1. Nothing floats, nothing glows. */
[data-theme="clean"]{
  --bg:#f6f5f2; --card:#fdfcfa; --surface-2:#f4f2ee;
  --ink:#1a1917; --muted:#6f6b66; --line:#e8e4dd; --line-strong:#d5d0c7;
  --brand:#19634d; --brand-ink:#fdfcfa; --brand-soft:#e8f3ed; --brand-deep:#124b3a;
  --ok:#0b7285; --ok-soft:#e5f3f7; --warn:#8a5a1f; --warn-soft:#f9f1e4; --bad:#9c3a35; --bad-soft:#faedec;
  --info:#3730a3; --info-soft:#eceafb;
  --side-bg:#fbfaf7; --side-ink:#6f6b66; --side-strong:#1a1917; --side-active-bg:#eceafb; --side-active-ink:#3730a3; --side-line:#e8e4dd;
  --ring:#3730a3; --ring-soft:rgba(55,48,163,.16); --row-hover:rgba(55,48,163,.04);
  --sk-base:#efede9; --sk-hi:rgba(255,255,255,.7);
  --card-border:1px solid var(--line); --card-shadow:var(--sh-1);
  --radius:var(--r-out); --pad:var(--card-pad); --side-w:72px; --gap:var(--card-gap);
  --kpi-bg:#fdfcfa; --kpi-border:1px solid var(--line); --kpi-shadow:var(--sh-1);
  --nav-radius:12px; --ic-op:1;
}
/* ---------- theme: night (near-black, same accent family, lifted for dark) ---------- */
[data-theme="glassy"]{
  --bg:#0a0a0b; --card:#111113; --surface-2:#171719;
  --ink:#ecebe8; --muted:#9c99a2; --line:#232327; --line-strong:#323237;
  --brand:#75d6af; --brand-ink:#08281e; --brand-soft:#15312a; --brand-deep:#a8ecd1;
  --ok:#67e8f9; --ok-soft:#0d2b31; --warn:#cfa063; --warn-soft:#241d12; --bad:#d8837c; --bad-soft:#251515;
  --info:#918cf6; --info-soft:#1a1a2e;
  --side-bg:#0d0d0f; --side-ink:#9c99a2; --side-strong:#ecebe8; --side-active-bg:#171719; --side-active-ink:#ecebe8; --side-line:#1e1e22;
  --ring:#918cf6; --ring-soft:rgba(145,140,246,.28); --row-hover:rgba(255,255,255,.04);
  --sk-base:#1a1a1d; --sk-hi:rgba(255,255,255,.05);
  --card-border:1px solid var(--line); --card-shadow:var(--sh-1);
  --radius:var(--r-out); --pad:var(--card-pad); --side-w:72px; --gap:var(--card-gap);
  --kpi-bg:#111113; --kpi-border:1px solid var(--line); --kpi-shadow:var(--sh-1);
  --nav-radius:12px; --ic-op:.9;
}

/* ---------- direction C: control room, one layout in two modes ----------
   Same components, same geometry; only these tokens change between light and dark, so a
   screen can never be right in one mode and broken in the other. Every pair below is
   measured by test/contrast.test.js rather than judged by eye. */
[data-theme="console"]{
  --bg:#0b0f19; --card:#131a29; --surface-2:#1a2233;
  --ink:#e9edf7; --muted:#9fabbf; --line:#242e44; --line-strong:#35415a;
  --brand:#75d6af; --brand-ink:#08281e; --brand-soft:#15312a; --brand-deep:#a8ecd1;
  --ok:#22d3ee; --ok-soft:#0b2b33; --warn:#f0b45e; --warn-soft:#2b2213; --bad:#ff8a80; --bad-soft:#2c1717;
  --info:#8fb8ff; --info-soft:#131f36;
  --side-bg:#0e1421; --side-ink:#a6b1c7; --side-strong:#eef2fb; --side-active-bg:#15312a; --side-active-ink:#75d6af; --side-line:#1e2740;
  --card-border:1px solid var(--line); --card-shadow:none;
  --radius:var(--r-out); --pad:var(--card-pad); --side-w:236px; --gap:var(--card-gap);
  --kpi-bg:#131a29; --kpi-border:1px solid var(--line); --kpi-shadow:none;
  --nav-radius:8px; --ic-op:.95;
  --ring:#75d6af; --ring-soft:rgba(117,214,175,.28); --row-hover:rgba(117,214,175,.08);
  --sk-base:#1a2233; --sk-hi:rgba(255,255,255,.05);
  --tint-violet:rgba(143,184,255,.16); --tint-pink:rgba(255,138,180,.14);
  --tint-green:rgba(95,211,163,.13); --tint-teal:rgba(110,205,235,.13);
  --tile-violet:#8fb8ff; --tile-violet-soft:rgba(143,184,255,.18);
  --tile-pink:#ff9dc0; --tile-pink-soft:rgba(255,138,180,.16);
  --tile-green:#6fdcaa; --tile-green-soft:rgba(95,211,163,.15);
  --tile-teal:#8fd8ea; --tile-teal-soft:rgba(110,205,235,.15);
  --chart-a:#8fb8ff; --chart-b:#5fd3a3;
}
[data-theme="console-light"]{
  /* The background is darker than the card on purpose: white on #f2f4fa measured 1.07 against the
     card, and a card that does not separate from the page is not a card. #e2e7f2 measures 1.209. */
  --bg:#e2e7f2; --card:#fdfcfa; --surface-2:#e8ecf6;
  --ink:#101728; --muted:#55617b; --line:#dde3ee; --line-strong:#bfc8d9;
  --brand:#19634d; --brand-ink:#fdfcfa; --brand-soft:#e8f3ed; --brand-deep:#124b3a;
  --ok:#0b7285; --ok-soft:#e5f3f7; --warn:#8a5a15; --warn-soft:#fbf2e2; --bad:#a5342c; --bad-soft:#fbeceb;
  --info:#2b4fb8; --info-soft:#eaf0fd;
  --side-bg:#fdfcfa; --side-ink:#55617b; --side-strong:#101728; --side-active-bg:#e8f3ed; --side-active-ink:#19634d; --side-line:#dde3ee;
  --card-border:1px solid var(--line); --card-shadow:var(--sh-1);
  --radius:var(--r-out); --pad:var(--card-pad); --side-w:236px; --gap:var(--card-gap);
  --kpi-bg:#fdfcfa; --kpi-border:1px solid var(--line); --kpi-shadow:var(--sh-1);
  --nav-radius:8px; --ic-op:.95;
  --ring:#19634d; --ring-soft:rgba(25,99,77,.18); --row-hover:rgba(25,99,77,.04);
  --sk-base:#e9edf6; --sk-hi:rgba(255,255,255,.7);
  --tint-violet:rgba(43,79,184,.10); --tint-pink:rgba(194,37,92,.08);
  --tint-green:rgba(31,107,77,.09); --tint-teal:rgba(15,107,122,.09);
  --tile-violet:#2b4fb8; --tile-violet-soft:rgba(43,79,184,.12);
  --tile-pink:#b3225a; --tile-pink-soft:rgba(194,37,92,.10);
  --tile-green:#1c6b4c; --tile-green-soft:rgba(31,107,77,.11);
  --tile-teal:#0d6b7a; --tile-teal-soft:rgba(15,107,122,.11);
  --chart-a:#2b4fb8; --chart-b:#1f8f68;
}

/* ---------- icon rail (clean + glassy) ---------- */
[data-theme="clean"] .side,[data-theme="glassy"] .side{width:var(--side-w);flex:0 0 var(--side-w);
  padding:var(--s2) var(--s1);display:flex;flex-direction:column;align-items:center;border-inline-end:none}

[data-theme="clean"] .brand,[data-theme="glassy"] .brand{flex-direction:column;gap:var(--s1);margin-bottom:var(--s2);padding:0}
[data-theme="clean"] .brand .mark,[data-theme="glassy"] .brand .mark{width:34px;height:34px;border-radius:var(--r-in);font-size:var(--fs-lg)}
[data-theme="glassy"] .brand .mark{background:#15181c;color:var(--ink);border:1px solid var(--line)}
[data-theme="clean"] .brand b,[data-theme="glassy"] .brand b{font-size:var(--fs-xs)}
[data-theme="clean"] .brand span,[data-theme="glassy"] .brand span{display:none}
[data-theme="clean"] .nav,[data-theme="glassy"] .nav{width:100%;gap:var(--s1);align-items:center}
[data-theme="clean"] .nav a,[data-theme="glassy"] .nav a{flex-direction:row;justify-content:center;gap:0;
  width:100%;padding:var(--s1) 0;font-size:var(--fs-2xs);text-align:center;line-height:var(--lh-2);border-radius:var(--nav-radius)}
[data-theme="clean"] .nav a .nl,[data-theme="glassy"] .nav a .nl{display:none}
/* Direction A: the same clean palette, but the sidebar says the words and the rail is gone. */
.words .side,.words .side .nav{width:232px;flex:0 0 232px}
.words .side{align-items:stretch;padding:var(--s2) var(--s1)}
.words .side .nav{display:flex;flex-direction:column;gap:0;overflow:visible;padding:0}
.words .nav a{display:flex;align-items:center;gap:var(--s1);justify-content:flex-start;padding:var(--s1);border-radius:var(--r-in);width:100%}
.words .nav a .nl{display:inline;font-size:var(--fs-sm)}
.words .nav a.on{background:var(--brand-soft, rgba(55,48,163,.10));color:var(--brand)}
.words .brand{justify-content:flex-start;padding:var(--s1);margin-bottom:var(--s1)}
.words .who{display:block;margin-top:auto;padding:var(--s1);border-top:1px solid var(--line)}
/* On a phone the words stay, laid out as a panel of named rows rather than a strip of
   icons: eleven Arabic words are the whole point of this direction. */
/* On a phone the sidebar is not on the page at all: the words are behind the menu button,
   which is the whole point of the sheet. Showing both took a third of the screen and said
   everything twice. */
@media (max-width:900px){
  .words .side{display:none}
  .words .main{width:100%}
}
[data-theme="clean"] .nav a .ic,[data-theme="glassy"] .nav a .ic{width:20px;height:20px;flex:0 0 20px}
[data-theme="clean"] .side .who,[data-theme="glassy"] .side .who{display:none}
[data-theme="clean"] .themes,[data-theme="glassy"] .themes{display:none}

/* ---------- top bar (clean + glassy) ---------- */
.topbar{display:none}
[data-theme="clean"] .topbar,[data-theme="glassy"] .topbar{display:flex;align-items:center;justify-content:space-between;
  gap:var(--s2);margin-bottom:var(--s2);flex-wrap:wrap}
.topbar .co{display:flex;align-items:center;gap:var(--s1);font-size:var(--fs-sm);color:var(--muted)}
/* The sidebar is off the page under 900px, and the mark lived in it, so the phone had no
   logo at all. It rides in the top bar there, in the brand colour, on every theme. */
.topbar .tb-mark{display:none;width:24px;height:24px;flex:0 0 24px;background:currentColor;color:var(--brand);
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;
  mask:url('/static/qayd-mark.svg') center/contain no-repeat}
@media (max-width:900px){.topbar .tb-mark{display:block}}
.topbar .co b{color:var(--ink);font-size:var(--fs-sm);font-weight:var(--w-label);line-height:var(--lh-6)}
.topbar .co .dot{width:7px;height:7px;border-radius:50%;background:var(--ok)}
.topbar .co a{color:var(--brand)}
.topbar .co-lbl,.side .who-lbl{color:var(--muted);font-size:var(--fs-xs)}
.topbar .co-switch{display:inline-flex;align-items:center;gap:var(--s1);margin-inline-start:var(--s1);padding-inline-start:var(--s1);border-inline-start:1px solid var(--line)}
.topbar .co .rin{font-family:var(--mono);font-size:var(--fs-xs)}
.menu-btn{display:none;flex-direction:column;justify-content:center;gap:var(--s1);width:36px;height:36px;padding:0 var(--s1);border:1px solid var(--line);border-radius:var(--r-in);background:transparent;cursor:pointer}
.menu-btn span{display:block;height:2px;border-radius:2px;background:var(--ink)}
.menu-sheet{display:none;position:fixed;inset:0;z-index:60;background:var(--card,#fdfcfa);padding:var(--s2);overflow:auto}
body[data-menu="open"] .menu-sheet{display:block}
.menu-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:var(--s1)}
.menu-x{font-size:var(--fs-lg);line-height:var(--lh-1);border:0;background:transparent;cursor:pointer;color:var(--ink);padding:var(--s1)}
.menu-nav{display:grid;grid-template-columns:1fr;gap:0}
.menu-nav a{display:flex;align-items:center;gap:var(--s1);padding:var(--s1);border-radius:var(--r-in);color:var(--ink);font-size:var(--fs-sm);white-space:nowrap}
.menu-nav a .ic{width:20px;height:20px;flex:0 0 20px}
.menu-nav a.on{background:var(--brand-soft, rgba(55,48,163,.10));color:var(--brand)}
@media (max-width:900px){ .words .menu-btn{display:inline-flex} }
/* Direction B: ledger. Warm paper, near-black ink, ruled lines, the table as the centrepiece.
   Cairo at a heavy weight carries the headings; no second typeface is borrowed. */
.ledger{--bg:#f6f2ea;--card:#fffdf8;--ink:#191510;--muted:#6b6154;--line:#e0d7c7;--side-bg:#efe9dd;--side-ink:#191510;--brand:#19634d}
.ledger body,.ledger .app{background:#f6f2ea}
.ledger .side{background:#efe9dd;border-inline-end:1px solid #d9cfbd}
.ledger .nav a{border-radius:0;border-inline-start:3px solid transparent}
.ledger .nav a.on{background:transparent;border-inline-start-color:#3730a3;color:#191510;font-weight:var(--w-bold)}
.ledger .brand b{font-weight:var(--w-display);letter-spacing:var(--ls-title)}
.ledger h1,.ledger .h1,.ledger h2{font-weight:var(--w-display);letter-spacing:var(--ls-title)}
.ledger .card{border:1px solid #e0d7c7;border-radius:2px;background:#fffdf8;box-shadow:none}
.ledger table{border-collapse:collapse;font-variant-numeric:tabular-nums}
.ledger thead th{border-bottom:2px solid #191510;font-weight:var(--w-display);letter-spacing:var(--ls-0)}
.ledger tbody tr{border-bottom:1px solid #e8e0d2}
.ledger tbody tr:nth-child(even){background:#faf6ee}
.ledger td,.ledger th{padding-top:var(--s1);padding-bottom:var(--s1)}
.ledger .num{text-align:end;font-weight:var(--w-bold)}
.ledger .topbar{border-bottom:1px solid #d9cfbd}
.side .who-other{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s1)}
.topbar .tb-right{display:flex;align-items:center;gap:var(--s1);font-size:var(--fs-xs)}
.topbar .tb-right a{color:var(--muted)}
.topbar .tb-right a:hover{color:var(--ink)}

/* ---------- KPI cards (clean + glassy) ---------- */
.kcard{position:relative;background:var(--kpi-bg);border-radius:var(--radius);padding:var(--s2) var(--s2) var(--s2);
  box-shadow:var(--kpi-shadow);overflow:hidden}
.kcard .kc-ic{position:absolute;inset-block-start:var(--s2);inset-inline-end:var(--s2)}
.kcard .kc-k{display:block;font-size:var(--fs-xs);color:var(--muted);line-height:var(--lh-2);padding-inline-end:var(--s3)}
.kcard .kc-ic{width:30px;height:30px;border-radius:var(--r-in);display:grid;place-items:center;flex:0 0 30px}
.kcard .kc-ic svg{width:16px;height:16px}
.kcard .kc-v{margin-top:var(--num-gap);font-size:var(--kpi);font-weight:var(--w-bold);letter-spacing:var(--ls-num);line-height:var(--lh-1);
  font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1;white-space:nowrap}
/* money() wraps the figure in .mono, which carries the body size; inside a KPI the
   number is the hero, so it inherits the card's figure size instead. */
.kcard .kc-v .mono{font-size:inherit;font-weight:inherit;letter-spacing:inherit}
/* money() carries the body size; inside a KPI the figure keeps the card's size. */
.kpi .v .mono{font-size:inherit;font-weight:inherit;letter-spacing:inherit}
.kcard .kc-foot{display:flex;align-items:center;gap:var(--s1);margin-top:var(--num-gap);font-size:var(--fs-xs);color:var(--muted)}
.delta{display:inline-flex;align-items:center;gap:var(--s1);padding:var(--s1) var(--s1);border-radius:999px;font-size:var(--fs-2xs);font-weight:var(--w-label)}
.delta.up{background:var(--ok-soft);color:var(--ok)}
.delta.down{background:var(--bad-soft);color:var(--bad)}
.delta.flat{background:var(--surface-2);color:var(--muted)}
.kcard .kc-ic{background:var(--surface-2);color:var(--muted)}
[data-theme="glassy"] .kcard .kc-ic{background:#171b21;color:var(--muted)}

/* night: flat surfaces, hairline borders, one accent */
[data-theme="glassy"] .hero .actions{background:#0f1216;border:1px solid var(--line);padding:var(--s1);border-radius:var(--r-in)}
[data-theme="clean"] .hero .actions{padding:var(--s1)}

/* ---------- chart ---------- */
.chart-wrap{width:100%;overflow:hidden}
.chart-wrap svg.chart{width:100%;height:140px;display:block}
@media (max-width:600px){.chart-wrap svg.chart{height:112px}}
.chart .bar{fill:var(--brand);opacity:.32}
.chart .bar.now{opacity:1}
.chart .bar.zero{opacity:.16}
.chart-x{display:grid;margin-top:var(--s1);font-size:var(--fs-xs);color:var(--muted)}
@media (max-width:600px){.chart-x{font-size:var(--fs-2xs)}}
.chart-x span{text-align:center;white-space:nowrap}
/* A label is never cut and never touches its neighbour. When the axis runs out of room,
   whole months are dropped: the dropped cells keep their width (visibility, not display),
   so every label that is shown still sits over its own bar. Truncating the word would
   leave it saying something it is not.
   The decision is measured against the width of the plot, not the width of the screen:
   the same screen gives the chart 532px beside the rail and 266px on a phone, and a screen
   query would thin the labels on a wide phone and crowd them on a narrow desktop.
   The numbers are the longest month names measured in Cairo at the axis size: أغسطس 52px,
   سبتمبر 38px, ديسمبر 40px, مارس 34px; English Mar 24px. A label needs its own width plus
   8px of air before another may sit beside it, so twelve Arabic months need 12 x 60 = 720px,
   six need 360px; twelve English months need 12 x 32 = 384px, six need 192px. */
.chart-plot{container-type:inline-size;min-width:0}
/* Labels thin out from the current month backwards, so the newest month is always named:
   the bar with the highlight on it never stands without its own label. */
@container (min-width: 360px) and (max-width: 719px){
  .chart-x[data-lang="ar"] span:nth-last-child(even){visibility:hidden}
}
@container (max-width: 359px){
  .chart-x[data-lang="ar"] span:nth-last-child(3n+2),
  .chart-x[data-lang="ar"] span:nth-last-child(3n+3){visibility:hidden}
}
@container (min-width: 192px) and (max-width: 383px){
  .chart-x[data-lang="en"] span:nth-last-child(even){visibility:hidden}
}
@container (max-width: 191px){
  .chart-x[data-lang="en"] span:nth-last-child(3n+2),
  .chart-x[data-lang="en"] span:nth-last-child(3n+3){visibility:hidden}
}
/* A word wider than its own cell spills into the chart's gutter, which is inside the card,
   so nothing cuts it. It is not clipped and not truncated: only whole months are dropped. */
.chart .grid-line{stroke:var(--line-strong);stroke-width:1;opacity:.9}
.chart .grid-soft{stroke:var(--line);stroke-width:1;opacity:.7}
/* The facts of one record: a name on the right, a value on the left, two columns, no boxes.
   A table here would be stacked into one card per row by the split's own rules, and a short
   record would become three screens long. */
.facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--s1) var(--s2);margin:0 0 var(--s1);align-items:baseline}
.facts dt{color:var(--muted);font-size:var(--fs-sm);white-space:nowrap}
.facts dd{margin:0;font-size:var(--fs-sm)}
/* A list column beside a record is narrow at every width it appears: 208px at 1024, 354 at
   1280. A six-column table cannot live there, so the list shows one card per row - the same
   shape the phone uses, with the column names beside the values. */
.split-list .stack thead{display:none}
.split-list .stack,.split-list .stack tbody{display:block}
.split-list .stack tr{display:flex;flex-direction:column;border:1px solid var(--line);
  border-radius:var(--r-2,10px);padding:var(--s1);margin-bottom:var(--s1);background:var(--card-2,transparent)}
.split-list .stack td{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s1);
  border:0;padding:0 0 var(--s1);text-align:start}
.split-list .stack td::before{content:attr(data-label);color:var(--muted);font-size:var(--fs-2xs);flex:0 0 auto}
.split-list .stack td.stack-title{order:-1;font-weight:var(--w-bold);font-size:var(--fs-sm);
  padding-bottom:var(--s1);margin-bottom:var(--s1);border-bottom:1px solid var(--line)}
.split-list .stack td.stack-title::before{content:none}
.split-list .stack tr.picked{border-color:var(--brand)}
.kpis{grid-template-columns:repeat(4,minmax(0,1fr))}
@media (max-width:1100px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:600px){.kpis{grid-template-columns:1fr 1fr;gap:var(--s1)}}
.card.chart{margin-top:var(--gap)}
/* Appearance is one row of the settings grid, not a column: twelve colours as six across and
   two down on a desktop, four across and three down on a phone, and the same 28px swatch in
   both so the tiles do not change size with the screen. */
.theme-card{grid-column:1 / -1}
.theme-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:var(--s1)}
@media (max-width:900px){.theme-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
.theme-head{display:flex;align-items:center;justify-content:space-between;gap:var(--s2);flex-wrap:wrap;margin-bottom:0}
.theme-head .theme-modes{margin-bottom:0}
.theme-swatch{flex-direction:row;align-items:center;justify-content:flex-start;gap:var(--s1);
  padding:var(--s1);min-width:0}
/* No clipping box on the label: Cairo's ink is taller than its line, so a box that clips the
   label cuts the top of the letters. The tile is wide enough for the longest name in either
   language at four across, so the label is not truncated either. */
.theme-swatch b{font-size:var(--fs-sm);line-height:var(--lh-6);white-space:nowrap}
/* The tick is white with a dark edge, so the same mark is readable on the lightest dot and on
   the darkest one without knowing which colour the tile carries. */
.theme-swatch:not(.on) .theme-check{display:none}
.theme-check{width:16px;height:16px;color:#fff;
  filter:drop-shadow(0 0 1px rgba(0,0,0,.9)) drop-shadow(0 1px 0 rgba(0,0,0,.75))}
/* The preview bar under the swatches. It is the only thing that writes a choice: a swatch paints
   the page, and this bar keeps it or puts the old one back. */
.theme-preview{display:flex;align-items:center;gap:var(--s2);flex-wrap:wrap;margin-top:var(--s2);
  padding:var(--s1) var(--s2);border:1px solid var(--brand);border-radius:var(--r-in);background:var(--brand-soft)}
.theme-preview[hidden]{display:none}
.theme-preview-label{font-size:var(--fs-sm);color:var(--ink)}
.theme-preview-label b{color:var(--brand)}
.theme-preview .btn{min-height:36px;padding:0 var(--s3);margin-inline-start:auto}
.theme-preview .btn.ghost{margin-inline-start:0}
.theme-modes{display:inline-flex;border:1px solid var(--line);border-radius:var(--r-in);overflow:hidden;margin-bottom:var(--s2)}
.theme-mode{padding:var(--s1) var(--s3);color:var(--muted);font-size:var(--fs-sm)}
.theme-mode+.theme-mode{border-inline-start:1px solid var(--line)}
.theme-mode.on{background:var(--brand-soft);color:var(--brand);font-weight:var(--w-label)}
.theme-swatch{display:flex;align-items:center;gap:var(--s1);padding:var(--s1) var(--s2);border-radius:var(--r-in);border:1px solid var(--line);color:var(--ink)}
.theme-swatch:hover{text-decoration:none;border-color:var(--line-strong)}
.theme-swatch.on{border-color:var(--brand);box-shadow:var(--sh-ring)}
.theme-swatch b{font-size:var(--fs-sm);font-weight:var(--w-label)}
.theme-opt{display:flex;align-items:center;gap:var(--s1);padding:var(--s1) var(--s2);border-radius:var(--r-in);border:1px solid var(--line);color:var(--ink)}
.theme-opt:hover{text-decoration:none;border-color:var(--line-strong)}
.theme-opt.on{border-color:var(--brand);box-shadow:var(--sh-ring)}
.theme-opt b{font-size:var(--fs-sm);font-weight:var(--w-label)}
.theme-dot{width:28px;height:28px;border-radius:var(--r-in);flex:0 0 28px;border:1px solid rgba(0,0,0,.06);display:grid;place-items:center}
.theme-dot[data-t="clean"]{background:linear-gradient(135deg,#fdfcfa 50%,#3f63d6 50%)}
.theme-dot[data-t="glassy"]{background:#0a0b0d;border-color:#2b323b}
.theme-dot[data-t="neutral"]{background:linear-gradient(135deg,#fdfcfa 50%,#0f172a 50%)}
.theme-dot[data-t="dark"]{background:#12161c}
.theme-dot[data-t="editorial"]{background:linear-gradient(135deg,#fdfcfa 60%,#0a0a0a 60%)}
.chart-legend{display:flex;gap:var(--s2);flex-wrap:wrap;font-size:var(--fs-xs);color:var(--muted);margin-top:var(--s1)}
.chart-legend i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-inline-end:var(--s1);vertical-align:middle}

/* ---------- hero (dashboard greeting) ---------- */
.hero{padding:0;margin-bottom:var(--gap);display:flex;align-items:center;justify-content:flex-start;gap:var(--s2);flex-wrap:wrap}
.hero h1{margin:0}
.hero .hero-sub{color:var(--muted);font-size:var(--fs-xs);margin-top:var(--s1)}

/* ---------- skeletons ----------
   The app is server-rendered, so the only wait is a page navigation. On an in-app
   click or a form submit the content area is covered with the shape of what is
   coming (KPI row, chart, list) instead of a spinner. */
.main{position:relative}
.navsk{display:none;position:absolute;inset:0;z-index:5;padding:var(--s3) var(--s3) 0;background:var(--bg)}
body[data-loading] .navsk{display:block}
body[data-loading] .main>*:not(.navsk){visibility:hidden}
.navsk .sk-row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--card-gap);margin-bottom:var(--card-gap)}
.navsk .sk-card{border:1px solid var(--line);background:var(--card);border-radius:var(--radius);padding:var(--card-pad)}
.navsk .sk-line{height:10px;border-radius:var(--r-in);margin-bottom:var(--s1)}
.navsk .sk-line.big{height:26px;width:60%}
.navsk .sk-line.w30{width:30%}
.navsk .sk-line.w50{width:50%}
.navsk .sk-line.w70{width:70%}
.navsk .sk-block{height:180px}
/* The pieces each shape is built from. A field is a label over a box the height of a real
   input; a list row is the height of a real row, so nothing jumps when the page arrives. */
.navsk .sk-field{margin-bottom:var(--s2)}
.navsk .sk-input{height:40px;border-radius:var(--r-in)}
.navsk .sk-rowitem{display:flex;align-items:center;gap:var(--s2);height:44px;border-bottom:1px solid var(--line)}
.navsk .sk-cell{height:10px;border-radius:var(--r-in);display:block}
.navsk .w15{width:15%}
.navsk .w20{width:20%}
.navsk .sk-button{height:40px;width:140px;border-radius:var(--r-in);margin-top:var(--s2)}
.navsk .sk-button.sm{height:32px;width:110px;margin-top:0}
.navsk .sk-actions{display:flex;align-items:center;justify-content:space-between;gap:var(--s2);margin-bottom:var(--s2)}
.navsk .sk-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--gap)}
@media (max-width:833px){.navsk .sk-two{grid-template-columns:minmax(0,1fr)}}
.navsk .sk-split{display:grid;grid-template-columns:repeat(8,1fr);gap:var(--s3);align-items:start}
.navsk .sk-split .sk-card:first-child{grid-column:span 3}
.navsk .sk-split .sk-card:last-child{grid-column:span 5}
@media (max-width:833px){.navsk .sk-split{grid-template-columns:minmax(0,1fr)}.navsk .sk-split .sk-card:first-child{display:none}.navsk .sk-split .sk-card:last-child{grid-column:auto}}
@media (max-width:600px){.navsk .sk-row{grid-template-columns:1fr 1fr;gap:var(--s1)}.navsk .sk-block{height:120px}}
.sk{position:relative;overflow:hidden;background:var(--sk-base);border-radius:var(--r-in)}
.sk::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,var(--sk-hi),transparent);
  animation:sk-sweep 1.2s var(--ease) infinite}
@keyframes sk-sweep{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
@media (prefers-reduced-motion:reduce){.sk::after{animation:none}}



/* On a phone a scrolling box inside a scrolling page cuts a card in half at its own edge:
   the record's lists let the page do the scrolling, and the bottom padding that clears the
   navigation is what keeps the last card reachable. */
@media (max-width:717px){
  .split-detail .tscroll{max-height:none;overflow:visible}
  .split-detail .tscroll thead th{position:static}
}

/* ---------- tablet: list and record side by side ----------
   8-column grid. Below 718 each is its own screen; from 718 the list takes three columns and the
   record five, and the side rail carries the navigation. The widths come from dragging the
   window, not from a device list. */
/* On a phone a list page shows the list and a record page shows the record; on a tablet both. */
.split{display:block}
.split--list .split-detail{display:none}
.split--detail .split-list{display:none}
@media (min-width:834px){
  .split--detail .split-list{display:block}
  .split{display:grid;grid-template-columns:repeat(8,1fr);gap:var(--s3);align-items:start}
  .split-list{grid-column:span 3;position:sticky;top:var(--s2);max-height:calc(100vh - var(--s3));overflow:auto;scroll-padding-top:var(--s2)}
  .split-detail{grid-column:span 5;display:block}
  .split--detail .split-detail{grid-column:span 5}
  /* a list on its own at this width keeps the whole page, not a narrow column */
  .split--list:not(:has(.split-detail:not(:empty))) .split-list{grid-column:1 / -1;position:static;max-height:none}
}
@media (min-width:960px){
  .split-list{grid-column:span 3}
}
/* At 1280 the record column was five of eight (597px) and the invoice's line table needs about
   620 before its six columns stop being squeezed, so the list gives up a column and the record
   takes it. The invoice page's own two-up block then goes single, which is what gives the table
   the full width instead of half of it. */
@media (min-width:1100px){
  /* Nine columns, not eight: the record takes six and the list keeps three. Giving the record a
     sixth of an eight-column grid took the list down to a quarter of the page, where its amounts
     were cut to "5.00"; this way the table gets its 620px and the list keeps its numbers. */
  .split--detail.split{grid-template-columns:repeat(10,1fr)}
  .split--detail .split-list{grid-column:span 3}
  .split--detail .split-detail{grid-column:span 7}
  .split--detail .split-detail .two{grid-template-columns:minmax(0,1fr)}
}
/* ---------- bottom navigation ----------
   The widths here were found by dragging, not by a device list: the list rows turn from cards into
   table rows at about 620, and the side rail has room from 960. Between those two the old rule
   left the app with no persistent navigation at all - only a hamburger - so the bar covers the
   whole band up to the rail. */
.bottomnav{display:none}
@media (max-width:717px){
  .console .side{display:none}
  .bottomnav{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));position:fixed;inset-inline:0;bottom:0;
    z-index:50;background:var(--card);border-top:1px solid var(--line);
    padding:var(--s1) var(--s2) var(--nav-pad-b);gap:var(--s1)}
  .bottomnav a,.bottomnav button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--s1);
    min-height:48px;padding:var(--s1) 0;border:0;background:none;color:var(--muted);font:inherit;
    font-size:var(--fs-2xs);text-decoration:none;cursor:pointer;
    /* five equal cells, and a label that fits its cell rather than widening the bar: with the
       auto minimum a long word pushed the fixed bar past the screen edge and shifted the page */
    min-width:0;max-width:100%}
  .bottomnav a span,.bottomnav button span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .bottomnav a.on,.bottomnav a[aria-current="page"]{color:var(--brand)}
  .bottomnav svg{width:20px;height:20px}
  /* the bar sits above the page, so the page keeps room for it, and a scroll target keeps a
     little clear of it too: the last row must never end up trapped under the bar */
  body{padding-bottom:var(--nav-clear)}
  html{scroll-padding-bottom:calc(var(--nav-clear) + var(--s2))}
  /* On a phone the page scrolls, not a box inside it: a nested scroller under a fixed bar is how
     a row ends up under the bar with no way to reach it. The page keeps the clearance instead. */
  .doclist.scroll{max-height:none;overflow:visible;padding-bottom:0;scroll-padding-bottom:0}
  /* On a phone the amount is what the eye is scanning for, so it is the loudest thing in the row. */
  .docrow .c-total{font-size:var(--fs-lg);font-weight:var(--w-bold);color:var(--ink)}
}
/* ---------- motion: press, entrance, popover origin, reduced motion ----------
   Five rules, shared by every screen so they cannot drift apart:
   ease-out (never linear) for anything that enters or moves; a short stagger for a list;
   a press that scales to .96 and springs back; 200-300ms for short interactions;
   a popover that grows out of the control that opened it. The press also changes the
   surface, and a loading state also says so in words, so motion is never the only signal. */
.btn,.btn.ghost,.row-act,.chip,.seg a,.seg button,.linkbtn,
button[type="submit"],button[type="button"]:not(.menu-btn):not(.menu-x){
  transition:transform var(--dur-slow) var(--ease-spring),
    background-color var(--dur) var(--ease-out),border-color var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out),box-shadow var(--dur) var(--ease-out),filter var(--dur) var(--ease-out)}
.btn:active,.btn.ghost:active,.row-act:active,.chip:active,.seg a:active,.seg button:active,
.linkbtn:active,button[type="submit"]:active,
button[type="button"]:not(.menu-btn):not(.menu-x):active{
  transform:scale(.96);transition-duration:90ms;transition-timing-function:ease-out}
.btn:active,.btn.ghost:active{filter:brightness(.94)}

@keyframes qayd-rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
tbody tr.rise,.docrow.rise,.kcard.rise,.list-item.rise{
  animation:qayd-rise var(--dur-slow) var(--ease-out) backwards;
  animation-delay:calc(var(--i,0) * 24ms)}

@keyframes qayd-pop{from{opacity:0;transform:scale(.96) translateY(-4px)}to{opacity:1;transform:none}}
.co-sw .co-menu,.tb-user .tb-menu{transform-origin:top right}
[dir="ltr"] .co-sw .co-menu,[dir="ltr"] .tb-user .tb-menu{transform-origin:top left}
details[open]>.co-menu,details[open]>.tb-menu{
  animation:qayd-pop var(--dur-fast) var(--ease-out);transform-origin:inherit}
.menu-sheet{transform-origin:top right;animation:qayd-pop var(--dur-fast) var(--ease-out)}

@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:1ms!important;animation-iteration-count:1!important;
    transition-duration:1ms!important;scroll-behavior:auto!important}
}

/* ---------- empty state: a sentence and one action, never a blank card ---------- */
.empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:var(--s1);padding:var(--s3) var(--s2)}
.empty .empty-ic{width:40px;height:40px;border-radius:var(--r-in);display:grid;place-items:center;
  background:var(--surface-2);color:var(--muted);border:1px solid var(--line);margin-bottom:var(--s1)}
.empty .empty-ic svg{width:20px;height:20px}
.empty .empty-t{font-size:var(--fs-sm);font-weight:var(--w-bold)}
.empty .empty-b{font-size:var(--fs-sm);color:var(--muted);line-height:var(--lh-3);max-width:44ch}
.empty .btn{margin-top:var(--s1)}

/* ---------- responsive ---------- */
@media (max-width:900px){
  [data-theme="clean"] .side,[data-theme="glassy"] .side{width:auto;flex:none;flex-direction:row;flex-wrap:wrap;
    align-items:center;padding:var(--s1) var(--s2);border-bottom:1px solid var(--side-line);border-inline-end:none}
  [data-theme="clean"] .brand,[data-theme="glassy"] .brand{flex-direction:row;width:auto;margin:0}
  [data-theme="clean"] .nav,[data-theme="glassy"] .nav{flex-direction:row;width:100%;overflow-x:auto;flex-wrap:nowrap}
  [data-theme="clean"] .nav a,[data-theme="glassy"] .nav a{flex-direction:row;gap:var(--s1);font-size:var(--fs-xs);padding:var(--s1) var(--s1);width:auto}
  [data-theme="clean"] .nav a .ic,[data-theme="glassy"] .nav a .ic{width:15px;height:15px;flex:0 0 15px}
  .app{display:block}
  .side{width:auto;height:auto;position:static;display:flex;flex-wrap:wrap;gap:var(--s1);align-items:center;
    padding:var(--s1) var(--s2);border-inline-end:none;border-bottom:1px solid var(--side-line)}
  .brand{margin:0 0 var(--s1);width:100%;padding-inline:0}
  .brand .mark{width:27px;height:27px;font-size:var(--fs-md);border-radius:var(--r-in)}
  .brand b{font-size:var(--fs-md)}
  .brand span{display:none}
  .side .nav{display:flex;flex-direction:row;flex-wrap:nowrap;overflow-x:auto;gap:var(--s1);width:100%;max-width:100%;min-width:0;padding-bottom:var(--s1);-webkit-overflow-scrolling:touch}
  .nav a{white-space:nowrap;padding:var(--s1) var(--s1);font-size:var(--fs-sm);gap:var(--s1)}
  .nav a .ic{width:15px;height:15px;flex:0 0 15px}
  .side .who{margin:0;padding:0;border:none;display:block;font-size:var(--fs-xs);width:100%}
  [data-theme="editorial"] .side .who{border:none}
  .who-cur{margin-top:var(--s1)}
  .who-other{margin-top:var(--s1)}
  .side .who b{display:block;font-size:var(--fs-xs);margin:0}
  .side .who .rin{font-size:var(--fs-2xs)}
  .themes{display:inline-flex;width:auto;margin:var(--s1) 0 0;padding-top:0;border:none;gap:var(--s1)}
  .themes a{flex:0 0 auto;padding:var(--s1) var(--s1);font-size:var(--fs-2xs)}
  .main{padding:var(--s2) var(--s2) var(--s3);max-width:none}
  h1{font-size:var(--fs-lg)}
  .two{grid-template-columns:1fr}
  .row2,.row3{grid-template-columns:1fr}
  th,td{padding:var(--s1) var(--s1);font-size:var(--fs-sm)}
  .card{padding:var(--s2) var(--s2)}
  [data-theme="editorial"] .card{padding:var(--s2) 0 0}
  .kpi .v{font-size:var(--fs-lg)}
  .kcard .kc-v{font-size:var(--fs-xl)}
}
@media (max-width:600px){
  table{font-size:var(--fs-xs)}
  th,td{padding:var(--s1) var(--s1)}
  .grid{grid-template-columns:1fr 1fr;gap:var(--s1)}
  .kpi{padding:var(--s1) var(--s1)}
  [data-theme="editorial"] .kpi{padding:var(--s1) 0 0}
  .kpi .k{font-size:var(--fs-2xs);margin-bottom:var(--s1)}
  .kpi .v{font-size:var(--fs-lg)}
  .kpi .n{font-size:var(--fs-2xs);margin-top:var(--s1)}
  .entryhead{display:none}
  .entryline{grid-template-columns:1fr 1fr;grid-template-areas:"acc acc" "deb cre" "cc cc" "desc desc";row-gap:var(--s1);padding:var(--s1)}
  .c-acc{grid-area:acc}.c-deb{grid-area:deb}.c-cre{grid-area:cre}.c-desc{grid-area:desc}
  .lines7 .entryline{grid-template-columns:1fr 1fr;grid-template-areas:"item item" "desc desc" "qty price" "disc tax" "total total"}
  .c-item{grid-area:item}.c-desc2{grid-area:desc}.c-qty{grid-area:qty}.c-price{grid-area:price}
  .c-disc{grid-area:disc}.c-tax{grid-area:tax}.c-total{grid-area:total}
  .fl{display:block;font-size:var(--fs-xs);color:var(--muted);margin-bottom:var(--s1)}
  .invhead{display:none}
  .invline{grid-template-columns:auto 1fr auto;grid-template-areas:"desc desc desc" "qty vat total";row-gap:var(--s1);padding:var(--s1) var(--s1)}
  .li-desc{grid-area:desc}
  .li-qty{grid-area:qty;justify-self:start;text-align:start}
  .li-vat{grid-area:vat;justify-self:center}
  .li-total{grid-area:total;justify-self:end;font-weight:var(--w-bold)}
  .li-price,.li-net{display:none}
  .li-qx{display:inline}
  .li-q{display:none}
  .li-lbl{display:inline;font-size:var(--fs-xs);color:var(--muted);margin-inline-end:var(--s1);font-weight:var(--w-body)}
  .invtot{grid-template-columns:1fr auto;grid-template-areas:"desc net" "desc vat" "desc total";row-gap:var(--s1);padding-top:var(--s2)}
  .invtot .li-qty,.invtot .li-price{display:none}
  .invtot .li-desc{grid-area:desc;align-self:start}
  .invtot .li-net{grid-area:net;display:block;justify-self:end}
  .invtot .li-vat{grid-area:vat;display:block;justify-self:end}
  .invtot .li-total{grid-area:total;display:block;justify-self:end}
}
@media (max-width:600px){
  /* The rail used to scroll sideways, which left the last icon half cut off at the edge of
     the screen. A row of icons wraps into two even rows instead: everything stays whole. */
  [data-theme="clean"] .side,[data-theme="glassy"] .side{flex-wrap:wrap;align-items:center;gap:0;padding:var(--s1) var(--s1)}
  [data-theme="clean"] .brand,[data-theme="glassy"] .brand{margin:0;flex:0 0 auto}
  [data-theme="clean"] .nav,[data-theme="glassy"] .nav{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));
    width:100%;overflow:visible;gap:0}
  [data-theme="clean"] .nav a,[data-theme="glassy"] .nav a{padding:var(--s1) 0;gap:0;justify-content:center;width:auto}
  [data-theme="clean"] .nav a .nl,[data-theme="glassy"] .nav a .nl{display:none}
  [data-theme="clean"] .nav a .ic,[data-theme="glassy"] .nav a .ic{width:19px;height:19px;flex:0 0 19px}
  [data-theme="clean"] .topbar,[data-theme="glassy"] .topbar{flex-wrap:nowrap;gap:var(--s1);padding:var(--s1) 0}
  [data-theme="clean"] .topbar .co,[data-theme="glassy"] .topbar .co{gap:var(--s1);font-size:var(--fs-xs);min-width:0;overflow:hidden;white-space:nowrap}
  /* Cairo's glyph box is taller than a 1.2 line: at this size the name was 21px of text in a 17px
     box and its depth was cut off. The line box is given the room the face asks for. */
  [data-theme="clean"] .topbar .co b,[data-theme="glassy"] .topbar .co b{font-size:var(--fs-xs);line-height:var(--lh-6);overflow:hidden;text-overflow:ellipsis}
  [data-theme="clean"] .topbar .co span,[data-theme="glassy"] .topbar .co span{display:none}
  .chart-legend{font-size:var(--fs-xs)}
}
@media (max-width:520px){
  .dochead{display:none}
  .docrow{grid-template-columns:1fr auto;grid-template-areas:"doc status" "party total";row-gap:var(--s1);padding:var(--s1) var(--s1)}
  .c-doc{grid-area:doc}
  .c-status{grid-area:status;justify-self:end}
  .c-party{grid-area:party;color:var(--muted)}
  .c-total{grid-area:total;justify-self:end;font-weight:var(--w-label)}
}
@media print{
  .side,.top .actions,.noprint{display:none !important}
  .main{padding:0;max-width:none}
  .card{border:none;padding:0;box-shadow:none}
  body{background:#fdfcfa}
}



/* ============ the console: Qayd's design ============
   One geometry, two modes. Everything here is scoped to .console and takes its colour
   from tokens, so the dark mode and the light mode are the same layout drawn with
   different values and neither can drift from the other. */
.console{--tb-h:64px;--side-w:248px}
.console .shell{flex:1;min-width:0;display:flex;flex-direction:column;max-width:1560px;margin-inline:auto;width:100%}
.console .card{background:var(--card);border:1px solid var(--line);box-shadow:none;border-radius:var(--radius)}
.console .main{max-width:none;width:100%;padding:var(--s3) var(--s3) var(--s3)}
.console table{font-variant-numeric:tabular-nums;border-collapse:collapse;width:100%}
.console th{background:transparent;color:var(--muted);font-size:var(--fs-xs);font-weight:var(--w-label);
  text-align:start;padding:var(--s1)}
.console td{padding:var(--s1);font-size:var(--fs-sm)}
.console tbody tr{border-top:1px solid var(--line)}
.console tbody tr:hover{background:var(--row-hover)}
.console .num{text-align:end}
.console .btn{background:var(--brand);color:var(--brand-ink);border:1px solid transparent;border-radius:var(--r-in);font-weight:var(--w-label)}
.console .btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line-strong)}
/* .console .btn is as specific as .btn.danger and comes later in this sheet, so a danger button on a
   console page was painted brand green: the archive and restore buttons read as ordinary primary
   actions. This puts the danger colour back where the page is a console. */
.console .btn.danger{background:transparent;color:var(--bad);border:1px solid var(--bad)}
.console .card-head{display:flex;align-items:center;justify-content:space-between;gap:var(--s1);margin-bottom:var(--s2)}
.console .card-head h2{margin:0;font-size:var(--fs-md);color:var(--ink)}
.console .more{font-size:var(--fs-xs);color:var(--brand);white-space:nowrap}

/* ---------- sidebar: brand, then grouped sections ---------- */
.console .side{width:var(--side-w);flex:0 0 var(--side-w);padding:var(--s2) var(--s2) var(--s3);
  background:var(--side-bg);border-inline-end:1px solid var(--side-line);display:flex;flex-direction:column;gap:var(--s2)}
.console .brand{display:flex;align-items:center;gap:var(--s1);padding:0 var(--s1);margin:0}
.console .brand .mark{width:34px;height:34px;flex:0 0 34px;background:currentColor;color:var(--brand);border-radius:0;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;
  mask:url('/static/qayd-mark.svg') center/contain no-repeat}
.console .brand b{color:var(--side-strong);font-size:var(--fs-md);line-height:var(--lh-1);letter-spacing:var(--ls-label)}
.console .brand span{display:block;color:var(--muted);font-size:var(--fs-2xs);margin-top:var(--s1)}
.console .nav{display:flex;flex-direction:column;gap:var(--s2);min-width:0}
.console .nav-grp{display:flex;flex-direction:column;min-width:0}
.console .nav-grp .gl{font-size:var(--fs-2xs);color:var(--muted);padding:0 var(--s1) var(--s1);letter-spacing:var(--ls-label)}
.console .nav a{display:flex;align-items:center;gap:var(--s1);padding:var(--s1);border-radius:var(--nav-radius);
  color:var(--side-ink);font-size:var(--fs-sm);line-height:var(--lh-2)}
.console .nav a .ic{width:17px;height:17px;flex:0 0 17px;opacity:.9}
.console .nav a:hover{background:var(--side-active-bg);color:var(--side-strong);text-decoration:none}
.console .nav a.on{background:var(--side-active-bg);color:var(--side-active-ink);font-weight:var(--w-label)}

/* ---------- top bar ---------- */
.console .topbar{display:flex;align-items:center;gap:var(--s2);padding:var(--s1) var(--s3);min-height:var(--tb-h);
  background:var(--card);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:20}
.console .brand-mini{display:flex;align-items:center;gap:var(--s1);color:var(--brand)}
.console .brand-mini .mark{width:26px;height:26px;flex:0 0 26px;background:currentColor;border-radius:0;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;
  mask:url('/static/qayd-mark.svg') center/contain no-repeat}
.console .brand-mini b{color:var(--ink);font-size:var(--fs-sm)}
.console .co-sw{position:relative;flex:0 1 auto;min-width:0}
.console .co-sw>summary{display:flex;align-items:center;gap:var(--s1);padding:var(--s1);border-radius:var(--r-in);cursor:pointer;
  list-style:none;color:var(--ink);border:1px solid var(--line);background:transparent}
.console .co-sw>summary::-webkit-details-marker{display:none}
.console .co-sw>summary:hover{border-color:var(--line-strong)}
.console .co-txt{display:flex;flex-direction:column;min-width:0;line-height:var(--lh-1);text-align:start}
/* The name is one nowrap line inside a 1.2 line box, which is shorter than Cairo's glyph box: its
   depth was cut off. The line box is given the room the face asks for. */
.console .co-nm{font-weight:var(--w-label);font-size:var(--fs-sm);line-height:var(--lh-6);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:30ch}
.console .rin{font-family:var(--mono);font-size:var(--fs-2xs);color:var(--muted);display:block;margin-top:var(--s1)}
.console .co-sw .dot{width:8px;height:8px;border-radius:50%;background:var(--ok);flex:0 0 8px}
.console .co-chev{color:var(--muted);font-size:var(--fs-2xs)}
.console .co-menu{position:absolute;inset-block-start:calc(100% + var(--s1));inset-inline-start:0;z-index:30;min-width:264px;
  background:var(--card);border:1px solid var(--line-strong);border-radius:var(--r-in);box-shadow:var(--sh-2);padding:var(--s1)}
.console .cm-lbl{font-size:var(--fs-2xs);color:var(--muted);padding:var(--s1);letter-spacing:var(--ls-label)}
.console .cm-cur{padding:0 var(--s1) var(--s1);color:var(--ink);font-size:var(--fs-sm)}
.console .cm-cur .rin,.console .co-menu a .rin{display:inline;margin-inline-start:var(--s1)}
.console .co-menu a{display:block;padding:var(--s1);border-radius:var(--r-in);color:var(--ink);font-size:var(--fs-sm)}
.console .co-menu a:hover{background:var(--row-hover);text-decoration:none}
.console .tb-search{flex:1 1 auto;min-width:0;max-width:520px;display:flex;align-items:center;gap:var(--s1);
  padding:var(--s1) var(--s2);background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-in)}
/* A screen whose job is one document does not need a document search above it: on a phone it
   took the first 66px of the form and pointed at a different task. The form itself is the
   marker, so a new form screen gets the same treatment without another flag to remember. */
body:has(main form[method="post"][action="/invoices"], main form[method="post"][action="/purchases"]) .tb-search,
body:has(main form[method="post"][action="/invoices"], main form[method="post"][action="/purchases"]) .q-search{display:none}
.console .tb-search .ic{width:16px;height:16px;color:var(--muted);flex:0 0 16px}
.console .tb-search input{flex:1 1 auto;min-width:0;background:transparent;border:0;color:var(--ink);
  font:inherit;font-size:var(--fs-sm);padding:0}
.console .tb-search input:focus-visible{outline:2px solid var(--ring);outline-offset:2px;border-radius:var(--r-in)}
.console .tb-search input::placeholder{color:var(--muted)}
${SEARCH_CSS}
.console .tb-end{display:flex;align-items:center;gap:var(--s1);margin-inline-start:auto}
.console .tb-ic{position:relative;width:36px;height:36px;flex:0 0 36px;display:grid;place-items:center;border-radius:var(--r-in);
  border:1px solid var(--line);color:var(--muted)}
.console .tb-ic:hover{color:var(--ink);background:var(--row-hover);text-decoration:none}
.console .tb-ic .ic{width:18px;height:18px}
.console .tb-badge{position:absolute;inset-block-start:-6px;inset-inline-end:-6px;min-width:18px;height:18px;border-radius:999px;
  background:var(--brand);color:var(--brand-ink);font-size:var(--fs-2xs);font-weight:var(--w-bold);
  display:grid;place-items:center;padding:0 var(--s1);font-variant-numeric:tabular-nums}
.console .tb-user{position:relative}
.console .tb-user>summary{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;cursor:pointer;
  list-style:none;background:var(--brand);color:var(--brand-ink);font-weight:var(--w-bold);font-size:var(--fs-sm)}
.console .tb-user>summary::-webkit-details-marker{display:none}
.console .tb-menu{position:absolute;inset-block-start:calc(100% + var(--s1));inset-inline-end:0;z-index:30;min-width:224px;
  background:var(--card);border:1px solid var(--line-strong);border-radius:var(--r-in);box-shadow:var(--sh-2);padding:var(--s1)}
.console .um-name{padding:var(--s1) var(--s1) 0;font-size:var(--fs-sm);font-weight:var(--w-label);color:var(--ink)}
.console .um-mail{padding:0 var(--s1) var(--s1);font-size:var(--fs-2xs);color:var(--muted);word-break:break-all}
.console .tb-menu a{display:block;padding:var(--s1);border-radius:var(--r-in);color:var(--ink);font-size:var(--fs-sm)}
.console .tb-menu a:hover{background:var(--row-hover);text-decoration:none}
.console .tb-menu form{margin:0}
.console .tb-menu .linkbtn{display:block;width:100%;padding:var(--s1);border-radius:var(--r-in);color:var(--ink);
  font-size:var(--fs-sm);text-align:start;text-decoration:none}
.console .tb-menu .linkbtn:hover{background:var(--row-hover)}
.console .menu-btn{display:none;flex-direction:column;justify-content:center;gap:var(--s1);width:36px;height:36px;
  padding:0 var(--s1);border:1px solid var(--line);border-radius:var(--r-in);background:transparent;cursor:pointer}
.console .menu-btn span{display:block;height:2px;border-radius:2px;background:var(--ink)}
.console .menu-nav{display:grid;grid-template-columns:1fr;gap:var(--s2)}
.console .menu-nav .nav-grp{display:flex;flex-direction:column}
.console .menu-nav .gl{font-size:var(--fs-2xs);color:var(--muted);padding:0 var(--s1) var(--s1)}
.console .menu-nav a{display:flex;align-items:center;gap:var(--s1);padding:var(--s1);border-radius:var(--r-in);color:var(--ink);font-size:var(--fs-sm)}
.console .menu-nav a .ic{width:18px;height:18px;flex:0 0 18px;color:var(--muted)}
.console .menu-nav a.on{background:var(--side-active-bg);color:var(--side-active-ink);font-weight:var(--w-label)}
.console .menu-foot{display:flex;flex-direction:column;gap:var(--s1);margin-top:var(--s3);padding-top:var(--s2);border-top:1px solid var(--line)}
.console .menu-foot form{margin:0}
.console .menu-foot .linkbtn{font-size:var(--small);color:var(--ink);text-align:start}

/* ---------- greeting ---------- */
.console .hero{display:flex;align-items:center;justify-content:space-between;gap:var(--s2);flex-wrap:wrap;margin-bottom:var(--gap)}
.console .hero h1{margin:0;font-size:var(--fs-xl);font-weight:var(--w-display);color:var(--ink);letter-spacing:var(--ls-title)}
.console .hero-sub{color:var(--muted);font-size:var(--fs-sm);margin-top:var(--s1)}
.console .hero-act{display:flex;gap:var(--s1);flex-wrap:wrap}

/* ---------- demo notice ---------- */
.console .notice{display:flex;align-items:flex-start;gap:var(--s1);padding:var(--s2);margin-bottom:var(--gap);
  border:1px solid var(--warn);border-radius:var(--radius);background:var(--warn-soft);color:var(--ink)}
.console .notice-ic{width:26px;height:26px;flex:0 0 26px;display:grid;place-items:center;color:var(--warn)}
.console .notice-ic svg{width:18px;height:18px}
.console .notice-t{display:flex;flex-direction:column;gap:var(--s1);min-width:0;font-size:var(--fs-sm);line-height:var(--lh-2)}

/* ---------- the four figures: own tile, own tint, one number each ---------- */
.console .kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--gap);margin-bottom:var(--gap)}
.console .kcard{position:relative;overflow:hidden;display:flex;flex-direction:column;gap:var(--s1);
  padding:var(--s2);background:var(--kpi-bg);border:1px solid var(--line);border-radius:var(--radius);box-shadow:none}
/* A flat tint, not a radial glow: the corner wash was a gradient, and the brief allows none. */
.console .kcard>*{position:relative;z-index:1}
.console .kcard[data-accent="violet"]{--tint:var(--tint-violet);--tile:var(--tile-violet);--tile-bg:var(--tile-violet-soft)}
.console .kcard[data-accent="pink"]{--tint:var(--tint-pink);--tile:var(--tile-pink);--tile-bg:var(--tile-pink-soft)}
.console .kcard[data-accent="green"]{--tint:var(--tint-green);--tile:var(--tile-green);--tile-bg:var(--tile-green-soft)}
.console .kcard[data-accent="teal"]{--tint:var(--tint-teal);--tile:var(--tile-teal);--tile-bg:var(--tile-teal-soft)}
.console .kcard .kc-head{display:flex;align-items:center;gap:var(--s1);min-width:0}
.console .kcard .kc-ic{position:static;width:34px;height:34px;flex:0 0 34px;border-radius:var(--r-in);display:grid;place-items:center;
  background:var(--tile-bg);color:var(--tile)}
.console .kcard .kc-ic svg{width:18px;height:18px}
.console .kcard .kc-k{font-size:var(--fs-xs);color:var(--muted);line-height:var(--lh-2);padding-inline-end:0}
.console .kcard .kc-v{color:var(--ink);font-size:var(--kpi);font-weight:var(--w-bold);letter-spacing:var(--ls-num);
  line-height:var(--lh-1);font-variant-numeric:tabular-nums;white-space:nowrap}
.console .kcard .kc-foot{margin-top:0;font-size:var(--fs-xs);color:var(--muted);gap:var(--s1)}

/* ---------- the two columns ---------- */
.console .dash2{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:var(--gap);align-items:start}
.console .dash2>.chart-card{grid-column:1;grid-row:1}
.console .dash2>.quick{grid-column:2;grid-row:1}
.console .dash2>.docs{grid-column:1;grid-row:2}
.console .dash2>.integ{grid-column:2;grid-row:2}
/* A stack of cards, not a table. This rule used to match every element with the class, including
   the .stack tables, so inside the console every table became a flex column: the header row sat on
   its own line with its cells bunched at one edge while the data row spread across the width. The
   trial balance, the parties list and the new payments table all read that way. A table keeps its
   own layout; only a div stacks. */
.console div.stack{display:flex;flex-direction:column;gap:var(--gap)}
/* two theme chips are chips, not half-page buttons */
/* The console shell carried its own track sizing for this grid, which overrode the six-across
   rule and left four columns of 220 in a card a full row wide. One rule for both shells now. */
.console .theme-grid{grid-template-columns:repeat(6,minmax(0,1fr))}
@media (max-width:900px){.console .theme-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
.console .chip{display:inline-flex;align-items:center;gap:var(--s1);padding:var(--s1);border-radius:var(--r-in);
  border:1px solid var(--line);background:var(--surface-2);color:var(--muted);font-size:var(--fs-xs);white-space:nowrap}

/* ---------- chart: two series, a value axis, a legend ---------- */
.console .chart-body{display:flex;align-items:flex-start;gap:var(--s1)}
.console .chart-plot{flex:1 1 auto;min-width:0}
.console .chart-plot svg.chart{width:100%;height:180px;display:block}
.console .chart-y{flex:0 0 auto;display:grid;grid-template-rows:repeat(5,36px);height:180px;
  font-size:var(--fs-2xs);color:var(--muted);font-variant-numeric:tabular-nums}
.console .chart-y span{display:flex;align-items:center;justify-content:flex-end;padding-inline-end:var(--s1);line-height:var(--lh-1)}
.console .chart .bar-a{fill:var(--chart-a)}
.console .chart .bar-b{fill:var(--chart-b)}
.console .chart .bar-a.zero,.console .chart .bar-b.zero{opacity:.3}
.console .chart .bar-a.now{fill:var(--brand-deep)}
.console .chart .grid-soft{stroke:var(--line);stroke-width:1;opacity:.8}
.console .chart .grid-base{stroke:var(--line-strong);stroke-width:1}
.console .chart-legend{display:flex;gap:var(--s2);flex-wrap:wrap;font-size:var(--fs-xs);color:var(--muted);margin-top:var(--s2)}
.console .chart-legend i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-inline-end:var(--s1);vertical-align:middle}
.console .chart-legend i.lg-a{background:var(--chart-a)}
.console .chart-legend i.lg-b{background:var(--chart-b)}

/* ---------- quick actions ---------- */
.console .quick-list{display:flex;flex-direction:column;gap:var(--s1)}
.console .quick-row{display:flex;align-items:center;justify-content:space-between;gap:var(--s1);padding:var(--s1);border-radius:var(--r-in);
  border:1px solid var(--line);color:var(--ink);font-size:var(--fs-sm)}
.console .quick-row:hover{background:var(--row-hover);border-color:var(--line-strong);text-decoration:none}
.console .quick-row .qi{width:26px;height:26px;flex:0 0 26px;display:grid;place-items:center;border-radius:var(--r-in);
  background:var(--surface-2);color:var(--muted)}
.console .quick-row .qi svg{width:15px;height:15px}

/* ---------- documents ---------- */
.console .doc-t td{vertical-align:middle}
.console .docno{display:inline-flex;align-items:center;gap:var(--s1);color:var(--ink)}
.console .docno:hover{text-decoration:none;color:var(--brand)}
.console .docno .di{width:26px;height:26px;flex:0 0 26px;display:grid;place-items:center;border-radius:var(--r-in);
  background:var(--surface-2);color:var(--muted)}
.console .docno .di svg{width:14px;height:14px}

/* ---------- tax integration ---------- */
.console .integ-ic{width:26px;height:26px;flex:0 0 26px;display:grid;place-items:center;border-radius:var(--r-in);
  background:var(--surface-2);color:var(--muted)}
.console .integ-ic svg{width:16px;height:16px}
.console .integ-state{margin-bottom:var(--s1)}
.console .integ .btn{margin-top:var(--s2)}

@media (max-width:1100px){
  .console .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
  .console .dash2{grid-template-columns:minmax(0,1fr) 288px}
}
@media (max-width:900px){
  .console .side{padding:var(--s2) var(--s2) var(--s3)}
  .console .shell{max-width:none}
  .console .main{padding:var(--s2) var(--s2) var(--s3)}
  .console .topbar{flex-wrap:wrap;padding:var(--s1) var(--s2);row-gap:var(--s1)}
  .console .tb-search{order:3;flex:1 0 100%;max-width:none}
  .console .co-nm{max-width:46vw}
  .console .menu-btn{display:inline-flex}
  .console .dash2{grid-template-columns:1fr}
  .console .dash2>.quick,.console .dash2>.chart-card,.console .dash2>.docs,.console .dash2>.integ{grid-column:auto;grid-row:auto}
  .console .dash2>.quick{order:1}
  .console .dash2>.chart-card{order:2}
  .console .dash2>.integ{order:3}
  .console .dash2>.docs{order:4}
  .console .hero h1{font-size:var(--fs-lg)}
}
@media (max-width:600px){
  .console .kpis{grid-template-columns:1fr 1fr;gap:var(--s1)}
  .console .kcard{padding:var(--s1)}
  .console .kcard .kc-ic{width:28px;height:28px;flex:0 0 28px;border-radius:var(--r-in)}
  .console .main{padding:var(--s2) var(--s2) var(--s3)}
}



.pos{display:grid;grid-template-columns:1.5fr 1fr;gap:var(--gap);align-items:start}
@media (max-width:900px){.pos{grid-template-columns:1fr}}
.pos-items{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:var(--s1)}
.pos-item{display:flex;flex-direction:column;gap:var(--s1);align-items:flex-start;padding:var(--s2);border:1px solid var(--line);border-radius:var(--s1);background:var(--surface);color:var(--ink);cursor:pointer;text-align:start;font:inherit}
.pos-item:hover{border-color:var(--brand)}
.pi-name{font-weight:var(--w-bold)}
.pi-code,.pi-price{font-size:var(--fs-sm);color:var(--muted)}
.pos-search{width:100%;margin-bottom:var(--s2)}
.pos-lines{width:100%;margin:var(--s2) 0;border-collapse:collapse}
.pos-lines td{padding:var(--s1) 0;border-bottom:1px solid var(--line)}
.pos-total{margin:var(--s2) 0}
.pos-total div{display:flex;justify-content:space-between;padding:var(--s1) 0;border-bottom:1px solid var(--line)}
.pos-total .grand{font-weight:var(--w-display);font-size:var(--fs-md)}
.pos-pay{width:100%}
/* The fixed rule above sets width:auto so inset-inline is what decides the width; this width:100%
   comes later in the file and used to win, which is why the pay button ran from -8 to 382 on a 390
   screen: 8px off the edge on one side and past it on the other. On a phone the insets rule. */
@media (max-width:717px){.pos-pay{width:auto}}
.pos-done{display:flex;gap:var(--s1);align-items:center;margin-top:var(--s2);flex-wrap:wrap}
.receipt{max-width:80mm;margin:0 auto;padding:var(--s2);font-size:var(--fs-sm)}
.r-head{text-align:center;margin-bottom:var(--s2)}
.r-name{font-weight:var(--w-display);font-size:var(--fs-md)}
.r-small{color:var(--muted);font-size:var(--fs-xs)}
.r-meta{display:flex;justify-content:space-between;margin:var(--s1) 0}
.r-lines{width:100%;border-collapse:collapse}
.r-lines td{padding:var(--s1) 0;border-bottom:1px dashed var(--line)}
.r-tot{display:flex;justify-content:space-between;padding:var(--s1) 0}
.r-foot{text-align:center;margin-top:var(--s2);color:var(--muted)}
.r-eta{margin-top:var(--s2);padding-top:var(--s1);border-top:1px dashed var(--line);line-height:var(--lh-2);text-align:center}
.r-print{margin-top:var(--s2);width:100%}
@media print{.r-print{display:none}}

/* ---------- the side rail, on tablet ----------
   From 718 the navigation is a rail of icons: the same destinations as the phone's bottom bar,
   in the same order, so moving from a phone to a tablet does not move anything. It widens to the
   full rail at 960 where there is room for the words. These rules sit last because the console
   shell sets the rail's width earlier and equally specifically. */
@media (min-width:718px){
  /* the shell is a row again once the rail is back, or the rail would sit above the page */
  .app,.console .app{display:flex;flex-direction:row}
  .side,.console .side{display:flex;width:72px;flex:0 0 72px;padding:var(--s2) var(--s1)}
  .side .brand .mark{margin:0 auto}
  .side .brand div,.side .nl,.side .who,.side .themes{display:none}
  .side .nav a{justify-content:center;padding:var(--s1)}
  .side .nav-grp .gl{display:none}
}
/* The full rail comes back only where the record still fits beside it: at 1280 the record has 615
   and its money table needs 580. Below that the icons keep the navigation and the record keeps its
   figures, which is the trade the measurement asks for. */
@media (min-width:1280px){
  .console .side{width:var(--side-w);flex:0 0 var(--side-w);padding:var(--s2) var(--s2) var(--s3)}
  .side .nl,.side .brand div,.side .who{display:initial}
  .side .nav a{justify-content:flex-start;padding:var(--s1) var(--s1)}
}

/* The rail is a tablet and desktop surface: on a phone the bottom bar is the navigation. */
@media (max-width:717px){ .side,.console .side{display:none} }

/* In the narrow half of the tablet band the record's own table is too wide for its column, so it
   takes the same card-per-row treatment the phone uses: a number is never clipped in half. */
@media (min-width:834px) and (max-width:1279px){
  /* two for the list, six for the record: the record's money table needs about 580 and this is
     the only split that gives it that without clipping a figure */
  .split--list .split-list,.split--detail .split-list{grid-column:span 2}
  .split--list .split-detail,.split--detail .split-detail{grid-column:span 6;min-width:0}
  .split-detail .card{overflow-x:auto}
  /* the record's own two-column block was laid out for a full page: inside the split's six
     columns it made each card narrower than its column and the card scrolled. One column here. */
  .split-detail .two{grid-template-columns:minmax(0,1fr)}
  .split-detail .stack thead{display:none}
  .split-detail .stack,.split-detail .stack tbody{display:block}
  .split-detail .stack tr{display:flex;flex-direction:column;border:1px solid var(--line);
    border-radius:var(--r-2,10px);padding:var(--s1);margin-bottom:var(--s1)}
  .split-detail .stack td{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s2);
    border:0;padding:0 0 var(--s1);text-align:start}
  .split-detail .stack td::before{content:attr(data-label);color:var(--muted);font-size:var(--fs-2xs);flex:0 0 auto}
  .split-detail .stack td:empty{display:none}
  .split-detail .stack td.stack-title{display:block;order:-1;font-weight:var(--w-bold);padding-bottom:var(--s1);
    margin-bottom:var(--s1);border-bottom:1px solid var(--line)}
  .split-detail .stack td.stack-title::before{content:none}
}
.backlink{display:inline-flex;align-items:center;gap:var(--s1);margin-bottom:var(--s2);
  color:var(--brand);font-size:var(--fs-sm);text-decoration:none;min-height:48px}
.backlink:hover{text-decoration:underline}
/* from the width where the list sits beside the record, the link is redundant */
@media (min-width:834px){.backlink{display:none}}
/* The record's own cards fill their column: inside the split they were shrink-to-fitting, which
   is what made the card scroll at 960 and 1024 while its column was wide enough. */
.split-detail{display:block}
.split-detail > *{width:100%;max-width:100%;box-sizing:border-box}


/* Two kinds of target, two rules - the same floor as the app shell's stylesheet, because some
   screens are drawn by this layout and some by the shell. One floor, written where each of them
   can see it.
   A control - a button, an icon button, a tab, a filter chip, a field, a nav item - is what a
   finger aims at, so it is 44x44 for real. A link inside running text or inside a table cell is
   not a control: growing every one of them to 44px would stretch a ledger to twice its height for
   nothing. WCAG 2.2 AA asks 24x24 with space around it, and the hit area grows through padding and
   line height, so the link is easier to hit without the row getting taller.
   The doubled class is deliberate: the themes size these controls with a scoped selector such as
   .console .tb-ic, which is a class and a class, so a plain .tb-ic loses to it whatever the order. */
a.q-btn,button.q-btn,a.btn,button.btn,select,summary,[role="button"],.q-tab,.q-chip{min-height:44px}
a.btn.btn,button.btn.btn,.q-btn.q-btn{min-height:48px;min-width:44px}
button{min-height:44px;min-width:44px}
/* A field is aimed at, so it is 44 at the very least and 48 in practice: the minimum is a
   floor for the odd dense screen, not the size a form is drawn at. */
input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]){min-height:48px}
.tb-ic.tb-ic,.q-ic.q-ic,.menu-btn.menu-btn{width:44px;height:44px;min-width:44px;min-height:44px}
a.q-import-link,a.link-sm{display:inline-flex;align-items:center;min-height:44px;padding-block:8px}
tbody td a,td a.mono{display:inline-flex;align-items:center;justify-content:center;min-height:24px;min-width:24px;padding-block:8px}
p a,li a,.q-empty a,a:not([class]),.q-co-menu a,.q-period a,.q-note a{display:inline-block;vertical-align:middle;line-height:var(--lh-3);padding-block:8px}
.side a,.nav a{min-height:44px}


/* ---------- the twenty-four themes ----------
   Twelve accents, each in a light and a dark version. Every block defines the whole token set, so a
   page reads tokens and never a colour of its own; the only thing a theme changes is the primary. */

/* ---------- scrollbars ----------
   The bar is part of the page, so it takes the theme's colours: no page may leave the browser's grey
   default on a dark surface. Both syntaxes are set, because Firefox reads scrollbar-color and
   WebKit reads the pseudo-elements, and a theme that sets only one is a theme with two looks. */
*{scrollbar-width:thin;scrollbar-color:var(--scroll-thumb) var(--scroll-track)}
*::-webkit-scrollbar{width:10px;height:10px}
*::-webkit-scrollbar-track{background:var(--scroll-track)}
*::-webkit-scrollbar-thumb{background:var(--scroll-thumb);border-radius:999px;border:2px solid var(--scroll-track)}
*::-webkit-scrollbar-thumb:hover{background:var(--scroll-thumb-hover)}
*::-webkit-scrollbar-corner{background:var(--scroll-track)}
/* A phone has no room for a bar: it stays out of the way until the finger moves, and the colours are
   still the theme's so a bar that does appear is not a grey stripe on a dark page. */
@media (max-width:640px){*{scrollbar-width:none}*::-webkit-scrollbar{width:0;height:0}}
${MOTION_TOKENS_CSS}${MOTION_RULES_CSS}
`;
// The shipping stylesheet: the hand-written sheet above, then the twenty-four themes generated from
// it, so a generated theme cannot be missing a token the sheet paints with.
// The twenty-four generated themes, built from the sheet above: the parser reads the two shipping
// themes out of this same text, so they cannot be built while the text is still being built.
// Built from the sheet the page actually ships: the app's own rules and the component library's,
// which names its tokens --c-*. A theme generated from the app sheet alone left every --c-* token
// at the library's light value, so a link inside the import panel kept the light green on a dark
// page at 2.44:1. One sheet, one token map, twenty-four themes.
export const THEME_CSS = themeCssFrom(`${CSS}${COMPONENT_CSS}`);


// Who can get into this company. Owner-only: the route refuses everybody else before it
// gets here, so this page never has to hide anything.
// Changing your own password. The current one is asked for even though the session already proves
// who this is: a laptop left open should not hand the account to the next person who walks past.
export function passwordBody({ lang, err = '' }) {
  return `
  <div class="card" style="max-width:34rem">
    <h2 class="h2">${esc(L(lang, 'تغيير كلمة المرور', 'Change your password'))}</h2>
    <p class="muted">${esc(L(lang, RULE.ar + '. كل الأجهزة التانية هتخرج، والجهاز ده هيفضل داخل.', RULE.en + '. Every other device signs out; this one stays in.'))}</p>
    ${err ? `<div class="q-note q-note-bad">${esc(err)}</div>` : ''}
    <form method="post" action="/account/password" class="q-stack">
      <label class="field">${esc(L(lang, 'كلمة المرور الحالية', 'Current password'))}
        <input type="password" name="current" autocomplete="current-password" required dir="ltr"></label>
      <label class="field">${esc(L(lang, 'كلمة المرور الجديدة', 'New password'))}
        <input type="password" name="password" autocomplete="new-password" required minlength="10" dir="ltr"></label>
      <label class="field">${esc(L(lang, 'تأكيد كلمة المرور الجديدة', 'Confirm the new password'))}
        <input type="password" name="confirm" autocomplete="new-password" required minlength="10" dir="ltr"></label>
      <div><button class="btn" type="submit">${esc(L(lang, 'غيّر كلمة المرور', 'Change the password'))}</button></div>
    </form>
  </div>`;
}

export function peopleBody({ lang, members, me }) {
  const ROLES = { owner: [L(lang, 'مالك', 'Owner')], accountant: [L(lang, 'محاسب', 'Accountant')], viewer: [L(lang, 'مطالع', 'Viewer')] };
  const rows = members.map((m) => `
    <tr>
      <td>${esc(m.name)}</td>
      <td dir="ltr" class="mono">${esc(m.email)}</td>
      <td>${esc((ROLES[m.role] || [m.role])[0])}</td>
      <td>${Number(m.user_id) === Number(me) ? `<span class="muted">${esc(L(lang, 'أنت', 'You'))}</span>`
        : `<form method="post" action="/people/remove" class="q-inline-form">
             <input type="hidden" name="user_id" value="${Number(m.user_id)}">
             <button class="btn ghost sm" type="submit">${esc(L(lang, 'إزالة', 'Remove'))}</button>
           </form>
           <form method="post" action="/people/password" class="q-inline-form">
             <input type="hidden" name="user_id" value="${Number(m.user_id)}">
             <input type="password" name="password" minlength="10" required dir="ltr" autocomplete="new-password"
                    aria-label="${esc(L(lang, 'كلمة مرور مؤقتة', 'A temporary password'))}"
                    placeholder="${esc(L(lang, 'كلمة مرور مؤقتة', 'A temporary password'))}" style="max-width:11rem">
             <button class="btn ghost sm" type="submit">${esc(L(lang, 'عيّن كلمة مرور', 'Set a password'))}</button>
           </form>`}</td>
    </tr>`).join('');
  return `
  <div class="card">
    <h2 class="h2">${esc(L(lang, 'الأعضاء', 'Members'))}</h2>
    <table>
      <thead><tr>
        <th>${esc(L(lang, 'الاسم', 'Name'))}</th>
        <th>${esc(L(lang, 'البريد', 'Email'))}</th>
        <th>${esc(L(lang, 'الدور', 'Role'))}</th>
        <th></th>
      </tr></thead>
      <tbody>${rows || `<tr><td colspan="4" class="muted">${esc(L(lang, 'لا يوجد أعضاء', 'No members yet'))}</td></tr>`}</tbody>
    </table>
  </div>
  <div class="card">
    <h2 class="h2">${esc(L(lang, 'إضافة عضو', 'Add a member'))}</h2>
    <p class="muted">${esc(L(lang, 'يجب أن يكون له حساب في قيد أولًا.', 'They need a Qayd account first.'))}</p>
    <form method="post" action="/people/add" class="row3">
      <label class="field">${esc(L(lang, 'البريد الإلكتروني', 'Email'))}
        <input type="email" name="email" required dir="ltr"></label>
      <label class="field">${esc(L(lang, 'الدور', 'Role'))}
        <select name="role">
          <option value="accountant">${esc(L(lang, 'محاسب', 'Accountant'))}</option>
          <option value="viewer">${esc(L(lang, 'مطالع', 'Viewer'))}</option>
          <option value="owner">${esc(L(lang, 'مالك', 'Owner'))}</option>
        </select></label>
      <div class="field"><button class="btn" type="submit">${esc(L(lang, 'إضافة', 'Add'))}</button></div>
    </form>
  </div>`;
}

// Sign in and sign up. Same stylesheet, same card, no navigation to leak.
export function authPage({ lang = 'ar', mode = 'signin', err = '', email = '', name = '', theme = 'clean', plan = '', token = '', company = '', role = '', next = '' } = {}) {
  const d = dir(lang);
  const ar = lang === 'ar';
  const signup = mode === 'signup';
  const invite = mode === 'invite';
  // The second step of a sign-in: the password was right, and the person now proves the phone.
  const codeMode = mode === 'code';
  // The person clicked one plan; the page says which one, at what price, with what trial,
  // before they type anything. The same code travels in the hidden field to the server.
  const chosen = signup ? planByCode(plan) : null;
  const title = codeMode
    ? (ar ? 'كود التحقق' : 'Verification code')
    : invite
    ? (ar ? `الانضمام إلى ${company}` : `Join ${company}`)
    : signup
      ? (ar ? 'إنشاء حساب' : 'Create an account')
      : (ar ? 'تسجيل الدخول' : 'Sign in');
  const submit = codeMode
    ? (ar ? 'تأكيد الدخول' : 'Confirm and sign in')
    : invite
    ? (ar ? 'الدخول إلى الشركة' : 'Enter the company')
    : signup
      ? (ar ? 'إنشاء الحساب' : 'Create account')
      : (ar ? 'دخول' : 'Sign in');
  const other = codeMode ? `<p class="muted">${esc(ar ? 'مفيش كود؟ استخدم أحد أكواد الاسترجاع اللي حفظتها وقت التفعيل، أو ارجع للدخول من الأول.' : 'No code? Use one of the recovery codes you saved when you switched the second factor on, or start the sign-in again.')}</p>`
    : invite ? '' : signup
    ? `<p class="muted">${esc(ar ? 'لديك حساب؟' : 'Already have an account?')} <a href="/signin">${esc(ar ? 'تسجيل الدخول' : 'Sign in')}</a></p>`
    : `<p class="muted">${esc(ar ? 'ليس لديك حساب؟' : 'No account yet?')} <a href="/signup">${esc(ar ? 'إنشاء حساب' : 'Create one')}</a></p>`;
  // The sentences come from one place, so the page cannot promise a rule the server does
  // not keep, and a failure it cannot explain does not blame a field the person got right.
  const ERRORS = Object.fromEntries(Object.keys(REASONS).map((k) => [k, reason(k, ar ? 'ar' : 'en')]));
  // The sign-in page is a public page: it is the first screen a customer meets, and it takes the
  // same theme as everything else. Without the theme block it carried data-theme on no element and
  // --brand-ink was never defined, so its own submit button drew the page's ink on the brand - a
  // navy label on a green button, 2.50:1, on the one control the page exists for.
  const th = THEMES.includes(theme) ? theme : 'console';
  return `<!doctype html><html lang="${lang}" dir="${d}" data-theme="${th}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
${HEAD_ICONS}
<meta name="theme-color" content="#102823">
<title>${esc(signup ? (ar ? 'قيد · حساب جديد' : 'Qayd · Create account') : (ar ? 'قيد · الدخول' : 'Qayd · Sign in'))}</title>
<style>${PUBLIC_CSS}${PUBLIC_THEME_CSS}
/* The sign-in pages sit on the same paper as the landing and the pricing page: one palette, one
   type ramp, one button, written from the public tokens and from nothing else. The form is on
   the paper; the illustration beside it is a dark panel that says what the product does, and it
   is the first thing to go when the screen is a phone. */
.auth-shell{min-height:100vh;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);
  background:var(--paper)}
.auth-pane{display:flex;flex-direction:column;justify-content:center;padding:var(--sp-5) var(--sp-6);
  min-width:0}
.auth-top{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3);
  margin:0 auto var(--sp-5);width:100%;max-width:440px}
.auth-top .auth-brand{margin:0}
.auth-back{font-size:var(--t-13);color:var(--green);font-weight:var(--w-6);text-decoration:none;display:inline-block;padding-block:8px;line-height:var(--lh-3)}
.auth-back:hover{text-decoration:underline}
/* The illustration: a dark panel, the promise in one line, and one card of worked figures.
   It is marked as illustrative twice - the label on the card, and the sentence under it - so
   nobody reads those numbers as their own books. */
.auth-art{background:var(--panel-dark,#102823);color:#f2fbf5;display:flex;align-items:center;
  justify-content:center;padding:var(--sp-6);min-width:0}
.auth-art-in{width:100%;max-width:420px}
.auth-art h2{margin:0 0 var(--sp-3);font-size:var(--t-31);line-height:var(--lh-1);font-weight:var(--w-7)}
.auth-art p{margin:0 0 var(--sp-5);color:#cfe8d9;font-size:var(--t-15)}
.auth-shot{margin:0}
.auth-shot img{display:block;width:100%;height:auto;border-radius:var(--r-lg);
  border:1px solid rgba(255,255,255,.22);box-shadow:var(--sh-3)}
.auth-shot figcaption{margin:var(--sp-3) 0 0;font-size:var(--t-12);color:#a9cdb9}







@media (max-width:900px){
  .auth-shell{grid-template-columns:minmax(0,1fr)}
  .auth-art{display:none}
  .auth-pane{padding:var(--sp-4)}
  .auth-top{margin-bottom:var(--sp-4)}
  .auth{padding:var(--sp-5)}
}
/* 440px is a measure, not a spacing step: the widest a sign-in card reads well at. */
.auth{width:100%;max-width:440px;margin:0 auto;background:var(--surface);border:1px solid var(--line);
  border-radius:var(--r-lg);padding:var(--sp-5)}
.auth-brand{display:inline-flex;align-items:center;gap:var(--sp-2);margin-bottom:var(--sp-6)}
.auth-brand .mark{display:grid;place-items:center;width:var(--sp-10);height:var(--sp-10);
  border-radius:var(--r-md);background:var(--green);color:#fff;flex:0 0 auto}
.auth-brand .mark i{display:block;width:var(--sp-6);height:var(--sp-6);background:currentColor;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;mask:url('/static/qayd-mark.svg') center/contain no-repeat}
.auth-brand .wm{font-size:var(--t-25);font-weight:var(--w-7);color:var(--ink)}
.auth-brand .wm small{display:block;font-size:var(--t-2xs);letter-spacing:var(--ls-wordmark);
  color:var(--muted);margin-top:var(--sp-1);font-weight:var(--w-6)}
.auth h1{margin:0 0 var(--sp-2);font-size:var(--t-23);font-weight:var(--w-7);color:var(--ink)}
.auth .muted{color:var(--muted);font-size:var(--t-14);margin:0 0 var(--sp-4);line-height:var(--lh-3)}
.auth .small{font-size:var(--t-12);color:var(--muted)}
.auth .row2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--sp-3)}
@media (max-width:560px){.auth .row2{grid-template-columns:minmax(0,1fr)}}
.auth .field{display:block;margin-bottom:var(--sp-3);font-size:var(--t-14);font-weight:var(--w-6);color:var(--ink)}
.auth .field input:not([type="radio"]){display:block;width:100%;margin-top:var(--sp-1);padding:var(--sp-3);
  border:1px solid var(--line);border-radius:var(--r-sm);font-family:var(--font);
  font-size:var(--t-16);font-weight:var(--w-4);background:var(--surface);color:var(--ink)}
.auth .field input:focus{border-color:var(--green)}
.auth-password{position:relative}
/* The toggle sits inside the field as an icon, so the input gives up exactly the width of the
   button plus a little air and keeps the rest for typing. A word in there took half the field:
   the label is on the icon now, not on the screen. */
/* Physical padding on purpose: the input carries dir="ltr" for the password itself, and a
   logical property resolves against the element's own direction, which would put the room on
   the wrong side in Arabic and leave the dots running into the icon. */
.auth-password #auth-password{padding-right:calc(44px + var(--sp-2))}
[dir="rtl"] .auth-password #auth-password{padding-right:var(--sp-3);padding-left:calc(44px + var(--sp-2))}
.auth-password-toggle{position:absolute;inset-inline-end:2px;top:50%;transform:translateY(-50%);
  width:44px;height:44px;min-width:44px;min-height:44px;display:grid;place-items:center;
  padding:0;border:0;border-radius:var(--r-sm);background:transparent;color:var(--green);cursor:pointer}
.auth-password-toggle svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.auth-password-toggle .eye-off{display:none}
.auth-password-toggle[aria-pressed="true"] .eye{display:none}
.auth-password-toggle[aria-pressed="true"] .eye-off{display:block}
.auth-password-toggle:hover{background:var(--green-soft,var(--surface))}
.auth-terms{margin:0 0 var(--sp-2);color:var(--muted);font-size:var(--t-13)}
/* The options expand in the form so every field remains reachable. */
.auth .plan-field{border:0;padding:0;margin:0 0 var(--sp-3);min-width:0}
.auth .plan-field legend{display:block;padding:0;margin:0 0 var(--sp-1);font-size:var(--t-14);
  font-weight:var(--w-6);color:var(--ink)}
.plan-pick>summary{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);
  padding:var(--sp-3);border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface);
  color:var(--ink);font-size:var(--t-16);cursor:pointer;list-style:none;min-height:var(--sp-6)}
.plan-pick>summary::-webkit-details-marker{display:none}
.plan-pick>summary .pp-val{overflow-wrap:anywhere}
.plan-pick>summary .pp-chev{color:var(--muted);font-size:var(--t-12)}
.plan-pick[open]>summary{border-color:var(--green)}
.pp-menu{margin-block-start:var(--sp-1);background:var(--surface);
  border:1px solid var(--line);border-radius:var(--r-sm);padding:var(--sp-1)}
.pp-opt{display:flex;align-items:center;gap:var(--sp-2);padding:var(--sp-2);border-radius:var(--r-sm);min-height:var(--sp-6);
  font-size:var(--t-15);cursor:pointer}
.pp-opt:hover,.pp-opt:has(input:checked){background:var(--green-tint)}
.pp-opt input{accent-color:var(--green);margin:0;flex:none;inline-size:var(--sp-4);block-size:var(--sp-4)}
.pp-opt span{overflow-wrap:anywhere;min-width:0}
/* One ring for the whole form: thin, the green of the brand, outside the control. */
.auth :is(input,select,summary,button):focus-visible{outline:2px solid var(--green);outline-offset:2px}
.auth .btn{width:100%;margin-top:var(--sp-2)}
.auth .btn + .muted{margin:var(--sp-3) 0 0;text-align:center}
.auth-err{margin:0 0 var(--sp-4);padding:var(--sp-3);border-radius:var(--r-sm);
  background:#fdecec;color:#8f1d1d;font-size:var(--t-14)}
.auth-home{margin:var(--sp-3) 0 0;text-align:center;font-size:var(--t-13)}
.auth-home a{color:var(--green);font-weight:var(--w-6)}
/* A laptop screen is the common case for this page: at 800 and 900 tall the form fits without
   the document scrolling, which is a number the gate checks at both heights. */
@media (max-height:860px){
  .auth-pane{padding:var(--sp-2) var(--sp-4)}
  .auth-top{margin-bottom:var(--sp-2)}
  .auth{padding:var(--sp-3)}
  .auth .field{margin-bottom:var(--sp-2)}
  .auth .muted{margin-bottom:var(--sp-2)}
  .auth .btn{margin-top:0}
  .auth-home{margin-top:var(--sp-2)}
}
@media (max-width:560px){
  .auth-pane{padding:var(--sp-2) var(--sp-3)}
  .auth-top{margin-bottom:var(--sp-2)}
  .auth h1{font-size:var(--t-20)}
  .auth .muted{font-size:var(--t-13)}
  .auth .plan-field{margin-bottom:var(--sp-2)}
  .auth .row2{gap:0}
}
</style></head>
<body>${BRAND_SPRITE}<main class="auth-shell">
<section class="auth-pane">
<div class="auth-top">
  <a class="auth-brand" href="/landing" aria-label="${esc(ar ? 'قيد — الموقع' : 'Qayd — the site')}"><span class="mark" aria-hidden="true"><i></i></span><span class="wm">${esc(ar ? 'قيد' : 'QAYD')}${ar ? '<small>QAYD</small>' : ''}</span></a>
  <a class="auth-back" href="/landing">${esc(ar ? 'العودة إلى الموقع' : 'Back to the site')}</a>
</div>
<form class="card auth" id="auth-form" method="post" action="${codeMode ? '/signin/code' : invite ? `/invite/${esc(token)}` : signup ? '/signup?auth=1' : '/signin?auth=1'}">
  ${!invite && !signup && next ? `<input type="hidden" name="next" value="${esc(next)}">` : ''}
<h1 class="h1">${esc(title)}</h1>
<p class="muted" style="margin-bottom:var(--s2)">${esc(codeMode
  ? (ar ? 'أدخل الكود اللي بيظهر في تطبيق المصادقة على تليفونك (6 أرقام)، أو كود استرجاع من اللي حفظتهم.' : 'Type the six-digit code from the authenticator app on your phone, or one of the recovery codes you saved.')
  : invite
  ? (ar ? `دعوة من ${company} بدور ${role}. اختر كلمة مرور، وستدخل مباشرة بالصلاحيات التي حددها صاحب الشركة.`
        : `An invitation from ${company} as ${role}. Choose a password and you go straight in with the permissions the owner set.`)
  : signup
  ? (ar ? 'حساب جديد لشركة جديدة: صاحب الشركة أول من يدخل، ثم يضيف محاسبه من صفحة الأشخاص.'
        : 'A new company account: its owner is the first user, and adds their accountant from the People page afterwards.')
  : (ar ? 'لصاحب الشركة والمحاسب، ولمن أضافته الشركة: الدخول من هنا ببريده وكلمة مروره.'
        : 'For the company owner and their accountant. An invited member of staff signs in here with their own email and password.'))}</p>
${err ? `<p class="auth-err" role="alert">${esc(ERRORS[err] || (ar ? 'تعذر إتمام العملية' : 'That did not work'))}</p>` : ''}
${signup ? `<fieldset class="field plan-field">
<legend>${esc(ar ? 'الخطة' : 'Plan')}</legend>
<details class="plan-pick">
  <summary><span class="pp-val" id="plan-val">${esc(`${(chosen || PLANS[0])[ar ? 'nameAr' : 'nameEn']} · ${priceLabel(chosen || PLANS[0], ar ? 'ar' : 'en')}`)}</span><span class="pp-chev" aria-hidden="true">▾</span></summary>
  <div class="pp-menu">
    ${PLANS.map((pl) => `<label class="pp-opt"><input type="radio" name="plan" value="${esc(pl.code)}"${(chosen || PLANS[0]).code === pl.code ? ' checked' : ''}><span>${esc(`${ar ? pl.nameAr : pl.nameEn} · ${priceLabel(pl, ar ? 'ar' : 'en')}`)}</span></label>`).join('')}
  </div>
</details>
</fieldset><p class="auth-terms">${esc(subscriptionTerms(lang))}</p>` : ''}
${invite ? `<label class="field">${esc(ar ? 'الاسم' : 'Name')}
<input type="text" name="name" value="${esc(name)}" autocomplete="name"></label>
<label class="field">${esc(ar ? 'البريد الإلكتروني' : 'Email')}
<input type="email" value="${esc(email)}" readonly dir="ltr" style="opacity:.75"></label>` : ''}
${signup ? `<div class="row2"><label class="field">${esc(ar ? 'الاسم' : 'Name')}
<input type="text" name="name" value="${esc(name)}" autocomplete="name"></label>
<label class="field">${esc(ar ? 'اسم الشركة' : 'Company name')}
<input type="text" name="company" value="${esc(company)}" required autocomplete="organization"></label></div>` : ''}
${codeMode ? `<input type="hidden" name="pending" value="${esc(token)}">
<label class="field">${esc(ar ? 'الكود' : 'Code')}
<input type="text" name="code" id="auth-code" required autocomplete="one-time-code" inputmode="numeric"
  dir="ltr" maxlength="11" placeholder="123456" autofocus></label>` : ''}
${codeMode ? '' : invite ? '' : `<label class="field">${esc(ar ? 'البريد الإلكتروني' : 'Email')}
<input type="email" name="email" value="${esc(email)}" required autocomplete="email" dir="ltr"></label>`}
${codeMode ? '' : `<div class="field"><label for="auth-password">${esc(ar ? 'كلمة المرور' : 'Password')}</label>
<div class="auth-password">
<input type="password" name="password" id="auth-password" required autocomplete="${signup || invite ? 'new-password' : 'current-password'}" dir="ltr" ${signup ? 'aria-describedby="pw-rule"' : ''}>
<button type="button" class="auth-password-toggle" aria-controls="auth-password" aria-pressed="false" hidden
  data-show-label="${esc(ar ? 'إظهار كلمة المرور' : 'Show password')}" data-hide-label="${esc(ar ? 'إخفاء كلمة المرور' : 'Hide password')}"
  ><svg class="eye" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/></svg
  ><svg class="eye-off" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 3l18 18"/><path d="M10.6 6.1A9.9 9.9 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.2 3.9M6.3 7.9A16.6 16.6 0 0 0 2 12s3.6 6 10 6a10 10 0 0 0 4.2-.9"/><path d="M9.9 9.9a2.9 2.9 0 0 0 4.1 4.1"/></svg
  ></button>
</div>${signup
  ? `<span class="small muted" id="pw-rule" style="display:block;margin-top:var(--s1)">${esc(rule(ar ? 'ar' : 'en'))}</span>` : ''}</div>`}
<button class="btn" type="submit">${esc(submit)}</button>
${other}
<p class="auth-home">
  <a id="auth-language" href="/lang/${ar ? 'en' : 'ar'}?next=${encodeURIComponent(invite ? `/invite/${token}` : signup ? `/signup?plan=${(chosen || PLANS[0]).code}` : '/signin')}" hreflang="${ar ? 'en' : 'ar'}">${esc(ar ? 'English' : 'العربية')}</a></p>
</form>
</section>
<aside class="auth-art">
  <div class="auth-art-in">
    <h2>${esc(ar ? 'أعمالك أوضح. وأرقامك تحت السيطرة.' : 'Your work, clearer. Your numbers, under control.')}</h2>
    <p>${esc(ar ? 'دفاتر مزدوجة، ضريبة قيمة مضافة، وفاتورة إلكترونية في شاشة واحدة.' : 'Double-entry books, VAT and e-invoicing on one screen.')}</p>
    <figure class="auth-shot">
      <img src="/static/app-dashboard.png" width="1016" height="1032"
        alt="${esc(ar ? 'لقطة من لوحة تحكم قيد: الفترة، والمستحق للمصلحة، وضريبة المشتريات والمبيعات، ومخطط الإيرادات والضريبة، وآخر المستندات.' : 'A capture of the Qayd dashboard: the period, net VAT due, input and output VAT, the revenue and VAT chart, and the latest documents.')}">
      <figcaption>${esc(ar ? 'لقطة من البرنامج ببيانات تجريبية، وليست دفاترك.' : 'A capture of the product with sample data, not your books.')}</figcaption>
    </figure>
  </div>
</aside>
</main>
<script>
(() => {
  const password = document.getElementById('auth-password');
  const toggle = document.querySelector('.auth-password-toggle');
  toggle.hidden = false;
  toggle.setAttribute('aria-label', toggle.dataset.showLabel);
  toggle.addEventListener('click', () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    toggle.setAttribute('aria-label', show ? toggle.dataset.hideLabel : toggle.dataset.showLabel);
  });
})();
</script>
${signup ? `<script>
(function () {
  var pick = document.querySelector('.plan-pick'), val = document.getElementById('plan-val');
  var language = document.getElementById('auth-language');
  function syncPlan() {
    var radio = pick.querySelector('input[name="plan"]:checked');
    if (!radio) return;
    val.textContent = radio.parentElement.querySelector('span').textContent.trim();
    var target = new URL(language.href);
    target.searchParams.set('next', '/signup?plan=' + encodeURIComponent(radio.value));
    language.href = target.pathname + target.search;
  }
  syncPlan();
  window.addEventListener('pageshow', syncPlan);
  function closePlan() {
    pick.open = false;
    pick.querySelector('summary').focus();
  }
  pick.addEventListener('change', function (e) {
    if (e.target.name === 'plan') syncPlan();
  });
  pick.addEventListener('click', function (e) {
    if (e.target.name === 'plan' && e.detail > 0) closePlan();
  });
  pick.addEventListener('keydown', function (e) {
    if (!pick.open || (e.key !== 'Escape' && !(e.key === 'Enter' && e.target.name === 'plan'))) return;
    e.preventDefault();
    closePlan();
  });
  document.addEventListener('click', function (e) {
    if (!pick.contains(e.target)) pick.removeAttribute('open');
  });
})();
</script><script>
// A signup that reaches the server but loses its answer is the worst case: the account
// exists and the person is looking at an error. So the form posts with fetch, and if the
// answer never arrives it tries once more. A second attempt either completes the signup or
// comes back saying the email is taken, which means the first one worked; the same email and
// password then sign the person in. If none of that works, the plain form submit takes over.
(function () {
  var f = document.getElementById('auth-form');
  if (!f || !window.fetch || !window.URLSearchParams) return;
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = f.querySelector('button[type=submit]');
    var body = new URLSearchParams(new FormData(f));
    var email = body.get('email'), password = body.get('password');
    // If the person leaves while the answer is in flight, the answer must not act: an abort on
    // the way out, and a check that the form is still on the page before anything is written.
    var ctl = new AbortController();
    window.addEventListener('pagehide', function () { ctl.abort(); }, { once: true });
    var post = function (url, data) {
      return fetch(url, { method: 'POST', body: data, credentials: 'same-origin', redirect: 'follow', signal: ctl.signal });
    };
    var landed = function (r) { return !!r && (r.redirected || r.ok); };
    var go = function (to) {
      if (ctl.signal.aborted || !f.isConnected) return false;
      window.location.href = to;
      return true;
    };
    if (btn) { btn.disabled = true; }
    post(f.action, body).then(function (r) {
      if (landed(r)) { go('/'); return null; }
      return post(f.action, body).then(function (r2) {
        if (landed(r2)) { go('/'); return null; }
        // The account may already be ours: prove it with the same credentials.
        return post('/signin?auth=1', new URLSearchParams({ email: email, password: password })).then(function (r3) {
          if (landed(r3)) { go('/'); return null; }
          return 'retry';
        });
      });
    }).catch(function () {
      // The response was cut. One more try before giving the person an error they cannot act on.
      return post(f.action, body).then(function (r) {
        if (landed(r)) { go('/'); }
        else { return 'retry'; }
      }).catch(function () { return 'retry'; });
    }).then(function (outcome) {
      if (outcome === 'retry') {
        if (btn) { btn.disabled = false; }
        f.submit();
      }
    });
  });
})();
</script>` : ''}
</body></html>`;
}

// The platform: every company on this installation, in one place. Only the platform
// owner sees it; a company owner is refused at the door, before this page is built.
// The honest refusal: says what happened, and where the person can go instead.
export function refusalPage({ lang, title, body, href, cta, theme = 'console-light' }) {
  const d = dir(lang);
  const ar = lang === 'ar';
  // The not-found and refusal pages are pages too: someone on a dark theme who mistypes an address
  // was answered with a white page. They take the theme like every other screen.
  const th = THEMES.includes(theme) ? theme : 'console-light';
  return `<!doctype html><html lang="${lang}" dir="${d}" data-theme="${th}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
${HEAD_ICONS}
<title>${esc(title)} · ${esc(ar ? 'قيد' : 'Qayd')}</title>
<style>${CSS}${THEME_CSS}${THEME_CSS}
.rf{max-width:560px;margin:0 auto;padding:var(--s3) var(--s3)}
.rf-brand{display:flex;align-items:center;gap:var(--s1);margin-bottom:var(--s3)}
.rf-brand img{display:block;width:32px;height:32px}
</style></head>
<body><main class="rf">
<div class="rf-brand"><img src="/static/qayd-mark-tile.svg" alt="${esc(ar ? 'قيد' : 'Qayd')}"><span class="h2">${esc(ar ? 'قيد' : 'Qayd')}</span></div>
<div class="card">
  <h2>${esc(title)}</h2>
  <p class="muted">${esc(body)}</p>
  <a class="btn" href="${esc(href)}">${esc(cta)}</a>
</div>
</main></body></html>`;
}

// The refusal as a body inside the app shell: a card that says what happened and where to go.
export function refusalBody({ lang, title, body, href, cta }) {
  return `<div class="card" style="max-width:640px">
  <h2>${esc(title)}</h2>
  <p class="muted">${esc(body)}</p>
  <a class="btn" href="${esc(href)}">${esc(cta)}</a>
</div>`;
}

// How many people a company has. The page said "4 مستخدم" for every number: wrong for one,
// wrong for two, and wrong for eleven. A company with nobody in it says so in words.
function peopleCount(n, lang) {
  const k = Number(n) || 0;
  if (k === 0) return lang === 'en' ? 'no users' : 'مفيش مستخدمين';
  // One reads as a word, not a digit: "1 مستخدم" is read wrong at a glance on a card with three
  // companies on it.
  if (k === 1) return lang === 'en' ? 'one user' : 'مستخدم واحد';
  return count(lang, k, COUNT.member);
}

// Where a company stands with its subscription: one sentence and one tone a person reads at a
// glance. "لا سجل اشتراك — مفتوح" said nothing. It did not say whether the company could work,
// and it did not say what the owner was meant to do about it.
function subState(sub, ar) {
  if (!sub || sub.status === 'untracked') {
    return { tone: '', text: esc(ar ? 'بلا اشتراك مسجّل' : 'No subscription record') };
  }
  if (sub.status === 'active') {
    return sub.endsAt
      ? { tone: 'ok', text: `${esc(ar ? 'مدفوع حتى' : 'Paid until')} ${dateOut(sub.endsAt)}` }
      : { tone: 'ok', text: esc(ar ? 'مفعّل بلا تاريخ انتهاء' : 'Active, no end date') };
  }
  if (sub.status === 'trial') {
    // The pill is a state, not a sentence. Both ends of the trial still have to be readable - the
    // end alone cannot answer "when did this company start" - so they moved to their own line in
    // the card: measured on the live console at 1440, the two dates inside a pill that may not wrap
    // ran past the card and "تنتهي 2027" was cut off on all three companies.
    return { tone: 'warn', text: esc(ar ? 'تجربة' : 'Trial') };
  }
  return {
    tone: 'bad',
    text: `${esc(ar ? 'انتهى' : 'Ended')}${sub.endsAt ? ' ' + dateOut(sub.endsAt) : ''}${esc(ar ? ' — قراءة فقط' : ' — read only')}`,
  };
}

// A date written as 2027-01-15 inside an Arabic sentence comes out on screen as 15-01-2027:
// the bidi algorithm reverses the numbers around the hyphens. The owner then reads a different
// date from the one he typed, so every date is isolated and kept left to right.
function dateOut(iso) {
  return `<bdi dir="ltr">${esc(fmtDayFirst(iso))}</bdi>`;
}

// The days left are the number the owner is deciding on, so they get their own line instead of
// being a clause inside the date.
// The two dates a trial is made of, on a line that may wrap: "started 23/12/2026 · ends 2027-01-06".
function trialDates(sub, ar) {
  if (!sub || sub.status !== 'trial' || !sub.endsAt) return '';
  // Two lines, deliberately: left to wrap on its own the line broke after the word "تنتهي" and the
  // date landed alone on the next line, which reads like a typo rather than a date. Each date keeps
  // its own verb and its own line.
  const from = sub.startsAt ? `<span>${esc(ar ? 'بدأت' : 'started')} ${dateOut(sub.startsAt)}</span>` : '';
  return `${from}<span>${esc(ar ? 'تنتهي' : 'ends')} ${dateOut(sub.endsAt)}</span>`;
}

function daysLeft(sub, ar) {
  if (!sub || sub.daysLeft === null || sub.daysLeft === undefined) return '';
  const n = Number(sub.daysLeft);
  if (!Number.isFinite(n) || n < 0) return '';
  if (ar) return n === 0 ? 'آخر يوم' : `باقي ${n} ${n <= 10 ? 'يوم' : 'يومًا'}`;
  return n === 0 ? 'Last day' : `${n} ${n === 1 ? 'day' : 'days'} left`;
}

// The platform console: one screen with three jobs on it, in the order they are done.
//   1. a transfer waiting for a decision, when there is one;
//   2. every company on this installation, and where its subscription stands;
//   3. a way to make a new one, which is a page of its own (/platform/new): a form of eight
//      fields sitting open at the bottom of a list is a form nobody reads.
export function platformBody({ lang, companies, claims = [], ok, err, invite = '', inviteSent = false, deletedId = null, alerts = [], alertRecipient = false }) {
  const ar = lang === 'ar';
  // A company that was just deleted has no row to click any more. Its audit trail still exists and
  // is the only record of what was removed, so the confirmation carries the link.
  const deletedNote = deletedId ? `<div class="card"><p>${esc(ar
    ? 'اتحذفت الشركة. سجلها لسه موجود، وفيه اللي كان جواها وقت الحذف.'
    : 'The company was deleted. Its audit trail is still there, and it records what was inside it at the time.')}</p>
    <p><a href="/audit?company=${esc(String(deletedId))}">${esc(ar ? 'افتح سجل الشركة المحذوفة' : 'Open the deleted company audit trail')}</a></p></div>` : '';
  // The service owes someone a message when the health answer goes red or a backup has a problem.
  // The console is where the owner already looks, so the record of those messages belongs here -
  // and so does the one fact that makes the difference between "sent" and "written down and
  // nobody told": whether a recipient is configured at all.
  const alertRows = alerts.map((a) => `<tr>
    <td data-label="${esc(ar ? 'النوع' : 'Kind')}">${esc(a.kind === 'backup' ? (ar ? 'نسخة احتياطية' : 'Backup') : (ar ? 'صحة الخدمة' : 'Health'))}</td>
    <td data-label="${esc(ar ? 'الوقت' : 'When')}" class="mono" dir="ltr">${esc(String(a.sent_at || '').slice(0, 16).replace('T', ' '))}</td>
    <td data-label="${esc(ar ? 'الرسالة' : 'Message')}">${esc(String(a.reason || '').slice(0, 90))}</td>
    <td data-label="${esc(ar ? 'الوصول' : 'Delivery')}">${a.delivered
      ? `<span class="pill ok">${esc(ar ? 'اتبعتت' : 'Sent')}</span>`
      : `<span class="pill warn">${esc(ar ? 'ماوصلتش' : 'Not sent')}</span> <span class="small muted mono" dir="ltr">${esc(a.code || '')}</span>`}</td>
  </tr>`).join('');
  const alertsCard = `<div class="card"><h2>${esc(ar ? 'تنبيهات الخدمة' : 'Service alerts')}</h2>
    <p class="muted">${esc(ar
      ? 'لما فحص الصحة يبقى أحمر أو النسخة الاحتياطية يبقى فيها مشكلة، الخدمة بتسجّل تنبيه هنا وبتحاول تبعته.'
      : 'When the health check goes red or a backup has a problem, the service records an alert here and tries to send it.')}</p>
    ${alertRecipient ? '' : `<p class="pill warn">${esc(ar
      ? 'مفيش عنوان مستلم متظبط (QAYD_ALERT_EMAIL)، فالتنبيهات بتتسجل ومحدش بيوصله حاجة.'
      : 'No recipient is configured (QAYD_ALERT_EMAIL), so alerts are recorded and nobody is told.')}</p>`}
    ${alerts.length ? `<table class="t"><thead><tr>
      <th>${esc(ar ? 'النوع' : 'Kind')}</th><th>${esc(ar ? 'الوقت' : 'When')}</th>
      <th>${esc(ar ? 'الرسالة' : 'Message')}</th><th>${esc(ar ? 'الوصول' : 'Delivery')}</th>
    </tr></thead><tbody>${alertRows}</tbody></table>`
      : `<p class="muted">${esc(ar ? 'مفيش تنبيهات مسجّلة.' : 'No alerts recorded.')}</p>`}
  </div>`;
  const claimRows = claims.map((c) => `<tr>
    <td class="mono" dir="ltr" data-label="${esc(ar ? 'رقم العملية' : 'Transaction')}">${esc(c.reference)}
      <span class="small muted">${esc(c.method === 'instapay' ? (ar ? 'انستاباي' : 'InstaPay') : (ar ? 'محفظة' : 'Wallet'))}</span></td>
    <td data-label="${esc(ar ? 'الشركة' : 'Company')}">${esc(ar ? (c.name_ar || c.name_en) : (c.name_en || c.name_ar))}</td>
    <td class="num mono" data-label="${esc(ar ? 'المبلغ' : 'Amount')}">${c.amount_cents ? money(c.amount_cents) : '—'}</td>
    <td class="small muted mono" dir="ltr" data-label="${esc(ar ? 'التاريخ' : 'Date')}">${esc(fmtDayFirst(String(c.submitted_at || '').slice(0, 10)))}</td>
    <td class="pf-decide-cell" data-label="${esc(ar ? 'قرار' : 'Decision')}">
      <form method="post" action="/platform/claim" class="pf-decide">
        <input type="hidden" name="claim_id" value="${esc(String(c.id))}">
        <input name="paid_until" type="text" inputmode="numeric" dir="ltr" autocomplete="off" placeholder="${esc(dateHint(lang))}" value="${esc(fmtDayFirst(c.suggested || ''))}" required aria-label="${esc(ar ? 'مدفوع حتى' : 'Paid until')}">
        <button class="btn" name="decision" value="approve" type="submit">${esc(ar ? 'موافقة' : 'Approve')}</button>
        <button class="btn ghost" name="decision" value="reject" type="submit">${esc(ar ? 'رفض' : 'Reject')}</button>
      </form>
    </td>
  </tr>`).join('');
  // Waiting transfers are the only thing on this screen with a clock on it. With nothing
  // waiting, the card that used to sit here empty becomes one line: the owner still gets the
  // answer, and the company list starts on the first screen of a phone.
  const claimsBlock = claims.length
    ? `<section class="card" style="margin-bottom:var(--s2)">
    <h2 class="q-h3" style="margin:0 0 var(--s2)">${esc(ar ? `تحويلات بانتظار المراجعة (${claims.length})` : `Transfers waiting for review (${claims.length})`)}</h2>
    <div style="overflow-x:auto"><table class="q-table">
      <thead><tr>
        <th>${esc(ar ? 'رقم العملية' : 'Transaction')}</th>
        <th>${esc(ar ? 'الشركة' : 'Company')}</th>
        <th>${esc(ar ? 'المبلغ' : 'Amount')}</th>
        <th>${esc(ar ? 'التاريخ' : 'Date')}</th>
        <th>${esc(ar ? 'قرار' : 'Decision')}</th>
      </tr></thead><tbody>${claimRows}</tbody></table></div>
  </section>`
    : `<p class="small muted" style="margin:0 0 var(--s2)">${esc(ar ? 'مفيش تحويلات بانتظار المراجعة.' : 'No transfers are waiting for review.')}</p>`;
  const rows = companies.map((c) => {
    const st = subState(c.sub, ar);
    const left = daysLeft(c.sub, ar);
    const meta = [
      c.rin ? `<span class="mono" dir="ltr">RIN ${esc(c.rin)}</span>` : '',
      `<span>${esc(peopleCount(c.members, lang))}</span>`,
      c.planName ? `<span>${esc(ar ? `باقة ${c.planName}` : `${c.planName} plan`)}</span>` : '',
    ].filter(Boolean).join('<span aria-hidden="true">·</span>');
    return `<article class="card co-card">
      <div class="co-top">
        <b class="co-nm">${esc(ar ? (c.name_ar || c.name_en) : (c.name_en || c.name_ar))}</b>
        <span class="pill${st.tone ? ' ' + st.tone : ''}" data-sub-state="${esc(c.sub ? c.sub.status : '')}">${st.text}</span>
      </div>
      <div class="co-meta small muted">${meta}</div>
      ${trialDates(c.sub, ar) ? `<div class="small muted co-trial">${trialDates(c.sub, ar)}</div>` : ''}
      ${left ? `<div class="small muted">${esc(left)}</div>` : ''}
      <div class="co-actions">
        <form method="post" action="/platform/enter"><input type="hidden" name="company_id" value="${esc(c.id)}">
          <button class="btn">${esc(ar ? 'افتح الشركة' : 'Open the company')}</button></form>
        <details class="co-act">
          <summary class="btn ghost">${esc(ar ? 'حذف الشركة' : 'Delete the company')}</summary>
          <form method="post" action="/platform/company/delete" class="co-act-form">
            <input type="hidden" name="company_id" value="${esc(c.id)}">
            <label class="small muted" for="del-${esc(c.id)}">${esc(ar
              ? `اكتب اسم الشركة زي ما هو: ${ar ? (c.name_ar || c.name_en) : (c.name_en || c.name_ar)}`
              : `Type the company's name as it is: ${ar ? (c.name_ar || c.name_en) : (c.name_en || c.name_ar)}`)}</label>
            <input id="del-${esc(c.id)}" name="confirm_name" type="text" autocomplete="off" required>
            <label class="small muted" style="display:flex;gap:var(--s1);align-items:center">
              <input type="checkbox" name="force" value="1"> ${esc(ar
                ? 'امسحها حتى لو فيها مسودات مستندات'
                : 'Delete it even if it holds draft documents')}
            </label>
            <button class="btn ghost" type="submit">${esc(ar ? 'احذف نهائيًا' : 'Delete for good')}</button>
          </form>
        </details>
        <details class="co-act">
          <summary class="btn ghost">${esc(ar ? 'تفعيل الاشتراك' : 'Activate the subscription')}</summary>
          <form method="post" action="/platform/subscribe" class="co-act-form">
            <input type="hidden" name="company_id" value="${esc(c.id)}">
            <label class="small muted" for="pu-${esc(c.id)}">${esc(ar ? 'مدفوع حتى' : 'Paid until')}</label>
            <input id="pu-${esc(c.id)}" name="paid_until" type="text" inputmode="numeric" dir="ltr" autocomplete="off" placeholder="${esc(dateHint(lang))}" required>
            <button class="btn ghost" type="submit">${esc(ar ? 'تفعيل' : 'Activate')}</button>
          </form>
        </details>
      </div>
    </article>`;
  }).join('');
  const inviteCard = invite ? `<div class="card" style="margin-bottom:var(--s2)">
    <h2 class="q-h3" style="margin:0 0 var(--s1)">${esc(ar ? 'رابط دعوة المالك' : "The owner's invitation link")}</h2>
    <p class="small muted" style="margin:0 0 var(--s1)">${esc(ar
      ? (inviteSent
        ? 'اتبعتت بالبريد. لو ماوصلتش، انسخ الرابط وابعته لصاحب الشركة بنفسك.'
        : 'مفيش مُرسل بريد متظبط على السيرفر، فالرابط مش بيتبعت لوحده. انسخه وابعته لصاحب الشركة.')
      : (inviteSent
        ? 'It was sent by email. If it does not arrive, copy the link and send it yourself.'
        : 'No mail sender is configured on the server, so it is not sent on its own. Copy it and send it to the owner.'))}</p>
    <input class="mono" dir="ltr" readonly value="${esc(invite)}" aria-label="${esc(ar ? 'رابط الدعوة' : 'Invitation link')}">
  </div>` : '';
  return `${ok ? `<div class="msg ok">${esc(ok)}</div>` : ''}
${err ? `<div class="msg err">${esc(err)}</div>` : ''}
${deletedNote}
${inviteCard}
${claimsBlock}
${alertsCard}
<div class="pf-head">
  <h2>${esc(ar ? `الشركات (${companies.length})` : `Companies (${companies.length})`)}</h2>
  <a class="btn ghost" href="/platform/new">${esc(ar ? 'شركة جديدة' : 'New company')}</a>
</div>
${companies.length ? `<div class="pf-grid">${rows}</div>`
    : `<p class="small muted">${esc(ar ? 'مفيش شركات على هذه النسخة بعد.' : 'No companies on this installation yet.')}</p>`}`;
}

// Making a company is a page of its own: eight fields, a person's first password, and a
// decision about who owns the books. It is not a footnote under a list of other companies.
// A signed-in owner adding another set of books. The limit is the person's own plan - an accountant
// running three companies is what the Growth card sells - so the form is here and the refusal is
// here too, in the same words the other locked features use: what the plan covers, what you have,
// and the way to ask for more.
export function companyNewBody({ lang, room, denied = '', askHref = '' }) {
  const ar = lang === 'ar';
  if (denied) {
    return `<div class="card">
      <h2 style="margin:0 0 var(--s1)">${esc(ar ? 'مش مسموح' : 'Not allowed')}</h2>
      <p style="margin:0 0 var(--s2)">${esc(denied)}</p>
      <a class="btn ghost" href="/">${esc(ar ? 'رجوع' : 'Back')}</a>
    </div>`;
  }
  if (!room || !room.ok) {
    const planName = room && room.plan ? (ar ? room.plan.nameAr : room.plan.nameEn) : '';
    const limit = room ? room.limit : 0;
    const count = room ? room.count : 0;
    return `<div class="card">
      <h2 style="margin:0 0 var(--s1)">${esc(ar ? 'الباقة الحالية مابتغطيش شركة تانية' : 'Your plan does not cover another company')}</h2>
      <p style="margin:0 0 var(--s1)">${esc(room && room.unset
        ? (ar ? 'الباقة مش محددة على شركتك، فمفيش إضافة شركة جديدة. كلّمنا لتحديد الباقة.' : 'No plan is set on your company, so another company cannot be added. Talk to us to set the plan.')
        : (ar
          ? `باقة ${planName} بتغطي ${limit} ${limit === 1 ? 'شركة' : 'شركات'}، وعندك ${count} بالفعل. الشركة الجديدة محتاجة باقة أعلى.`
          : `The ${planName} plan covers ${limit} compan${limit === 1 ? 'y' : 'ies'} and you already have ${count}. Another company needs a higher plan.`))}</p>
      <p class="small muted" style="margin:0 0 var(--s2)">${esc(ar
        ? 'الترقية بتتم بالتواصل معنا — مفيش دفع من الشاشة.'
        : 'Upgrades go through us — there is no payment from this screen.')}</p>
      <div class="row2">
        <a class="btn ghost" href="/billing">${esc(ar ? 'الاشتراك والدفع' : 'Subscription and payment')}</a>
        <a class="btn" href="${esc(askHref || '/billing')}">${esc(ar ? 'اطلب ترقية' : 'Ask for an upgrade')}</a>
      </div>
    </div>`;
  }
  const room_ = room.limit === null || room.limit === undefined
    ? (ar ? 'باقتك مالهاش حد لعدد الشركات.' : 'Your plan sets no limit on companies.')
    : (ar ? `باقتك بتغطي ${room.limit} شركات، وعندك ${room.count}.` : `Your plan covers ${room.limit} compan${room.limit === 1 ? 'y' : 'ies'}, and you have ${room.count}.`);
  return `<div class="card">
  <h2 style="margin:0 0 var(--s1)">${esc(ar ? 'بيانات الشركة الجديدة' : 'The new company')}</h2>
  <p class="small muted" style="margin:0 0 var(--s2)">${esc(room_)} ${esc(ar
    ? 'الشركة الجديدة تبدأ بدليل حسابات جاهز، وتفضل على نفس باقتك، وبياناتها لوحدها — التبديل بينها من اسم الشركة فوق.'
    : 'The new company starts with its chart of accounts ready, sits on the same plan, and keeps its own data — switch between them from the company name above.')}</p>
  <form method="post" action="/companies/new" data-full-nav>
    <div class="row2">
      <div class="field"><label for="c-ar">${esc(ar ? 'الاسم بالعربية' : 'Name (Arabic)')}</label><input id="c-ar" name="name_ar" required placeholder="${esc(ar ? 'اكتب اسم الشركة بالعربية' : 'Company name in Arabic')}"></div>
      <div class="field"><label for="c-en">${esc(ar ? 'الاسم بالإنجليزية' : 'Name (English)')}</label><input id="c-en" name="name_en" placeholder="${esc(ar ? 'اكتب اسم الشركة بالإنجليزية' : 'Company name in English')}"></div>
    </div>
    <div class="row2">
      <div class="field"><label for="c-rin">${esc(ar ? 'رقم التسجيل الضريبي' : 'Tax registration (RIN)')}</label><input id="c-rin" name="rin" maxlength="9" required inputmode="numeric" dir="ltr" placeholder="${esc(ar ? 'تسعة أرقام' : 'Nine digits')}"></div>
      <div class="field"><label for="c-act">${esc(ar ? 'كود النشاط' : 'Activity code')}</label><input id="c-act" name="activity_code" inputmode="numeric" dir="ltr" placeholder="6201"></div>
    </div>
    <div class="row2" style="margin-top:var(--s2)">
      <a class="btn ghost" href="/">${esc(ar ? 'رجوع' : 'Back')}</a>
      <button class="btn">${esc(ar ? 'أنشئ الشركة' : 'Create the company')}</button>
    </div>
  </form>
</div>`;
}

export function platformNewBody({ lang }) {
  const ar = lang === 'ar';
  return `<div class="card">
  <h2 style="margin:0 0 var(--s1)">${esc(ar ? 'بيانات الشركة' : 'The company')}</h2>
  <form method="post" action="/platform/new">
    <div class="row2">
      <div class="field"><label for="n-ar">${esc(ar ? 'الاسم بالعربية' : 'Name (Arabic)')}</label><input id="n-ar" name="name_ar" required placeholder="${esc(ar ? 'اكتب اسم الشركة بالعربية' : 'Company name in Arabic')}"></div>
      <div class="field"><label for="n-en">${esc(ar ? 'الاسم بالإنجليزية' : 'Name (English)')}</label><input id="n-en" name="name_en" placeholder="${esc(ar ? 'اكتب اسم الشركة بالإنجليزية' : 'Company name in English')}"></div>
    </div>
    <div class="row2">
      <div class="field"><label for="n-rin">${esc(ar ? 'رقم التسجيل الضريبي' : 'Tax registration (RIN)')}</label><input id="n-rin" name="rin" maxlength="9" required inputmode="numeric" dir="ltr" placeholder="${esc(ar ? 'تسعة أرقام' : 'Nine digits')}"></div>
      <div class="field"><label for="n-act">${esc(ar ? 'كود النشاط' : 'Activity code')}</label><input id="n-act" name="activity_code" inputmode="numeric" dir="ltr" placeholder="6201"></div>
    </div>
    <div class="field"><label for="n-plan">${esc(ar ? 'الباقة' : 'Plan')}</label>
      <select id="n-plan" name="plan">${PLANS.map((p) => `<option value="${esc(p.code)}">${esc(`${ar ? p.nameAr : p.nameEn} · ${priceLabel(p, ar ? 'ar' : 'en')}`)}</option>`).join('')}</select>
      <span class="small muted">${esc(ar
        ? `الشركة تبدأ بتجربة ${TRIAL_DAYS} يوم، وتاريخ انتهائها يظهر على كارت الشركة، وبعدها تختار الباقة. التفعيل المدفوع إجراء منفصل.`
        : `A new company starts with a ${TRIAL_DAYS}-day trial; its end date shows on the company card, and the plan follows. Paid activation is a separate step.`)}</span></div>
    <h2 style="margin:var(--s2) 0 var(--s1)">${esc(ar ? 'مالكها' : 'Its owner')}</h2>
    <p class="small muted" style="margin:0 0 var(--s1)">${esc(ar
      ? 'لو البريد له حساب على قيد، الشركة تتسجّل باسمه ويدخل بكلمة مروره. لو مفيش حساب، بيوصله رابط دعوة يعمل بيه كلمة مروره بنفسه — مفيش كلمة مرور بتتكتب هنا ولا بتتسلّم بإيد.'
      : 'If that email already has a Qayd account, the company is added to it and they keep their password. If not, they get an invitation link and set their own password: no password is typed here or handed over.')}</p>
    <div class="row2">
      <div class="field"><label for="n-em">${esc(ar ? 'بريد المالك' : "The owner's email")}</label><input id="n-em" name="owner_email" type="email" dir="ltr" placeholder="example@company.com"></div>
      <div class="field"><label for="n-nm">${esc(ar ? 'اسمه' : 'Their name')}</label><input id="n-nm" name="owner_name" placeholder="${esc(ar ? 'اسم المالك' : 'The owner name')}"></div>
    </div>
    <div class="row2" style="margin-top:var(--s2)">
      <a class="btn ghost" href="/platform">${esc(ar ? 'رجوع للشركات' : 'Back to the companies')}</a>
      <button class="btn">${esc(ar ? 'أنشئ الشركة وسلّمها له' : 'Create it and hand it over')}</button>
    </div>
  </form>
</div>`;
}

// A GET to /signout ends nothing. It shows the button, so an old link, a bookmark or a
// prefetch lands on a page a person can use rather than on a bare 405.
// The sign-out page, and the page a person sees when their company is no longer there: same shell,
// same single card, different sentence. `notice` is that second use - a title and a body with no
// button, because there is nothing left to sign out of.
export function signOutPage({ lang, theme, notice = null }) {
  const ar = lang === 'ar';
  const d = dir(lang);
  const th = THEMES.includes(theme) ? theme : 'console';
  return `<!doctype html>
<html lang="${lang}" dir="${d}" data-theme="${th}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
${HEAD_ICONS}
<title>${esc(ar ? 'تسجيل الخروج' : 'Sign out')} · ${esc(ar ? 'قيد' : 'Qayd')}</title>
<style>${CSS}${THEME_CSS}
.so{max-width:440px;margin:0 auto;padding:var(--s3) var(--s3)}
.so-brand{display:flex;align-items:center;gap:var(--s1);margin-bottom:var(--s3)}
.so-brand img{display:block;width:32px;height:32px}
.so .btn{width:100%;margin-top:var(--s2)}
.so-back{display:flex;align-items:center;justify-content:center;min-height:44px;text-align:center;margin-top:var(--s2);font-size:var(--fs-sm)}
</style>
</head>
<body class="${th}"><main class="so">
<div class="so-brand"><img src="/static/qayd-mark-tile.svg" alt="${esc(ar ? 'قيد' : 'Qayd')}"><span class="h2">${esc(ar ? 'قيد' : 'Qayd')}</span></div>
${notice ? `<div class="card">
  <h2>${esc(notice.title)}</h2>
  <p class="muted">${esc(notice.body)}</p>
  <a class="so-back" href="/landing">${esc(ar ? 'العودة إلى الموقع' : 'Back to the site')}</a>
</div>` : `<div class="card">
  <h2>${esc(ar ? 'تسجيل الخروج؟' : 'Sign out?')}</h2>
  <p class="muted">${esc(ar ? 'الجلسة تنتهي هنا. لا بد من كلمة المرور للدخول من جديد.' : 'This ends the session. Signing back in needs your password.')}</p>
  <form method="post" action="/signout" data-full-nav><button class="btn" type="submit">${esc(ar ? 'تسجيل الخروج' : 'Sign out')}</button></form>
  <a class="so-back" href="/landing">${esc(ar ? 'العودة إلى الموقع' : 'Back to the site')}</a>
</div>`}
</main></body></html>`;
}

// The public pricing page: no session, no sidebar, the three plans and one way in.
export function pricingPage({ lang, theme }) {
  const ar = lang === 'ar';
  const d = dir(lang);
  const th = THEMES.includes(theme) ? theme : 'console';
  // A card sells only what works on the site today. The not-yet-built list is printed once,
  // under the grid, under its own label, with the plan each item will land in: nothing on
  // this page reads as part of what a plan buys, and every card ends at the same place.
  const comingAll = PLANS.flatMap((plan) => (ar ? plan.comingAr : plan.comingEn)
    .map((f) => `${f} — ${ar ? 'خطة' : 'plan'} ${ar ? plan.nameAr : plan.nameEn}`));
  const cards = PLANS.map((plan) => `<div class="card price-card">
      <div class="pc-name">${esc(ar ? plan.nameAr : plan.nameEn)}</div>
      <div class="pc-blurb">${esc(ar ? plan.blurbAr : plan.blurbEn)}</div>
      <div class="pc-price"><b class="mono">${esc(priceLabel(plan, ar ? 'ar' : 'en'))}</b></div>
      <ul class="pc-list">${(ar ? plan.featuresAr : plan.featuresEn).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <a class="btn" href="/signup?plan=${esc(plan.code)}">${esc(ar ? 'ابدأ الآن' : 'Start now')}</a>
    </div>`).join('');
  return `<!doctype html>
<html lang="${lang}" dir="${d}" data-theme="${th}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${HEAD_ICONS}
<title>${esc(ar ? 'الأسعار' : 'Pricing')} · ${esc(ar ? 'قيد' : 'Qayd')}</title>
<style>${CSS}${THEME_CSS}
.pub{max-width:1040px;margin:0 auto;padding:var(--s3) var(--s3)}
.pub-brand{display:flex;align-items:center;gap:var(--s1);margin-bottom:var(--s3)}
.pub-brand .mark{width:34px;height:34px;background:currentColor;color:var(--brand);display:block;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;mask:url('/static/qayd-mark.svg') center/contain no-repeat}
.pub-brand b{font-size:var(--fs-2xl);font-weight:var(--w-display);color:var(--ink)}
.pub h1{margin:0 0 var(--s1);font-size:var(--fs-2xl);font-weight:var(--w-display);letter-spacing:var(--ls-title)}
.pub .lead{margin:0 0 var(--s3);color:var(--muted);font-size:var(--fs-md)}
.plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:var(--gap);align-items:stretch}
.price-card{display:flex;flex-direction:column;gap:var(--s1)}
.pc-name{font-size:var(--fs-md);font-weight:var(--w-bold);color:var(--ink)}
.pc-blurb{color:var(--muted);font-size:var(--fs-sm)}
.pc-price{display:flex;align-items:baseline;gap:var(--s1);margin:var(--s1) 0}
.pc-price b{font-size:var(--fs-2xl);font-weight:var(--w-display);color:var(--ink)}
.pc-price span{color:var(--muted);font-size:var(--fs-sm)}
.pc-list{flex:1;margin:0 0 var(--s2);padding-inline-start:var(--s3);color:var(--ink);font-size:var(--fs-sm)}
.pc-list li{margin-bottom:var(--s1)}
/* Not yet built: its own labelled box under the button, dashed and muted, never inside the
   list of what the plan buys. */
/* Point of sale: an item grid beside a cart, and a receipt that prints narrow. */

.pub-coming{margin-top:var(--s2);padding:var(--s2);border:1px dashed var(--line);border-radius:var(--s1);color:var(--muted);font-size:var(--fs-sm)}
.pc-coming-tag{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:0 var(--s1);margin-bottom:var(--s1);font-weight:var(--w-bold);color:var(--ink)}
.pc-coming-list{margin:0;padding-inline-start:var(--s3)}
.pub-note{margin:var(--s3) 0 0;color:var(--muted);font-size:var(--fs-sm);max-width:60ch}
.price-card .btn{width:100%}
.pub-foot{margin-top:var(--s3);color:var(--muted);font-size:var(--fs-sm);display:flex;gap:var(--s2);flex-wrap:wrap;justify-content:space-between}
</style>
</head>
<body class="${th}"><main class="pub">
  <div class="pub-brand"><span class="mark" aria-hidden="true"></span><b>${esc(ar ? 'قيد' : 'QAYD')}</b></div>
  <h1>${esc(ar ? 'دفاتر شركتك، والفاتورة الضريبية، في مكان واحد' : 'Your books and your tax invoice, in one place')}</h1>
  <p class="lead">${esc(ar ? 'ثلاث خطط شهرية بالجنيه المصري، من غير بطاقة بنكية.' : 'Three monthly plans in Egyptian pounds, with no card.')}</p>
  <div class="plans">${cards}</div>
  <p class="pub-note">${esc(ar
    ? 'ما يظهر داخل كل خطة هو ما يعمل على الموقع اليوم.'
    : 'What each plan lists is what works on the site today.')}</p>
  <div class="pub-coming"><span class="pc-coming-tag">${esc(ar ? 'قادم' : 'Coming')}</span><ul class="pc-coming-list">${comingAll.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>
  <div class="pub-foot">
    <span>${esc(ar ? 'الأسعار بالجنيه المصري، تُدفع شهريًا.' : 'Prices in Egyptian pounds, billed monthly.')}</span>
    <span><a href="/signin">${esc(ar ? 'لديك حساب؟ الدخول' : 'Already have an account? Sign in')}</a></span>
  </div>
</main></body></html>`;
}

// The icon set, in the order the integration sheet lists it. One constant so the app shell,
// the app shell and the sign-in page cannot drift apart.
export const ICON_TILE = (CSS.match(/--icon-tile:(#[0-9a-f]{6})/i) || [])[1] || '#19634d';

// One mark, on the brand green: the SVG for browsers that take it, the .ico for the ones that ask by
// themselves, and a png per size so no browser has to scale a 1024 down to 16 and blur it.
export const HEAD_ICONS = `<link rel="icon" type="image/svg+xml" href="/static/favicon.svg">
<link rel="icon" href="/static/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="16x16" href="/static/favicon-16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/static/favicon-32.png">
<link rel="icon" type="image/png" sizes="48x48" href="/static/favicon-48.png">
<link rel="icon" type="image/png" sizes="96x96" href="/static/icon-96.png">
<link rel="icon" type="image/png" sizes="128x128" href="/static/icon-128.png">
<link rel="icon" type="image/png" sizes="384x384" href="/static/icon-384.png">
<link rel="apple-touch-icon" sizes="180x180" href="/static/apple-touch-icon-180.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="${ICON_TILE}">
<link rel="apple-touch-startup-image" href="/static/qayd-app-icon-1024.png">`;

// A label that sits beside its control instead of wrapping it names nothing: the browser
// cannot tell which field it belongs to, and a screen reader announces an unnamed input. The
// field markup is ours and always the same shape, so the pairing is made once, on the server,
// for every screen, and it holds with scripting off.
export function linkFieldLabels(html) {
  let n = 0;
  return String(html).replace(
    /<label>([\s\S]*?)<\/label>(\s*)(<(input|select|textarea)\b)(?![^>]*\bid=)/g,
    (m, text, space, control, tag) => {
      const id = `qayd-f${++n}`;
      return `<label for="${id}">${text}</label>${space}<${tag} id="${id}"`;
    });
}

// Which field owns an error, so the message can sit under it as well as at the top of the form.
// One table, extended as errors appear, instead of a field name threaded through every throw.
// A code can belong to more than one form - a bad date is issue_date on an invoice, date on a
// journal entry, moved_on on a stock movement - so the value is a list of candidates and the
// first one the page actually has is the field that gets the message.
export const ERROR_FIELD = {
  bad_date: ['issue_date', 'date', 'moved_on', 'hired_on', 'period'],
  bad_issue_date: ['issue_date', 'date'],
  period_closed: ['issue_date', 'date', 'period', 'moved_on'],
  already_closed: ['period'],
  already_reopened: ['period'],
  drafts_open: ['period'],
  unbalanced: ['lines'],
  empty_entry: ['lines'],
  no_lines: ['lines'],
  too_few_lines: ['lines'],
  one_side: ['lines'],
  zero: ['lines'],
  negative: ['lines'],
  bad_line: ['lines'],
  bad_qty: ['quantity', 'lines'],
  bad_price: ['price', 'unit_cost', 'lines'],
  bad_discount: ['discount', 'lines'],
  bad_amount: ['gross', 'unit_cost', 'amount'],
  bad_rin: ['rin', 'partner_id'],
  partner_missing: ['partner_id'],
  no_partner: ['partner_id'],
  wrong_partner: ['partner_id'],
  ref_partner: ['partner_id'],
  credit_exceeds: ['amount', 'lines'],
  overpaid: ['amount'],
  bad_code: ['code'],
  dup_code: ['code'],
  duplicate_code: ['code'],
  bad_name: ['name_ar'],
  no_name: ['name_ar'],
  bad_type: ['type', 'kind'],
  bad_tax: ['tax_code', 'tax_code_id', 'lines'],
  activity_code_missing: ['activity_code'],
  bad_activity_code: ['activity_code'],
  branch_missing: ['branch_id'],
  bad_branch_id: ['branch_id'],
  address_governate: ['governate'],
  address_city: ['region_city'],
  address_street: ['street'],
  address_building: ['building_number'],
  bad_postal: ['postal_code'],
  bad_phone: ['phone'],
  no_account: ['account_code', 'lines'],
  not_postable: ['account_code', 'lines'],
  no_center: ['cost_center', 'lines'],
  no_stock: ['quantity', 'item_id'],
  not_draft: ['lines'],
  not_issued: ['lines'],
  not_invoice: ['lines'],
  missing: ['code', 'name_ar', 'email', 'item_id'],
};

export function fieldForError(code) {
  const f = ERROR_FIELD[code];
  if (!f) return null;
  return Array.isArray(f) ? f.join(',') : f;
}

// The message under the field it belongs to. A banner at the top of a long form tells the user
// that something is wrong and then makes them hunt for where; this puts the sentence against the
// control, marks the control invalid and points it at the message for a screen reader.
export function attachFieldError(html, errField, err) {
  if (!html || !err || !errField) return html;
  const names = String(errField).split(',').map((x) => x.trim()).filter(Boolean);
  for (const name of names) {
    if (name === 'lines') {
      const at = html.indexOf('data-field="lines"');
      if (at < 0) continue;
      const close = html.indexOf('>', at);
      if (close < 0) continue;
      return `${html.slice(0, close + 1)}<div class="field-err" role="alert">${esc(err)}</div>${html.slice(close + 1)}`;
    }
    const span = fieldControl(html, name);
    if (!span) continue;
    let tag = span.tag;
    if (!/aria-invalid=/.test(tag)) tag = tag.replace(/>$/, ' aria-invalid="true">');
    if (!/aria-describedby=/.test(tag)) tag = tag.replace(/>$/, ` aria-describedby="ferr-${name}">`);
    const shifted = html.slice(0, span.start) + tag + html.slice(span.tagEnd);
    const insertAt = span.start + tag.length + (span.end - span.tagEnd);
    const message = `<div class="field-err" id="ferr-${name}" role="alert">${esc(err)}</div>`;
    return shifted.slice(0, insertAt) + message + shifted.slice(insertAt);
  }
  return html;
}

// The control with this name, and where its element ends: an input ends at its own ">", a select
// or a textarea ends at its closing tag.
function fieldControl(html, name) {
  const wanted = new RegExp(`name="${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`);
  const re = /<(input|select|textarea)\b[^>]*>/gi;
  let m = re.exec(html);
  while (m) {
    if (wanted.test(m[0])) {
      const tagName = m[1].toLowerCase();
      const tagEnd = m.index + m[0].length;
      if (tagName === 'input') return { start: m.index, tagEnd, end: tagEnd, tag: m[0] };
      const close = html.toLowerCase().indexOf(`</${tagName}>`, tagEnd);
      if (close >= 0) return { start: m.index, tagEnd, end: close + tagName.length + 3, tag: m[0] };
    }
    m = re.exec(html);
  }
  return null;
}

// Kept for the two forms that place the message themselves in a table cell.
export function fieldError(err, errField, name, lang) {
  if (!err || !errField || errField !== name) return '';
  return `<div class="field-err">${esc(err)}</div>`;
}

// The application's navigation, in one place. There used to be a second copy of this list in
// shell.js, and five built screens were added to that one and not this one, so they answered on
// their own address and appeared nowhere in the product.
export function navGroups(lang, { people = false, platform = false } = {}) {
  return [
    { label: null, items: [
      ['/', L(lang, 'لوحة التحكم', 'Dashboard')],
      ['/accounts', L(lang, 'دليل الحسابات', 'Chart of accounts')],
      ['/inventory', L(lang, 'المخزون', 'Stock')],
      ['/cost-centers', L(lang, 'مراكز التكلفة', 'Cost centres')],
      // Five screens were built and reachable only by typing their address: banks, currencies,
      // stock counts, recurring entries and stock costing were in the other navigation list, the
      // one the public shell uses, and this is the one the application draws.
      ['/banks', L(lang, 'البنوك والتسويات', 'Banks')],
      ['/currencies', L(lang, 'العملات', 'Currencies')],
      ['/stocktake', L(lang, 'الجرد', 'Stock counts')],
      ['/recurring', L(lang, 'القيود المتكررة', 'Recurring entries')],
      ['/fifo', L(lang, 'تكلفة المخزون', 'Stock costing')],
      ['/manufacturing', L(lang, 'التصنيع', 'Manufacturing')],
      ['/projects', L(lang, 'المشاريع', 'Projects')],
      ['/assets', L(lang, 'الأصول الثابتة', 'Fixed assets')],
      ['/approvals', L(lang, 'الموافقات', 'Approvals')],
      ['/payroll', L(lang, 'المرتبات', 'Payroll')],
      ['/entries', L(lang, 'القيود اليومية', 'Journal entries')],
    ] },
    { label: L(lang, 'الفواتير والضريبة', 'Invoices and VAT'), items: [
      ['/pos', L(lang, 'نقطة البيع', 'Point of sale')],
      ['/invoices', L(lang, 'فواتير البيع', 'Sales invoices')],
      ['/purchases', L(lang, 'فواتير الشراء', 'Purchase invoices')],
      ['/purchase-orders', L(lang, 'أوامر الشراء', 'Purchase orders')],
      ['/partners', L(lang, 'العملاء والموردون', 'Customers and suppliers')],
      ['/reports/vat', L(lang, 'الإقرار الضريبي', 'VAT summary')],
    ] },
    { label: L(lang, 'التقارير', 'Reports'), items: [
      ['/reports/trial-balance', L(lang, 'ميزان المراجعة', 'Trial balance')],
      ['/reports/income', L(lang, 'قائمة الدخل', 'Income statement')],
      ['/reports/balance-sheet', L(lang, 'الميزانية العمومية', 'Balance sheet')],
      ['/reports/aging', L(lang, 'أعمار الديون', 'Aging')],
      ['/reports/cash-flow', L(lang, 'التدفقات النقدية', 'Cash flow')],
      ['/reports/ledger', L(lang, 'دفتر الأستاذ', 'General ledger')],
      ['/reports/eta', L(lang, 'حالة الإرسال للمصلحة', 'Submission to ETA')],
      ['/reports/vat-year', L(lang, 'الضريبة للسنة', 'VAT for the year')],
    ] },
    { label: L(lang, 'الإعدادات', 'Settings'), items: [
      ['/settings', L(lang, 'الإعدادات والتكامل', 'Settings and integration')],
      ['/settings/memory', L(lang, 'ملف ذاكرة الشركة', 'Company memory file')],
      ['/settings/api-keys', L(lang, 'مفاتيح الأنظمة', 'API keys')],
      ...(people ? [['/people', L(lang, 'الأشخاص', 'People')]] : []),
      ...(platform ? [['/platform', L(lang, 'المنصّة', 'Platform')]] : []),
    ] },
  ];
}

export function layout({ lang, company, headerCompany, companies, active, title, subtitle, body, ok, err, info, theme, people, platform, me, notif, hideTop, sub = null, demo = false }) {
  const d = dir(lang);
  const th = THEMES.includes(theme) ? theme : 'console';
  // One navigation, grouped: a label above each set, an icon on every item. The groups
  // hold the routes that exist; nothing here promises a screen that is not built.
  const groups = navGroups(lang, { people, platform });
  const on = (href) => (href === '/' ? active === '/' : active === href || active.startsWith(href + '/'));
  const navHtml = groups.map((g) => `<div class="nav-grp">${g.label ? `<div class="gl">${esc(g.label)}</div>` : ''}${g.items.map(([href, label]) =>
    `<a href="${href}" class="${on(href) ? 'on' : ''}"${on(href) ? ' aria-current="page"' : ''} title="${esc(label)}">${icon(href)}<span class="nl">${esc(label)}</span></a>`).join('')}</div>`).join('');
  const others = (companies || []).filter((c) => !company || c.id !== company.id);
  const nameOf = (c) => esc(lang === 'en' ? c.name_en : c.name_ar);
  const curName = company ? (lang === 'en' ? company.name_en : company.name_ar) : '';
  // The company is the most expensive thing to get wrong, so it is named in the bar with
  // its registration number beside it, and the others are one click away in the same control.
  const coSwitcher = `
    <details class="co-sw">
      <summary>
        <span class="dot" aria-hidden="true"></span>
        <span class="co-txt"><b class="co-nm">${esc(curName)}</b><span class="rin">RIN ${esc(company ? company.rin : '')}</span></span>
        <span class="co-chev" aria-hidden="true">▾</span>
      </summary>
      <div class="co-menu">
        <div class="cm-lbl">${esc(L(lang, 'أنت داخل', 'You are in'))}</div>
        <div class="cm-cur"><b>${esc(curName)}</b><span class="rin">RIN ${esc(company ? company.rin : '')}</span></div>
        ${others.length ? `<div class="cm-lbl">${esc(L(lang, 'تبديل الشركة', 'Switch company'))}</div>${others.map((c) =>
          `<a href="/switch?company=${c.id}">${nameOf(c)}<span class="rin">RIN ${esc(c.rin)}</span></a>`).join('')}` : ''}
        ${people ? `<a class="cm-new" href="/companies/new" data-full-nav>${esc(L(lang, 'شركة جديدة', 'New company'))}</a>` : ''}
      </div>
    </details>`;
  const otherLang = lang === 'en' ? 'ar' : 'en';
  const menuButton = `<button class="menu-btn" type="button" aria-controls="menu" aria-expanded="false"
      aria-label="${esc(L(lang, 'القائمة', 'Menu'))}"><span></span><span></span><span></span></button>`;
  // On a phone the navigation lives at the bottom, within a thumb's reach: the four places a
  // person goes all day, and the menu for everything else. It is the same destinations as the
  // side rail, not a second set.
  const bottomNav = `<nav class="bottomnav" aria-label="${esc(L(lang, 'التنقل', 'Navigation'))}">
    ${[['/', L(lang, 'الرئيسية', 'Home'), 'dashboard'],
       ['/invoices', L(lang, 'الفواتير', 'Invoices'), 'invoices'],
       ['/pos', L(lang, 'البيع', 'Sell'), 'pos'],
       ['/inventory', L(lang, 'المخزون', 'Stock'), 'inventory']].map(([href, label, key]) =>
      `<a href="${href}" class="${on(href) ? 'on' : ''}"${on(href) ? ' aria-current="page"' : ''}>${icon(href)}<span>${esc(label)}</span></a>`).join('')}
    <button class="bn-menu" type="button" aria-controls="menu" aria-expanded="false">${icon('/settings')}<span>${esc(L(lang, 'المزيد', 'More'))}</span></button>
  </nav>`;
  const menuSheet = `<div class="menu-sheet" id="menu" role="dialog" aria-modal="true" aria-label="${esc(L(lang, 'القائمة', 'Menu'))}">
    <div class="menu-head"><b>${esc(L(lang, 'القائمة', 'Menu'))}</b>
      <button class="menu-x" type="button" aria-label="${esc(L(lang, 'إغلاق', 'Close'))}">×</button></div>
    <nav class="menu-nav">${navHtml}</nav>
    <div class="menu-foot">${me ? `<span class="small muted">${esc(me.email || '')}</span>` : ''}
      <a class="small" href="/lang/${otherLang}">${lang === 'en' ? 'العربية' : 'English'}</a>
      <form class="inline-form" method="post" action="/signout" data-full-nav><button class="linkbtn small" type="submit">${esc(L(lang, 'تسجيل الخروج', 'Sign out'))}</button></form></div>
  </div>`;
  const initial = (me && (me.name || me.email) ? String(me.name || me.email).trim().charAt(0) : '').toUpperCase();
  const topbar = `
    <div class="topbar">
      ${company ? coSwitcher : `<div class="brand-mini"><span class="mark" aria-hidden="true"></span><b>${esc(L(lang, 'قيد', 'QAYD'))}</b></div>`}
      ${(company || headerCompany) && showsSearch(active) ? `<form class="tb-search" method="get" action="/search" role="search">
        <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>
        <input type="search" name="q" placeholder="${esc(L(lang, 'بحث عن فاتورة، عميل، مورد…', 'Search an invoice, customer, supplier…'))}" aria-label="${esc(L(lang, 'بحث', 'Search'))}">
      </form>` : ''}
      <div class="tb-end">
        ${(company || headerCompany) ? `<a class="tb-ic" href="/notifications" title="${esc(L(lang, 'التنبيهات', 'Notifications'))}" aria-label="${esc(L(lang, `التنبيهات${notif ? `، ${notif} غير مقروء` : ''}`, `Notifications${notif ? `, ${notif} unread` : ''}`))}"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6"/><path d="M10.5 20a1.8 1.8 0 0 0 3 0"/></svg>${notif ? `<span class="tb-badge">${notif}</span>` : ''}</a>` : ''}
        ${me ? `<details class="tb-user">
          <summary aria-label="${esc(L(lang, 'الحساب', 'Account'))}">${esc(initial || '•')}</summary>
          <div class="tb-menu">
            <div class="um-name">${esc(me.name || '')}</div>
            <div class="um-mail">${esc(me.email || '')}</div>
            <a href="/settings">${esc(L(lang, 'الإعدادات والمظهر', 'Settings and appearance'))}</a>
            <a href="/lang/${otherLang}">${lang === 'en' ? 'العربية' : 'English'}</a>
            <form method="post" action="/signout" data-full-nav><button class="linkbtn" type="submit">${esc(L(lang, 'تسجيل الخروج', 'Sign out'))}</button></form>
          </div>
        </details>` : ''}
        ${menuButton}
      </div>
    </div>`;
  return `<!doctype html>
<html lang="${lang}" dir="${d}" data-theme="${th}" class="console">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="preload" href="/fonts/cairo-arabic.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/cairo-latin.woff2" as="font" type="font/woff2" crossorigin>
${HEAD_ICONS}
<title>${esc(title)} · ${esc(L(lang, 'قيد', 'Qayd'))}</title>
<meta name="description" content="${esc(L(lang, 'قيد: محاسبة وفوترة إلكترونية مصرية، دفاتر مزدوجة وضريبة قيمة مضافة وربط بمنظومة الفاتورة الإلكترونية.', 'Qayd: Egyptian accounting and e-invoicing, double-entry books, VAT and ETA e-invoice submission.'))}">
<style>${CSS}${COMPONENT_CSS}${FAB_CSS}${THEME_CSS}</style>
</head>
<body data-dev="${process.env.QAYD_DEV_HARNESS === '1' ? '1' : '0'}" data-page="${esc(String(active || '/'))}">
<div class="app">
  <aside class="side">
    <div class="brand"><span class="mark" aria-hidden="true"></span><div><b>${esc(L(lang, 'قيد', 'QAYD'))}</b><span>${esc(L(lang, 'محاسبة وفوترة إلكترونية', 'Accounting and e-invoicing'))}</span></div></div>
    <nav class="nav">${navHtml}</nav>
  </aside>
  <div class="shell">
    ${topbar}
    <main class="main">
      ${skeletonFor(body)}
      ${subBanner(sub, lang)}
      ${demoBanner(demo, lang)}
      ${hideTop ? '' : `<div class="top"><div><h1>${esc(title)}</h1>${subtitle ? `<div class="sub">${esc(subtitle)}</div>` : ''}</div></div>`}
      ${ok ? `<div class="msg ok">${esc(ok)}</div>` : ''}
      ${err ? `<div class="msg err">${esc(err)}</div>` : ''}
      ${info ? `<div class="msg info">${esc(info)}</div>` : ''}
      ${body}
    </main>
  </div>
  ${bottomNav}
  ${menuSheet}
  ${fabMarkup(lang)}
</div>
<script>
// List rows rise in order rather than all at once: a short stagger, capped so a long
// table never keeps the reader waiting. The rows are visible without it if scripting is off.
(function(){
  var els=document.querySelectorAll('tbody tr, .docrow, .kcard, .list-item');
  for(var i=0;i<els.length;i++){
    els[i].classList.add('rise');
    els[i].style.setProperty('--i', Math.min(i,8));
  }
})();
// A table marked .stack becomes one card per row on a phone. Its column names come from the
// header row it already has, so no screen has to repeat them on every cell.
(function(){
  var heads=document.querySelectorAll('table.stack');
  for(var i=0;i<heads.length;i++){
    var ths=heads[i].querySelectorAll('thead th');
    if(!ths.length) continue;
    var names=[]; for(var j=0;j<ths.length;j++) names.push(ths[j].textContent.trim());
    var rows=heads[i].querySelectorAll('tbody tr');
    for(var r=0;r<rows.length;r++){
      var tds=rows[r].children;
      // The first column names the card; only the columns after it are labelled fields, so a
      // card never reads "Line: Revenue" with a column header as if it were a field name.
      // A screen that names its own title keeps it: the first column is often a date or a
      // code, and a card headed "05/12/2026" says less than the item it belongs to.
      if(tds[0]&&!rows[r].querySelector('.stack-title')) tds[0].classList.add('stack-title');
      for(var c=1;c<tds.length;c++){
        if(!tds[c].getAttribute('data-label')&&names[c]) tds[c].setAttribute('data-label',names[c]);
      }
    }
  }
})();
// Server-rendered pages: the only wait is a navigation, so the content area is covered
// with its own shape the moment a link or a form is used, and uncovered on the way back.
(function(){
  var mb=document.querySelector('.menu-btn'), bn=document.querySelector('.bn-menu'), sheet=document.getElementById('menu');
  if(mb&&sheet){
    function setMenu(open){
      document.body.setAttribute('data-menu', open?'open':'closed');
      mb.setAttribute('aria-expanded', open?'true':'false');
      if(bn) bn.setAttribute('aria-expanded', open?'true':'false');
      if(open){var f=sheet.querySelector('a,button'); if(f) f.focus();}
    }
    mb.addEventListener('click',function(){ setMenu(document.body.getAttribute('data-menu')!=='open'); });
    if(bn) bn.addEventListener('click',function(){ setMenu(document.body.getAttribute('data-menu')!=='open'); });
    sheet.addEventListener('click',function(e){
      if(e.target===sheet||e.target.closest('.menu-x')) setMenu(false);
    });
    document.addEventListener('keydown',function(e){ if(e.key==='Escape') setMenu(false); });
    if(location.hash==='#menu') setMenu(true);
  }
  // Two disclosures in the bar (company, account). One open at a time, and a click
  // anywhere else closes it, so a menu can never sit over the page it belongs to.
  var discs=Array.prototype.slice.call(document.querySelectorAll('.co-sw,.tb-user'));
  discs.forEach(function(x){ x.addEventListener('toggle',function(){ if(x.open) discs.forEach(function(y){ if(y!==x) y.open=false; }); }); });
  document.addEventListener('click',function(e){
    discs.forEach(function(x){ if(x.open && !x.contains(e.target)) x.open=false; });
  });
  var b=document.body;
  function busy(){b.setAttribute('data-loading','1')}
  // The loading shape belongs to a navigation. A link whose own handler already took the click -
  // the appearance preview paints the page without leaving it - is not a navigation, and covering
  // the screen with skeletons that nothing will ever take down is worse than no shape at all.
  document.addEventListener('click',function(e){
    if(e.defaultPrevented)return;
    var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;
    if(!a||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
    if(a.target&&a.target!=='_self')return;
    var h=a.getAttribute('href')||'';
    if(h.charAt(0)==='#'||h.indexOf('mailto:')===0||a.hasAttribute('download'))return;
    if(a.host&&a.host!==location.host)return;
    busy();
  });
  document.addEventListener('submit',function(e){if(!e.defaultPrevented)busy()});
  // A page that comes back - the back button, a navigation that was cancelled - must not be
  // found still covered by the loading shape it drew on the way out.
  window.addEventListener('pageshow', function(){ b.removeAttribute('data-loading'); });
  var on=document.querySelector('.nav a.on');
  if(on&&on.scrollIntoView)on.scrollIntoView({block:'nearest',inline:'center'});
  if(b.getAttribute('data-dev')==='1'&&location.search.indexOf('skel=1')>-1)busy();
})();
</script>
<script>${FAB_JS}</script><script>${NAV_JS}</script><script>${SEARCH_JS}</script>
</body>
</html>`;
}

export function pill(text, kind) {
  return `<span class="pill ${kind || ''}">${esc(text)}</span>`;
}


// An empty card is a dead end. Every one carries a sentence saying what would be here
// and one action that puts something there.
export function emptyState({ icon, title, body, href, cta }) {
  return `<div class="empty">
    <div class="empty-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon] || ICONS['/']}</svg></div>
    <div class="empty-t">${esc(title)}</div>
    ${body ? `<div class="empty-b">${esc(body)}</div>` : ''}
    ${href && cta ? `<a class="btn ghost sm" href="${href}">${esc(cta)}</a>` : ''}
  </div>`;
}

// The shape of a page while the next one is on its way. One generic block for every screen
// is a lie about what is coming: a form that arrives after a row of KPI cards makes the page
// jump. So the shape is read from the page that is about to be shown, and each kind has its
// own: four figures and a chart for the dashboard, table rows for a list, labelled boxes for
// a form, a narrow list beside a record for a split. No spinner.
const skLine = (w) => `<div class="sk-line sk ${w || ''}"></div>`;
const skField = () => `<div class="sk-field">${skLine('w30')}<div class="sk-input sk"></div></div>`;
const skRowItem = () => `<div class="sk-rowitem"><span class="sk sk-cell w20"></span><span class="sk sk-cell w30"></span><span class="sk sk-cell w15"></span><span class="sk sk-cell w20"></span></div>`;

function skeletonFor(body) {
  const has = (t) => typeof body === 'string' && body.includes(t);
  if (has('class="kpis"')) {
    const kpi = `<div class="sk-card">${skLine('w50')}<div class="sk-line sk big"></div>${skLine('w30')}</div>`;
    return `<div class="navsk" data-skel="dashboard" aria-hidden="true">
      ${skLine('w30')}
      <div class="sk-row">${kpi.repeat(4)}</div>
      <div class="sk-card sk-gap"><div class="sk-block sk"></div></div>
      <div class="sk-card">${skRowItem().repeat(4)}</div>
    </div>`;
  }
  // A split page with no record picked is a list page: the record column is empty until
  // somebody chooses a row, so the shape that arrives is the list.
  if (has('split--detail')) {
    return `<div class="navsk" data-skel="split" aria-hidden="true">
      ${skLine('w30')}
      <div class="sk-split">
        <div class="sk-card">${skRowItem().repeat(4)}</div>
        <div class="sk-card">${skLine('w30')}${skLine('w70')}${skLine('w50')}${skLine('w70')}${skLine('w30')}</div>
      </div>
    </div>`;
  }
  if (has('<form') && !has('<table') && !has('split--list')) {
    // A form that sits in two columns gets two boxes, not one wide one.
    const card = `<div class="sk-card">${skField().repeat(3)}<div class="sk-line sk sk-button"></div></div>`;
    return `<div class="navsk" data-skel="form" aria-hidden="true">
      ${skLine('w30')}
      ${has('class="two"') ? `<div class="sk-two">${card}${card}</div>` : card}
    </div>`;
  }
  if (has('<table') || has('class="doclist') || has('split--list')) {
    // The action row above the list is part of the shape: without it the first real row lands
    // a row lower than the placeholder promised and the page shifts as it arrives.
    const actions = `<div class="sk-actions">${skLine('w20')}<div class="sk-line sk sk-button sm"></div></div>`;
    return `<div class="navsk" data-skel="list" aria-hidden="true">
      ${skLine('w30')}
      <div class="sk-card">${actions}${skRowItem().repeat(6)}</div>
    </div>`;
  }
  return `<div class="navsk" data-skel="text" aria-hidden="true">
    ${skLine('w30')}
    <div class="sk-card">${skLine('w70')}${skLine('w50')}${skLine('w70')}${skLine('w30')}</div>
  </div>`;
}

// One list for documents, used by the dashboard and by both document pages.
// It is a grid of rows, not a table, so below 520px each document becomes two lines.
export function docList({ lang, docs, empty, emptyBody, emptyHref, emptyCta, scroll }) {
  if (!docs || !docs.length) {
    return emptyState({ icon: '/invoices', title: empty || L(lang, 'لا يوجد بعد', 'Nothing yet'), body: emptyBody, href: emptyHref, cta: emptyCta });
  }
  return `<div class="doclist${scroll ? ' scroll' : ''}">
    <div class="dochead">
      <span>${esc(L(lang, 'المستند', 'Document'))}</span>
      <span>${esc(L(lang, 'الطرف', 'Party'))}</span>
      <span class="c-total">${esc(L(lang, 'الإجمالي', 'Total'))}</span>
      <span>${esc(L(lang, 'الحالة', 'Status'))}</span>
    </div>
    ${docs.map((d) => `<a class="docrow" href="/invoices/${d.id}">
      <span class="c-doc">${d.doc_no ? esc(d.doc_no) : `<span class="muted">${esc(L(lang, 'بدون رقم', 'Not numbered'))}</span>`}
        <small>${esc(label(DOC_TYPE_LABEL, d.doc_type, lang))} · ${esc(fmtDate(d.issue_datetime, lang))}</small></span>
      <span class="c-party">${esc(lang === 'en' ? d.partner_name_en : d.partner_name_ar)}</span>
      <span class="c-total mono">${esc(fmtMoney(d.total_cents))}</span>
      <span class="c-status">${d.status === 'cancelled'
        // A cancelled document stays in the list, marked: the number and the trail survive, which is
        // the whole reason it is not deleted.
        ? pill(L(lang, 'ملغاة', 'Cancelled'), 'bad')
        : (d.doc_type === 'invoice' || d.doc_type === 'purchase_invoice') && Number(d.credited_cents || 0) >= Number(d.total_cents || 0) && Number(d.total_cents || 0) > 0
          // An issued invoice cancelled by a credit note: the invoice keeps its number and the pair
          // nets to nothing, so the list says so instead of showing two unrelated rows.
          ? pill(L(lang, 'ملغاة بإشعار دائن', 'Cancelled by credit note'), 'bad')
        : d.status === 'draft'
          ? pill(label(STATUS_LABEL, 'draft', lang), 'warn')
          : pill(label(ETA_STATE_LABEL, d.eta_state, lang), d.eta_state === 'valid' ? 'ok' : d.eta_state === 'not_submitted' ? 'warn' : 'info')}</span>
    </a>`).join('')}
  </div>`;
}
