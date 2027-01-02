// The public site's section library.
//
// Why this file exists: a page typed out in full looks assembled rather than designed, and the
// pieces that repeat - the navigation, the plan cards, the closing band - end up written twice,
// once on the landing page and once on the pricing page, so the two drift. Here a section owns
// its markup and the anchor it answers to, and a page is the list of sections it is made of:
//
//     composeSections(['hero', 'features', 'steps', 'pricing', 'close'], { lang })
//
// The styles for each section live in the public stylesheet (src/public-ui.js) under a heading of
// the same name - hero, product preview, sections, the dark band, pricing, closing band and
// footer - so a section and its rules are found by the same word in both files.
//
// Two rules hold for every section here:
//   * Arabic first. The Arabic line is the one written first, and the layout is built on logical
//     properties (margin-inline-start, border-inline-start), so the English page is this page
//     mirrored rather than a second layout.
//   * Nothing is decided twice. A price comes from src/plans.js, the trial length from TRIAL_DAYS,
//     and planCards() draws the cards on the landing page and on the pricing page alike.
import { esc } from './html.js';
import { PLANS, TRIAL_DAYS, priceParts, annualLabel } from './plans.js';

const L = (lang, ar, en) => (lang === 'en' ? en : ar);
const T = (lang, ar, en) => esc(L(lang, ar, en));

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
    // the insurance rate from the row in force for the month (src/payroll.js, INSURANCE_PERIODS),
    // named on the payroll screen with its own source. The card does not print a share of its own:
    // a figure written here is a figure that goes stale the January the authority moves it. A run
    // posts one balanced entry once the company confirms its own insurance rate, which is a step
    // on the payroll screen, so the card says that step and nothing about waiting.
    bodyAr: 'مسيّر مرتب شهري بيترحّل بقيد واحد في الدفاتر، بضريبة كسب العمل والتأمينات. جدول الضريبة من قانون 7 لسنة 2024، ونسبة التأمينات السارية بيقولها المسيّر بمصدرها وتاريخها، والمسيّر بيترحّل بعد ما الشركة تأكد نسبتها في شاشة الرواتب.',
    bodyEn: 'A monthly payroll run posts one entry to the books, with income tax and social insurance. The tax table is read from Law 7 of 2024, the insurance rate in force is named on the payroll screen with its source and its date, and a run posts once the company confirms its own rate.',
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

// The navigation, shared by every public page. `next` is the page the language switch returns to,
// and `current` is the page being drawn, which is the one link marked aria-current. On the landing
// page the section links are in-page anchors; on any other page they point back at the landing
// page's own anchors, so a reader is never dropped in the middle of nothing.
export function publicNav({ lang, current = '', next = '/' }) {
  const ar = lang !== 'en';
  const here = (hash) => (next === '/landing' ? hash : `/landing${hash}`);
  const now = (path) => (current === path ? ' aria-current="page"' : '');
  return `<header class="wrap">
  <nav class="nav" aria-label="${T(lang, 'التنقل الرئيسي', 'Main navigation')}">
    <a class="brand" href="/landing" aria-label="${T(lang, 'قيد — الصفحة الرئيسية', 'Qayd — home')}">
      <span class="mark"><i aria-hidden="true"></i></span>
      <span>${T(lang, 'قيد', 'QAYD')}${ar ? '<small>QAYD</small>' : ''}</span>
    </a>
    <div class="lp-nav">
      <a href="${here('#what')}">${T(lang, 'المزايا', 'Features')}</a>
      <a href="${here('#how')}">${T(lang, 'كيف يعمل', 'How it works')}</a>
      <a href="/pricing"${now('/pricing')}>${T(lang, 'الأسعار', 'Pricing')}</a>
      <a href="/signin">${T(lang, 'تسجيل الدخول', 'Sign in')}</a>
    </div>
    <div class="actions">
      <a class="lang" href="/lang/${ar ? 'en' : 'ar'}?next=${encodeURIComponent(next)}" hreflang="${ar ? 'en' : 'ar'}">${T(lang, 'English', 'العربية')}</a>
      <a class="btn small" href="/signup">${T(lang, 'ابدأ الآن', 'Start now')}</a>
    </div>
  </nav>
</header>`;
}

