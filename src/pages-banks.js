// The banks screen: the company's bank accounts, what the books say each one holds at a month
// end, and the monthly sign-off against the bank's own statement. A difference that nobody has
// explained is refused, because that is the number someone discovers a year later.
import { L, fmtDate, fmtMonthShort } from './i18n.js';
import { fmtMoney } from './money.js';
import { esc, money, pill, emptyState } from './ui.js';

const monthName = (period, lang) => {
  const [y, m] = String(period || '').split('-');
  return y && m ? `${fmtMonthShort(`${y}-${m}`, lang)} ${y}` : String(period || '');
};

// The arithmetic the sign-off is held to, on the screen rather than only in the refusal: what the
// books say at the month end, the movements the bank has not seen, and the statement balance that
// follows. A person who can read this before typing the statement does not have to be told twice.
function bridgeBlock(movements, lang, money2) {
  const o = movements.outstanding;
  if (!o) return '';
  // The sign belongs to the figure, and in a right-to-left page a bare "-" in front of a number
  // lands on the wrong side of it: the cell is pinned left-to-right so "− 0.00" reads as written.
  const line = (label, cents, sign = '') => `<tr>
      <td>${esc(label)}</td>
      <td class="num"><span dir="ltr">${sign}${money2(Math.abs(Number(cents || 0)))}</span></td>
    </tr>`;
  return `<div style="margin:0 0 var(--s2)">
    <h3 style="margin-top:0">${esc(L(lang, 'مطابقة رصيد الكشف', 'What the statement balance should be'))}</h3>
    <div class="tscroll"><table class="stack" style="min-width:32rem"><tbody>
      ${line(L(lang, 'رصيد الدفاتر آخر الشهر', 'Book balance at the month end'), o.book)}
      ${line(L(lang, `معلّق داخل (${o.inCount})`, `Outstanding in (${o.inCount})`), o.inTotal, '− ')}
      ${line(L(lang, `معلّق خارج (${o.outCount})`, `Outstanding out (${o.outCount})`), o.outTotal, '+ ')}
      <tr><td><strong>${esc(L(lang, 'رصيد الكشف المطلوب', 'Statement balance that agrees'))}</strong></td>
        <td class="num"><strong>${money2(o.expectedStatement)}</strong></td></tr>
    </tbody></table></div>
    <p class="small muted" style="margin:var(--s1) 0 0">${esc(L(lang,
      'لو الكشف مش مطابق للرقم ده، فيه حركة ناقصة في الدفاتر أو علامة ناقصة على حركة. علّم على اللي في الكشف أو سجّل الناقص، وبعدها اعتمد.',
      'If the statement is not this number, a movement is missing from the books or a tick is missing on one. Tick what you found on the statement or post what is missing, then sign off.'))}</p>
  </div>`;
}

