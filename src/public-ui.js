// The public site's own design system: tokens, the brand mark, and the stylesheet the landing,
// the pricing page and the sign-in pages will share.
//
// It is deliberately separate from src/ui.js. That file is the application's stylesheet, built
// around the signed-in screens and their own token scale; the public pages are a different
// surface with a different job, and one stylesheet trying to be both is how a marketing page
// ends up carrying a dashboard's spacing rules. The two share a brand and nothing else.
//
// Type is Cairo, for Arabic and for Latin: the owner's call, and the family the application
// already uses. It is served from this server (public/fonts), never from a font CDN: a page that
// needs a third-party host to draw its words is a page that is blank when that host is slow or
// blocked.
import { themeCssFromBase, parseBlock, buildTheme } from './palette.js';
import { TRANSITIONS_CSS } from './transitions.js';

export const PUBLIC_CSS = `
/* ---------- type ----------
   Cairo, one family for Arabic and for Latin, which is what the owner asked for and what the
   application already uses. It is a variable font: one 31KB file per subset carries every weight
   from 100 to 900, so the ramp picks the weights it needs without a second download. Three
   subsets: Arabic, Latin, Latin Extended. Served from this server, never from a font CDN. */
@font-face{font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
  src:url('/fonts/cairo-arabic.woff2') format('woff2');
  unicode-range:U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0898-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC,U+102E0-102FB,U+10E60-10E7E,U+1EE00-1EEBB}
@font-face{font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
  src:url('/fonts/cairo-latin-ext.woff2') format('woff2');
  unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
@font-face{font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
  src:url('/fonts/cairo-latin.woff2') format('woff2');
  unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}

/* ---------- tokens ----------
   One palette, one spacing scale, one radius scale, one type scale. Every colour below is
   measured against the surface it is drawn on (see test/public-contrast.test.js): body text
   and labels are all at 4.5:1 or better, so the palette cannot drift into a pretty grey that
   nobody can read. --bg is the name every theme defines and --paper is what this sheet paints
   with; it points at --bg so the two can never disagree. */
:root{
  --bg:#e2e7f2; --paper:var(--bg); --surface:#fff; --surface-2:#e8ecf6; --surface-3:#f7f9f7;
  --ink:#101728; --muted:#55617b; --nav-ink:#435953;
  /* The brand family is named the way every theme names it, and --green is an alias of it, so a
     block that defines only --brand still colours every rule written against --green. The ink is
     stated here because a page without a theme block - the sign-in screen was one - drew its own
     button label in the page's ink on the brand, a navy label on a green button at 2.50:1. */
  --brand:#19634d; --brand-strong:#124b3a; --brand-ink:#ffffff; --brand-soft:#e8f3ed;
  --green:var(--brand); --green-deep:var(--brand-strong); --green-tint:var(--brand-soft); --green-line:#d9e9dc;
  --mint:#baf4d3; --mint-ink:#103c2b;
  --line:#dce6e0; --line-2:#e4ebe5; --line-3:#e7eee8;
  --dark:#102823; --dark-2:#0d1f1b; --dark-line:#4b6555; --dark-muted:#b4c9bc; --dark-overline:#a9d3ba;
  /* A dark panel that stays dark on every theme. --dark is remapped onto the theme's brand for the
     landing page's band, so a panel that must be a dark ground - the sign-in page's illustration -
     reads these instead and keeps its ink readable in all twenty-six. */
  --panel-dark:#102823; --panel-dark-ink:#f2fbf5;
  --ok:#23724f; --ok-bg:#e8f5e8; --warn:#8d6517; --warn-bg:#fbf0d8; --soon:#8d681a; --soon-bg:#fff2d9;
  --ring:#3f9f83;

  --sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px; --sp-5:20px; --sp-6:24px;
  --sp-7:28px; --sp-8:32px; --sp-10:40px; --sp-11:44px; --sp-12:48px; --sp-14:56px;
  --sp-16:64px; --sp-22:88px;

  --r-xs:var(--r-in); --r-sm:var(--r-in); --r:var(--r-in); --r-md:var(--r-in); --r-lg:var(--r-out); --r-xl:var(--r-out); --r-2xl:var(--r-out); --r-pill:999px;

  --t-2xs:11px; --t-xs:12px; --t-sm:12px; --t-13:13px; --t-14:14px; --t-15:15px;
  --t-16:16px; --t-17:17px; --t-19:19px; --t-20:20px; --t-23:23px; --t-25:25px;
  --t-31:31px; --t-33:33px; --t-35:35px; --t-50:50px; --t-84:84px;

  /* One shadow, the same value the app uses: the marketing page and the product are one
     product, and a card that floats higher on the landing page than in the app is a promise
     the app does not keep. */
  --shadow:0 4px 16px rgba(20,60,37,.10);
  --sh-1:var(--shadow); --sh-2:var(--shadow); --sh-3:var(--shadow);

  /* Two durations and one curve. 200ms is a thing answering a hand (hover, press, a control
     settling); 280ms is a block arriving on the screen. Nothing on this site is timed at the
     0.5-0.8s a template animation uses, because a page that is still moving after a third of a
     second is a page being watched instead of read. */
  --dur:200ms; --dur-in:280ms; --ease:cubic-bezier(.16,1,.3,1);

  /* The ramp's four weights. Cairo is tight in the counters, so nothing lighter than 400
     is used for reading and nothing heavier than 700 for a heading. */
  --w-4:400; --w-5:500; --w-6:600; --w-7:700;
  --ls-wordmark:.18em;
  --font:'Cairo',Tahoma,Arial,sans-serif;
  --font-num:'Cairo',Tahoma,Arial,sans-serif;
}

*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--font);line-height:1.7;
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
a{color:inherit;text-decoration:none}
button{font:inherit;cursor:pointer}
:focus-visible{outline:3px solid var(--ring);outline-offset:4px;border-radius:var(--r-xs)}
/* A number is drawn with tabular figures wherever it can be compared with the number above it. */
.num,.mono{font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1}

/* Direction B on the public pages: one measured column. A landing page read at 1240px puts a
   line of Arabic past the width the eye can follow back, so the column is 880 and the hero,
   the sections and the preview all sit on the same left edge. */
.wrap{max-width:880px;margin-inline:auto;padding-inline:24px}

/* ---------- navigation ---------- */
.nav{min-height:82px;display:flex;align-items:center;justify-content:space-between;gap:var(--sp-6);
  border-bottom:1px solid var(--line);flex-wrap:wrap;padding-block:var(--sp-2)}
.brand{display:flex;align-items:center;gap:11px;font-size:30px;font-weight:700;line-height:1;color:var(--ink)}
.mark{display:grid;place-items:center;width:40px;height:40px;border-radius:var(--r-md);
  background:var(--green);color:var(--brand-ink);flex:0 0 auto}
.mark i{display:block;width:26px;height:26px;background:currentColor;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;mask:url('/static/qayd-mark.svg') center/contain no-repeat}
.brand small{font-family:var(--font);font-size:var(--t-2xs);letter-spacing:3px;
  color:var(--muted);display:block;margin-top:var(--sp-1);font-weight:600}
.lp-nav{display:flex;gap:var(--sp-6);color:var(--nav-ink);font-size:var(--t-15);font-weight:500;flex-wrap:wrap}
.lp-nav a{padding-block:var(--sp-2)}
.lp-nav a:hover{color:var(--green)}
.actions{display:flex;align-items:center;gap:var(--sp-4);font-size:var(--t-14);font-weight:600}
.lang{color:var(--muted);font-size:var(--t-13);font-weight:500;padding:var(--sp-2);
  border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface)}
.lang:hover{border-color:var(--line-2);color:var(--ink)}

/* ---------- buttons ---------- */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--sp-2);
  border:1px solid transparent;background:var(--green);color:var(--brand-ink);padding:var(--sp-3) var(--sp-5);
  border-radius:var(--r);font-weight:600;white-space:nowrap;
  transition:background var(--dur) var(--ease),transform var(--dur) var(--ease),border-color var(--dur) var(--ease)}
.btn:hover{background:var(--green-deep)}
.btn:active{transform:translateY(1px)}
.btn.light{background:var(--surface);color:var(--ink);border-color:var(--line)}
.btn.light:hover{background:var(--green-tint);border-color:var(--green-line)}
.btn.mint{background:var(--mint);color:var(--mint-ink)}
.btn.mint:hover{background:#d4ffe4}
.btn.small{padding:var(--sp-2) var(--sp-3);font-size:var(--t-13);border-radius:var(--r-sm)}
.ico{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.65;
  stroke-linecap:round;stroke-linejoin:round;flex:0 0 auto}

/* ---------- hero ---------- */
.lp-hero{padding:var(--sp-22) 0 var(--sp-12);text-align:center;position:relative;overflow:hidden}
/* No wash behind the hero: a hardcoded light green radial glow was a soft tint in the light theme
   and a bright blob in the dark one, and the brief allows neither a gradient nor a glow. */
.lp-hero > *{position:relative;z-index:1}
.eyebrow{display:inline-flex;align-items:center;gap:9px;font-size:var(--t-13);font-weight:600;
  color:var(--brand);padding:var(--sp-2) var(--sp-4);background:var(--green-tint);
  border:1px solid var(--green-line);border-radius:var(--r-pill)}
.dot{width:7px;height:7px;border-radius:50%;background:#29a571;display:inline-block}
.lp-hero h1{font-size:clamp(38px,6.3vw,84px);line-height:1.18;letter-spacing:-2.4px;
  margin:var(--sp-6) 0 var(--sp-5);font-weight:700;color:var(--ink)}
.lp-hero h1 span{color:var(--green);display:block}
/* The English headline is longer than the Arabic one at the same size, so it gets its own cap:
   the same two lines, not four. */
html[lang="en"] .lp-hero h1{font-size:clamp(36px,4.6vw,60px);letter-spacing:-1.6px}
/* The arrow in a button points the way the page reads: forward. It is drawn pointing start,
   so English flips it and Arabic leaves it alone. */
html[lang="en"] .btn .ico[href],html[lang="en"] .btn svg.ico{transform:scaleX(-1)}
.lp-hero p{font-size:var(--t-19);color:var(--muted);max-width:660px;margin:0 auto var(--sp-7);line-height:1.75}
.lp-cta{display:flex;justify-content:center;gap:var(--sp-3);flex-wrap:wrap}
.lp-cta .btn{padding:var(--sp-4) var(--sp-6);font-size:var(--t-15)}
.fine{color:var(--muted);font-size:var(--t-sm);margin-top:var(--sp-4)}

/* ---------- product preview ----------
   An illustration, and it says so twice: the label above it and the caption below. Nothing in
   it is a live figure, so nothing in it may look like one without that label. */
.preview{position:relative;max-width:880px;margin:var(--sp-10) auto 0}
.preview-label{display:flex;justify-content:space-between;align-items:center;gap:var(--sp-2);
  font-size:var(--t-xs);color:var(--muted);padding:0 var(--sp-2) var(--sp-2)}
.demo{background:var(--surface);border:1px solid #cddcd3;box-shadow:var(--sh-3);border-radius:var(--r-xl);
  overflow:hidden;text-align:start;display:grid;grid-template-columns:190px 1fr;min-height:475px}
.side{background:var(--surface-3);border-inline-end:1px solid var(--line-2);padding:var(--sp-5) var(--sp-3)}
.side-brand{font-size:22px;display:flex;align-items:center;gap:var(--sp-2);font-weight:700;
  padding:0 var(--sp-2) var(--sp-6);color:var(--ink)}
.side-brand .mark{width:29px;height:29px;border-radius:var(--r-sm)}
.side-brand .mark i{width:18px;height:18px}
.workspace{border:1px solid var(--line-2);background:var(--surface);border-radius:var(--r-sm);
  padding:var(--sp-3);margin-bottom:var(--sp-5);font-size:var(--t-sm);font-weight:600}
.workspace small{display:block;font-size:var(--t-2xs);color:var(--muted);font-weight:400}
.side-label{color:var(--muted);font-size:var(--t-2xs);padding:0 var(--sp-2) var(--sp-1)}
.side-item{display:flex;align-items:center;gap:9px;color:var(--muted);padding:9px 10px;
  border-radius:var(--r-in);font-size:var(--t-sm);margin:2px 0}
.side-item.active{background:#deefe2;color:#1a674b;font-weight:600}
.dash{padding:var(--sp-6) var(--sp-6) var(--sp-5);background:var(--surface-2);min-width:0}
.dash-top{display:flex;justify-content:space-between;align-items:center;gap:var(--sp-2);
  padding-bottom:var(--sp-4);border-bottom:1px solid var(--line-3);color:var(--muted);font-size:var(--t-xs)}
.dash-top span:last-child{display:flex;gap:var(--sp-3);align-items:center}
.avatar{background:var(--surface-2);color:var(--brand);width:27px;height:27px;display:grid;place-items:center;
  border-radius:50%;font-weight:700;font-size:var(--t-sm)}
.dash-heading{display:flex;align-items:center;justify-content:space-between;margin:var(--sp-4) 0 var(--sp-3);gap:var(--sp-2)}
.dash-heading h2{font-size:var(--t-20);margin:0;line-height:var(--lh-5);color:var(--ink)}
.dash-heading p{font-size:var(--t-xs);margin:var(--sp-1) 0 0;color:var(--muted)}
.dash-heading .btn{font-size:var(--t-xs);padding:7px 12px;border-radius:var(--r-xs)}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:11px}
.kpi,.panel{background:var(--surface);border:1px solid #e2eae3;border-radius:var(--r-in);padding:var(--sp-3);min-width:0}
.kpi .label{display:flex;justify-content:space-between;gap:var(--sp-1);color:var(--muted);font-size:var(--t-xs)}
.kpi strong{display:block;font:700 23px/1.3 var(--font);letter-spacing:-.6px;
  margin:var(--sp-3) 0 var(--sp-1);font-variant-numeric:tabular-nums;direction:ltr;text-align:right}
.kpi strong em{font-size:var(--t-2xs);font-style:normal;font-weight:600;color:var(--muted)}
.kpi small{font-size:var(--t-2xs);color:var(--ok)}
.kpi .neutral{color:var(--muted)}
.panels{display:grid;grid-template-columns:1.5fr 1fr;gap:11px;margin-top:11px}
.panel-head{display:flex;justify-content:space-between;align-items:center;gap:var(--sp-2);
  font-size:var(--t-sm);font-weight:600;margin-bottom:var(--sp-3)}
.panel-head em{font-size:var(--t-2xs);color:var(--muted);font-style:normal;font-weight:400}
.graph{display:block;width:100%;height:130px}
.axis{display:flex;justify-content:space-between;color:var(--muted);font-size:var(--t-2xs);margin:3px 2px 0;direction:ltr}
.legend{display:flex;gap:var(--sp-4);font-size:var(--t-2xs);color:var(--muted);margin-top:var(--sp-2)}
.legend i{width:8px;height:8px;border-radius:3px;background:#2d8c64;display:inline-block;margin-inline-end:5px}
.legend span:last-child i{background:#9ec9b0}
.inv{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-1);
  padding:10px 0;border-bottom:1px solid var(--line-3);font-size:var(--t-2xs)}
.inv:last-of-type{border-bottom:0}
.inv b{font:600 11px var(--font);display:block;font-variant-numeric:tabular-nums}
.inv small{color:var(--muted);font-size:var(--t-2xs)}
.status{font-size:var(--t-2xs);padding:3px 7px;background:var(--ok-bg);color:var(--ok);border-radius:var(--r-xs);white-space:nowrap}
.status.pending{background:var(--warn-bg);color:var(--warn)}
.note{font-size:var(--t-2xs);color:var(--muted);margin-top:var(--sp-3)}
.preview-caption{text-align:center;color:var(--muted);font-size:var(--t-xs);margin-top:var(--sp-3)}

/* ---------- sections ---------- */
.section{padding:var(--sp-22) 0}
.section-title{max-width:700px;margin-bottom:var(--sp-8)}
.overline{font-size:var(--t-13);color:var(--green);font-weight:700}
.section h2{font-size:clamp(31px,4.1vw,50px);letter-spacing:-1.3px;line-height:var(--lh-5);
  margin:var(--sp-2) 0 var(--sp-3);color:var(--ink)}
.section-title p{color:var(--muted);margin:0;font-size:var(--t-17)}
.features{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--sp-3)}
.feature{padding:var(--sp-6);border:1px solid var(--line);background:var(--surface);
  border-radius:var(--r-lg);min-height:190px;
  transition:border-color var(--dur) var(--ease),transform var(--dur) var(--ease),
             background var(--dur) var(--ease)}
/* The cards answer a pointer, and only a pointer that can hover: a touch screen must never be
   left with a card stuck in its hovered state after a tap. The card lifts, its border and its
   icon tile warm up, and the icon rises a pixel - enough to say the card is live without the
   page moving under the reader. */
@media (hover:hover) and (pointer:fine){
  .feature:hover{border-color:var(--green-line);transform:translateY(-3px);
    background:var(--surface-2)}
  .feature:hover .feature-icon{background:var(--green-tint);color:var(--green-deep)}
  .feature:hover .feature-icon .ico{transform:translateY(-1px)}
}
.feature-icon{transition:background var(--dur) var(--ease),color var(--dur) var(--ease)}
.feature-icon .ico{transition:transform var(--dur) var(--ease)}
/* Reduced motion: the colour answer stays, the movement does not. */
@media (prefers-reduced-motion:reduce){
  @media (hover:hover) and (pointer:fine){
    .feature:hover{transform:none}
    .feature:hover .feature-icon .ico{transform:none}
  }
}
.feature-icon{width:43px;height:43px;border-radius:var(--r-md);display:grid;place-items:center;
  background:var(--brand-soft);color:var(--green)}
.feature-icon .ico{width:22px;height:22px}
.feature h3{font-size:var(--t-20);margin:var(--sp-4) 0 var(--sp-1);color:var(--ink);line-height:1.4}
.feature p{margin:0;color:var(--muted);font-size:var(--t-14);line-height:1.7}
.soon{font-size:var(--t-xs);color:var(--soon);background:var(--soon-bg);border-radius:5px;
  padding:3px 7px;margin-inline-start:var(--sp-1);white-space:nowrap;font-weight:600}

/* ---------- the dark band ---------- */
.dark-section{background:var(--dark);color:var(--brand-ink)}
.dark-section .section-title p,.dark-section .overline{color:var(--dark-overline)}
.dark-section h2{color:var(--brand-ink)}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--sp-8)}
.step{border-top:1px solid var(--dark-line);padding-top:var(--sp-5);position:relative}
/* Scroll storytelling, told by the scroll itself rather than by a script: each step's rule is
   drawn across as the step comes up the screen, and its number warms from the muted ink to the
   mint when the rule has reached it. No pinning, no hijacking - the reader's own scrolling is
   the only clock, and the page reads exactly the same when the browser has no scroll timeline
   or when the reader asked for less motion. */
@supports (animation-timeline: view()){
  @media (prefers-reduced-motion: no-preference){
    .step::before{content:'';position:absolute;inset-inline:0;top:-1px;height:1px;background:var(--mint);
      transform-origin:var(--origin,left);transform:scaleX(0);
      animation:q-draw linear both;animation-timeline:view();animation-range:entry 10% cover 45%}
    html[dir="rtl"] .step::before{--origin:right}
    /* The number used to warm from --dark-muted to --mint as it scrolled in. At the start of that
       range it sat under 3:1 against the section, which the a11y gate reports and a person with low
       vision simply cannot read: a figure that is unreadable until you scroll it into place is a
       figure that is not there. It is mint from the first pixel now. */
  }
}
@keyframes q-draw{from{transform:scaleX(0)}to{transform:scaleX(1)}}
/* The start of the warm is the muted ink, not the rule colour: a number has to stay above
   the contrast floor at every frame of the animation, and #4b6555 on the dark ground is 2.44:1. */
@keyframes q-warm{from{color:var(--dark-muted)}to{color:var(--mint)}}
/* The bento cards arrive one after another instead of as one block. */
html.motion .features[data-reveal] .feature{opacity:0;transform:translateY(10px)}
html.motion .features[data-reveal].in .feature{opacity:1;transform:none;
  transition:opacity var(--dur-in) var(--ease),transform var(--dur-in) var(--ease);transition-delay:calc(var(--k,0) * 50ms)}
html.motion .features[data-reveal] .feature:nth-child(1){--k:0}
html.motion .features[data-reveal] .feature:nth-child(2){--k:1}
html.motion .features[data-reveal] .feature:nth-child(3){--k:2}
html.motion .features[data-reveal] .feature:nth-child(4){--k:3}
html.motion .features[data-reveal] .feature:nth-child(5){--k:4}
html.motion .features[data-reveal] .feature:nth-child(6){--k:5}
@media (prefers-reduced-motion:reduce){
  html.motion .features[data-reveal] .feature{opacity:1;transform:none;transition:none}
}
/* The number takes the ink the section itself uses, which is the only colour in this file that is
   guaranteed to pair with --dark in every theme: the band behind it is light sage in one theme and
   dark green in another, so a fixed mint measured 1.69:1 on one and a fixed dark ink 1.23:1 on the
   other. Same ink as the heading above it, and the figure is readable at every scroll position
   instead of only after the rule has been drawn in. */
.step strong{font:500 34px var(--font);color:var(--brand-ink);font-variant-numeric:tabular-nums}
.step h3{font-size:var(--t-20);margin:var(--sp-3) 0 var(--sp-1);color:var(--brand-ink)}
.step p{color:var(--dark-muted);margin:0;font-size:var(--t-15)}

/* ---------- pricing ---------- */
.pricing{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--sp-4)}
.price{padding:var(--sp-6);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface);
  display:flex;flex-direction:column;position:relative}
.price.highlight{border:2px solid var(--green);padding:23px}
.price h3{font-size:var(--t-23);margin:0;color:var(--ink)}
.price p{font-size:var(--t-14);color:var(--muted);margin:3px 0 var(--sp-4)}
.amount{font-size:var(--t-35);font-weight:700;line-height:var(--lh-5);letter-spacing:-1px;
  font-variant-numeric:tabular-nums;color:var(--ink)}
.amount small{font-size:var(--t-sm);color:var(--muted);font-weight:400;letter-spacing:0;white-space:nowrap}
/* The year beside the month: smaller than the price, and it wraps rather than pushing the card. */
.price .annual{font-size:var(--t-13);color:var(--muted);line-height:1.5;margin:0 0 var(--sp-2)}
.price ul{padding:0;list-style:none;margin:var(--sp-5) 0 var(--sp-7);flex:1;font-size:var(--t-14);color:var(--muted)}
.price li{padding:5px 0}
.price li::before{content:'';display:inline-block;width:11px;height:6px;vertical-align:middle;
  border-left:2px solid var(--green);border-bottom:2px solid var(--green);
  transform:rotate(-45deg);margin-inline-end:var(--sp-2)}
.price .tag{align-self:flex-start;display:inline-block;margin-bottom:var(--sp-2);color:var(--green);background:var(--brand-soft);
  border-radius:999px;padding:3px 10px;font-size:var(--t-12);font-weight:600}
.plan-more{display:inline-block;margin-top:var(--sp-4);color:var(--green);font-size:var(--t-14);font-weight:600;padding-block:2px}
.plan-more:hover{text-decoration:underline}

/* ---------- closing band and footer ---------- */
.lp-close{margin-bottom:var(--sp-14);border-radius:var(--r-2xl);background:var(--surface-2);padding:var(--sp-10);
  display:flex;justify-content:space-between;align-items:center;gap:var(--sp-6)}
.lp-close h2{font-size:var(--t-33);margin:0;color:var(--ink)}
.lp-close p{color:var(--muted);margin:var(--sp-1) 0 0}
.footer{border-top:1px solid var(--line);padding:var(--sp-7) 0;display:flex;justify-content:space-between;
  align-items:center;gap:var(--sp-5);color:var(--muted);font-size:var(--t-sm);flex-wrap:wrap}
.footer .brand{font-size:var(--t-23);color:var(--ink)}
.footer .mark{width:30px;height:30px;border-radius:var(--r-sm)}
.footer .mark svg{width:19px;height:19px}
.footer nav{display:flex;gap:var(--sp-4);flex-wrap:wrap}
.footer nav a{display:inline-block;padding-block:2px}
.footer a:hover{color:var(--green)}

@media(max-width:900px){
  .wrap{padding-inline:var(--sp-6)}
  .nav{gap:var(--sp-3)}
  .lp-nav{gap:var(--sp-3)}
  .demo{grid-template-columns:150px 1fr}
  .dash{padding:var(--sp-4)}
  .side{padding:var(--sp-4) var(--sp-2)}
  .kpi strong{font-size:var(--t-19)}
  .panels{grid-template-columns:1.2fr 1fr}
  .section{padding:var(--sp-16) 0}
  .lp-hero{padding:var(--sp-16) 0 var(--sp-10)}
}
@media(max-width:680px){
  .wrap{padding-inline:17px}
  .nav{min-height:68px;gap:var(--sp-2)}
  .lp-nav{order:3;width:100%;gap:var(--sp-4);font-size:var(--t-13);justify-content:flex-start;
    border-top:1px solid var(--line);padding-top:var(--sp-2);margin-top:var(--sp-1)}
  .lp-nav a{padding-block:var(--sp-1)}
  .actions{gap:var(--sp-2);margin-inline-start:auto}
  .actions .btn{padding:var(--sp-2) var(--sp-3);font-size:var(--t-sm)}
  .brand{font-size:var(--t-25)}
  .mark{width:34px;height:34px;border-radius:var(--r-in)}
  .lp-hero{padding:var(--sp-12) 0 var(--sp-6)}
  .lp-hero h1{font-size:clamp(34px,9vw,57px);letter-spacing:-1.6px}
  .lp-hero p{font-size:var(--t-16)}
  .lp-cta .btn{font-size:var(--t-14);padding:var(--sp-3) var(--sp-4)}
  .preview{margin-top:var(--sp-7)}
  .demo{display:block;min-height:0;border-radius:var(--r-md)}
  .side{display:none}
  .dash{padding:var(--sp-3)}
  .dash-heading h2{font-size:var(--t-17)}
  .kpis{gap:6px}
  .kpi{padding:var(--sp-2) 6px}
  .kpi .label{font-size:var(--t-2xs)}
  .kpi .label .ico{display:none}
  .kpi strong{font-size:clamp(12px,3.6vw,19px);margin:9px 0 var(--sp-1)}
  .kpi small{font-size:var(--t-2xs)}
  .panels{grid-template-columns:1fr;gap:7px;margin-top:7px}
  .panel{padding:10px}
  .graph{height:100px}
  .inv{padding:7px 0}
  .preview-label{font-size:var(--t-2xs)}
  .features,.steps,.pricing{grid-template-columns:1fr}
  .section{padding:var(--sp-12) 0}
  .section-title{margin-bottom:var(--sp-6)}
  .feature{min-height:auto;padding:var(--sp-5)}
  .lp-close{padding:var(--sp-6);display:block;margin-bottom:var(--sp-8);border-radius:var(--r-lg)}
  .lp-close h2{font-size:var(--t-25)}
  .lp-close .btn{margin-top:var(--sp-4)}
  .price .tag{font-size:var(--t-2xs)}
  .section h2{letter-spacing:-.8px}
  .preview-caption{font-size:var(--t-2xs)}
}
@media(prefers-reduced-motion:reduce){
  *{scroll-behavior:auto!important;transition:none!important;animation:none!important}
}


/* The opening. The hero's own lines arrive in order - eyebrow, headline, sentence, buttons,
   figures, then the dashboard - over about a second, once, with nothing covering the page and
   nothing locked. It is CSS only, gated on html.motion, so with scripting off or with reduced
   motion asked for there is no animation and no hidden state: the words are in the markup and
   they are simply there. */
@keyframes q-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes q-settle{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:none}}
html.motion .lp-hero [data-intro]{opacity:0;animation:q-rise var(--dur-in) var(--ease) both;animation-delay:calc(var(--i,0) * 45ms)}
html.motion .lp-hero .preview[data-intro]{animation-name:q-settle;animation-duration:var(--dur-in)}
/* One effect per screen. The hero arrives; the illustration inside it does not also move, because
   two things animating in the same place is the layered look the brief calls out. The graph is
   drawn complete in the markup, and this is the note that keeps the next hand from adding a third. */
@media (prefers-reduced-motion:reduce){
  html.motion .lp-hero [data-intro]{opacity:1;animation:none;transform:none}
}

/* Motion. The hidden state exists only once motion.js has decided the page may animate:
   without that class, and without JavaScript, everything is simply visible. */
html.motion [data-reveal]{opacity:0;transform:translateY(10px)}
html.motion [data-reveal].in{opacity:1;transform:none;transition:opacity var(--dur-in) var(--ease),transform var(--dur-in) var(--ease)}
@media (prefers-reduced-motion:reduce){
  html.motion [data-reveal],html.motion [data-reveal].in{opacity:1;transform:none;transition:none}
}
/* No cross-document view transition, on purpose. The browser's automatic opt-in made every
   navigation a cross-fade, and a form POST that answers with a redirect - sign-up and sign-in are
   both that - is a navigation the browser then tries to animate: it cancels the transition and
   logs InvalidStateError in the console on the one path every new customer walks. A cross-fade is
   not worth an error on the sign-up screen, so the site does not opt in. A page change is a plain
   navigation, which is what a browser without the feature does anyway. */
/* The public pages carry their own stylesheet, so the button floor is repeated here: a 38px
   button in the console theme is a button a thumb misses. */
a.btn.btn{min-height:44px;min-width:44px}
${TRANSITIONS_CSS}
`;

