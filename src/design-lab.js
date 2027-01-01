// The design lab: the room the library is looked at in, before a page uses it.
//
// Two things go wrong when a site is written screen by screen. A colour is chosen from a name, so
// the first time it is seen on a real button is in production; and a section is written for one
// page, so the next page writes it again. This page answers both, and it is a development screen,
// not part of the product: it is served only when QAYD_DEV_HARNESS=1, nothing links to it, and it
// carries no data of any company.
//
//   /__design                  every theme as a live board, the type ramp, and every section
//   /__design?theme=green-dark the same page drawn in one theme, to see a section in it
//
// The theme boards are the point. Each of the twenty-four is a real card painted by its own
// tokens - background, surface, ink, brand button, a status pill, a figure - so a colour is judged
// by looking at it rather than by reading its name, and the same is true of the light/dark pair.
import { esc, HEAD_ICONS } from './ui.js';
import { PUBLIC_CSS, BRAND_SPRITE, PUBLIC_THEME_CSS } from './public-ui.js';
import { COLOURS, MODES, tokensFor, parseTheme } from './palette.js';
import { SECTIONS, SECTION_KEYS } from './sections.js';

const L = (lang, ar, en) => (lang === 'en' ? en : ar);

// The type ramp, as the stylesheet declares it: the size, the weight it is used at, and one line in
// each language plus a figure, because Arabic, Latin and digits sit differently on the same line.
const RAMP = [
  ['--t-84', 84, 700], ['--t-50', 50, 700], ['--t-35', 35, 700], ['--t-25', 25, 700],
  ['--t-20', 20, 600], ['--t-17', 17, 400], ['--t-15', 15, 400], ['--t-13', 13, 600], ['--t-11', 11, 400],
];

const LAB_CSS = `
.lab-head{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-4);flex-wrap:wrap;
  padding-block:var(--sp-5);border-bottom:1px solid var(--line)}
.lab-title{display:flex;align-items:center;gap:var(--sp-3)}
.lab-title h1{font-size:var(--t-25);margin:0;color:var(--ink)}
.lab-title p{margin:0;color:var(--muted);font-size:var(--t-13)}
.lab-tools{display:flex;align-items:center;gap:var(--sp-3);flex-wrap:wrap}
.lab-tools form{display:flex;align-items:center;gap:var(--sp-2);margin:0}
.lab-tools label{font-size:var(--t-13);color:var(--muted)}
.lab-tools select,.lab-tools button{font-family:inherit;font-size:var(--t-13);padding:var(--sp-2) var(--sp-3);
  border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface);color:var(--ink)}
.lab-block{padding-block:var(--sp-10)}
.lab-block > h2{font-size:var(--t-25);margin:0 0 var(--sp-1);color:var(--ink)}
.lab-block > p{margin:0 0 var(--sp-6);color:var(--muted);font-size:var(--t-14);max-width:70ch}
.lab-overline{font-size:var(--t-12);font-weight:700;color:var(--green);letter-spacing:.08em}

/* A theme board: a real card, painted by its own tokens. */
.lab-themes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--sp-3)}
@media(max-width:1100px){.lab-themes{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:820px){.lab-themes{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:520px){.lab-themes{grid-template-columns:1fr}}
.lab-tile{background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:var(--r-lg);
  padding:var(--sp-3);display:grid;gap:var(--sp-3);min-width:0}
.lab-tile-top{display:flex;align-items:center;gap:var(--sp-2);min-width:0}
.lab-chip{width:18px;height:18px;border-radius:6px;background:var(--brand);flex:0 0 18px}
.lab-tile-top b{font-size:var(--t-13);color:var(--ink);white-space:nowrap}
.lab-tile-top code{font-size:10px;color:var(--muted);margin-inline-start:auto;direction:ltr;white-space:nowrap}
.lab-board{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-md);padding:var(--sp-3);display:grid;gap:var(--sp-2)}
.lab-figure{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-2)}
.lab-figure small{font-size:10px;color:var(--muted)}
.lab-figure strong{font-size:var(--t-20);font-weight:700;color:var(--ink);font-variant-numeric:tabular-nums}
.lab-figure strong em{font-size:10px;font-style:normal;color:var(--muted);font-weight:400}
.lab-actions{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap}
.lab-btn{background:var(--brand);color:var(--brand-ink);border-radius:var(--r-sm);padding:5px 10px;font-size:11px;font-weight:600}
.lab-btn.ghost{background:transparent;color:var(--brand);border:1px solid var(--line)}
.lab-pill{background:var(--brand-soft);color:var(--brand);border-radius:999px;padding:3px 8px;font-size:10px;font-weight:600}
.lab-pill.warn{background:var(--warn-bg);color:var(--warn)}
/* Each theme is judged on a piece of the product, not on three coloured blocks: a figure with its
   label, two invoices with a party, an amount and a status, and the two buttons a screen carries.
   That is the context a colour has to work in - a table row and a pill, not a swatch. */
.lab-inv{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 6px;
  border-top:1px solid var(--line);padding-top:6px;color:var(--ink);min-width:0}
.lab-inv-cell{grid-column:1 / -1;display:flex;align-items:baseline;gap:6px;min-width:0}
.lab-inv-cell b{font-size:10px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lab-inv-cell small{font-size:9px;color:var(--muted);direction:ltr;font-variant-numeric:tabular-nums}
.lab-inv-amt{font-size:10px;font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
.lab-inv-amt em{font-style:normal;font-weight:400;color:var(--muted);font-size:9px}
.lab-note{font-size:10px;color:var(--muted);margin-inline-start:auto;direction:ltr}

/* The type ramp. */
.lab-type{display:grid;gap:var(--sp-4)}
.lab-type-row{display:grid;grid-template-columns:132px 1fr;gap:var(--sp-4);align-items:baseline;
  border-bottom:1px solid var(--line);padding-bottom:var(--sp-3)}
@media(max-width:680px){.lab-type-row{grid-template-columns:1fr}}
.lab-type-row code{font-size:11px;color:var(--muted);direction:ltr}
.lab-sample{color:var(--ink);line-height:1.25;min-width:0}
.lab-sample .ar{display:block}
.lab-sample .en{display:block;color:var(--muted);font-size:.34em;font-weight:400;line-height:1.4;margin-top:6px}
.lab-weights{display:flex;gap:var(--sp-6);flex-wrap:wrap;margin-top:var(--sp-4);color:var(--ink)}
.lab-weights span{display:grid;gap:2px}
.lab-weights small{font-size:11px;color:var(--muted)}
.lab-nums{display:flex;gap:var(--sp-5);flex-wrap:wrap;margin-top:var(--sp-4);font-size:var(--t-20);color:var(--ink)}
.lab-nums .tnum{font-variant-numeric:tabular-nums}
.lab-nums .prop{font-variant-numeric:proportional-nums}

/* A section, boxed with its own name so the parts are told apart. */
.lab-section{border:1px dashed var(--line);border-radius:var(--r-lg);margin-block:var(--sp-6);overflow:hidden}
.lab-section-tag{display:flex;align-items:center;gap:var(--sp-2);flex-wrap:wrap;
  padding:var(--sp-2) var(--sp-3);border-bottom:1px dashed var(--line);background:var(--surface-2);
  font-size:var(--t-12);color:var(--muted)}
.lab-section-tag b{color:var(--ink);font-size:var(--t-13)}
.lab-section-tag code{direction:ltr}
.lab-section-body{overflow:hidden}
`;