export function banksBody({ lang, accounts, reconciliations, assets, period, today, movements = null, transferTo = [] }) {
  const money2 = (cents) => money(Number(cents || 0));
  const acctName = (a) => (lang === 'en' ? a.name_en || a.name_ar : a.name_ar);
  const byId = new Map(accounts.map((a) => [String(a.id), a]));
  const diffCell = (r) => {
    const d = Number(r.difference_cents || 0);
    // A signed-off month whose book balance has moved since: a posting was dated back into it. The
    // stored figure is what was agreed; the pill is the warning that the ledger no longer says it.
    const moved = r.stale ? ' ' + pill(L(lang, 'الدفاتر اتغيرت بعده', 'Books changed since'), 'bad') : '';
    if (d === 0) return pill(L(lang, 'مطابق', 'Agrees'), 'ok') + moved;
    return `${money2(d)} ` + (r.note ? pill(L(lang, 'مفسَّر', 'Explained'), 'warn') : pill(L(lang, 'غير مفسَّر', 'Unexplained'), 'bad')) + moved;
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

  return `  ${transferTo.length >= 2 ? `<div class="card">
    <h2>${esc(L(lang, 'تحويل بين حسابين', 'Transfer between accounts'))}</h2>
    <p class="small muted" style="margin:0 0 var(--s1)">${esc(L(lang,
      'الفلوس بتتحرك بين خزنة وحساب بنكي أو بين حسابين للشركة. مش مصروف ومش تحصيل: قيد واحد، سطر مدين وسطر دائن بنفس المبلغ.',
      "Money moving between the till and a bank account, or between two of the company's accounts. Not an expense and not a receipt: one entry, one debit and one credit for the same amount."))}</p>
    <form method="post" action="/banks/transfer">
      <div class="two">
        <div class="field"><label>${esc(L(lang, 'من حساب', 'From'))}</label>
          <select name="from_account" required>${transferTo.map((a) => `<option value="${esc(a.code)}">${esc(`${a.code} · ${lang === 'en' ? (a.name_en || a.name_ar) : a.name_ar}`)}</option>`).join('')}</select></div>
        <div class="field"><label>${esc(L(lang, 'إلى حساب', 'To'))}</label>
          <select name="to_account" required>${transferTo.map((a) => `<option value="${esc(a.code)}">${esc(`${a.code} · ${lang === 'en' ? (a.name_en || a.name_ar) : a.name_ar}`)}</option>`).join('')}</select></div>
      </div>
      <div class="two">
        <div class="field"><label>${esc(L(lang, 'المبلغ', 'Amount'))}</label>
          <input name="amount" inputmode="decimal" required dir="ltr" placeholder="0.00"></div>
        <div class="field"><label>${esc(L(lang, 'التاريخ', 'Date'))}</label>
          <input name="date" type="date" required value="${esc(today || '')}"></div>
      </div>
      <div class="field"><label>${esc(L(lang, 'بيان (اختياري)', 'Note (optional)'))}</label>
        <input name="note" maxlength="200"></div>
      <button class="btn">${esc(L(lang, 'سجّل التحويل', 'Post the transfer'))}</button>
    </form>
  </div>` : ''}
<div class="two">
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
          'الاعتماد بيقرا رصيد الدفاتر من القيود المرحّلة في لحظة الاعتماد. والفرق لازم يساوي الحركات اللي لسه ما اتعلّمش عليها: الدفاتر − معلّق داخل + معلّق خارج = رصيد الكشف. لو الباقي مش صفر، التسوية بتترفض ويقولك الباقي كام.',
          'The book balance is read from posted entries at the moment of signing off. The difference has to be the movements not yet ticked: books - outstanding in + outstanding out = the statement balance. Anything left over refuses the sign-off and names the amount.'))}</p>
      </form>` : `<p class="muted">${esc(L(lang, 'أضف حسابًا بنكيًا الأول.', 'Add a bank account first.'))}</p>`}
    </div>

  <div class="card" style="margin-top:var(--gap)">
    <h2>${esc(L(lang, 'حركة الشهر على الحساب البنكي', 'The month\'s movements on the bank account'))}</h2>
    <form method="get" action="/banks" class="actions" style="flex-wrap:wrap;margin:0 0 var(--s1)">
      <label for="mv-bank" style="margin:0">${esc(L(lang, 'الحساب البنكي', 'Bank account'))}</label>
      <select id="mv-bank" name="acct">
        ${accounts.map((a) => `<option value="${esc(String(a.id))}"${movements && String(movements.account.id) === String(a.id) ? ' selected' : ''}>${esc(a.code)} — ${esc(acctName(a))}</option>`).join('')}
      </select>
      <label for="mv-period" style="margin:0">${esc(L(lang, 'الشهر', 'Month'))}</label>
      <select id="mv-period" name="period">${periodOpts}</select>
      <button class="btn sm" type="submit">${esc(L(lang, 'عرض الحركة', 'Show the movements'))}</button>
    </form>
    ${!accounts.length ? `<p class="muted">${esc(L(lang, 'أضف حسابًا بنكيًا الأول.', 'Add a bank account first.'))}</p>`
      : !movements ? `<p class="small muted">${esc(L(lang,
        'اختار حسابًا وشهرًا لعرض الحركة اللي بيتكوّن منها رصيد الدفاتر، وتعلّم على اللي لقيته في كشف البنك.',
        'Pick an account and a month to see the movements the book balance is made of, and tick the ones you find on the statement.'))}</p>`
      : `<div class="grid" style="margin-bottom:var(--s2)">
        ${`<div class="kpi"><div class="k">${esc(L(lang, 'رصيد أول الشهر', 'Opening'))}</div><div class="v">${money2(movements.opening)}</div></div>`}
        ${`<div class="kpi"><div class="k">${esc(L(lang, 'معلَّم عليه', 'Ticked'))}</div><div class="v">${money2(movements.tickedIn - movements.tickedOut)}</div><div class="n">${esc(L(lang, `${movements.tickedCount} من ${movements.lines.length} حركة`, `${movements.tickedCount} of ${movements.lines.length} movements`))}</div></div>`}
        ${`<div class="kpi"><div class="k">${esc(L(lang, 'لسه ما اتعلّمش', 'Not ticked yet'))}</div><div class="v">${money2(movements.untickedIn - movements.untickedOut)}</div><div class="n">${esc(L(lang, `داخل ${fmtMoney(movements.untickedIn)} وخارج ${fmtMoney(movements.untickedOut)}`, `in ${fmtMoney(movements.untickedIn)} and out ${fmtMoney(movements.untickedOut)}`))}</div></div>`}
        ${`<div class="kpi"><div class="k">${esc(L(lang, 'رصيد آخر الشهر', 'Closing'))}</div><div class="v">${money2(movements.closing)}</div></div>`}
      </div>
      ${bridgeBlock(movements, lang, money2)}
      ${movements.lines.length ? `<div class="tscroll"><table class="stack" style="min-width:48rem"><thead><tr>
        <th>${esc(L(lang, 'معلَّم', 'Ticked'))}</th>
        <th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
        <th>${esc(L(lang, 'القيد', 'Entry'))}</th>
        <th>${esc(L(lang, 'البيان', 'Description'))}</th>
        <th class="num">${esc(L(lang, 'داخل', 'In'))}</th>
        <th class="num">${esc(L(lang, 'خارج', 'Out'))}</th>
        <th class="num">${esc(L(lang, 'الرصيد', 'Balance'))}</th>
      </tr></thead><tbody>
      ${movements.lines.map((l) => `<tr>
        <td data-label="${esc(L(lang, 'معلَّم', 'Ticked'))}">
          <form method="post" action="/banks/tick">
            <input type="hidden" name="bank_account_id" value="${esc(String(movements.account.id))}">
            <input type="hidden" name="period" value="${esc(movements.period)}">
            <input type="hidden" name="entry_id" value="${esc(String(l.entry_id))}">
            <input type="hidden" name="line_no" value="${esc(String(l.line_no))}">
            <input type="hidden" name="ticked" value="${l.ticked ? '0' : '1'}">
            <button class="btn ghost sm" type="submit" aria-label="${esc(l.ticked ? L(lang, 'شيل العلامة', 'Remove the tick') : L(lang, 'علّم عليه', 'Tick it'))}">${l.ticked
              ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>'
              : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/></svg>'}</button>
          </form>
        </td>
        <td data-label="${esc(L(lang, 'التاريخ', 'Date'))}">${esc(fmtDate(l.date, lang))}</td>
        <td data-label="${esc(L(lang, 'القيد', 'Entry'))}"><a class="mono" href="/entries/${esc(String(l.entry_id))}">JE-${esc(String(l.year))}-${esc(String(l.entry_no).padStart(4, '0'))}</a></td>
        <td data-label="${esc(L(lang, 'البيان', 'Description'))}">${esc(l.description || l.memo || '')}</td>
        <td class="num" data-label="${esc(L(lang, 'داخل', 'In'))}">${l.debit ? money2(l.debit) : ''}</td>
        <td class="num" data-label="${esc(L(lang, 'خارج', 'Out'))}">${l.credit ? money2(l.credit) : ''}</td>
        <td class="num" data-label="${esc(L(lang, 'الرصيد', 'Balance'))}">${money2(l.balance)}</td>
      </tr>`).join('')}
      </tbody></table></div>` : `<p class="small muted">${esc(L(lang, 'مفيش حركة على الحساب في الشهر ده.', 'No movement on this account in this month.'))}</p>`}`}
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
