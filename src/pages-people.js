// People and permissions: one screen. Every person gets a role, then a grid of switches,
// one per area and action, and a plain sentence saying what those switches add up to. No
// dialogs, no second page, and the switches are what the server actually reads.
import { L, fmtDate } from './i18n.js';
import { esc } from './ui.js';
import { AREAS, ACTIONS, ROLES, ROLE_LABEL, can, summarise } from './permissions.js';

// The audit rows are read by a person, in their language: an Arabic phrase for what
// happened, the person's own name, and "النظام" when the system did it by itself.
const ENTITY_AR = {
  document: ['مستند', 'document'], journal_entry: ['قيد يومية', 'journal entry'],
  membership: ['عضوية', 'membership'], account: ['حساب', 'account'],
  item: ['صنف', 'item'], partner: ['طرف', 'partner'], company: ['بيانات الشركة', 'company'],
  period: ['فترة', 'period'], payment: ['دفعة', 'payment'], stock_movement: ['حركة مخزون', 'stock movement'],
  employee: ['موظف', 'employee'], payroll_run: ['مرتب شهر', 'payroll run'],
  chart: ['شجرة الحسابات', 'chart'], subscription: ['اشتراك', 'subscription'],
  eta_notification: ['إشعار مصلحة الضرائب', 'ETA notice'], cost_center: ['مركز تكلفة', 'cost centre'],
  settings: ['إعدادات', 'settings'], import: ['استيراد', 'import'],
};
const VERB_AR = {
  create: ['إنشاء', 'created'], issue: ['إصدار', 'issued'], post: ['ترحيل', 'posted'],
  update: ['تعديل', 'updated'], delete: ['حذف', 'deleted'], remove: ['إزالة', 'removed'],
  permissions: ['تعديل صلاحيات', 'changed permissions'], close: ['إقفال', 'closed'],
  reopen: ['إعادة فتح', 'reopened'], pay: ['سداد', 'paid'],
  merge_flat_codes: ['دمج أكواد الشجرة القديمة', 'merged the old chart codes'],
  activate: ['تفعيل', 'activated'], deactivate: ['إيقاف', 'deactivated'],
  // The old rows keep cancel_draft: history is not rewritten, and the label says what was done at
  // the time it was recorded, which was a delete under the old name.
  delete_draft: ['حذف مسودة', 'deleted a draft'],
  cancel_draft: ['حذف مسودة', 'deleted a draft'], eta: ['إرسال للمصلحة', 'sent to the ETA'],
  receive: ['إضافة مخزون', 'received stock'], issue: ['صرف مخزون', 'issued stock'],
  accept: ['قبول', 'accepted'], reject: ['رفض', 'rejected'],
  open: ['فتح وردية', 'opened a shift'], close: ['إقفال وردية', 'closed a shift'],
};

// An action nobody wrote a label for still has to read like words: snake_case is a column name,
// not a sentence. The same goes for the actor, which the app stores as a role or a handle.
export function humanise(raw) {
  return String(raw || '').replace(/[_-]+/g, ' ').trim();
}
const ACTOR_AR = {
  owner: ['المالك', 'owner'], accountant: ['المحاسب', 'accountant'], cashier: ['الكاشير', 'cashier'],
  storekeeper: ['المخزني', 'storekeeper'], platform: ['مالك المنصّة', 'platform owner'],
  system: ['النظام', 'system'], seed: ['بيانات تجريبية', 'demo data'],
};
export function actorLabel(actor, lang) {
  const key = String(actor || '').trim();
  const known = ACTOR_AR[key.toLowerCase()];
  if (known) return lang === 'en' ? known[1] : known[0];
  return key; // a person's name or email is already readable
}

export function auditLine(a, lang) {
  const ar = lang !== 'en';
  const entity = ENTITY_AR[a.entity] || [humanise(a.entity), humanise(a.entity)];
  const verb = VERB_AR[a.action] || [humanise(a.action), humanise(a.action)];
  if (!ar) return `${verb[1]} ${entity[1]}${a.entity_id ? ' #' + a.entity_id : ''}`;
  // A document's issue reads as one phrase, the way a person would say it.
  if (a.entity === 'document' && a.action === 'issue') return 'إصدار فاتورة';
  if (a.entity === 'document' && a.action === 'create') return 'إنشاء مستند';
  if (a.entity === 'journal_entry' && a.action === 'post') return 'ترحيل قيد';
  return `${verb[0]} ${entity[0]}`;
}

const ACTION_LABEL = {
  view: ['عرض', 'View'],
  create: ['إضافة', 'Create'],
  edit: ['تعديل', 'Edit'],
  delete: ['حذف', 'Delete'],
};

