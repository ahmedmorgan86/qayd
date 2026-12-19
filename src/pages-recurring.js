// Recurring entries: a template with a day of the month and two or more lines, and one posting per
// month guarded by the template's own last posted month, so running it twice cannot post twice.
import { L, fmtPeriod } from './i18n.js';
import { esc, money, pill, emptyState } from './ui.js';

export function recurringBody({ lang, templates, accounts, today }) {
  const acctOpts = accounts.map((a) => `<option value="${esc(a.code)}">${esc(a.code)} — ${esc(lang === 'en' ? a.name_en : a.name_ar)}</option>`).join('');
  const line = (n) => `<div class="row3">
    <div class="field"><label>${esc(L(lang, `حساب السطر ${n}`, `Line ${n} account`))}</label>
      <select name="account_code" required>${acctOpts}</select></div>
    <div class="field"><label>${esc(L(lang, 'مدين/دائن', 'Side'))}</label>
      <select name="side"><option value="debit">${esc(L(lang, 'مدين', 'Debit'))}</option><option value="credit">${esc(L(lang, 'دائن', 'Credit'))}</option></select></div>
    <div class="field"><label>${esc(L(lang, 'المبلغ', 'Amount'))}</label>
      <input name="amount" inputmode="decimal" required placeholder="0.00"></div>
  </div>`;
  return `<div class="two">
    <div class="card">
      <h2>${esc(L(lang, 'القيود المتكررة', 'Recurring entries'))}</h2>
      ${templates.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th>
        <th>${esc(L(lang, 'اليوم', 'Day'))}</th><th>${esc(L(lang, 'آخر شهر', 'Last month'))}</th>
        <th>${esc(L(lang, 'الحالة', 'State'))}</th><th></th>
      </tr></thead><tbody>
      ${templates.map((t) => `<tr>
        <td class="mono">${esc(t.code)}</td>
        <td>${esc(lang === 'en' ? t.name_en || t.name_ar : t.name_ar)}</td>
        <td class="mono">${esc(String(t.day_of_month))}</td>
        <td>${esc(t.last_posted_period ? fmtPeriod(t.last_posted_period, lang) : '—')}</td>
        <td>${t.active ? pill(L(lang, 'نشط', 'Active'), 'ok') : pill(L(lang, 'موقوف', 'Inactive'), 'info')}</td>
        <td><form method="post" action="/recurring/${esc(String(t.id))}/toggle" style="margin:0">
          <button class="btn ghost sm">${esc(t.active ? L(lang, 'إيقاف', 'Stop') : L(lang, 'تشغيل', 'Start'))}</button></form></td>
      </tr>`).join('')}
      </tbody></table></div>` : emptyState({
        icon: '/recurring',
        title: L(lang, 'مفيش قوالب متكررة بعد', 'No recurring templates yet'),
        body: L(lang, 'القالب قيد بيتكرر كل شهر في يوم محدد: إيجار، تأمين، اشتراك.', 'A template is an entry that repeats every month on a set day: rent, insurance, a subscription.'),
        href: '#new-template', cta: L(lang, 'أضف قالبًا', 'Add one'),
      })}
      <form method="post" action="/recurring/post" class="actions" style="margin-top:var(--s2)">
        <label for="rec-date" class="small">${esc(L(lang, 'ارحّل المستحق حتى تاريخ', 'Post everything due by'))}</label>
        <input id="rec-date" name="on_date" value="${esc(today)}" dir="ltr" style="max-width:10rem">
        <button class="btn">${esc(L(lang, 'ارحّل', 'Post'))}</button>
      </form>
      <p class="small muted">${esc(L(lang,
        'كل قالب بيترحّل مرة واحدة في الشهر: القالب بيحتفظ بآخر شهر رحّله، فتشغيل الترحيل مرتين مش بيعمل قيد تاني.',
        'Each template posts once a month: it keeps the last month it posted, so running this twice cannot post twice.'))}</p>
    </div>
    <div class="card" id="new-template">
      <h2>${esc(L(lang, 'قالب جديد', 'New template'))}</h2>
      <form method="post" action="/recurring">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" required maxlength="16" dir="ltr" placeholder="RENT"></div>
          <div class="field"><label>${esc(L(lang, 'يوم الشهر (1-28)', 'Day of month (1-28)'))}</label><input name="day_of_month" inputmode="numeric" value="1" required></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required></div>
        <div class="field"><label>${esc(L(lang, 'البيان', 'Memo'))}</label><input name="memo"></div>
        ${line(1)}${line(2)}
        <button class="btn">${esc(L(lang, 'أضف القالب', 'Add the template'))}</button>
      </form>
    </div>
  </div>`;
}