// The brand mark and the icon set, as one sprite. The mark is the geometric ledger: three
// stacked blocks with ruled lines inside the tall one, drawn so it still reads at 16px.
// Icons are one family: 24px box, 1.65 stroke, round caps, no fills.
export const BRAND_SPRITE = `<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true" focusable="false">
<symbol id="q-mark" viewBox="0 0 32 32"><path d="M6 7h9v18H6zM18 7h8v6h-8zM18 16h8v9h-8z" fill="currentColor"/><path d="M9 11h3M9 15h3M9 19h3" stroke="#12684f" stroke-width="1.5" stroke-linecap="round"/></symbol>
<symbol id="q-home" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></symbol>
<symbol id="q-doc" viewBox="0 0 24 24"><path d="M6 3h8l5 5v13H6zM14 3v6h5M9 13h7M9 17h7"/></symbol>
<symbol id="q-box" viewBox="0 0 24 24"><path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4"/></symbol>
<symbol id="q-people" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5"/></symbol>
<symbol id="q-chart" viewBox="0 0 24 24"><path d="M4 3v17h17M8 15l4-5 4 2 5-7"/></symbol>
<symbol id="q-wallet" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="15" rx="3"/><path d="M21 10h-6a3 3 0 0 0 0 6h6M15 13h1M6 5l11-3"/></symbol>
<symbol id="q-book" viewBox="0 0 24 24"><path d="M4 4h14a2 2 0 0 1 2 2v15H6a2 2 0 0 1-2-2zM8 4v17M11 9h5M11 13h5"/></symbol>
<symbol id="q-settings" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/></symbol>
<symbol id="q-arrow" viewBox="0 0 24 24"><path d="M19 12H5m6-6-6 6 6 6"/></symbol>
<symbol id="q-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
<symbol id="q-bell" viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0v5l-2 4h16l-2-4zM10 21h4"/></symbol>
</svg>`;

