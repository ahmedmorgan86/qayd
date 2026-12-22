// The public landing page: the front door for someone who has no account.
//
// The layout and the palette come from the owner's own prototype, which is the visual source of
// truth for this redesign. What stays from the previous version is the discipline underneath it:
// every word, every section and every link is in the markup, so the page is complete before any
// script runs; the one figure in the hero is a rate from the law, printed not counted; and
// nothing is claimed that the product cannot show - no customers, no logos, no testimonials, and
// no feature sold as working when the plans call it coming.
import { PLANS, TRIAL_DAYS, priceParts, annualLabel } from './plans.js';
import { dir } from './i18n.js';
import { esc, HEAD_ICONS } from './ui.js';
import { PUBLIC_CSS, BRAND_SPRITE, PUBLIC_THEME_CSS } from './public-ui.js';

// What Qayd does today, in the owner's voice. No card carries a "coming" badge: the modules in
// this section exist. Where something inside one is gated, the card says which part and why, in
// the product's own terms - a rate table waiting on an official source is a fact about the rate
// table, not evidence that the module is missing.
const FEATURES = [
  {
    icon: 'q-doc',
    ar: 'فاتورة إلكترونية للمصلحة',
    en: 'E-invoicing to the authority',
    bodyAr: 'فاتورة بضريبة وصنف وخصم بمواصفات المصلحة، تتطبع ورقية أو PDF من المتصفح. الفاتورة شغّالة من غير أي ربط بالمصلحة. الإرسال المباشر لسه مش شغّال: محتاج بيانات اعتماد من المصلحة، ومحدش جرّبه على النظام الحقيقي لحد الآن.',
    bodyEn: 'An invoice with VAT, items and a discount in the authority’s own structure, printed on paper or as a PDF from the browser. The invoice works with no authority link at all. Direct submission is not working yet: it needs credentials from the authority, and it has not been run against the real system.',
  },
  {
    icon: 'q-box',
    ar: 'مخزون على الفروع',
    en: 'Stock across branches',
    bodyAr: 'حركة الصنف داخلة وخارجة على الفرع، ورصيد كل فرع في مكانه، والبيع بيخصم من مخزون الفرع اللي بعت منه.',
    bodyEn: 'Stock movements in and out per branch, each branch with its own balance, and a sale takes from the branch it was made in.',
  },
  {
    icon: 'q-people',
    ar: 'عملاء وموردون',
    en: 'Customers and suppliers',
    bodyAr: 'كل طرف برقم تسجيله الضريبي، وبياناته، وفواتيره، وإشعاراته الدائنة.',
    bodyEn: 'Every party with its tax registration, its details, its invoices and its credit notes.',
  },
  {
    icon: 'q-chart',
    ar: 'الإقرار الضريبي',
    en: 'The VAT return',
    bodyAr: 'إقرار الشهر من الفواتير نفسها، مش من ورقة تانية، ومعاه مواعيد التقديم.',
    bodyEn: 'The month’s return built from the invoices themselves, not from a second sheet, with the filing deadline beside it.',
  },
  {
    icon: 'q-book',
    ar: 'القوائم المالية',
    en: 'The statements',
    bodyAr: 'ميزان المراجعة وقائمة الدخل والميزانية، كلها من القيود المرحّلة، وكل قيد فيها لا يُعدّل بعد ترحيله.',
    bodyEn: 'Trial balance, income statement and balance sheet, all from posted entries, and a posted entry is never edited afterwards.',
  },
  {
    icon: 'q-wallet',
    ar: 'الرواتب ومسير الرواتب',
    en: 'Payroll and payslips',
    // The module is built and its rates are read from the law: income tax from Law 7 of 2024 and
    // the insurance shares from Law 148 of 2019 Article 19 (src/payroll.js, PAYROLL_RATES). A run
    // posts one balanced entry once the company confirms its own insurance rate, which is a step
    // on the payroll screen, so the card says that step and nothing about waiting.
    bodyAr: 'مسيّر مرتب شهري بيترحّل بقيد واحد في الدفاتر، بضريبة كسب العمل والتأمينات. جدول الضريبة من قانون 7 لسنة 2024، وحصة التأمينات من قانون 148 لسنة 2019، والمسيّر بيترحّل بعد ما الشركة تأكد نسبتها في شاشة الرواتب.',
    bodyEn: 'A monthly payroll run posts one entry to the books, with income tax and social insurance. The tax table is read from Law 7 of 2024 and the insurance shares from Law 148 of 2019, and a run posts once the company confirms its own rate on the payroll screen.',
  },
];