// The plan cards. One function, two pages: the landing page sends the reader to the full
// comparison, the pricing page sends them to sign up. `coming` is on for the landing page, which
// has no other place to say what a plan does not include yet, and off for the pricing page, which
// lists them under their own heading further down.
export function planCards({ lang, cta = 'pricing', coming = true }) {
  const hotPlan = 'growth';
  return PLANS.map((p) => {
    const feats = (lang === 'en' ? p.featuresEn : p.featuresAr).map((x) => `<li>${esc(x)}</li>`).join('');
    const soon = coming
      ? (lang === 'en' ? p.comingEn : p.comingAr)
        .map((x) => `<li>${esc(x)} <span class="soon">${T(lang, 'قريبًا', 'Coming soon')}</span></li>`).join('')
      : '';
    const hot = p.code === hotPlan;
    const parts = priceParts(p, lang);
    const annual = annualLabel(p, lang);
    const action = cta === 'signup'
      ? `<a class="btn${hot ? '' : ' light'}" href="/signup?plan=${esc(p.code)}">${T(lang, 'ابدأ الآن', 'Start now')}</a>`
      : `<a class="btn${hot ? '' : ' light'}" href="/pricing">${T(lang, 'تفاصيل الخطة', 'Plan details')}</a>`;
    return `<article class="price${hot ? ' highlight' : ''}">
          ${hot ? `<span class="tag">${T(lang, 'للشركات النامية', 'For growing companies')}</span>` : ''}
          <h3>${esc(lang === 'en' ? p.nameEn : p.nameAr)}</h3>
          <p>${esc(lang === 'en' ? p.blurbEn : p.blurbAr)}</p>
          <div class="amount">${esc(parts.amount)}${parts.unit ? ` <small>${esc(parts.unit)}</small>` : ''}</div>
          ${annual ? `<div class="annual">${esc(annual)}</div>` : ''}
          <ul>${feats}${soon}</ul>
          ${action}
        </article>`;
  }).join('\n        ');
}

// ---------- the sections ----------

