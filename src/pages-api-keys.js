// The screen where a key is born and where it dies.
//
// Two things decide its shape. The secret is shown once, in the answer to the form that made it, and
// never again: it is not put in a redirect, because a URL ends up in a browser's history and a
// server's log. And the list carries what a person needs to judge a key - what it may do, when it was
// last used, whether it is dead - never the secret and never the hash.
import { esc } from './html.js';
import { badge } from './components.js';

const L = (lang, ar, en) => (lang === 'en' ? en : ar);

const AREA_LABEL = {
  invoices: ['الفواتير', 'Invoices'],
  partners: ['العملاء والموردون', 'Customers and suppliers'],
  accounts: ['دليل الحسابات والقيود', 'Chart of accounts and entries'],
  reports: ['التقارير', 'Reports'],
  stock: ['المخزون', 'Stock'],
  settings: ['الإعدادات', 'Settings'],
};

const ACTION_LABEL = { view: ['عرض', 'read'], create: ['إضافة', 'create'], edit: ['تعديل', 'edit'] };

const scopeLabel = (scope, lang) => {
  if (scope === 'admin') return L(lang, 'إدارة: المفاتيح وإعدادات الشركة', 'Admin: keys and company settings');
  const [area, action] = String(scope).split(':');
  const a = AREA_LABEL[area];
  const act = ACTION_LABEL[action];
  return `${a ? L(lang, a[0], a[1]) : area} · ${act ? L(lang, act[0], act[1]) : action}`;
};

export function apiKeysBody({ lang, keys = [], areas = [], actions = [], created = null, ok = '', err = '' }) {
  const shown = created
    ? `<div class="card" style="margin-bottom:var(--gap)">
        <h2>${esc(L(lang, 'المفتاح اتكوّن — ده السر، وهتشوفه مرة واحدة بس', 'The key is made. This is the secret, and you will see it once'))}</h2>
        <p class="small muted">${esc(L(lang,
          'انسخه دلوقتي وحطه عند النظام اللي هيتكلم مع قيد. إحنا مش بنحتفظ بالسر نفسه، فلو ضاع ما ينفعش نطلعه تاني — تلغي المفتاح وتعمل واحد جديد.',
          'Copy it now and put it where the system that talks to Qayd keeps its secrets. We do not keep the secret itself, so it cannot be shown again if it is lost: revoke the key and make another.'))}</p>
        <pre dir="ltr" id="new-secret" style="white-space:pre-wrap;word-break:break-all;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-in);padding:var(--s2);margin:0 0 var(--s1);font-size:13px">${esc(created.secret)}</pre>
        <p class="small"><strong>${esc(created.name)}</strong> · ${esc((created.scopes || []).map((s) => scopeLabel(s, lang)).join(' · '))}</p>
      </div>`
    : '';

  const rows = keys.map((k) => {
    const dead = Boolean(k.revoked_at);
    return `<tr>
      <td>${esc(k.name)}</td>
      <td class="mono small" dir="ltr">${esc(k.prefix)}…</td>
      <td class="small">${esc((k.scopes || []).map((s) => scopeLabel(s, lang)).join(' · '))}</td>
      <td>${dead ? badge({ label: L(lang, 'ملغي', 'Revoked'), tone: 'bad' }) : badge({ label: L(lang, 'شغّال', 'Active'), tone: 'ok' })}</td>
      <td class="small muted">${esc(k.last_used_at ? String(k.last_used_at).replace('T', ' ').slice(0, 16) : L(lang, 'لسه ماستخدمش', 'never used'))}</td>
      <td>${dead ? '' : `<form method="post" action="/settings/api-keys/revoke" style="display:inline">
        <input type="hidden" name="id" value="${esc(String(k.id))}">
        <button class="btn ghost sm" type="submit">${esc(L(lang, 'الغي', 'Revoke'))}</button>
      </form>`}</td>
    </tr>`;
  }).join('');

  const boxes = areas.flatMap((area) => actions.map((action) => {
    const id = `sc-${area}-${action}`;
    return `<label class="small" style="display:flex;align-items:center;gap:8px;margin:4px 0" for="${id}">
      <input type="checkbox" id="${id}" name="scopes" value="${esc(area + ':' + action)}" style="width:auto">
      <span>${esc(scopeLabel(`${area}:${action}`, lang))}</span></label>`;
  })).join('');

  return `${shown}
    <div class="card">
      <div class="actions"><h2>${esc(L(lang, 'المفاتيح', 'Keys'))}</h2>
        <span class="muted small">${esc(L(lang, 'مفتاح = شركة واحدة + اللي مكتوب عليه وبس', 'A key is one company and exactly what is written on it'))}</span></div>
      ${keys.length ? `<div style="overflow-x:auto"><table class="q-table">
        <thead><tr>
          <th>${esc(L(lang, 'الاسم', 'Name'))}</th>
          <th>${esc(L(lang, 'البداية', 'Prefix'))}</th>
          <th>${esc(L(lang, 'بيسمح بـ', 'May do'))}</th>
          <th>${esc(L(lang, 'الحالة', 'State'))}</th>
          <th>${esc(L(lang, 'آخر استخدام', 'Last used'))}</th>
          <th></th>
        </tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="muted">${esc(L(lang, 'مفيش مفاتيح على الشركة دي.', 'There are no keys on this company.'))}</p>`}
    </div>
    <div class="card" style="margin-top:var(--gap)">
      <h2>${esc(L(lang, 'مفتاح جديد', 'A new key'))}</h2>
      <form method="post" action="/settings/api-keys/create">
        <div class="field"><label for="key-name">${esc(L(lang, 'الاسم', 'Name'))}</label>
          <input id="key-name" name="name" maxlength="60" required placeholder="${esc(L(lang, 'مثال: نظام المخزون', 'For example: the stock system'))}"></div>
        <fieldset style="border:0;padding:0;margin:0 0 var(--s1)">
          <legend class="small muted" style="padding:0 0 8px">${esc(L(lang, 'المفتاح بيعمل اللي تختاره هنا وبس. مفيش حذف، ومفيش فلوس.', 'The key does exactly what you tick here. No deleting, no money.'))}</legend>
          <label class="small" style="display:flex;align-items:center;gap:8px;margin:4px 0" for="sc-admin">
            <input type="checkbox" id="sc-admin" name="scopes" value="admin" style="width:auto">
            <span>${esc(scopeLabel('admin', lang))}</span></label>
          ${boxes}
        </fieldset>
        <button class="btn" type="submit">${esc(L(lang, 'كوّن المفتاح', 'Make the key'))}</button>
      </form>
      <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'السر بيظهر مرة واحدة بعد ما تدوس. المفتاح بيتقفل لوحده لو الشركة اتأرشفت، وتقدر تلغيه في أي وقت من القايمة فوق.',
        'The secret appears once, after you press the button. A key stops working if the company is archived, and you can revoke it at any time from the list above.'))}</p>
    </div>`;
}