export function peoplePage({ lang, members, me, audit, canManage = false, inviteToken = '', origin = '', values = null }) {
  const ar = lang !== 'en';
  const roleOptions = (current) => ROLES.map((r) => `<option value="${r}"${r === current ? ' selected' : ''}>${esc(ROLE_LABEL[r][ar ? 0 : 1])}</option>`).join('');

  const personCards = members.map((m) => {
    const isOwner = m.role === 'owner';
    const perms = m.perms;
    const grid = AREAS.map(([code, nameAr, nameEn]) => {
      const cells = ACTIONS.map((a) => `<td class="num"><input type="checkbox" name="p_${code}_${a}" value="1"
        ${can(perms, code, a) ? 'checked' : ''} ${isOwner ? 'disabled' : ''} aria-label="${esc(nameAr)} ${esc(ACTION_LABEL[a][ar ? 0 : 1])}"></td>`).join('');
      return `<tr><td>${esc(ar ? nameAr : nameEn)}</td>${cells}</tr>`;
    }).join('');

    return `<div class="card">
      <div class="actions" style="justify-content:space-between;align-items:flex-start;margin-bottom:var(--s1)">
        <div>
          <h3 style="margin:0">${esc(m.name || m.email)} ${Number(m.user_id) === Number(me) ? `<span class="small muted">(${esc(L(lang, 'أنت', 'You'))})</span>` : ''}</h3>
          <p class="small muted mono" style="margin:0" dir="ltr">${esc(m.email)}</p>
        </div>
        ${Number(m.user_id) === Number(me) || !canManage ? '' : `<form method="post" action="/people/remove">
          <input type="hidden" name="user_id" value="${Number(m.user_id)}">
          <button class="btn ghost sm" type="submit">${esc(L(lang, 'إزالة من الشركة', 'Remove from company'))}</button>
        </form>`}
      </div>
      <p class="small" style="margin:0 0 var(--s1)"><b>${esc(L(lang, 'ما يستطيعه الآن:', 'What they can do now:'))}</b> ${esc(summarise(perms, m.role, lang))}</p>
      ${canManage ? `<form method="post" action="/people/perm">
        <input type="hidden" name="user_id" value="${Number(m.user_id)}">
        <div class="row2" style="align-items:flex-end">
          <div class="field"><label>${esc(L(lang, 'الدور', 'Role'))}</label>
            <select name="role"${isOwner ? ' disabled' : ''}>${roleOptions(m.role)}</select></div>
          <div class="field small muted" style="padding-bottom:var(--s1)">${isOwner
            ? esc(L(lang, 'المالك يملك كل شيء دائمًا، ولا يمكن تقليصه.', 'An owner always has everything and cannot be reduced.'))
            : esc(L(lang, 'غيّر الدور ليبدأ من مجموعة جاهزة، ثم عدّل أي مفتاح تحته.', 'Change the role to start from a ready set, then adjust any switch below.'))}</div>
        </div>
        <div class="tscroll"><table>
          <thead><tr><th>${esc(L(lang, 'المنطقة', 'Area'))}</th>
            ${ACTIONS.map((a) => `<th class="num">${esc(ACTION_LABEL[a][ar ? 0 : 1])}</th>`).join('')}</tr></thead>
          <tbody>${grid}</tbody>
        </table></div>
        ${isOwner ? '' : `<button class="btn" style="margin-top:var(--s1)">${esc(L(lang, 'حفظ صلاحيات هذا الشخص', 'Save this person\'s permissions'))}</button>`}
      </form>` : ''}
    </div>`;
  }).join('');

  const SYSTEM = L(lang, 'النظام', 'System');
  const auditRows = (audit || []).map((a) => {
    const who = a.actor_name && !['seed', 'system'].includes(String(a.actor_name)) ? a.actor_name : SYSTEM;
    return `<tr>
      <td class="mono small">${esc(fmtDate(String(a.at || '').slice(0, 10), lang))}</td>
      <td>${esc(who)}</td>
      <td>${esc(auditLine(a, lang))}</td>
      <td class="mono small muted">${esc(String(a.entity_id || ''))}</td>
    </tr>`;
  }).join('');

  // A person who may only look sees the list and the summary sentence, not switches they
  // would be refused. The server refuses either way; the screen does not offer what it
  // cannot do.
  const inviteLink = inviteToken ? `${origin}/invite/${inviteToken}` : '';
  const inviteCard = inviteLink ? `<div class="card">
    <h2 class="h2">${esc(L(lang, 'رابط الدعوة', 'The invitation link'))}</h2>
    <p class="small muted">${esc(L(lang,
      'أرسل هذا الرابط إلى الشخص. يفتحه، يضع اسمه وكلمة مروره، ويدخل الشركة بالدور والصلاحيات المحفوظة. صالح 14 يومًا ولكل شخص مرة واحدة.',
      'Send this link to the person. They open it, set their name and a password, and land inside the company with the role and switches already saved. It works for 14 days, once.'))}</p>
    <p class="mono small" dir="ltr" style="word-break:break-all;margin:0">${esc(inviteLink)}</p>
  </div>` : '';
  const addCard = canManage ? `<div class="card">
    <h2 class="h2">${esc(L(lang, 'إضافة شخص', 'Add a person'))}</h2>
    <p class="muted small">${esc(L(lang, 'أضف بالبريد، واختر الدور، ثم عدّل المفاتيح في بطاقته. تحتاج أن يكون له حساب في قيد أولًا.', 'Add by email, pick a role, then adjust the switches in their card. They need a Qayd account first.'))}</p>
    <form method="post" action="/people/add" class="row3">
      <label class="field">${esc(L(lang, 'البريد الإلكتروني', 'Email'))}
        <input type="email" name="email" required dir="ltr" value="${esc(values && values.email ? values.email : '')}"></label>
      <label class="field">${esc(L(lang, 'الدور', 'Role'))}
        <select name="role">
          ${[['manager', 'مدير', 'Manager'], ['accountant', 'محاسب', 'Accountant'], ['cashier', 'كاشير', 'Cashier'], ['storekeeper', 'أمين مخزن', 'Storekeeper'], ['viewer', 'مشاهد', 'Viewer']]
    .map(([v, a, e]) => `<option value="${v}"${(values && values.role ? values.role : 'viewer') === v ? ' selected' : ''}>${esc(L(lang, a, e))}</option>`).join('')}
        </select></label>
      <div class="field"><button class="btn" type="submit">${esc(L(lang, 'إضافة', 'Add'))}</button></div>
    </form>
    <h3 style="margin:var(--s2) 0 var(--s1)">${esc(L(lang, 'أو ادعُ بريدًا ليس له حساب بعد', 'Or invite an email that has no account yet'))}</h3>
    <form method="post" action="/people/invite" class="row3">
      <label class="field">${esc(L(lang, 'البريد الإلكتروني', 'Email'))}
        <input type="email" name="email" required dir="ltr"></label>
      <label class="field">${esc(L(lang, 'الدور', 'Role'))}
        <select name="role">
          <option value="manager">${esc(L(lang, 'مدير', 'Manager'))}</option>
          <option value="accountant">${esc(L(lang, 'محاسب', 'Accountant'))}</option>
          <option value="cashier">${esc(L(lang, 'كاشير', 'Cashier'))}</option>
          <option value="storekeeper">${esc(L(lang, 'أمين مخزن', 'Storekeeper'))}</option>
          <option value="viewer" selected>${esc(L(lang, 'مشاهد', 'Viewer'))}</option>
        </select></label>
      <div class="field"><button class="btn ghost" type="submit">${esc(L(lang, 'إنشاء رابط دعوة', 'Create an invitation link'))}</button></div>
    </form>
  </div>` : `<div class="card"><p class="small muted">${esc(L(lang,
    'تستطيع رؤية من في الشركة وما يستطيعه كل واحد منهم. تغيير الصلاحيات من حق المالك.',
    'You can see who is in the company and what each of them may do. Changing permissions belongs to the owner.'))}</p></div>`;
  return `
  ${inviteCard}
  ${addCard}
  ${personCards || `<div class="card"><p class="muted">${esc(L(lang, 'لا يوجد أحد غيرك بعد.', 'Nobody but you yet.'))}</p></div>`}
  <div class="card">
    <h2 class="h2">${esc(L(lang, 'سجل التغييرات', 'Audit log'))}</h2>
    <p class="small muted">${esc(L(lang, 'من فعل ماذا ومتى. يُكتب تلقائيًا مع كل حفظ.', 'Who did what and when. Written automatically on every save.'))}</p>
    ${auditRows ? `<div class="tscroll"><table><thead><tr>
      <th>${esc(L(lang, 'التاريخ', 'Date'))}</th><th>${esc(L(lang, 'الشخص', 'Who'))}</th>
      <th>${esc(L(lang, 'ما حدث', 'What happened'))}</th><th>${esc(L(lang, 'الرقم', 'Ref'))}</th>
    </tr></thead><tbody>${auditRows}</tbody></table></div>` : `<p class="muted small">${esc(L(lang, 'لا سجل بعد.', 'Nothing recorded yet.'))}</p>`}
  </div>`;
}