const STEPS = [
  {
    ar: 'أنشئ حساب شركتك',
    en: 'Create your company',
    bodyAr: 'بريد وكلمة مرور واسم الشركة، بدون بطاقة بنكية.',
    bodyEn: 'An email, a password and your company name. No card.',
  },
  {
    ar: 'جهّز مساحة العمل',
    en: 'Set up the workspace',
    bodyAr: 'رقم التسجيل الضريبي، كود النشاط، الفروع، والضريبة.',
    bodyEn: 'Tax registration, activity code, branches and VAT.',
  },
  {
    ar: 'ابدأ إدارة حساباتك',
    en: 'Start running the books',
    bodyAr: 'أول فاتورة بترحّل قيدها معاها، وبتظهر في التقارير في نفس اللحظة.',
    bodyEn: 'Your first invoice posts its entry with it and shows in the reports the same moment.',
  },
];

// The sidebar of the product preview. It is an illustration of the real navigation, not a link
// list, so the items are spans: nothing here navigates anywhere.
const PREVIEW_NAV = [
  { icon: 'q-home', ar: 'نظرة عامة', en: 'Overview', active: true },
  { icon: 'q-doc', ar: 'الفواتير', en: 'Invoices' },
  { icon: 'q-book', ar: 'المحاسبة', en: 'Accounting' },
  { icon: 'q-box', ar: 'المخزون', en: 'Inventory' },
  { icon: 'q-people', ar: 'العملاء والموردون', en: 'Customers' },
  { icon: 'q-chart', ar: 'التقارير', en: 'Reports' },
  { icon: 'q-settings', ar: 'الإعدادات', en: 'Settings' },
];

