// The currencies screen: which currencies this company keeps, the EGP rate for one unit of each on
// a date, and a conversion you can try before a document depends on it. The rule the screen exists
// to make visible is the strict one: there is no default rate and no rate of one, and a rate older
// than a week stops the conversion instead of quietly costing the document at yesterday's price.
import { L, fmtDate } from './i18n.js';
import { esc, money, pill, emptyState } from './ui.js';

const name = (lang, c) => (lang === 'en' ? c.name_en || c.name_ar : c.name_ar);
const dec = (v) => Number(v == null ? 2 : v);

export function currenciesBody({ lang, currencies, rates, conv, today }) {
  const base = currencies.find((c) => Number(c.is_base) === 1);
  const foreign = currencies.filter((c) => Number(c.is_base) !== 1);
  const codeOpts = foreign.map((c) => `<option value="${esc(c.code)}">${esc(c.code)} — ${esc(name(lang, c))}</option>`).join('');
  const convOpts = currencies.map((c) => `<option value="${esc(c.code)}"${conv && conv.currency === c.code ? ' selected' : ''}>${esc(c.code)} — ${esc(name(lang, c))}</option>`).join('');

  return `<div class="two">
    <div class="card">
      <div class="actions">
        <h2>${esc(L(lang, 'العملات', 'Currencies'))}</h2>
      </div>
      ${currencies.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th>
        <th>${esc(L(lang, 'الكسور', 'Decimals'))}</th><th>${esc(L(lang, 'النوع', 'Kind'))}</th>
      </tr></thead><tbody>${currencies.map((c) => `<tr>
        <td class="mono">${esc(c.code)}</td>
        <td>${esc(name(lang, c))}</td>
        <td class="num">${esc(String(dec(c.decimals)))}</td>
        <td>${Number(c.is_base) === 1 ? pill(L(lang, 'الأساسية', 'Base'), 'ok') : pill(L(lang, 'أجنبية', 'Foreign'), '')}</td>
      </tr>`).join('')}</tbody></table></div>`
    : emptyState({ icon: 'chart', title: L(lang, 'مفيش عملات مسجلة بعد', 'No currencies yet'),
        body: L(lang, 'سجّل العملة الأساسية الأول، وهي الجنيه المصري.', 'Register the base currency first; it is the Egyptian pound.') })}

      <form method="post" action="/currencies" class="grid2">
        <div class="field"><label>${esc(L(lang, 'كود العملة', 'Currency code'))}</label>
          <input name="code" dir="ltr" maxlength="3" placeholder="USD" required></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name in Arabic'))}</label>
          <input name="name_ar" required></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name in English'))}</label>
          <input name="name_en" dir="ltr"></div>
        <div class="field"><label>${esc(L(lang, 'عدد الكسور', 'Decimals'))}</label>
          <input name="decimals" type="number" min="0" max="4" value="2" dir="ltr"></div>
        <div class="field"><label>${esc(L(lang, 'النوع', 'Kind'))}</label>
          <label class="check"><input type="checkbox" name="is_base" value="1"${base ? ' disabled' : ''}>
          ${esc(L(lang, 'دي العملة الأساسية', 'This is the base currency'))}</label>
          ${base ? `<p class="small muted">${esc(L(lang, `العملة الأساسية الحالية: ${base.code}`, `The base currency is ${base.code}`))}</p>` : ''}
        </div>
        <div class="field"><button type="submit">${esc(L(lang, 'سجّل العملة', 'Add the currency'))}</button></div>
      </form>
    </div>

    <div class="card">
      <div class="actions">
        <h2>${esc(L(lang, 'أسعار الصرف', 'Exchange rates'))}</h2>
      </div>
      <p class="small muted">${esc(L(lang, 'السعر هو عدد الجنيهات لجنيه واحد من العملة الأجنبية، في تاريخ معيّن. مفيش سعر افتراضي، ومفيش سعر بواحد.', 'A rate is how many pounds one unit of the foreign currency is worth, on a given date. There is no default rate and no rate of one.'))}</p>
      ${foreign.length ? `<form method="post" action="/currencies/rate" class="grid2">
        <div class="field"><label>${esc(L(lang, 'العملة', 'Currency'))}</label>
          <select name="currency_code" required>${codeOpts}</select></div>
        <div class="field"><label>${esc(L(lang, 'تاريخ السعر', 'Rate date'))}</label>
          <input name="rate_date" type="date" value="${esc(today)}" required></div>
        <div class="field"><label>${esc(L(lang, 'السعر بالجنيه', 'Rate in pounds'))}</label>
          <input name="rate_to_egp" dir="ltr" inputmode="decimal" placeholder="48.25" required></div>
        <div class="field"><label>${esc(L(lang, 'المصدر', 'Source'))}</label>
          <input name="source" placeholder="${esc(L(lang, 'البنك المركزي', 'Central bank'))}"></div>
        <div class="field"><button type="submit">${esc(L(lang, 'سجّل السعر', 'Record the rate'))}</button></div>
      </form>`
    : `<p class="small muted">${esc(L(lang, 'سجّل عملة أجنبية الأول عشان تقدر تسجّل سعر ليها.', 'Add a foreign currency first, then a rate for it.'))}</p>`}

      ${rates.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'العملة', 'Currency'))}</th><th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
        <th>${esc(L(lang, 'السعر', 'Rate'))}</th><th>${esc(L(lang, 'المصدر', 'Source'))}</th>
      </tr></thead><tbody>${rates.map((r) => `<tr>
        <td class="mono">${esc(r.currency_code)}</td>
        <td>${esc(fmtDate(r.rate_date, lang))}</td>
        <td class="num mono">${esc(String(r.rate_to_egp))}</td>
        <td>${esc(r.source || '—')}</td>
      </tr>`).join('')}</tbody></table></div>`
    : emptyState({ icon: 'chart', title: L(lang, 'مفيش أسعار مسجلة بعد', 'No rates on record yet'),
        body: L(lang, 'سجّل سعر في تاريخ، والتحويل بيستخدم آخر سعر قبله.', 'Record a rate on a date; a conversion uses the latest one before it.') })}
    </div>
  </div>

  <div class="card">
    <div class="actions">
      <h2>${esc(L(lang, 'جرّب تحويل', 'Try a conversion'))}</h2>
    </div>
    <p class="small muted">${esc(L(lang, 'التحويل بيستخدم آخر سعر في تاريخ المستند أو قبله، ومبيعديش سبعة أيام. لو مفيش سعر أو السعر قديم، التحويل بيقف وبيقول السبب.', 'The conversion uses the latest rate on or before the document date, and refuses a rate older than seven days. If no rate is on record, it stops and says so.'))}</p>
    <form method="get" action="/currencies" class="grid2">
      <div class="field"><label>${esc(L(lang, 'المبلغ', 'Amount'))}</label>
        <input name="amount" dir="ltr" inputmode="decimal" value="${esc(conv ? String(conv.amount) : '')}" placeholder="100.00"></div>
      <div class="field"><label>${esc(L(lang, 'العملة', 'Currency'))}</label>
        <select name="currency">${convOpts}</select></div>
      <div class="field"><label>${esc(L(lang, 'التاريخ', 'Date'))}</label>
        <input name="on" type="date" value="${esc(conv ? conv.on : today)}"></div>
      <div class="field"><button type="submit" name="convert" value="1">${esc(L(lang, 'احسب بالجنيه', 'Convert to pounds'))}</button></div>
    </form>
    ${conv && conv.ok ? `<p class="small">${esc(L(lang,
      `${conv.amount} ${conv.currency} = ${money(conv.egp_cents)} جنيه بسعر ${conv.rate} بتاريخ ${fmtDate(conv.rate_date, lang)}`,
      `${conv.amount} ${conv.currency} = ${money(conv.egp_cents)} EGP at ${conv.rate} on ${fmtDate(conv.rate_date, lang)}`))}</p>` : ''}
    ${conv && !conv.ok ? `<p class="small">${pill(L(lang, 'التحويل متوقف', 'Conversion stopped'), 'bad')} ${esc(conv.message)}</p>` : ''}
  </div>`;
}
