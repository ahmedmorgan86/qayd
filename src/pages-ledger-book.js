// The general ledger screen: the whole book for a period, account by account, with the balance each
// account carried in and out. This is the page an accountant hands an auditor, so the totals at the
// foot have to be the period's debits and credits - equal, or the book is broken.
import { L, fmtDate, fmtDayFirst, dateHint } from './i18n.js';
import { esc } from './ui.js';
import { fmtMoney } from './money.js';
import * as C from './components.js';

export function generalLedgerBody({ lang, book, accounts = [] }) {
  const nameOf = (a) => (lang === 'en' ? a.name_en : a.name_ar);
  return `<div class="card">
    <form method="get" action="/reports/ledger" class="actions" style="flex-wrap:wrap;margin:0">
      <label for="gl-from" style="margin:0">${esc(L(lang, 'من', 'From'))}</label>
      <input id="gl-from" type="text" inputmode="numeric" autocomplete="off" name="from" value="${esc(fmtDayFirst(book.from))}" placeholder="${esc(dateHint(lang))}">
      <label for="gl-to" style="margin:0">${esc(L(lang, 'إلى', 'To'))}</label>
      <input id="gl-to" type="text" inputmode="numeric" autocomplete="off" name="to" value="${esc(fmtDayFirst(book.to))}" placeholder="${esc(dateHint(lang))}">
      <label for="gl-account" style="margin:0">${esc(L(lang, 'الحساب', 'Account'))}</label>
      <select id="gl-account" name="code">
        <option value="">${esc(L(lang, 'كل الحسابات', 'All accounts'))}</option>
        ${accounts.map((a) => `<option value="${esc(a.code)}"${a.code === book.code ? ' selected' : ''}>${esc(a.code)} — ${esc(lang === 'en' ? a.name_en : a.name_ar)}</option>`).join('')}
      </select>
      <button class="btn sm" type="submit">${esc(L(lang, 'عرض', 'Show'))}</button>
    </form>
  </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    ${C.kpi({ label: L(lang, 'حسابات في الدفتر', 'Accounts in the book'), value: String(book.accounts.length) })}
    ${C.kpi({ label: L(lang, 'إجمالي المدين', 'Total debit'), value: fmtMoney(book.totals.debit) })}
    ${C.kpi({ label: L(lang, 'إجمالي الدائن', 'Total credit'), value: fmtMoney(book.totals.credit) })}
    ${C.kpi({ label: L(lang, 'متوازن', 'Balanced'), value: book.totals.debit === book.totals.credit ? L(lang, 'نعم', 'Yes') : L(lang, 'لا', 'No') })}
  </div>
  ${book.accounts.length ? book.accounts.map((a) => C.card({
    title: `${a.code} — ${nameOf(a)}`,
    body: `${C.table({
      caption: null,
      columns: [
        { label: L(lang, 'التاريخ', 'Date') },
        { label: L(lang, 'القيد', 'Entry') },
        { label: L(lang, 'البيان', 'Description') },
        { label: L(lang, 'مدين', 'Debit'), num: true },
        { label: L(lang, 'دائن', 'Credit'), num: true },
        { label: L(lang, 'الرصيد', 'Balance'), num: true },
      ],
      rows: [
        [`<span class="q-muted">${esc(L(lang, 'رصيد أول الفترة', 'Opening balance'))}</span>`, '', '', '', '',
          `<span class="q-num">${esc(fmtMoney(a.opening))}</span>`],
        ...a.entries.map((e) => [
          `<span class="q-muted">${esc(fmtDate(e.date, lang))}</span>`,
          `<a class="mono" href="/entries/${esc(String(e.entry_id))}">${esc(`JE-${e.year}-${String(e.entry_no).padStart(4, '0')}`)}</a>`,
          esc(e.description || e.memo || ''),
          e.debit ? `<span class="q-num">${esc(fmtMoney(e.debit))}</span>` : '',
          e.credit ? `<span class="q-num">${esc(fmtMoney(e.credit))}</span>` : '',
          `<span class="q-num">${esc(fmtMoney(e.balance))}</span>`,
        ]),
      ],
      foot: `<tr><td colspan="3">${esc(L(lang, 'حركة الفترة ثم الرصيد الختامي', 'Period movement, then the closing balance'))}</td>
        <td class="q-num">${esc(fmtMoney(a.debit))}</td><td class="q-num">${esc(fmtMoney(a.credit))}</td>
        <td class="q-num"><b>${esc(fmtMoney(a.closing))}</b></td></tr>`,
    })}`,
  })).join('') : C.emptyState({
    title: L(lang, 'لا حركة في الفترة', 'No movement in this period'),
    body: L(lang, 'لا قيود مرحّلة بين هذين التاريخين. وسّع الفترة أو اختر حسابًا آخر.', 'No entries were posted between these two dates. Widen the period or pick another account.'),
  })}`;
}