export function hero({ lang }) {
  const previewNav = PREVIEW_NAV.map((n) => `<span class="side-item${n.active ? ' active' : ''}"><svg class="ico" aria-hidden="true" focusable="false"><use href="#${n.icon}"/></svg>${T(lang, n.ar, n.en)}</span>`).join('\n            ');
  return `  <section class="lp-hero">
    <div class="wrap">
      <span class="eyebrow" data-intro style="--i:0"><i class="dot" aria-hidden="true"></i> ${T(lang, 'نظام محاسبة مصمم للشركات المصرية', 'Accounting built for Egyptian businesses')}</span>
      <h1 data-intro style="--i:1">${T(lang, 'أعمالك أوضح.', 'Finance, made clear.')}<span>${T(lang, 'وأرقامك تحت السيطرة.', 'And your numbers under control.')}</span></h1>
      <p data-intro style="--i:2">${T(lang,
    'قيد نظام محاسبة وERP للمنشآت المصرية. أدر دفاتر شركتك وفواتيرك ومخزونك وتقاريرك المالية من منصة واحدة.',
    'Qayd is an accounting and ERP system for Egyptian businesses. Run your books, invoices, stock and reports from one place.')}</p>
      <div class="lp-cta" data-intro style="--i:3">
        <a class="btn" href="/signup">${T(lang, 'ابدأ الآن', 'Start now')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-arrow"/></svg></a>
        <a class="btn light" href="#product">${T(lang, 'استكشف النظام', 'See the system')}</a>
      </div>
      <!-- The trial length is the product's own number, not a line of copy: it is printed from
           TRIAL_DAYS, the same constant the sign-up page and the trial end date come from, so the
           page cannot promise a length the product does not give. -->
      <div class="fine" data-intro style="--i:4">${T(lang,
    `تجربة ${TRIAL_DAYS} يومًا، من غير بطاقة بنكية ومن غير تعاقد`,
    `${TRIAL_DAYS}-day trial, no card, no contract`)}</div>
      <div class="figures" data-intro style="--i:5">
        <!-- One figure, and it is a law rather than a tally: a module count next to six cards
             invites the question of which six, and a number that is typed by hand drifts from
             the page under it. The rate is checked against the gazette (docs/eta/vat-rate.md). -->
        <!-- The rate is printed and never counted: a number that climbs to 14 shows 0, 7 and 13
             on the way, and every one of those is a false statement about tax law. -->
        <span><b class="num">14%</b> ${T(lang, 'ضريبة القيمة المضافة', 'VAT, the general rate')}</span>
      </div>

      <div class="preview" id="product" data-intro style="--i:6">
        <div class="preview-label">
          <span>${T(lang, 'معاينة لوحة التحكم', 'A look at the dashboard')}</span>
          <span>${T(lang, '● بيانات توضيحية', '● Illustrative data')}</span>
        </div>
        <div class="demo">
          <aside class="side">
            <div class="side-brand"><span class="mark"><i aria-hidden="true"></i></span> ${T(lang, 'قيد', 'QAYD')}</div>
            <div class="workspace">${T(lang, 'شركة النور للتجارة', 'Al Nour Trading')}<small>${T(lang, 'مساحة عمل تجريبية', 'Sample workspace')}</small></div>
            <div class="side-label">${T(lang, 'مساحة العمل', 'Workspace')}</div>
            ${previewNav}
          </aside>
          <div class="dash">
            <div class="dash-top">
              <span>${T(lang, 'مساحة العمل /', 'Workspace /')} <b>${T(lang, 'نظرة عامة', 'Overview')}</b></span>
              <span><svg class="ico" aria-hidden="true" focusable="false"><use href="#q-bell"/></svg><i class="avatar">${T(lang, 'م', 'N')}</i></span>
            </div>
            <div class="dash-heading">
              <div>
                <h2>${T(lang, 'نظرة عامة على أعمالك', 'Your business at a glance')}</h2>
                <p>${T(lang, 'ملخص الشهر الحالي', 'This month')}</p>
              </div>
              <span class="btn small"><svg class="ico" aria-hidden="true" focusable="false"><use href="#q-plus"/></svg>${T(lang, 'فاتورة جديدة', 'New invoice')}</span>
            </div>
            <div class="kpis">
              <div class="kpi"><div class="label">${T(lang, 'الإيرادات', 'Revenue')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-chart"/></svg></div><strong>248,500 <em>EGP</em></strong><small>${T(lang, '+12.4% عن الشهر السابق', '+12.4% on last month')}</small></div>
              <div class="kpi"><div class="label">${T(lang, 'المصروفات', 'Expenses')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-wallet"/></svg></div><strong>164,200 <em>EGP</em></strong><small class="neutral">${T(lang, 'إجمالي الشهر', 'This month')}</small></div>
              <div class="kpi"><div class="label">${T(lang, 'صافي الربح', 'Net profit')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-chart"/></svg></div><strong>84,300 <em>EGP</em></strong><small>${T(lang, '+18.2% عن الشهر السابق', '+18.2% on last month')}</small></div>
            </div>
            <div class="panels">
              <div class="panel">
                <div class="panel-head">${T(lang, 'الأداء المالي', 'Financial performance')} <em>${T(lang, 'آخر 6 أشهر', 'Last 6 months')}</em></div>
                <svg class="graph" viewBox="0 0 330 135" preserveAspectRatio="none" role="img" aria-label="${T(lang, 'أعمدة الإيرادات والمصروفات لستة أشهر', 'Revenue and expense bars for six months')}">
                  <g stroke="#e9eee9" stroke-dasharray="3 4"><path d="M0 15H330M0 47H330M0 79H330M0 111H330"/></g>
                  <g fill="#b9d9c6"><rect x="17" y="75" width="15" height="48" rx="3"/><rect x="70" y="63" width="15" height="60" rx="3"/><rect x="123" y="80" width="15" height="43" rx="3"/><rect x="176" y="55" width="15" height="68" rx="3"/><rect x="229" y="48" width="15" height="75" rx="3"/><rect x="282" y="44" width="15" height="79" rx="3"/></g>
                  <g fill="#2b8b65"><rect x="35" y="57" width="15" height="66" rx="3"/><rect x="88" y="41" width="15" height="82" rx="3"/><rect x="141" y="63" width="15" height="60" rx="3"/><rect x="194" y="30" width="15" height="93" rx="3"/><rect x="247" y="20" width="15" height="103" rx="3"/><rect x="300" y="7" width="15" height="116" rx="3"/></g>
                </svg>
                <div class="axis"><span>${T(lang, 'يوليو', 'Jul')}</span><span>${T(lang, 'أغسطس', 'Aug')}</span><span>${T(lang, 'سبتمبر', 'Sep')}</span><span>${T(lang, 'أكتوبر', 'Oct')}</span><span>${T(lang, 'نوفمبر', 'Nov')}</span><span>${T(lang, 'ديسمبر', 'Dec')}</span></div>
                <div class="legend"><span><i aria-hidden="true"></i>${T(lang, 'الإيرادات', 'Revenue')}</span><span><i aria-hidden="true"></i>${T(lang, 'المصروفات', 'Expenses')}</span></div>
              </div>
              <div class="panel">
                <div class="panel-head">${T(lang, 'أحدث الفواتير', 'Recent invoices')} <em>${T(lang, '3 فواتير', '3 invoices')}</em></div>
                <div class="inv"><span><b>INV-1024</b><small>${T(lang, 'شركة النور', 'Al Nour')}</small></span><b>18,500</b><span class="status">${T(lang, 'مدفوعة', 'Paid')}</span></div>
                <div class="inv"><span><b>INV-1023</b><small>${T(lang, 'شركة الأفق', 'Al Ofuq')}</small></span><b>12,400</b><span class="status pending">${T(lang, 'مستحقة', 'Due')}</span></div>
                <div class="inv"><span><b>INV-1022</b><small>${T(lang, 'مجموعة المدى', 'Al Mada')}</small></span><b>9,250</b><span class="status">${T(lang, 'مدفوعة', 'Paid')}</span></div>
                <div class="note">${T(lang, 'جميع المبالغ بالجنيه المصري', 'All amounts in Egyptian pounds')}</div>
              </div>
            </div>
          </div>
        </div>
        <div class="preview-caption">${T(lang, 'تصور للواجهة — الأرقام والأسماء للعرض فقط، وليست بيانات حقيقية.', 'An illustration of the interface — the figures and names are for display only, not real data.')}</div>
      </div>
    </div>
  </section>`;
}