// The mark on its own, for the places that only want the glyph (a favicon, an icon tile).
export const BRAND_MARK_SVG = `<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true" focusable="false"><use href="#q-mark"/></svg>`;

// The public pages take the same twenty-four themes as the product, and the tokens they were written
// with are mapped onto the theme's: the marketing site is the first thing a visitor sees, and a
// company on a dark theme should not meet a light landing page on the way in.
// The product's own two themes are not generated from an accent, so they get blocks of their own:
// the light one is this sheet's palette unchanged, and the dark one is built on the dashboard's
// night surface like every other dark theme. Without them a page carrying data-theme="console"
// or "console-light" - which is what every page carries by default - matched no block at all, its
// --paper resolved through a --bg that was never defined, and the body painted nothing.
const CONSOLE_BLOCKS = (() => {
  const base = parseBlock(PUBLIC_CSS, ':root');
  if (!base || !base['--bg']) throw new Error('public-ui: the base palette has no --bg');
  const decls = (o) => Object.entries(o).map(([k, v]) => `${k}:${v}`).join(';');
  const dark = buildTheme(base, { key: 'green', accent: '#19634d' }, 'dark');
  return `[data-theme="console-light"]{${decls(base)}}\n[data-theme="console"]{${decls(dark)}}`;
})();

export const PUBLIC_THEME_CSS = `${CONSOLE_BLOCKS}
${themeCssFromBase(parseBlock(PUBLIC_CSS, ':root'))}
:root{--paper:var(--bg);--surface-3:var(--surface-2);
  --green:var(--brand);--green-deep:var(--brand-strong);--green-tint:var(--brand-soft);
  --green-line:var(--border);--line-2:var(--border);--line-3:var(--border);
  --nav-ink:var(--muted);--dark:var(--brand-strong);--dark-2:var(--brand-strong);
  --dark-line:var(--brand-strong);--dark-muted:var(--brand-ink);--dark-overline:var(--brand-ink);
  --ok:var(--success);--warn:var(--warning);--soon:var(--warning);--ring:var(--brand);
  --ok-bg:var(--surface-2);--warn-bg:var(--surface-2);--soon-bg:var(--surface-2)}`;
