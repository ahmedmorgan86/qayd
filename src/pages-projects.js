// The projects screen: a budget against what the books say the project has actually cost. The spent
// figure is never typed in - it is the expense lines posted against the project's cost centre - and a
// project over its budget says so in red rather than in a footnote.
import { L, fmtDate } from './i18n.js';
import { esc, money, pill, emptyState } from './ui.js';

export function projectsBody({ lang, projects, centres, today }) {
  const centreOpts = centres.map((c) => `<option value="${esc(c.code)}">${esc(c.code)} — ${esc(lang === 'en' ? c.name_en || c.name_ar : c.name_ar)}</option>`).join('');
  // A project is a budget and a cost centre, so a company with no cost centres cannot make one yet.
  // The screen says that and points at the page that fixes it, instead of an empty list to pick from.
  const noCentres = centres.length === 0;
  return `<div class="two">
    <div class="card">
      <div class="actions"><h2>${esc(L(lang, 'المشاريع', 'Projects'))}</h2></div>
      ${projects.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'المشروع', 'Project'))}</th>
        <th>${esc(L(lang, 'الميزانية', 'Budget'))}</th><th>${esc(L(lang, 'المصروف', 'Spent'))}</th>
        <th>${esc(L(lang, 'الباقي', 'Remaining'))}</th><th>${esc(L(lang, 'الحالة', 'State'))}</th><th></th>
      </tr></thead><tbody>${projects.map((p) => `<tr>
        <td class="mono">${esc(p.code)}</td>
        <td>${esc(lang === 'en' ? p.name_en || p.name_ar : p.name_ar)}</td>
        <td class="num mono">${esc(money(Number(p.budget_cents)))}</td>
        <td class="num mono">${esc(money(Number(p.spent_cents)))}</td>
        <td class="num mono">${esc(money(Number(p.remaining_cents)))}</td>
        <td>${p.status !== 'active' ? pill(L(lang, 'مقفول', 'Closed'), '')
          : p.over_budget ? pill(L(lang, 'تجاوز الميزانية', 'Over budget'), 'bad')
          : pill(L(lang, 'شغال', 'Active'), 'ok')}</td>
        <td>${p.status === 'active' ? `<form method="post" action="/projects/close" class="actions" style="margin:0">
          <input type="hidden" name="code" value="${esc(p.code)}">
          <input name="note" maxlength="200" placeholder="${esc(L(lang, 'سبب الإقفال لو صرف بلا إيراد', 'Why, if it spent and billed nothing'))}" style="min-width:12rem">
          <button type="submit" class="btn ghost sm">${esc(L(lang, 'اقفل المشروع', 'Close'))}</button></form>` : ''}</td>
      </tr>`).join('')}</tbody></table></div>`
    : emptyState({ icon: 'chart', title: L(lang, 'مفيش مشاريع بعد', 'No projects yet'),
        body: L(lang, 'المشروع ميزانية ومركز تكلفة، والمصروف بيتقرأ من القيود المرحّلة على المركز ده.', 'A project is a budget and a cost centre; what it cost is read from the entries posted against that centre.') })}
    </div>

    <div class="card">
      <div class="actions"><h2>${esc(L(lang, 'مشروع جديد', 'New project'))}</h2></div>
      <form method="post" action="/projects" class="grid2">
        <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label>
          <input name="code" dir="ltr" placeholder="PRJ-1" required></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name in Arabic'))}</label>
          <input name="name_ar" required></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name in English'))}</label>
          <input name="name_en" dir="ltr"></div>
        <div class="field"><label>${esc(L(lang, 'مركز التكلفة', 'Cost centre'))}</label>
          ${noCentres
    ? `<p class="small muted">${esc(L(lang, 'مفيش مراكز تكلفة عندك لسه. المشروع بيتحسب على مركز تكلفة، فاعمل واحد الأول من', 'You have no cost centres yet. A project is costed against one, so make one first on'))}
            <a href="/cost-centers" style="text-decoration:underline">${esc(L(lang, 'شاشة مراكز التكلفة', 'the cost centres screen'))}</a>.</p>`
    : `<select name="cost_center" required>${centreOpts}</select>`}</div>
        <div class="field"><label>${esc(L(lang, 'الميزانية', 'Budget'))}</label>
          <input name="budget" dir="ltr" inputmode="decimal" placeholder="50000.00" required></div>
        <div class="field"><label>${esc(L(lang, 'يبدأ في', 'Starts on'))}</label>
          <input name="starts_on" type="date" value="${esc(today)}"></div>
        <div class="field"><label>${esc(L(lang, 'ينتهي في', 'Ends on'))}</label>
          <input name="ends_on" type="date"></div>
        <div class="field"><button type="submit"${noCentres ? ' disabled' : ''}>${esc(L(lang, 'أضف المشروع', 'Add the project'))}</button></div>
      </form>
      <p class="small muted">${esc(L(lang, 'المصروف بيتحسب من القيود المرحّلة على مركز التكلفة، مش مكتوب بإيد. المشروع المقفول مش بياخد شغل جديد.', 'Spent is computed from the entries posted against the cost centre, never typed in. A closed project takes no new work.'))}</p>
    </div>
  </div>`;
}