export function features({ lang }) {
  const cards = FEATURES.map((f) => `<article class="feature">
          <div class="feature-icon"><svg class="ico" aria-hidden="true" focusable="false"><use href="#${f.icon}"/></svg></div>
          <h3>${T(lang, f.ar, f.en)}</h3>
          <p>${T(lang, f.bodyAr, f.bodyEn)}${f.soon && f.extraAr ? ` ${T(lang, f.extraAr, f.extraEn)} <span class="soon">${T(lang, 'قريبًا', 'Coming soon')}</span>.` : ''}</p>
        </article>`).join('\n        ');
  return `  <section class="section wrap" id="what">
    <div class="section-title" data-reveal>
      <span class="overline"><bdi dir="ltr">01</bdi> / ${T(lang, 'منصة واحدة، رؤية متكاملة', 'One platform, one view')}</span>
      <h2>${T(lang, 'كل ما تحتاجه لإدارة أعمالك المالية.', 'Everything you need to run the money side.')}</h2>
      <p>${T(lang, 'مفيش ملفات متفرقة ولا ورقة تانية تتظبط لوحدها: الفواتير والمخزون بيتحطّوا على نفس القيود، والتقارير المالية بتتقرأ منها.', 'No scattered files and no second sheet to keep in step: invoices and stock post to the same entries, and the financial reports read from them.')}</p>
    </div>
    <div class="features" data-reveal>
        ${cards}
    </div>
  </section>`;
}

