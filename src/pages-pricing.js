// The pricing page, on the public design system. It reads the plans from src/plans.js and
// types no price of its own: a price is edited in one place or it drifts between two pages.
//
// What a card lists is what works on the site today. Anything not built sits under its own
// "coming" heading below the grid, with the plan it will land in, so nothing on this page
// reads as part of what a plan buys.
import { PLANS, subscriptionTerms, priceParts, annualLabel, seatLabel } from './plans.js';
import { PUBLIC_CSS, BRAND_SPRITE, PUBLIC_THEME_CSS } from './public-ui.js';
import { esc, HEAD_ICONS } from './ui.js';

export function pricingPage({ lang, theme = 'console-light' }) {
  const ar = lang === 'ar';
  const L = (a, e) => (ar ? a : e);
  const d = ar ? 'rtl' : 'ltr';

  const plans = PLANS.map((p) => {
    const feats = (ar ? p.featuresAr : p.featuresEn).map((x) => `<li>${esc(x)}</li>`).join('');
    const hot = p.code === 'growth';
    const annual = annualLabel(p, lang);
    const parts = priceParts(p, lang);
    return `<article class="price${hot ? ' highlight' : ''}">
          ${hot ? `<span class="tag">${L('للشركات النامية', 'For growing companies')}</span>` : ''}
          <h3>${esc(ar ? p.nameAr : p.nameEn)}</h3>
          <p>${esc(ar ? p.blurbAr : p.blurbEn)}</p>
          <div class="amount">${esc(parts.amount)}${parts.unit ? ` <small>${esc(parts.unit)}</small>` : ''}</div>
          ${annual ? `<div class="annual">${esc(annual)}</div>` : ''}
          <ul>${feats}</ul>
          <a class="btn${hot ? '' : ' light'}" href="/signup?plan=${esc(p.code)}">${L('ابدأ الآن', 'Start now')}</a>
        </article>`;
  }).join('\n        ');

  const coming = PLANS.flatMap((p) => (ar ? p.comingAr : p.comingEn).map((f) => ({ f, plan: ar ? p.nameAr : p.nameEn })));
  const comingList = coming.length
    ? `<section class="wrap coming-block">
      <h2>${L('قادم', 'Coming')}</h2>
      <p>${L('تحت العنوان ده حاجات مش متاحة في أي باقة دلوقتي — مش في المبتدئ ولا النمو ولا الاحترافي. كل سطر بيقول اللي ناقصه، وأول ما يشتغل بينزل في الاحترافي.', 'Nothing under this heading is available in any plan today — not Starter, not Growth, not Pro. Each line says what it is waiting for; each one lands in Pro when it works.')}</p>
      <ul>${coming.map((c) => `<li>${esc(c.f)}</li>`).join('')}</ul>
    </section>`
    : '';

  return `<!doctype html>
<html lang="${lang}" dir="${d}" data-theme="${theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${HEAD_ICONS}
<meta name="theme-color" content="#102823">
<title>${L('الأسعار · قيد', 'Pricing · Qayd')}</title>
<meta name="description" content="${L('ثلاث خطط شهرية بالجنيه المصري لنظام محاسبة وفاتورة إلكترونية للمنشآت المصرية.', 'Three monthly plans in Egyptian pounds for accounting and e-invoicing in Egypt.')}">
<link rel="canonical" href="/pricing">
<style>${PUBLIC_CSS}${PUBLIC_THEME_CSS}
/* .wrap is named too: on this page the bare .pub-hero rule did not survive the stylesheet the
   theme is concatenated into, so the hero carried no vertical padding at all. */
.wrap.pub-hero{padding:var(--sp-10) 38px var(--sp-8);text-align:center}
.wrap.pub-hero .pub-note{margin:var(--sp-5) auto 0}
.pub-hero h1{margin:0 0 var(--sp-2);font-size:var(--t-35);font-weight:700;letter-spacing:-.02em;color:var(--ink)}
/* The terms note under the hero is a .pub-note and keeps its own size and gap: the hero rule
   used to match it too, which set its margin to zero and ran its last line into the cards. */
.pub-hero>p:not(.pub-note){margin:0 auto;max-width:56ch;color:var(--muted);font-size:var(--t-15)}
.pub-note{max-width:64ch;margin:var(--sp-5) auto 0;color:var(--muted);font-size:var(--t-13);text-align:center}
.price-note{max-width:64ch;margin:var(--sp-3) auto 0;color:var(--muted);font-size:var(--t-13);text-align:center}
.coming-block{margin-top:var(--sp-8)}
.coming-block h2{font-size:var(--t-20);margin:0 0 var(--sp-2);color:var(--ink)}
.coming-block p{margin:0 0 var(--sp-3);color:var(--muted);font-size:var(--t-14);max-width:64ch}
.coming-block ul{list-style:none;padding:0;margin:0;display:grid;gap:var(--sp-2)}
.coming-block li{font-size:var(--t-14);color:var(--ink)}
.coming-block .soon{margin-inline-start:var(--sp-2);color:var(--ink-2);background:none;border:0;padding:0;font-size:var(--t-xs)}
.pub-foot{margin-top:var(--sp-10);padding:var(--sp-6) 0;border-top:1px solid var(--line);
  display:flex;gap:var(--sp-4);flex-wrap:wrap;justify-content:space-between;color:var(--muted);font-size:var(--t-13)}
.pub-foot a{color:var(--green);font-weight:600}
</style>
</head>
<body>
${BRAND_SPRITE}
<header class="wrap">
  <nav class="nav" aria-label="${L('التنقل الرئيسي', 'Main navigation')}">
    <a class="brand" href="/landing" aria-label="${L('قيد — الصفحة الرئيسية', 'Qayd — home')}">
      <span class="mark"><i aria-hidden="true"></i></span>
      <span>${L('قيد', 'QAYD')}${ar ? '<small>QAYD</small>' : ''}</span>
    </a>
    <div class="lp-nav">
      <a href="/landing#what">${L('المزايا', 'Features')}</a>
      <a href="/landing#how">${L('كيف يعمل', 'How it works')}</a>
      <a href="/pricing" aria-current="page">${L('الأسعار', 'Pricing')}</a>
      <a href="/signin">${L('تسجيل الدخول', 'Sign in')}</a>
    </div>
    <div class="actions">
      <a class="lang" href="/lang/${ar ? 'en' : 'ar'}?next=/pricing" hreflang="${ar ? 'en' : 'ar'}">${L('English', 'العربية')}</a>
      <a class="btn small" href="/signup">${L('ابدأ الآن', 'Start now')}</a>
    </div>
  </nav>
</header>
<main>
  <section class="wrap pub-hero">
    <h1>${L('أسعار واضحة.', 'Straight pricing.')}</h1>
    <p>${L('ثلاث خطط شهرية بالجنيه المصري، من غير بطاقة بنكية.', 'Three monthly plans in Egyptian pounds, with no card.')}</p>
    <p class="pub-note">${esc(subscriptionTerms(lang))}</p>
  </section>
  <section class="wrap">
    <div class="pricing">
        ${plans}
    </div>
    <p class="pub-note">${L('ما يظهر داخل كل خطة هو ما يعمل على الموقع اليوم.', 'What each plan lists is what works on the site today.')}</p>
    <!-- Two lines a person deciding needs, and both are facts rather than persuasion: the trial is
         free and asks for no card, and the opening balances can be brought in from a sheet that
         the product already reads (src/import.js). Nothing is called a gift here unless it is
         something the customer actually receives. -->
    <p class="price-note">${L('التجربة 14 يوم مجانًا، من غير بيانات دفع.', 'The 14-day trial is free, with no payment details.')}</p>
    <p class="price-note">${L('وترحيل الأرصدة الافتتاحية من شيت: بنعمله معاك، من غير مقابل.', 'Opening balances from a sheet: we do that with you, at no charge.')}</p>
    <p class="price-note">${esc(seatLabel(lang))}</p>
    <p class="price-note">${L('مسير الرواتب بيترحّل بعد ما الشركة تأكد نسبة التأمينات بتاعتها.', 'A payroll run posts after the company confirms its own insurance rate.')}</p>
  </section>
  ${comingList}
</main>
<footer class="wrap">
  <div class="pub-foot">
    <span>${L('الأسعار الشهرية بالجنيه المصري.', 'Monthly prices in Egyptian pounds.')}</span>
    <span><a href="/signin">${L('لديك حساب؟ الدخول', 'Already have an account? Sign in')}</a></span>
  </div>
</footer>
</body>
</html>`;
}
