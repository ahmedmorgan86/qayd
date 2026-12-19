// The banks screen: the company's bank accounts, what the books say each one holds at a month
// end, and the monthly sign-off against the bank's own statement. A difference that nobody has
// explained is refused, because that is the number someone discovers a year later.
import { L, fmtMonthShort } from './i18n.js';
import { esc, money, pill, emptyState } from './ui.js';

const monthName = (period, lang) => {
  const [y, m] = String(period || '').split('-');
  return y && m ? `${fmtMonthShort(`${y}-${m}`, lang)} ${y}` : String(period || '');
};

export function banksBody({ lang, accounts, reconciliations, assets, period, today }) {
  const money2 = (cents) => money(Number(cents || 0));
  const acctName = (a) => (lang === 'en' ? a.name_en || a.name_ar : a.name_ar);
  const byId = new Map(accounts.map((a) => [String(a.id), a]));
  const diffCell = (r) => {
    const d = Number(r.difference_cents || 0);
    if (d === 0) return pill(L(lang, 'مطابق', 'Agrees'), 'ok');
    return `${money2(d)} ` + (r.note ? pill(L(lang, 'مفسَّر', 'Explained'), 'warn') : pill(L(lang, 'غير مفسَّر', 'Unexplained'), 'bad'));
  };
  const periodOpts = (() => {
    const [y, m] = String(period || '').split('-').map(Number);
    const out = [];
    for (let i = 0; i < 12; i += 1) {
      const d = new Date(Date.UTC(y, (m - 1) - i, 1));
      const p = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      out.push(`<option value="${p}"${p === period ? ' selected' : ''}>${esc(monthName(p, lang))}</option>`);
    }
    return out.join('');
  })();
  const accountOpts = assets.map((a) => `<option value="${esc(a.code)}">${esc(a.code)} — ${esc(lang === 'en' ? a.name_en : a.name_ar)}</option>`).join('');
  const bankOpts = accounts.map((a) => `<option value="${esc(String(a.id))}">${esc(a.code)} — ${esc(acctName(a))}</option>`).join('');

  return `<div class="two">
    <div class="card">
      <div class="actions">
        <h2>${esc(L(lang, 'الحسابات البنكية', 'Bank accounts'))}</h2>
      </div>
      ${accounts.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الحساب', 'Account'))}</th>
        <th>${esc(L(lang, 'حساب الدليل', 'Ledger account'))}</th><th>${esc(L(lang, 'العملة', 'Currency'))}</th>
        <th class="num">${esc(L(lang, 'رصيد الدفاتر', 'Book balance'))}</th>
      </tr></thead><tbody>
      ${accounts.map((a) => `<tr>
        <td class="mono">${esc(a.code)}</td>
        <td>${esc(acctName(a))}</td>
        <td class="mono">${esc(a.account_code)}</td>
        <td class="mono">${esc(a.currency)}</td>
        <td class="num">${money2(a.book_cents)}</td>
      </tr>`).join('')}
      </tbody></table></div>` : emptyState({
        icon: '/banks',
        title: L(lang, 'مفيش حسابات بنكية بعد', 'No bank accounts yet'),
        body: L(lang, 'الحساب البنكي اسم لحساب من الأصول في الدليل، والتسوية بتقارن كشف البنك بالدفاتر.', 'A bank account is a name for one of the asset accounts; the reconciliation compares the statement with the books.'),
        href: '#new-bank', cta: L(lang, 'أضف حسابًا', 'Add one'),
      })}
    </div>
    <div class="card" id="new-bank">
      <h2>${esc(L(lang, 'حساب بنكي جديد', 'New bank account'))}</h2>
      <form method="post" action="/banks">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" required maxlength="16" dir="ltr" placeholder="CIB-1"></div>
          <div class="field"><label>${esc(L(lang, 'العملة', 'Currency'))}</label><input name="currency" dir="ltr" maxlength="3" value="EGP"></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" dir="ltr"></div>
        <div class="field"><label>${esc(L(lang, 'حساب الدليل (من الأصول، قابل للترحيل)', 'Ledger account (asset, postable)'))}</label>
          <select name="account_code" required>${accountOpts}</select></div>
        <button class="btn">${esc(L(lang, 'إضافة', 'Add'))}</button>
      </form>
    </div>
  </div>

  <div class="two" style="margin-top:var(--gap)">
  </div>

  <div class="card" style="margin-top:var(--gap)">
      <h2>${esc(L(lang, 'تسوية شهر', 'Reconcile a month'))}</h2>
      ${accounts.length ? `<form method="post" action="/banks/reconcile">
        <div class="row2">
          <div class="field"><label for="bk-bank">${esc(L(lang, 'الحساب البنكي', 'Bank account'))}</label>
            <select id="bk-bank" name="bank_account_id" required>${bankOpts}</select></div>
          <div class="field"><label for="bk-period">${esc(L(lang, 'الشهر', 'Month'))}</label>
            <select id="bk-period" name="period" required>${periodOpts}</select></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'رصيد كشف البنك', 'Statement balance'))}</label>
          <input name="statement" inputmode="decimal" required placeholder="0.00"></div>
        <div class="field"><label>${esc(L(lang, 'سبب الفرق (لو فيه فرق)', 'Reason for the difference (if any)'))}</label>
          <input name="note" maxlength="200"></div>
        <button class="btn">${esc(L(lang, 'اعتمد التسوية', 'Sign off'))}</button>
        <p class="small muted">${esc(L(lang,
          'الاعتماد بيقرا رصيد الدفاتر من القيود المرحّلة في لحظة الاعتماد. لو فيه فرق ومفيش سبب مكتوب، التسوية بتترفض.',
          'The book balance is read from posted entries at the moment of signing off. A difference without a written reason is refused.'))}</p>
      </form>` : `<p class="muted">${esc(L(lang, 'أضف حسابًا بنكيًا الأول.', 'Add a bank account first.'))}</p>`}
    </div>
  </div>

  <div class="card" style="margin-top:var(--gap)">
      <h2>${esc(L(lang, 'التسويات', 'Reconciliations'))}</h2>
      ${reconciliations.length ? `<div class="tscroll"><table class="stack" style="min-width:44rem"><thead><tr>
        <th>${esc(L(lang, 'الشهر', 'Month'))}</th><th>${esc(L(lang, 'الحساب', 'Account'))}</th>
        <th class="num">${esc(L(lang, 'كشف البنك', 'Statement'))}</th><th class="num">${esc(L(lang, 'الدفاتر', 'Books'))}</th>
        <th>${esc(L(lang, 'الفرق', 'Difference'))}</th><th>${esc(L(lang, 'السبب', 'Reason'))}</th>
      </tr></thead><tbody>
      ${reconciliations.map((r) => {
        const a = byId.get(String(r.bank_account_id));
        return `<tr>
          <td>${esc(monthName(r.period, lang))}</td>
          <td>${esc(a ? `${a.code} — ${acctName(a)}` : String(r.bank_account_id))}</td>
          <td class="num">${money2(r.statement_cents)}</td>
          <td class="num">${money2(r.book_cents)}</td>
          <td>${diffCell(r)}</td>
          <td>${esc(r.note || '—')}</td>
        </tr>`;
      }).join('')}
      </tbody></table></div>` : emptyState({
        icon: '/banks',
        title: L(lang, 'مفيش تسويات بعد', 'No reconciliations yet'),
        body: L(lang, 'كل شهر بيتسوّى مرة واحدة، والقيمة بتتحدّث لو أعدت الاعتماد بسبب مكتوب.', 'A month is reconciled once; signing off again with a written reason updates the figures.'),
      })}
  </div>`;
}