export function designLab({ lang = 'ar', theme = 'console-light' }) {
  const ar = lang !== 'en';
  const d = ar ? 'rtl' : 'ltr';
  const current = parseTheme(theme);

  const boards = COLOURS.flatMap((colour) => MODES.map((mode) => {
    const key = `${colour.key}-${mode}`;
    const tokens = tokensFor(key);
    const on = current && current.colour.key === colour.key && current.mode === mode;
    return `<article class="lab-tile" data-theme="${key}"${on ? ' aria-current="true"' : ''}>
      <div class="lab-tile-top">
        <span class="lab-chip" aria-hidden="true"></span>
        <b>${esc(L(lang, colour.ar, colour.en))} ${esc(L(lang, mode === 'light' ? 'فاتح' : 'غامق', mode === 'light' ? 'light' : 'dark'))}</b>
        <code>${key}</code>
      </div>
      <div class="lab-board">
        <div class="lab-figure"><small>${esc(L(lang, 'صافي الربح', 'Net profit'))}</small><strong>84,300 <em>EGP</em></strong></div>
        <div class="lab-inv">
          <span class="lab-inv-cell"><b>${esc(L(lang, 'شركة الأمل للتجارة', 'Al Amal Trading'))}</b><small>INV-1042</small></span>
          <span class="lab-inv-amt">18,500.00 <em>EGP</em></span>
          <span class="lab-pill">${esc(L(lang, 'مدفوعة', 'Paid'))}</span>
        </div>
        <div class="lab-actions">
          <span class="lab-btn">${esc(L(lang, 'حفظ', 'Save'))}</span>
          <span class="lab-btn ghost">${esc(L(lang, 'إلغاء', 'Cancel'))}</span>
          <span class="lab-note">${tokens['--brand']}</span>
        </div>
      </div>
    </article>`;
  })).join('\n      ');

  const ramp = RAMP.map(([token, size, weight]) => `<div class="lab-type-row">
        <code>${token} · ${size}px · ${weight}</code>
        <div class="lab-sample" style="font-size:var(${token});font-weight:${weight}">
          <span class="ar">أعمالك أوضح، وأرقامك تحت السيطرة.</span>
          <span class="en">Finance, made clear. 248,500.00 EGP</span>
        </div>
      </div>`).join('\n      ');

  const weights = [400, 500, 600, 700].map((w) => `<span><b style="font-weight:${w};font-size:var(--t-25)">أرقامك ${w}</b><small>weight ${w}</small></span>`).join('');

  // The page can be drawn in one of the two older names (console, console-light). The picker shows
  // the accent that name stands for - green - rather than opening on whichever option is first.
  const selected = current ? `${current.colour.key}-${current.mode}` : 'green-light';
  const options = COLOURS.flatMap((c) => MODES.map((m) => {
    const key = `${c.key}-${m}`;
    return `<option value="${key}"${key === selected ? ' selected' : ''}>${esc(`${L(lang, c.ar, c.en)} · ${L(lang, m === 'light' ? 'فاتح' : 'غامق', m)}`)}</option>`;
  })).join('');

  const sections = SECTION_KEYS.map((key) => `<section class="lab-section" id="section-${key}">
      <div class="lab-section-tag">
        <b>${esc(key)}</b>
        <code>${esc(SECTIONS[key].anchor ? `#${SECTIONS[key].anchor}` : '—')}</code>
        <span>${esc(L(lang, 'القسم كما يراه الزائر', 'The section as a visitor sees it'))}</span>
      </div>
      <div class="lab-section-body">${SECTIONS[key].render({ lang, theme })}</div>
    </section>`).join('\n    ');

  return `<!doctype html>
<html lang="${lang}" dir="${d}" data-theme="${theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${HEAD_ICONS}
<title>${esc(L(lang, 'معمل التصميم · قيد', 'Design lab · Qayd'))}</title>
<style>${PUBLIC_CSS}${PUBLIC_THEME_CSS}${LAB_CSS}</style>
</head>
<body>
${BRAND_SPRITE}
<header class="wrap">
  <div class="lab-head">
    <div class="lab-title">
      <span class="mark"><i aria-hidden="true"></i></span>
      <div>
        <h1>${esc(L(lang, 'معمل التصميم', 'Design lab'))}</h1>
        <p>${esc(L(lang, 'شاشة تطوير: كل ثيم على مكوّنات حقيقية، وسلّم الخط، وكل قسم من المكتبة قبل ما يستخدمه أي صفحة.', 'A development screen: every theme on real components, the type ramp, and every section of the library before a page uses it.'))}</p>
      </div>
    </div>
    <div class="lab-tools">
      <form method="get" action="/__design">
        <label for="lab-theme">${esc(L(lang, 'الثيم', 'Theme'))}</label>
        <select id="lab-theme" name="theme">${options}</select>
        <button type="submit">${esc(L(lang, 'اعرض', 'Show'))}</button>
      </form>
      <a class="lang" href="/lang/${ar ? 'en' : 'ar'}?next=${encodeURIComponent('/__design')}" hreflang="${ar ? 'en' : 'ar'}">${esc(L(lang, 'English', 'العربية'))}</a>
    </div>
  </div>
</header>

<main class="wrap">
  <section class="lab-block" id="colours">
    <span class="lab-overline">01</span>
    <h2>${esc(L(lang, 'الألوان', 'Colours'))}</h2>
    <p>${esc(L(lang, 'أربعة وعشرون ثيمًا، كل واحد على بطاقة حقيقية بمفاتيحه هو: الخلفية والسطح والحبر والزر الأساسي وحالة مدفوعة وأخرى مستحقة. الاختيار بالعين مش بالاسم، والفاتح والغامق بيتشافوا جانب بعض.', 'Twenty-four themes, each on a real card painted by its own tokens: page, surface, ink, the brand button, a paid pill and a due one. Chosen by looking, not by name, with light and dark side by side.'))}</p>
    <div class="lab-themes">
      ${boards}
    </div>
  </section>

  <section class="lab-block" id="type">
    <span class="lab-overline">02</span>
    <h2>${esc(L(lang, 'الخط', 'Type'))}</h2>
    <p>${esc(L(lang, 'خط واحد للمشروع كله: Cairo، مستضاف من السيرفر نفسه (مفيش CDN). السلّم ده هو المستخدم في الموقع والتطبيق، والعربي بيتقاس على نفس السطر مع اللاتيني والأرقام.', 'One family for the whole product: Cairo, served from this server and never from a CDN. This is the ramp the site and the app use, with Arabic measured on the same line as Latin and digits.'))}</p>
    <div class="lab-type">
      ${ramp}
    </div>
    <div class="lab-weights">${weights}</div>
    <div class="lab-nums">
      <span class="tnum">248,500.00 · tabular</span>
      <span class="prop">248,500.00 · proportional</span>
      <span class="tnum">1,234,567.89</span>
    </div>
  </section>

  <section class="lab-block" id="sections">
    <span class="lab-overline">03</span>
    <h2>${esc(L(lang, 'الأقسام', 'Sections'))}</h2>
    <p>${esc(L(lang, 'كل قسم من المكتبة كما يراه الزائر، في الثيم المختار. الصفحة نفسها بتتكوّن من الأقسام دي بالترتيب، فأي تعديل في قسم بيظهر هنا وفي الصفحة مع بعض.', 'Every section of the library as a visitor sees it, in the chosen theme. A page is these sections in order, so a change to one shows here and on the page together.'))}</p>
    ${sections}
  </section>
</main>
<script src="/static/motion.js" defer></script>
</body>
</html>`;
}
