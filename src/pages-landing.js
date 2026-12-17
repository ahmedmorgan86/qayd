// The public landing page. A stranger who lands on Qayd gets this, not a sign-in form: what it is,
// who it is for, what it does, what it costs, and two ways in.
//
// The motion is an enhancement and never the page itself. The markup is the whole page: every
// section, every figure and every link is there and readable before any script runs. The inline
// script only adds a class that lets the stylesheet animate what is already on screen, and the
// stylesheet only animates when that class is present and the person has not asked for reduced
// motion. A page that only exists when its animation runs is the failure this is built to avoid.
import { PLANS } from './plans.js';
import { L, dir } from './i18n.js';
import { CSS, HEAD_ICONS, esc, THEMES } from './ui.js';

// What Qayd actually does today, in the owner's voice: short Egyptian Arabic, and nothing we
// cannot point at in the product. No customers, no logos, no testimonials, no invented numbers.
const FEATURES = [
  {
    ar: 'فاتورة إلكترونية للمصلحة',
    en: 'E-invoicing to the authority',
    bodyAr: 'فاتورة بضريبة وصنف وخصم، ومعاها الإرسال لمصلحة الضرائب. لو الإرسال مقفول، الشغل كله بيمشي عادي والفاتورة بتطلع ورقية من غير ما تقف على حاجة.',
    bodyEn: 'An invoice with VAT, items and discount, and the submission to the Egyptian Tax Authority. With submission switched off, everything still works and the invoice prints without waiting on anything.',
  },
  {
    ar: 'مخزون على الفروع',
    en: 'Stock across branches',
    bodyAr: 'حركة صنف داخلة وخارجة على الفرع، ورصيد كل فرع في مكانه، والبيع بيخصم من مخزون الفرع اللي بعت منه.',
    bodyEn: 'Stock movements in and out per branch, each branch with its own balance, and a sale takes from the branch it was made in.',
  },
  {
    ar: 'عملاء وموردون',
    en: 'Customers and suppliers',
    bodyAr: 'كل طرف برقم تسجيله الضريبي، ورصيده، وفواتيره، وإشعاراته الدائنة.',
    bodyEn: 'Every party with its tax registration, its balance, its invoices and its credit notes.',
  },
  {
    ar: 'رواتب',
    en: 'Payroll',
    bodyAr: 'مرتّب شهري بقيده، وضريبة كسب العمل والتأمينات على طريقة القانون المصري.',
    bodyEn: 'A monthly payroll that posts its own entry, with income tax and social insurance worked the Egyptian way.',
  },
  {
    ar: 'الإقرار الضريبي',
    en: 'The VAT return',
    bodyAr: 'إقرار الشهر من الفواتير نفسها، مش من ورقة تانية، ومعاه مواعيد التقديم.',
    bodyEn: 'The month’s return built from the invoices themselves, not from a second sheet, with the filing deadline beside it.',
  },
  {
    ar: 'القوائم المالية',
    en: 'The statements',
    bodyAr: 'ميزان المراجعة، قائمة الدخل، والميزانية — كلها من القيود المرحّلة، وكل قيد فيها لا يُعدّل بعد ترحيله.',
    bodyEn: 'Trial balance, income statement and balance sheet, all from posted entries, and a posted entry is never edited afterwards.',
  },
];

const STEPS = [
  {
    ar: 'افتح حسابك',
    en: 'Open your account',
    bodyAr: 'بريد وكلمة مرور، واسم الشركة. من غير بطاقة.',
    bodyEn: 'An email, a password and your company name. No card.',
  },
  {
    ar: 'ظبّط بياناتك',
    en: 'Set up your details',
    bodyAr: 'رقم التسجيل الضريبي، كود النشاط، الفروع، والضريبة.',
    bodyEn: 'Tax registration, activity code, branches and VAT.',
  },
  {
    ar: 'ابدأ تفوتر',
    en: 'Start invoicing',
    bodyAr: 'أول فاتورة بتترحّل بقيدها معاها، وبتظهر في التقارير في نفس اللحظة.',
    bodyEn: 'Your first invoice posts its entry with it and shows in the reports the same moment.',
  },
];

// Two figures, both true and both countable: the number of things the product does, and the
// general VAT rate in Egypt. There was a third - "nothing waits on the authority" - and it went,
// because with submission switched off an invoice genuinely does wait, and the card below says so
// in plain words. Two sentences on one page cannot disagree about the same thing.
const FIGURES = [
  { value: 6, suffix: '', ar: 'وحدات شغّالة', en: 'working modules' },
  { value: 14, suffix: '%', ar: 'ضريبة القيمة المضافة', en: 'VAT, the general rate' },
];

