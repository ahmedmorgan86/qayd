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
      <button class="btn ghost small" style="white-space:nowrap">${t('إنهاء', 'End')}</button></form>`}</td>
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

// The second factor's own screen: switch it on, prove the app works, keep the recovery codes, and
// switch it off with a code so a stolen session cannot quietly remove the lock.
export function twoFactorBody({ lang, state, secret = '', otpauth = '', recoveryCodes = null, error = '' }) {
  const t = (ar, en) => esc(L(lang, ar, en));
  const err = error ? `<div class="q-note q-note-bad">${esc(error)}</div>` : '';
  if (recoveryCodes && recoveryCodes.length) {
    return `
    <div class="card">
      <h2>${t('أكواد الاسترجاع', 'Recovery codes')}</h2>
      <p class="small muted">${t('كل كود يشتغل مرة واحدة لو التليفون ضاع. اكتبهم أو اطبعهم الآن — مش هيظهروا تاني.',
        'Each code works once if the phone is lost. Write them down or print them now; they will not be shown again.')}</p>
      <div class="tscroll"><table><tbody>
        ${recoveryCodes.map((c) => `<tr><td class="mono" dir="ltr">${esc(c)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="small muted">${t('لو خلصوا، تقدر تعمل مجموعة جديدة من نفس الشاشة.', 'When they run out, you can make a new set from the same screen.')}</p>
      <p><a class="btn" href="/account/two-factor">${t('تمام، حفظتهم', 'Done, I have them')}</a></p>
    </div>`;
  }
  if (state.enabled) {
    return `
    <div class="card">
      <h2>${t('التحقق بخطوتين: مفعّل', 'Two-factor: on')}</h2>
      <p class="small muted">${t('بعد كلمة المرور، الدخول بيطلب كود من تطبيق المصادقة على تليفونك.',
        'After the password, signing in asks for a code from the authenticator app on your phone.')}</p>
      ${err}
      <form method="post" action="/account/two-factor/codes" style="margin-bottom:12px">
        <button class="btn ghost">${t('أكواد استرجاع جديدة', 'New recovery codes')}</button>
      </form>
      <form method="post" action="/account/two-factor/off">
        <label class="small">${t('للإيقاف، اكتب كود حالي من التطبيق', 'To switch it off, type a current code from the app')}
          <input type="text" name="code" dir="ltr" inputmode="numeric" maxlength="11" required
            style="display:block;width:100%;margin-top:4px;padding:8px;border:1px solid var(--line);border-radius:6px;font-family:var(--font)">
        </label>
        <button class="btn ghost" style="margin-top:8px">${t('إيقاف التحقق بخطوتين', 'Switch two-factor off')}</button>
      </form>
    </div>`;
  }
  if (secret) {
    return `
    <div class="card">
      <h2>${t('تفعيل التحقق بخطوتين', 'Switch two-factor on')}</h2>
      <p class="small muted">${t('افتح تطبيق المصادقة (Google Authenticator أو أي تطبيق TOTP)، اختار «إضافة حساب» واكتب السر ده، وبعدين اكتب الكود اللي هيظهر.',
        'Open an authenticator app (Google Authenticator or any TOTP app), choose "add account", type this secret, then type the code it shows.')}</p>
      <div class="tscroll"><table><tbody>
        <tr><th>${t('السر', 'Secret')}</th><td class="mono" dir="ltr">${esc(secret)}</td></tr>
      </tbody></table></div>
      <p class="small muted" style="margin-top:8px">${t('أو الصق الرابط ده في التطبيق لو بيدعم اللصق:', 'Or paste this link into the app if it accepts one:')}</p>
      <div class="mono small" dir="ltr" style="word-break:break-all;overflow-wrap:anywhere;padding:12px;line-height:1.5;border:1px solid var(--line);border-radius:6px;background:var(--surface)">${esc(otpauth)}</div>
      ${err}
      <form method="post" action="/account/two-factor/confirm" style="margin-top:12px">
        <label class="small">${t('الكود من التطبيق', 'Code from the app')}
          <input type="text" name="code" dir="ltr" inputmode="numeric" maxlength="6" required
            style="display:block;width:100%;margin-top:4px;padding:8px;border:1px solid var(--line);border-radius:6px;font-family:var(--font)">
        </label>
        <button class="btn" style="margin-top:8px">${t('تأكيد وتفعيل', 'Confirm and switch on')}</button>
      </form>
    </div>`;
  }
  return `
    <div class="card">
      <h2>${t('التحقق بخطوتين', 'Two-factor')}</h2>
      <p class="small muted">${t('خطوة تانية عند الدخول: كلمة المرور، وبعدها كود من تليفونك. لو حد عرف كلمة المرور لوحده، مش هيقدر يدخل.',
        'A second step at sign-in: the password, then a code from your phone. Someone with only the password cannot get in.')}</p>
      ${err}
      <form method="post" action="/account/two-factor/start">
        <button class="btn">${t('شغّل التحقق بخطوتين', 'Switch two-factor on')}</button>
      </form>
    </div>`;
}
