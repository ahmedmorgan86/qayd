// The public landing page: the front door for someone who has no account.
//
// The page is assembled from the section library in src/sections.js: the hero, the feature grid,
// the three steps, the plan cards, the closing band and the footer are named parts, and this file
// is the shell around them - the document head, the metadata, and the list of sections in order.
// A section is changed in one place and every page built from it follows.
//
// What stays from the previous version is the discipline underneath it: every word, every section
// and every link is in the markup, so the page is complete before any script runs; the one figure
// in the hero is a rate from the law, printed not counted; and nothing is claimed that the product
// cannot show - no customers, no logos, no testimonials, and no feature sold as working when the
// plans call it coming.
import { dir } from './i18n.js';
import { esc, HEAD_ICONS } from './ui.js';
import { PUBLIC_CSS, BRAND_SPRITE, PUBLIC_THEME_CSS } from './public-ui.js';
import { publicNav, composeSections } from './sections.js';

// The landing page is these sections, in this order. Reordering the page is reordering this list.
export const LANDING_SECTIONS = ['hero', 'features', 'steps', 'pricing', 'close', 'footer'];

export function landingPage({ lang, theme = 'console-light', origin = '' }) {
  const ar = lang === 'ar';
  const d = dir(lang);
  const L10 = (a, b) => esc(ar ? a : b);

  return `<!doctype html>
<html lang="${lang}" dir="${d}" data-theme="${theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${HEAD_ICONS}
<meta name="theme-color" content="#102823">
<title>${L10('قيد · نظام محاسبة وفاتورة إلكترونية للمنشآت المصرية', 'Qayd · accounting and e-invoicing for Egyptian businesses')}</title>
<meta name="description" content="${L10(
    'قيد نظام محاسبة وERP للمنشآت المصرية: دليل حسابات وقيود، فواتير بضريبة، مخزون على الفروع، عملاء وموردون، إقرار ضريبي وقوائم مالية من نفس القيود.',
    'Qayd is an accounting and ERP system for Egyptian businesses: chart of accounts and entries, invoices with VAT, stock across branches, customers and suppliers, the VAT return and financial statements, all from the same entries.')}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="QAYD">
<meta property="og:title" content="${L10('قيد — أعمالك أوضح', 'Qayd — finance, made clear')}">
<meta property="og:description" content="${L10('نظام محاسبة وفاتورة إلكترونية للمنشآت المصرية.', 'Accounting and e-invoicing for Egyptian businesses.')}">
<!-- A link preview is read at about five hundred pixels wide, so the picture is the landing page itself
     with its tagline, not the dashboard: real figures shrink to unreadable, and a picture of figures
     gets taken for someone's real books. The image is a screenshot of this page at 1200x630, taken with
     the demo books and stored as public/static/qayd-og-1200x630.png. The URL is absolute because
     several previewers ignore a relative one. -->
<meta property="og:image" content="${esc(origin)}/static/qayd-og-1200x630.png">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${L10('صفحة قيد الأولى: أعمالك أوضح. وأرقامك تحت السيطرة.', 'The Qayd landing page: finance, made clear.')}">
<meta property="og:url" content="${esc(origin)}/landing">
<meta property="og:locale" content="${lang === 'en' ? 'en_US' : 'ar_EG'}">
<meta property="og:locale:alternate" content="${lang === 'en' ? 'ar_EG' : 'en_US'}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(origin)}/static/qayd-og-1200x630.png">
<link rel="canonical" href="/landing">
<style>${PUBLIC_CSS}${PUBLIC_THEME_CSS}
/* The figure under the hero, drawn quietly: it is context, not a headline. */
.figures{display:flex;justify-content:center;gap:var(--sp-5);flex-wrap:wrap;margin-top:var(--sp-6);
  color:var(--muted);font-size:var(--t-13)}
.figures span{display:inline-flex;align-items:baseline;gap:6px}
.figures b{color:var(--ink);font-size:var(--t-15);font-weight:700}
.figures span + span{border-inline-start:1px solid var(--line);padding-inline-start:var(--sp-5)}
@media(max-width:680px){.figures{gap:var(--sp-3)}.figures span + span{padding-inline-start:var(--sp-3)}}
</style>
</head>
<body>
${BRAND_SPRITE}
${publicNav({ lang, current: '/landing', next: '/landing' })}
<main>
${composeSections(['hero', 'features', 'steps', 'pricing', 'close'], { lang, theme })}
</main>
${composeSections(['footer'], { lang, theme })}
<script src="/static/motion.js" defer></script>
</body>
</html>`;
}
