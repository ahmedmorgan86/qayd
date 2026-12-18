// The sessions screen: where this account is signed in, and the button that ends the ones
// the person does not recognise.
import { esc } from './ui.js';
import { L, fmtDateTime } from './i18n.js';

export function sessionsBody({ lang, sessions }) {
  const t = (ar, en) => esc(L(lang, ar, en));
  const rows = sessions.map((s) => `<tr>
    <td class="small">${esc(s.current ? t('هذا الجهاز', 'This device') : (s.device || t('جهاز غير معروف', 'Unknown device')))}</td>
    <td class="small mono" dir="ltr">${esc(s.ip || '—')}</td>
    <td class="small">${esc(fmtDateTime(s.lastSeenAt, lang))}</td>
    <td class="small">${esc(fmtDateTime(s.createdAt, lang))}</td>
    <td class="small">${esc(fmtDateTime(s.expiresAt, lang))}</td>
    <td>${s.current ? '' : `<form method="post" action="/account/sessions/revoke">
      <input type="hidden" name="id" value="${esc(s.id)}">
      <button class="btn ghost small">${t('إنهاء', 'End')}</button></form>`}</td>
  </tr>`).join('');
  return `
  <div class="card">
    <h2>${t('الجلسات المفتوحة', 'Open sessions')}</h2>
    <p class="small muted">${t('كل جهاز دخل منه حسابك بجلسة سارية يظهر هنا. لو شفت جهازًا لا تعرفه، أنهِ جلسته وغيّر كلمة المرور.',
      'Every device with a live session on your account is listed here. If one is not yours, end it and change your password.')}</p>
    ${rows ? `<div class="tscroll"><table>
      <thead><tr><th>${t('الجهاز', 'Device')}</th><th>${t('العنوان', 'Address')}</th><th>${t('آخر نشاط', 'Last seen')}</th>
      <th>${t('بدأت', 'Started')}</th><th>${t('تنتهي', 'Expires')}</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : `<p class="muted">${t('لا جلسات أخرى.', 'No other sessions.')}</p>`}
    <form method="post" action="/account/sessions/revoke-others" style="margin-top:12px">
      <button class="btn">${t('أنهِ كل الجلسات الأخرى', 'End every other session')}</button>
    </form>
  </div>`;
}