export function steps({ lang }) {
  const cards = STEPS.map((s, i) => `<article class="step">
          <strong>${String(i + 1).padStart(2, '0')}</strong>
          <h3>${T(lang, s.ar, s.en)}</h3>
          <p>${T(lang, s.bodyAr, s.bodyEn)}</p>
        </article>`).join('\n        ');
  return `  <section class="dark-section section" id="how">
    <div class="wrap">
      <div class="section-title" data-reveal>
        <span class="overline"><bdi dir="ltr">02</bdi> / ${T(lang, 'بداية بسيطة', 'A simple start')}</span>
        <h2>${T(lang, 'من أول حساب إلى أول فاتورة.', 'From a new account to a first invoice.')}</h2>
        <p>${T(lang, 'ثلاث خطوات علشان تبدأ شغلك على قيد.', 'Three steps to get your work onto Qayd.')}</p>
      </div>
      <div class="steps">
        ${cards}
      </div>
    </div>
  </section>`;
}

export function pricing({ lang }) {
  return `  <section class="section wrap" id="price">
    <div class="section-title" data-reveal>
      <span class="overline"><bdi dir="ltr">03</bdi> / ${T(lang, 'أسعار واضحة', 'Straight pricing')}</span>
      <h2>${T(lang, 'خطة تناسب حجم أعمالك.', 'A plan that fits the size of your business.')}</h2>
      <p>${T(lang, 'ثلاث خطط شهرية بالجنيه المصري.', 'Three monthly plans in Egyptian pounds.')}</p>
    </div>
    <div class="pricing">
        ${planCards({ lang, cta: 'pricing', coming: true })}
    </div>
    <a class="plan-more" href="/pricing">${T(lang, 'مقارنة الخطط كاملة', 'Compare the plans in full')}</a>
  </section>`;
}

export function close({ lang }) {
  return `<div class="wrap">
    <section class="lp-close" data-reveal>
      <div>
        <h2>${T(lang, 'جاهز تشوف أعمالك بصورة أوضح؟', 'Ready to see your business more clearly?')}</h2>
        <p>${T(lang, 'أنشئ حساب شركتك وخلّي حساباتك في مكان واحد.', 'Create your company account and keep the books in one place.')}</p>
      </div>
      <a class="btn" href="/signup">${T(lang, 'ابدأ الآن', 'Start now')} <svg class="ico" aria-hidden="true" focusable="false"><use href="#q-arrow"/></svg></a>
    </section>
  </div>`;
}

export function footer({ lang }) {
  const ar = lang !== 'en';
  return `<div class="wrap">
    <footer class="footer">
      <a class="brand" href="/landing">
        <span class="mark"><i aria-hidden="true"></i></span>
        <span>${T(lang, 'قيد', 'QAYD')}</span>
      </a>
      <nav aria-label="${T(lang, 'روابط التذييل', 'Footer links')}">
        <a href="#what">${T(lang, 'المزايا', 'Features')}</a>
        <a href="/pricing">${T(lang, 'الأسعار', 'Pricing')}</a>
        <a href="/signin">${T(lang, 'تسجيل الدخول', 'Sign in')}</a>
        <a href="/lang/${ar ? 'en' : 'ar'}?next=/landing" hreflang="${ar ? 'en' : 'ar'}">${T(lang, 'English', 'العربية')}</a>
      </nav>
      <span>${T(lang,
    `© ${new Date().getFullYear()} قيد · نظام محاسبة وفاتورة إلكترونية للمنشآت المصرية`,
    `© ${new Date().getFullYear()} Qayd · accounting and e-invoicing for Egyptian businesses`)}</span>
    </footer>
  </div>`;
}

// The registry. A page names the sections it is made of, in order; the design lab walks this same
// object, so a section that is added here is a section that can be looked at there without a second
// list to keep in step.
export const SECTIONS = {
  hero: { anchor: null, render: hero },
  features: { anchor: 'what', render: features },
  steps: { anchor: 'how', render: steps },
  pricing: { anchor: 'price', render: pricing },
  close: { anchor: null, render: close },
  footer: { anchor: null, render: footer },
};

export const SECTION_KEYS = Object.keys(SECTIONS);

export function composeSections(names, ctx) {
  return names.map((name) => {
    const section = SECTIONS[name];
    if (!section) throw new Error(`sections: there is no section called ${name}`);
    return section.render(ctx);
  }).join('\n');
}
