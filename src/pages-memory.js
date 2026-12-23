// The company memory file, on screen: the file's own text, and the notes box that rewrites it.
import { esc } from './html.js';

const L = (lang, ar, en) => (lang === 'en' ? en : ar);

export function memoryBody({ lang, text, notes, failed = '', ok = '', err = '' }) {
  return `<div class="card">
      <div class="actions">
        <h2>${esc(L(lang, 'الملف', 'The file'))}</h2>
        <span class="muted small">${esc(L(lang, 'بيتكتب من جديد كل مرة تفتح الصفحة', 'Rewritten every time this page opens'))}</span>
      </div>
      ${failed ? `<p class="warn">${esc(L(lang, 'الملف مااتكتبش على القرص: ', 'The file could not be written to disk: '))}${esc(failed)}</p>` : ''}
      <pre dir="ltr" style="white-space:pre-wrap;word-break:break-word;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-in);padding:var(--s2);margin:0;font-size:13px;line-height:1.55">${esc(text || L(lang, '(الملف فاضي)', '(the file is empty)'))}</pre>
      <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'الملف فيه اسم الشركة والإعدادات المهمة وملاحظاتك بس. مفيش فيه أي مبلغ أو رصيد أو حالة دفاتر — الأرقام المحاسبية بتفضل في الداتابيز.',
        'The file holds the company name, the settings that matter and your notes. No amount, balance or ledger state: accounting numbers stay in the database.'))}</p>
    </div>
    <div class="card" style="margin-top:var(--gap)">
      <h2>${esc(L(lang, 'ملاحظاتك', 'Your notes'))}</h2>
      <form method="post" action="/settings/memory">
        <div class="field"><label for="mem-notes">${esc(L(lang, 'الملاحظات', 'Notes'))}</label>
          <textarea id="mem-notes" name="notes" rows="8" maxlength="4000" style="width:100%">${esc(notes || '')}</textarea></div>
        <button class="btn">${esc(L(lang, 'احفظ الملاحظات', 'Save the notes'))}</button>
      </form>
    </div>`;
}