export function landingPage({ lang, theme = 'console-light', origin = '' }) {
  const ar = lang === 'ar';
  const d = dir(lang);
  const L10 = (a, b) => esc(ar ? a : b);
  const t = (a, b) => (ar ? a : b);

  const features = FEATURES.map((f) => `<article class="feature">
          <div class="feature-icon"><svg class="ico" aria-hidden="true" focusable="false"><use href="#${f.icon}"/></svg></div>
          <h3>${L10(f.ar, f.en)}</h3>
          <p>${L10(f.bodyAr, f.bodyEn)}${f.soon && f.extraAr ? ` ${L10(f.extraAr, f.extraEn)} <span class="soon">${L10('قريبًا', 'Coming soon')}</span>.` : ''}</p>
        </article>`).join('\n        ');

  const steps = STEPS.map((s, i) => `<article class="step">
          <strong>${String(i + 1).padStart(2, '0')}</strong>
          <h3>${L10(s.ar, s.en)}</h3>
          <p>${L10(s.bodyAr, s.bodyEn)}</p>
        </article>`).join('\n        ');

  // The price, the name and the feature list are the product's own record, read from the plans.
  // Nothing on this page types a price of its own.
  const plans = PLANS.map((p) => {
    const feats = (ar ? p.featuresAr : p.featuresEn).map((x) => `<li>${esc(x)}</li>`).join('');
    const coming = (ar ? p.comingAr : p.comingEn).map((x) => `<li>${esc(x)} <span class="soon">${L10('قريبًا', 'Coming soon')}</span></li>`).join('');
    const hot = p.code === 'growth';
    return `<article class="price${hot ? ' highlight' : ''}">
          ${hot ? `<span class="tag">${L10('للشركات النامية', 'For growing companies')}</span>` : ''}
          <h3>${esc(ar ? p.nameAr : p.nameEn)}</h3>
          <p>${esc(ar ? p.blurbAr : p.blurbEn)}</p>
          <div class="amount">${esc(priceParts(p, lang).amount)} <small>${esc(priceParts(p, lang).unit)}</small></div>
          ${annualLabel(p, lang) ? `<div class="annual">${esc(annualLabel(p, lang))}</div>` : ''}
          <ul>${feats}${coming}</ul>
          <a class="btn ${hot ? '' : 'light'}" href="/pricing">${L10('تفاصيل الخطة', 'Plan details')}</a>
        </article>`;
  }).join('\n        ');

  const previewNav = PREVIEW_NAV.map((n) => `<span class="side-item${n.active ? ' active' : ''}"><svg class="ico" aria-hidden="true" focusable="false"><use href="#${n.icon}"/></svg>${L10(n.ar, n.en)}</span>`).join('\n            ');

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
<header class="wrap">
  <nav class="nav" aria-label="${L10('التنقل الرئيسي', 'Main navigation')}">
    <a class="brand" href="/landing" aria-label="${L10('قيد — الصفحة الرئيسية', 'Qayd — home')}">
      <span class="mark"><i aria-hidden="true"></i></span>
      <span>${L10('قيد', 'QAYD')}${ar ? '<small>QAYD</small>' : ''}</span>
    </a>
    <div class="lp-nav">
      <a href="#what">${L10('المزايا', 'Features')}</a>
      <a href="#how">${L10('كيف يعمل', 'How it works')}</a>
      <a href="#price">${L10('الأسعار', 'Pricing')}</a>
      <a href="/signin">${L10('تسجيل الدخول', 'Sign in')}</a>
    </div>
    <div class="actions">
      <a class="lang" href="/lang/${ar ? 'en' : 'ar'}?next=/landing" hreflang="${ar ? 'en' : 'ar'}">${L10('English', 'العربية')}</a>
      <a class="btn small" href="/signup">${L10('ابدأ الآن', 'Start now')}</a>
    </div>
  </nav>
</header>

<main>
  <section class="lp-hero">
    <div class="wrap">
      <span class="eyebrow" data-intro style="--i:0"><i class="dot" aria-hidden="true"></i> ${L10('نظام محاسبة مصمم للشركات المصرية', 'Accounting built for Egyptian businesses')}</span>
      <h1 data-intro style="--i:1">${L10('أعمالك أوضح.', 'Finance, made clear.')}<span>${L10('وأرقامك تحت السيطرة.', 'And your numbers under control.')}</span></h1>
      <p data-intro style="--i:2">${L10(
        'قيد نظام محاسبة وERP للمنشآت المصرية. أدر دفاتر شركتك وفواتيرك ومخزونك وتقاريرك المالية من منصة واحدة.',
        'Qayd is an accounting and ERP system for Egyptian businesses. Run your books, invoices, stock and reports from one place.')}</p>
      <div class="lp-cta" data-intro style="--i:3">
        <a class="btn" href="/signup">${L10('ابدأ الآن', 'Start now')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-arrow"/></svg></a>
        <a class="btn light" href="#product">${L10('استكشف النظام', 'See the system')}</a>
      </div>
      <!-- The trial length is the product's own number, not a line of copy: it is printed from
           TRIAL_DAYS, the same constant the sign-up page and the trial end date come from, so the
           page cannot promise a length the product does not give. -->
      <div class="fine" data-intro style="--i:4">${L10(
        `تجربة ${TRIAL_DAYS} يومًا، من غير بطاقة بنكية ومن غير تعاقد`,
        `${TRIAL_DAYS}-day trial, no card, no contract`)}</div>
      <div class="figures" data-intro style="--i:5">
        <!-- One figure, and it is a law rather than a tally: a module count next to six cards
             invites the question of which six, and a number that is typed by hand drifts from
             the page under it. The rate is checked against the gazette (docs/eta/vat-rate.md). -->
        <!-- The rate is printed and never counted: a number that climbs to 14 shows 0, 7 and 13
             on the way, and every one of those is a false statement about tax law. -->
        <span><b class="num">14%</b> ${L10('ضريبة القيمة المضافة', 'VAT, the general rate')}</span>
      </div>

      <div class="preview" id="product" data-intro style="--i:6">
        <div class="preview-label">
          <span>${L10('معاينة لوحة التحكم', 'A look at the dashboard')}</span>
          <span>${L10('● بيانات توضيحية', '● Illustrative data')}</span>
        </div>
        <div class="demo">
          <aside class="side">
            <div class="side-brand"><span class="mark"><i aria-hidden="true"></i></span> ${L10('قيد', 'QAYD')}</div>
            <div class="workspace">${L10('شركة النور للتجارة', 'Al Nour Trading')}<small>${L10('مساحة عمل تجريبية', 'Sample workspace')}</small></div>
            <div class="side-label">${L10('مساحة العمل', 'Workspace')}</div>
            ${previewNav}
          </aside>
          <div class="dash">
            <div class="dash-top">
              <span>${L10('مساحة العمل /', 'Workspace /')} <b>${L10('نظرة عامة', 'Overview')}</b></span>
              <span><svg class="ico" aria-hidden="true" focusable="false"><use href="#q-bell"/></svg><i class="avatar">${L10('م', 'N')}</i></span>
            </div>
            <div class="dash-heading">
              <div>
                <h2>${L10('نظرة عامة على أعمالك', 'Your business at a glance')}</h2>
                <p>${L10('ملخص الشهر الحالي', 'This month')}</p>
              </div>
              <span class="btn small"><svg class="ico" aria-hidden="true" focusable="false"><use href="#q-plus"/></svg>${L10('فاتورة جديدة', 'New invoice')}</span>
            </div>
            <div class="kpis">
              <div class="kpi"><div class="label">${L10('الإيرادات', 'Revenue')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-chart"/></svg></div><strong>248,500 <em>EGP</em></strong><small>${L10('+12.4% عن الشهر السابق', '+12.4% on last month')}</small></div>
              <div class="kpi"><div class="label">${L10('المصروفات', 'Expenses')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-wallet"/></svg></div><strong>164,200 <em>EGP</em></strong><small class="neutral">${L10('إجمالي الشهر', 'This month')}</small></div>
              <div class="kpi"><div class="label">${L10('صافي الربح', 'Net profit')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-chart"/></svg></div><strong>84,300 <em>EGP</em></strong><small>${L10('+18.2% عن الشهر السابق', '+18.2% on last month')}</small></div>
            </div>
            <div class="panels">
              <div class="panel">
                <div class="panel-head">${L10('الأداء المالي', 'Financial performance')} <em>${L10('آخر 6 أشهر', 'Last 6 months')}</em></div>
                <svg class="graph" viewBox="0 0 330 135" preserveAspectRatio="none" role="img" aria-label="${L10('أعمدة الإيرادات والمصروفات لستة أشهر', 'Revenue and expense bars for six months')}">
                  <g stroke="#e9eee9" stroke-dasharray="3 4"><path d="M0 15H330M0 47H330M0 79H330M0 111H330"/></g>
                  <g fill="#b9d9c6"><rect x="17" y="75" width="15" height="48" rx="3"/><rect x="70" y="63" width="15" height="60" rx="3"/><rect x="123" y="80" width="15" height="43" rx="3"/><rect x="176" y="55" width="15" height="68" rx="3"/><rect x="229" y="48" width="15" height="75" rx="3"/><rect x="282" y="44" width="15" height="79" rx="3"/></g>
                  <g fill="#2b8b65"><rect x="35" y="57" width="15" height="66" rx="3"/><rect x="88" y="41" width="15" height="82" rx="3"/><rect x="141" y="63" width="15" height="60" rx="3"/><rect x="194" y="30" width="15" height="93" rx="3"/><rect x="247" y="20" width="15" height="103" rx="3"/><rect x="300" y="7" width="15" height="116" rx="3"/></g>
                </svg>
                <div class="axis"><span>${L10('يوليو', 'Jul')}</span><span>${L10('أغسطس', 'Aug')}</span><span>${L10('سبتمبر', 'Sep')}</span><span>${L10('أكتوبر', 'Oct')}</span><span>${L10('نوفمبر', 'Nov')}</span><span>${L10('ديسمبر', 'Dec')}</span></div>
                <div class="legend"><span><i aria-hidden="true"></i>${L10('الإيرادات', 'Revenue')}</span><span><i aria-hidden="true"></i>${L10('المصروفات', 'Expenses')}</span></div>
              </div>
              <div class="panel">
                <div class="panel-head">${L10('أحدث الفواتير', 'Recent invoices')} <em>${L10('3 فواتير', '3 invoices')}</em></div>
                <div class="inv"><span><b>INV-1024</b><small>${L10('شركة النور', 'Al Nour')}</small></span><b>18,500</b><span class="status">${L10('مدفوعة', 'Paid')}</span></div>
                <div class="inv"><span><b>INV-1023</b><small>${L10('شركة الأفق', 'Al Ofuq')}</small></span><b>12,400</b><span class="status pending">${L10('مستحقة', 'Due')}</span></div>
                <div class="inv"><span><b>INV-1022</b><small>${L10('مجموعة المدى', 'Al Mada')}</small></span><b>9,250</b><span class="status">${L10('مدفوعة', 'Paid')}</span></div>
                <div class="note">${L10('جميع المبالغ بالجنيه المصري', 'All amounts in Egyptian pounds')}</div>
              </div>
            </div>
          </div>
        </div>
        <div class="preview-caption">${L10('تصور للواجهة — الأرقام والأسماء للعرض فقط، وليست بيانات حقيقية.', 'An illustration of the interface — the figures and names are for display only, not real data.')}</div>
      </div>
    </div>
  </section>

  <section class="section wrap" id="what">
    <div class="section-title" data-reveal>
      <span class="overline"><bdi dir="ltr">01</bdi> / ${L10('منصة واحدة، رؤية متكاملة', 'One platform, one view')}</span>
      <h2>${L10('كل ما تحتاجه لإدارة أعمالك المالية.', 'Everything you need to run the money side.')}</h2>
      <p>${L10('مفيش ملفات متفرقة ولا ورقة تانية تتظبط لوحدها: الفواتير والمخزون بيتحطّوا على نفس القيود، والتقارير المالية بتتقرأ منها.', 'No scattered files and no second sheet to keep in step: invoices and stock post to the same entries, and the financial reports read from them.')}</p>
    </div>
    <div class="features" data-reveal>
        ${features}
    </div>
  </section>

  <section class="dark-section section" id="how">
    <div class="wrap">
      <div class="section-title" data-reveal>
        <span class="overline"><bdi dir="ltr">02</bdi> / ${L10('بداية بسيطة', 'A simple start')}</span>
        <h2>${L10('من أول حساب إلى أول فاتورة.', 'From a new account to a first invoice.')}</h2>
        <p>${L10('ثلاث خطوات علشان تبدأ شغلك على قيد.', 'Three steps to get your work onto Qayd.')}</p>
      </div>
      <div class="steps">
        ${steps}
      </div>
    </div>
  </section>

  <section class="section wrap" id="price">
    <div class="section-title" data-reveal>
      <span class="overline"><bdi dir="ltr">03</bdi> / ${L10('أسعار واضحة', 'Straight pricing')}</span>
      <h2>${L10('خطة تناسب حجم أعمالك.', 'A plan that fits the size of your business.')}</h2>
      <p>${L10('ثلاث خطط شهرية بالجنيه المصري.', 'Three monthly plans in Egyptian pounds.')}</p>
    </div>
    <div class="pricing">
        ${plans}
    </div>
    <a class="plan-more" href="/pricing">${L10('مقارنة الخطط كاملة', 'Compare the plans in full')}</a>
  </section>

  <div class="wrap">
    <section class="lp-close" data-reveal>
      <div>
        <h2>${L10('جاهز تشوف أعمالك بصورة أوضح؟', 'Ready to see your business more clearly?')}</h2>
        <p>${L10('أنشئ حساب شركتك وخلّي حساباتك في مكان واحد.', 'Create your company account and keep the books in one place.')}</p>
      </div>
      <a class="btn" href="/signup">${L10('ابدأ الآن', 'Start now')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-arrow"/></svg></a>
    </section>
    <footer class="footer">
      <a class="brand" href="/landing">
        <span class="mark"><i aria-hidden="true"></i></span>
        <span>${L10('قيد', 'QAYD')}</span>
      </a>
      <nav aria-label="${L10('روابط التذييل', 'Footer links')}">
        <a href="#what">${L10('المزايا', 'Features')}</a>
        <a href="/pricing">${L10('الأسعار', 'Pricing')}</a>
        <a href="/signin">${L10('تسجيل الدخول', 'Sign in')}</a>
        <a href="/lang/${ar ? 'en' : 'ar'}?next=/landing" hreflang="${ar ? 'en' : 'ar'}">${L10('English', 'العربية')}</a>
      </nav>
      <span>${L10(`© ${new Date().getFullYear()} قيد · نظام محاسبة وفاتورة إلكترونية للمنشآت المصرية`, `© ${new Date().getFullYear()} Qayd · accounting and e-invoicing for Egyptian businesses`)}</span>
    </footer>
  </div>
</main>
<script src="/static/motion.js" defer></script>
</body>
</html>`;
}
