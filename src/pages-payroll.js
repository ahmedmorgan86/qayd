// Payroll: the staff list and the monthly runs. The screen says plainly when a run cannot
// post, because a payroll figure that is not the law's figure is worse than no figure.
import { L, fmtDate, fmtDayFirst, dateHint } from './i18n.js';
import { esc, emptyState } from './ui.js';
import { fmtMoney } from './money.js';

export function payrollBody({ lang, employees, runs, lines, rates, insurance, period, today, shareNotice = null, values = null }) {
  const ar = lang !== 'en';
  const money = (c) => fmtMoney(c, ar ? 'ar' : 'en');

  const empRows = employees.map((e) => `<tr>
      <td class="mono">${esc(e.code)}</td>
      <td>${esc(ar ? e.name_ar : e.name_en)}</td>
      <td class="num mono">${esc(money(e.gross_cents))}</td>
      <td>${e.insured
        ? `<span class="pill ok">${esc(L(lang, 'مؤمَّن عليه', 'Insured'))}</span>`
        : `<span class="pill info">${esc(L(lang, 'غير مؤمَّن', 'Not insured'))}</span>`}</td>
      <td class="mono small muted">${esc(e.hired_on ? fmtDate(e.hired_on, lang) : '—')}</td>
    </tr>`).join('');

  const runRows = runs.map((r) => `<tr>
      <td class="mono">${esc(r.period)}</td>
      <td class="num mono">${esc(money(r.gross_cents))}</td>
      <td class="num mono">${esc(money(r.insurance_cents))}</td>
      <td class="num mono">${esc(money(r.tax_cents))}</td>
      <td class="num mono"><b>${esc(money(r.net_cents))}</b></td>
      <td class="mono small">${r.journal_entry_id ? `<a href="/entries/${esc(String(r.journal_entry_id))}">#${esc(String(r.journal_entry_id))}</a>` : '—'}</td>
    </tr>`).join('');

  const lineRows = lines.map((l) => `<tr>
      <td class="mono">${esc(l.employee_code)}</td>
      <td>${esc(ar ? l.name_ar : l.name_en)}</td>
      <td class="num mono">${esc(money(l.gross_cents))}</td>
      <td class="num mono">${esc(money(l.insurance_cents))}</td>
      <td class="num mono">${esc(money(l.tax_cents))}</td>
      <td class="num mono"><b>${esc(money(l.net_cents))}</b></td>
    </tr>`).join('');

  const blocked = !rates.verified;
  // The share a company confirmed is its own setting and the year does not move it, so the first run
  // of a new year can be computed on last year's share with nobody noticing. Said here, changed
  // nowhere: the company confirms the new figure, or it does not.
  const shareCard = shareNotice ? (() => {
    const prevYear = Number(shareNotice.from.slice(0, 4)) - 1;
    const from = fmtDate(shareNotice.from, lang);
    const cur = shareNotice.current_bp / 100;
    const req = shareNotice.required_bp / 100;
    return `<div class="card" style="background:var(--warn-soft);border:1px solid var(--warn);color:var(--ink)">
    <h2>${esc(L(lang, `نسبتك لسه على ${prevYear}`, `Your share is still on ${prevYear}`))}</h2>
    <p class="small" style="margin:0 0 var(--s1)">${esc(L(lang,
      `النسبة الجديدة ${req}% من ${from}. المرتب بيتحسب بنسبتك المحفوظة ${cur}% لحد ما تأكدها.`,
      `The new share is ${req}% from ${from}. A run uses your saved ${cur}% until you confirm it.`))}</p>
    <p class="small muted" style="margin:0">${esc(L(lang,
      'التأكيد من كارت التأمينات تحت: النسبة الجديدة تُكتب هناك باليد، والنظام مش بيغيّرها لوحده.',
      'Confirm it in the insurance card below: the new share is typed there by hand, and the system never changes it on its own.'))}</p>
  </div>`;
  })() : '';
  return shareCard + `<div class="card">
    <div class="actions" style="justify-content:space-between;margin-bottom:var(--s1)">
      <h2 style="margin:0">${esc(L(lang, 'الموظفون', 'Staff'))}</h2>
      <span class="small muted">${esc(String(employees.length))} ${esc(L(lang, 'موظف', 'employees'))}</span>
    </div>
    ${employees.length ? `<div class="tscroll"><table><thead><tr>
      <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th>
      <th class="num">${esc(L(lang, 'الراتب الشهري', 'Monthly gross'))}</th>
      <th>${esc(L(lang, 'التأمينات', 'Insurance'))}</th><th>${esc(L(lang, 'تاريخ التعيين', 'Hired'))}</th>
    </tr></thead><tbody>${empRows}</tbody></table></div>` : emptyState({
      icon: '/payroll',
      title: L(lang, 'لا موظفين بعد', 'No staff yet'),
      body: L(lang, 'الرواتب تبدأ بموظف: كود واسم وراتب شهري، وهل هو مؤمَّن عليه.', 'Payroll starts with an employee: a code, a name, a monthly gross, and whether they are insured.'),
      href: '/payroll', cta: L(lang, 'أضف موظفًا', 'Add an employee'),
    })}
  </div>

  <div class="card">
    <h2>${esc(L(lang, 'تشغيل مرتب شهر', 'Run a month'))}</h2>
    ${blocked ? `<p class="small" style="margin:0 0 var(--s1)">${esc(ar ? rates.note_ar : rates.note_en)}</p>
      <p class="small muted" style="margin:0">${esc(L(lang, 'المصدر المطلوب', 'Source still to be read'))}: ${esc(ar ? rates.source_ar : rates.source_en)}</p>
      <p class="small muted" style="margin:var(--s1) 0 0">${esc(L(lang,
        'لن يُرحَّل أي مرتب قبل تثبيت الجدول من المصدر الرسمي، حتى لا يظهر رقم مخالف للقانون على شاشة أو شيك.',
        'No payroll run will post until the table is confirmed from the official source, so no figure that contradicts the law appears on a screen or a payslip.'))}</p>`
      : `<form method="post" action="/payroll/run">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الشهر', 'Month'))}</label><input type="month" name="period" value="${esc(period)}" dir="ltr" required></div>
          <div class="field" style="display:flex;align-items:flex-end"><button class="btn">${esc(L(lang, 'احسب وارحّل', 'Compute and post'))}</button></div>
        </div>
      </form>`}
  </div>


  <div class="card">
    <h2>${esc(L(lang, 'نسبة التأمينات', 'Insurance share'))}</h2>
    ${insurance && insurance.confirmed_at
      ? `<p style="margin:0 0 var(--s1)">${esc(L(lang,
          `العامل ${(insurance.employee_bp / 100).toFixed(2)}% وصاحب العمل ${(insurance.employer_bp / 100).toFixed(2)}%، مؤكدة في ${insurance.confirmed_at.slice(0, 10)} بواسطة ${insurance.confirmed_by || '—'}.`,
          `Employee ${(insurance.employee_bp / 100).toFixed(2)}%, employer ${(insurance.employer_bp / 100).toFixed(2)}%, confirmed ${insurance.confirmed_at.slice(0, 10)} by ${insurance.confirmed_by || '—'}.`))}</p>`
      : `<p style="margin:0 0 var(--s1)">${esc(L(lang,
          'النسبة الافتراضية هي نص القانون: 9% على العامل و12% على صاحب العمل. أكّدها لشركتك قبل أول ترحيل، ولو مكتب التأمينات بيطبّق نسبة تانية حطها هنا.',
          "The default is the law's own figure: 9% for the employee and 12% for the employer. Confirm it for your company before the first run, and enter a different figure if your insurance office applies one."))}</p>`}
    <form method="post" action="/payroll/insurance">
      <div class="row2">
        <div class="field"><label>${esc(L(lang, 'حصة العامل %', 'Employee share %'))}</label>
          <input name="employee" inputmode="decimal" dir="ltr" required value="${esc(((insurance ? insurance.employee_bp : 900) / 100).toFixed(2))}"></div>
        <div class="field"><label>${esc(L(lang, 'حصة صاحب العمل %', 'Employer share %'))}</label>
          <input name="employer" inputmode="decimal" dir="ltr" required value="${esc(((insurance ? insurance.employer_bp : 1200) / 100).toFixed(2))}"></div>
      </div>
      <div class="actions"><button class="btn">${esc(L(lang, 'أكّد النسبة', 'Confirm the rate'))}</button></div>
    </form>
    <p class="small muted" style="margin:var(--s1) 0 0">${esc(L(lang,
      `المصدر: ${rates.insurance.source_ar} — اتحادث في ${rates.insurance.consulted_at}.`,
      `Source: ${rates.insurance.source_en} — consulted ${rates.insurance.consulted_at}.`))}</p>
    <p class="small muted" style="margin:var(--s1) 0 0">${esc(L(lang,
      `أجر الاشتراك من ${(rates.insurance.min_base_cents / 100).toLocaleString('en-US')} إلى ${(rates.insurance.max_base_cents / 100).toLocaleString('en-US')} جنيهًا، سارية من ${rates.insurance.limits_effective_from} (إعلان الهيئة ${rates.insurance.limits_announced_at}).`,
      `The insured wage runs from ${(rates.insurance.min_base_cents / 100).toLocaleString('en-US')} to ${(rates.insurance.max_base_cents / 100).toLocaleString('en-US')} EGP, in force from ${rates.insurance.limits_effective_from} (authority announcement ${rates.insurance.limits_announced_at}).`))}</p>
    ${Number(String(today || '').slice(0, 4)) > Number(rates.insurance.limits_effective_year) ? `<p class="small" style="margin:var(--s1) 0 0">${esc(L(lang,
      `تنبيه: الرقمان دول بتوع سنة ${rates.insurance.limits_effective_year}، والهيئة بتعلن حدود جديدة كل يناير. راجع قرار السنة الحالية قبل الترحيل.`,
      `Note: these figures are the ${rates.insurance.limits_effective_year} ones, and the authority announces new limits every January. Check the current year's decision before a run posts.`))}</p>` : ''}
  </div>

  <div class="card">
    <h2>${esc(L(lang, 'المرتبات المرحَّلة', 'Posted runs'))}</h2>
    ${runs.length ? `<div class="tscroll"><table><thead><tr>
      <th>${esc(L(lang, 'الشهر', 'Month'))}</th><th class="num">${esc(L(lang, 'الإجمالي', 'Gross'))}</th>
      <th class="num">${esc(L(lang, 'تأمينات', 'Insurance'))}</th><th class="num">${esc(L(lang, 'ضريبة', 'Tax'))}</th>
      <th class="num">${esc(L(lang, 'الصافي', 'Net'))}</th><th>${esc(L(lang, 'القيد', 'Entry'))}</th>
    </tr></thead><tbody>${runRows}</tbody></table></div>` : `<p class="muted">${esc(L(lang, 'لا مرتبات مرحَّلة بعد.', 'No run posted yet.'))}</p>`}
    ${lines.length ? `<h3 style="margin-top:var(--s2)">${esc(L(lang, 'كشف آخر شهر', 'Latest payslips'))}</h3>
      <div class="tscroll"><table><thead><tr>
      <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الموظف', 'Employee'))}</th>
      <th class="num">${esc(L(lang, 'الإجمالي', 'Gross'))}</th><th class="num">${esc(L(lang, 'تأمينات', 'Insurance'))}</th>
      <th class="num">${esc(L(lang, 'ضريبة', 'Tax'))}</th><th class="num">${esc(L(lang, 'الصافي', 'Net'))}</th>
    </tr></thead><tbody>${lineRows}</tbody></table></div>` : ''}
  </div>

  <div class="two">
    <div class="card">
      <h2>${esc(L(lang, 'موظف جديد', 'New employee'))}</h2>
      <form method="post" action="/payroll/employee">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" maxlength="12" dir="ltr" placeholder="EMP-01" required value="${esc(values && values.code ? values.code : '')}"></div>
          <div class="field"><label>${esc(L(lang, 'الراتب الشهري (جنيه)', 'Monthly gross (EGP)'))}</label><input name="gross" inputmode="decimal" dir="ltr" placeholder="0.00" required value="${esc(values && values.gross ? values.gross : '')}"></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required value="${esc(values && values.name_ar ? values.name_ar : '')}"></div>
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" dir="ltr" value="${esc(values && values.name_en ? values.name_en : '')}"></div>
          <div class="field"><label>${esc(L(lang, 'تاريخ التعيين', 'Hired on'))}</label><input type="text" inputmode="numeric" name="hired_on" dir="ltr" autocomplete="off" placeholder="${esc(dateHint(lang))}" value="${esc(fmtDayFirst(values && values.hired_on ? values.hired_on : today))}"></div>
        </div>
        <label class="small" style="display:flex;gap:var(--s1);align-items:center;margin-bottom:var(--s1)">
          <input type="checkbox" name="insured" value="1" checked style="width:auto"> ${esc(L(lang, 'مؤمَّن عليه اجتماعيًا', 'Insured for social insurance'))}
        </label>
        <button class="btn">${esc(L(lang, 'إضافة الموظف', 'Add the employee'))}</button>
      </form>
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'كيف يُحسب المرتب', 'How a payslip is worked out'))}</h2>
      <p class="small muted">${esc(L(lang,
        'الصافي = الإجمالي − حصة الموظف في التأمينات − ضريبة كسب العمل. الضريبة تُحسب على أساس سنوي: يُضرب الدخل الخاضع في 12، يُخصم الإعفاء الشخصي، تُطبَّق الشرائح، ثم يُقسم الناتج على 12.',
        'Net = gross − the employee\'s insurance share − payroll tax. The tax is annualised: the taxable amount × 12, less the personal exemption, through the brackets, then back over 12.'))}</p>
      <p class="small muted">${esc(L(lang,
        'كل مرتب مرحَّل ينشئ قيدًا واحدًا: الرواتب مدينًا، مقابل ضريبة كسب العمل والتأمينات وصافي المستحقات دائنًا.',
        'Every posted run makes one entry: salaries debited, against payroll tax, insurance and net payable credited.'))}</p>
    </div>
  </div>`;
}