export function landingPage({ lang, theme }) {
  const ar = lang === 'ar';
  const d = dir(lang);
  const th = THEMES.includes(theme) ? theme : 'console';
  const L10 = (a, b) => esc(ar ? a : b);

  const features = FEATURES.map((f) => `<article class="lp-feat">
        <h3>${L10(f.ar, f.en)}</h3>
        <p>${L10(f.bodyAr, f.bodyEn)}</p>
      </article>`).join('');

  const steps = STEPS.map((s, i) => `<li class="lp-step">
        <span class="lp-num mono" aria-hidden="true">${i + 1}</span>
        <div><h3>${L10(s.ar, s.en)}</h3><p>${L10(s.bodyAr, s.bodyEn)}</p></div>
      </li>`).join('');

  const figures = FIGURES.map((f) => `<div class="lp-fig">
        <b class="mono" data-count="${f.value}" data-suffix="${esc(f.suffix)}">${f.value}${esc(f.suffix)}</b>
        <span>${L10(f.ar, f.en)}</span>
      </div>`).join('');

  // The price is the product's own record, read from the plans, never typed on this page.
  const plans = PLANS.map((p) => `<div class="lp-plan">
        <div class="lp-plan-name">${esc(ar ? p.nameAr : p.nameEn)}</div>
        <div class="lp-plan-price"><b class="mono">${p.egpPerMonth.toLocaleString('en-US')}</b><span>${L10('جنيه / شهر', 'EGP / month')}</span></div>
        <div class="lp-plan-blurb">${esc(ar ? p.blurbAr : p.blurbEn)}</div>
      </div>`).join('');

  return `<!doctype html>
<html lang="${lang}" dir="${d}" data-theme="${th}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${HEAD_ICONS}
<title>${esc(ar ? 'قيد · نظام محاسبة وفاتورة إلكترونية للمنشآت المصرية' : 'Qayd · Accounting and e-invoicing for Egyptian businesses')}</title>
<meta name="description" content="${esc(ar
    ? 'قيد نظام محاسبة وERP للمنشآت المصرية: فواتير متوافقة مع مصلحة الضرائب، مخزون على الفروع، رواتب، ضريبة، وقوائم مالية.'
    : 'Qayd is an accounting and ERP system for Egyptian businesses: invoices that work with the Egyptian Tax Authority, stock across branches, payroll, VAT and financial statements.')}">
<style>${CSS}
.lp{max-width:1080px;margin:0 auto;padding:0 var(--s3)}
.lp-head{display:flex;align-items:center;justify-content:space-between;gap:var(--s2);padding:var(--s2) 0;flex-wrap:wrap}
.lp-brand{display:flex;align-items:center;gap:var(--s1);text-decoration:none}
.lp-brand .mark{width:32px;height:32px;background:currentColor;color:var(--brand);display:block;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;mask:url('/static/qayd-mark.svg') center/contain no-repeat}
.lp-brand b{font-size:var(--fs-xl);font-weight:var(--w-display);color:var(--ink)}
.lp-nav{display:flex;align-items:center;gap:var(--s2);flex-wrap:wrap}
.lp-nav a{color:var(--muted);text-decoration:none;font-size:var(--fs-sm)}
.lp-nav a:hover{color:var(--ink)}
/* A button in the navigation keeps the button's own ink: the link colour above would paint the
   label the same grey as the surface it sits on. */
.lp-nav a.btn{color:var(--brand-ink)}
.lp-nav a.btn.ghost{color:var(--brand)}
.lp-hero{padding:var(--s4) 0 var(--s3)}
.lp-hero h1{margin:0 0 var(--s2);font-size:clamp(28px,6vw,48px);line-height:var(--lh-1);letter-spacing:var(--ls-title);font-weight:var(--w-display);color:var(--ink)}
.lp-hero p{margin:0 0 var(--s3);max-width:60ch;font-size:var(--fs-md);line-height:var(--lh-3);color:var(--muted)}
.lp-cta{display:flex;gap:var(--s1);flex-wrap:wrap}
.lp-cta .btn{padding:var(--s1) var(--s2)}
.lp-figs{display:grid;grid-template-columns:repeat(2,1fr);gap:var(--s2);padding:var(--s3) 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.lp-fig b{display:block;font-size:clamp(24px,5vw,34px);font-weight:var(--w-display);color:var(--ink);line-height:var(--lh-1)}
.lp-fig span{display:block;margin-top:var(--s1);color:var(--muted);font-size:var(--fs-sm)}
.lp-sec{padding:var(--s4) 0}
.lp-sec h2{margin:0 0 var(--s2);font-size:clamp(20px,3.4vw,28px);font-weight:var(--w-display);color:var(--ink);letter-spacing:var(--ls-title)}
.lp-sec .lp-lead{margin:0 0 var(--s3);color:var(--muted);max-width:62ch}
.lp-feats{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:var(--s2)}
.lp-feat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:var(--s2)}
.lp-feat h3{margin:0 0 var(--s1);font-size:var(--fs-md);font-weight:var(--w-bold);color:var(--ink)}
.lp-feat p{margin:0;color:var(--muted);font-size:var(--fs-sm);line-height:var(--lh-3)}
.lp-steps{list-style:none;margin:0;padding:0;display:grid;gap:var(--s2)}
.lp-step{display:flex;gap:var(--s2);align-items:flex-start}
.lp-num{flex:0 0 32px;width:32px;height:32px;border-radius:50%;border:1px solid var(--line-strong);
  display:grid;place-items:center;color:var(--brand);font-size:var(--fs-sm)}
.lp-step h3{margin:0 0 var(--s1);font-size:var(--fs-md);font-weight:var(--w-bold);color:var(--ink)}
.lp-step p{margin:0;color:var(--muted);font-size:var(--fs-sm)}
.lp-plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--s2)}
.lp-plan{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:var(--s2)}
.lp-plan-name{font-size:var(--fs-md);font-weight:var(--w-bold);color:var(--ink)}
.lp-plan-price{display:flex;align-items:baseline;gap:var(--s1);margin:var(--s1) 0}
.lp-plan-price b{font-size:var(--fs-xl);font-weight:var(--w-display);color:var(--ink)}
.lp-plan-price span{color:var(--muted);font-size:var(--fs-sm)}
.lp-plan-blurb{color:var(--muted);font-size:var(--fs-sm)}
.lp-more{display:inline-block;margin-top:var(--s2);color:var(--brand);text-decoration:none;font-size:var(--fs-sm)}
.lp-close{padding:var(--s4) 0;text-align:center}
.lp-close h2{margin:0 0 var(--s2)}
.lp-foot{border-top:1px solid var(--line);padding:var(--s2) 0 var(--s3);color:var(--muted);font-size:var(--fs-xs);
  display:flex;justify-content:space-between;gap:var(--s2);flex-wrap:wrap}
.lp-foot a{color:var(--muted)}
@media (max-width:717px){
  .lp-figs{grid-template-columns:1fr;gap:var(--s1)}
  .lp-fig{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s1);padding:var(--s1) 0}
  .lp-fig span{margin:0}
  .lp-hero{padding:var(--s3) 0 var(--s2)}
}
/* Motion, and only when there is a script to drive it and no request to leave it out. */
.js .reveal{opacity:0;transform:translateY(10px)}
.js .reveal.in{opacity:1;transform:none;transition:opacity .45s ease-out,transform .45s ease-out}
@media (prefers-reduced-motion:reduce){
  .js .reveal,.js .reveal.in{opacity:1;transform:none;transition:none}
  html{scroll-behavior:auto}
}
@media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
</style>
</head>
<body>
<div class="lp">
  <header class="lp-head">
    <a class="lp-brand" href="/"><span class="mark" aria-hidden="true"></span><b>${L10('قيد', 'Qayd')}</b></a>
    <nav class="lp-nav" aria-label="${L10('روابط الصفحة', 'Page links')}">
      <a href="#what">${L10('بيعمل إيه', 'What it does')}</a>
      <a href="#how">${L10('بيشتغل إزاي', 'How it works')}</a>
      <a href="#price">${L10('السعر', 'Price')}</a>
      <a class="btn" href="/signin">${L10('ادخل على حسابك', 'Sign in')}</a>
    </nav>
  </header>

  <section class="lp-hero">
    <h1>${L10('دفاتر شركتك، وفاتورة إلكترونية، في مكان واحد.', 'Your books and your e-invoices, in one place.')}</h1>
    <p>${L10(
      'قيد نظام محاسبة وERP للمنشآت المصرية. بتفوت من نفس الدفاتر: فواتير متوافقة مع مصلحة الضرائب، مخزون على الفروع، عملاء وموردين، رواتب، ضريبة، وقوائم مالية.',
      'Qayd is an accounting and ERP system for Egyptian businesses. Everything comes out of the same books: invoices that work with the Egyptian Tax Authority, stock across branches, customers and suppliers, payroll, VAT and the financial statements.')}</p>
    <div class="lp-cta">
      <a class="btn" href="/signup">${L10('ابدأ الآن', 'Start now')}</a>
      <a class="btn ghost" href="/signin">${L10('عندي حساب', 'I have an account')}</a>
    </div>
  </section>

  <section class="lp-figs" aria-label="${L10('أرقام عن قيد', 'Qayd in numbers')}">
    ${figures}
  </section>

  <section class="lp-sec reveal" id="what">
    <h2>${L10('بيعمل إيه', 'What it does')}</h2>
    <p class="lp-lead">${L10('ستة أشياء كلها من نفس القيود: مفيش ورقة تانية تتظبط لوحدها، ومفيش رقم بيتحسب مرتين.', 'Six things, all from the same entries: no second sheet to keep in step, and no number worked out twice.')}</p>
    <div class="lp-feats">${features}</div>
  </section>

  <section class="lp-sec reveal" id="how">
    <h2>${L10('بيشتغل إزاي', 'How it works')}</h2>
    <ol class="lp-steps">${steps}</ol>
  </section>

  <section class="lp-sec reveal" id="price">
    <h2>${L10('السعر', 'Price')}</h2>
    <p class="lp-lead">${L10('ثلاث خطط، شهريًا، والتفاصيل كلها في صفحة الأسعار.', 'Three plans, monthly, with the full detail on the pricing page.')}</p>
    <div class="lp-plans">${plans}</div>
    <a class="lp-more" href="/pricing">${L10('تفاصيل الخطط', 'The plans in detail')}</a>
  </section>

  <section class="lp-close reveal">
    <h2>${L10('ابدأ بدفاترك النهاردة', 'Start with your books today')}</h2>
    <div class="lp-cta" style="justify-content:center">
      <a class="btn" href="/signup">${L10('افتح حساب', 'Open an account')}</a>
      <a class="btn ghost" href="/signin">${L10('ادخل على حسابك', 'Sign in')}</a>
    </div>
  </section>

  <footer class="lp-foot">
    <span>${L10('قيد · نظام محاسبة وفاتورة إلكترونية للمنشآت المصرية', 'Qayd · accounting and e-invoicing for Egyptian businesses')}</span>
    <span><a href="/pricing">${L10('الأسعار', 'Pricing')}</a></span>
  </footer>
</div>
<script>
// The page is complete before this runs. This only lets the stylesheet animate what is already
// there, and it hands the whole page back if anything about the animation cannot be done.
(function () {
  var root = document.documentElement;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.classList.add('js');
  var items = [].slice.call(document.querySelectorAll('.reveal'));
  if (!items.length) return;
  var show = function (el) { el.classList.add('in'); };
  var all = function () { items.forEach(show); };
  // A plain geometry check on scroll, not an observer: it cannot miss the last section on the page,
  // and anything already on screen is shown before the first paint of the animation.
  var check = function () {
    var vh = window.innerHeight || 800;
    items.forEach(function (el) {
      if (el.classList.contains('in')) return;
      var r = el.getBoundingClientRect();
      if (r.top < vh - 40 && r.bottom > 0) show(el);
    });
  };
  check();
  window.addEventListener('load', check);
  setTimeout(check, 300);
  window.addEventListener('scroll', check, { passive: true });
  window.addEventListener('resize', check);
  // The safety net: if anything above never runs for any reason, the page is shown anyway.
  setTimeout(all, 1500);
  // The figures count up to the number printed in the markup, which is the number the page keeps
  // if this never runs.
  [].forEach.call(document.querySelectorAll('[data-count]'), function (el) {
    var target = Number(el.getAttribute('data-count'));
    var suffix = el.getAttribute('data-suffix') || '';
    if (!isFinite(target) || target === 0) return;
    var done = false;
    var run = function () {
      if (done) return; done = true;
      var start = null;
      var step = function (ts) {
        if (start === null) start = ts;
        var p = Math.min(1, (ts - start) / 700);
        el.textContent = Math.round(target * p) + suffix;
        if (p < 1) requestAnimationFrame(step); else el.textContent = target + suffix;
      };
      requestAnimationFrame(step);
    };
    var tick = function () {
      var r = el.getBoundingClientRect();
      if (r.top < (window.innerHeight || 800) && r.bottom > 0) { run(); window.removeEventListener('scroll', tick); }
    };
    tick();
    window.addEventListener('scroll', tick, { passive: true });
    setTimeout(run, 1500);
  });
})();
</script>
</body>
</html>`;
}
