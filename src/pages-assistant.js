// The assistant screen: one question box, one answer that names where it came from, and the
// link to the screen the answer is about.
import { esc } from './ui.js';
import { L } from './i18n.js';
import { SUGGESTIONS } from './assistant.js';

const SOURCE = {
  data: ['من دفاترك', 'From your books'],
  guide: ['من دليل النظام', 'From the guide'],
  fallback: ['مش معروف', 'Not known'],
  empty: ['', ''],
};

export function assistantBody({ lang, question, result }) {
  const t = (ar, en) => esc(L(lang, ar, en));
  const source = result && result.source ? SOURCE[result.source] || ['', ''] : null;
  return `
  <div class="card">
    <form method="get" action="/assistant" class="q-stack" role="search">
      <div class="field">
        <label for="assistant-q">${t('سؤالك', 'Your question')}</label>
        <input id="assistant-q" name="q" value="${esc(question || '')}" autocomplete="off"
               placeholder="${t('مثال: رصيد عميل النيل، أو إزاي أصدّر تقرير؟', 'For example: the balance of Nile Co, or how do I export a report?')}">
      </div>
      <div class="q-page-actions"><button class="btn">${t('اسأل', 'Ask')}</button></div>
    </form>
  </div>
  ${result && result.answer ? `<div class="card">
    ${source && source[0] ? `<div class="small muted" style="margin-bottom:8px">${esc(L(lang, source[0], source[1]))}</div>` : ''}
    <p style="margin:0 0 var(--s1);white-space:pre-line">${esc(result.answer)}</p>
    ${result.href ? `<a class="btn" href="${esc(result.href)}">${t('افتح الشاشة', 'Open the screen')}</a>` : ''}
  </div>` : ''}
  <div class="card">
    <h2 style="font-size:15px;margin:0 0 8px">${t('أسئلة يسألها الناس', 'Questions people ask')}</h2>
    <div class="q-stack">
      ${SUGGESTIONS.map(([ar, en]) => `<a href="/assistant?q=${encodeURIComponent(lang === 'en' ? en : ar)}">${esc(lang === 'en' ? en : ar)}</a>`).join('')}
    </div>
    <p class="small muted" style="margin:var(--s1) 0 0">${t(
      'الأرقام تُقرأ من دفاترك لحظة السؤال، والشرح من دليل النظام. لو السؤال مش مفهوم، المساعد بيقول كده بدل ما يخمّن.',
      'The numbers are read from your books at the moment you ask, and the explanations come from the product guide. When it does not understand, it says so instead of guessing.')}</p>
  </div>`;
}
