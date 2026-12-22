// The backup screen: what the schedule is, what the last runs were, one button to take a
// copy now, and a restore that asks for the word before it does anything.
import { esc } from './ui.js';
import { L, asRun, fmtDateTime } from './i18n.js';

const KIND = {
  scheduled: ['تلقائية', 'Scheduled'],
  manual: ['يدوية', 'Manual'],
  rescue: ['إنقاذ قبل استعادة', 'Rescue'],
  restore: ['استعادة', 'Restore'],
};

const STATUS = {
  ok: ['تمت', 'Done'],
  running: ['جارية', 'Running'],
  failed: ['فشلت', 'Failed'],
};

const kb = (bytes) => `${(Number(bytes || 0) / 1024).toFixed(1)} KB`;

export function backupBody({ lang, summary, restoreError = '', alert = null }) {
  const L2 = (ar, en) => esc(L(lang, ar, en));
  const t = (pair) => esc(L(lang, pair[0], pair[1]));
  const configured = summary.configured;
  const rows = summary.runs || [];
  const restorable = rows.filter((r) => r.status === 'ok' && r.kind !== 'restore');
  const last = summary.lastOk;
  // The age is the thing a person needs, not the timestamp: "22 Dec 23:10" makes the reader do the
  // subtraction, and the reader who does not do it is the one who needed the answer. The number
  // comes from backupAlert so the screen and the health check cannot disagree.
  const hours = alert && alert.checked ? alert.age_hours : null;
  const agePhrase = hours === null || hours === undefined ? null
    : hours <= 0 ? ['أقل من ساعة', 'less than an hour']
    : hours === 1 ? ['قبل ساعة', '1 hour ago']
    : hours === 2 ? ['قبل ساعتين', '2 hours ago']
    : hours <= 10 ? [`قبل ${hours} ساعات`, `${hours} hours ago`]
    : [`قبل ${hours} ساعة`, `${hours} hours ago`];
  const problem = alert && alert.checked ? alert.problem : null;
  const tone = problem
    ? 'background:var(--danger-soft,#fee);border:1px solid var(--danger,#c00)'
    : '';
  const problemLine = problem === 'failed'
    ? L2(`آخر محاولة نسخ فشلت في ${asRun(fmtDateTime(alert.last_failure_at, lang))}: ${alert.last_failure_error || 'بلا سبب مسجل'}. آخر نسخة ناجحة أقدم منها، فلا تعتمد عليها كنسخة الليلة.`,
         `The last backup attempt failed at ${asRun(fmtDateTime(alert.last_failure_at, lang))}: ${alert.last_failure_error || 'no reason recorded'}. The last good copy is older than that failure, so it is not tonight's copy.`)
    : problem === 'never'
    ? L2('لم تنجح أي نسخة على هذا التركيب بعد، فكل ما في القاعدة موجود في مكان واحد فقط.',
         'No backup has ever succeeded on this installation, so everything in the database lives in one place only.')
    : problem === 'stale'
    ? L2(`آخر نسخة ناجحة أقدم من ${alert.stale_after_hours} ساعة. النسخ اليومية مازالت مجدولة، لكن لا نسخة حديثة على القرص الآن.`,
         `The last good copy is older than ${alert.stale_after_hours} hours. The daily copy is still scheduled, but there is no recent copy on disk now.`)
    : '';
  const ageCard = (last || problem) ? `<div class="card" style="${tone}">
      <h2>${L2('آخر نسخة ناجحة', 'Last good backup')}</h2>
      <div class="kpi"><div class="kpi-v">${agePhrase ? t(agePhrase) : L2('لا نسخة ناجحة بعد', 'No successful backup yet')}</div>
      ${last ? `<div class="small muted">${esc(asRun(fmtDateTime(last.finished_at || last.started_at, lang)))} · ${t(KIND[last.kind] || ['نسخة', 'Backup'])} · ${kb(last.bytes)} · ${esc(String(last.rows ?? ''))} ${L2('صف', 'rows')}</div>` : ''}</div>
      ${problemLine ? `<p class="small" style="margin:var(--s1) 0 0"><b>${problemLine}</b></p>` : ''}
    </div>` : '';
  return `
  ${configured ? '' : `<div class="card" style="background:var(--warn-soft);border:1px solid var(--warn);color:var(--ink)">
    <b>${L2('التشفير غير مهيأ، فلا تُكتب أي نسخة', 'Encryption is not configured, so no backup is written')}</b>
    <p class="small" style="margin:var(--s1) 0 0">${L2(
      'عيّن متغيّر البيئة QAYD_BACKUP_KEY على السيرفر. قيد لا يكتب نسخة بغير تشفير، لأن نسخة مكشوفة أسوأ من لا شيء: من يجدها يجد كل دفاترك.',
      'Set the QAYD_BACKUP_KEY environment variable on the server. Qayd never writes an unencrypted copy: an exposed backup is worse than none, because whoever finds it finds every book you keep.')}</p>
  </div>`}
  ${restoreError ? `<div class="card" style="background:var(--danger-soft,#fee);border:1px solid var(--danger,#c00)"><b>${esc(restoreError)}</b></div>` : ''}
  ${ageCard}
  <div class="two">
    <div class="card">
      <h2>${L2('الإعدادات', 'Settings')}</h2>
      <div class="field"><label>${L2('المجلد', 'Folder')}</label><div class="mono small">${esc(summary.dir)}</div></div>
      <div class="field"><label>${L2('الموعد اليومي', 'Daily time')}</label><div class="mono small">${esc(String(summary.hour).padStart(2, '0'))}:00</div></div>
      <div class="field"><label>${L2('قاعدة البيانات', 'Database')}</label><div class="mono small">${esc(summary.engine)}</div></div>
      <form method="post" action="/settings/backup/run">
        <button class="btn" ${configured ? '' : 'disabled'}>${L2('خذ نسخة الآن', 'Take a backup now')}</button>
      </form>
      <p class="small muted" style="margin:var(--s1) 0 0">${L2(
        'النسخة اليومية تُكتب تلقائيًا بعد الموعد أعلاه، حتى لو كان السيرفر مغلقًا وقتها. يُحتفظ بآخر',
        'The daily copy is written after the time above, even if the server was down at that moment. The newest')}
        ${esc(String(summary.keep))} ${L2('نسخة، وبآخر نسخ إنقاذ قبل الاستعادة.', 'are kept, plus the latest rescue snapshots.')}</p>
    </div>
    <div class="card">
      <h2>${L2('استعادة نسخة', 'Restore a backup')}</h2>
      <p class="small">${L2(
        'الاستعادة تستبدل كل بيانات التركيب بالنسخة المختارة. قيد يكتب نسخة إنقاذ من البيانات الحالية قبل أن يلمسها، فتكون الرجوع ممكنًا.',
        'A restore replaces everything in this installation with the chosen file. Qayd writes a rescue snapshot of the current data before touching it, so going back is possible.')}</p>
      <form method="post" action="/settings/backup/restore">
        <div class="field"><label>${L2('النسخة', 'Backup')}</label>
          <select name="id" required>
            ${restorable.map((r) => `<option value="${esc(String(r.id))}">${esc(asRun(fmtDateTime(r.finished_at || r.started_at, lang)))} · ${t(KIND[r.kind] || ['نسخة', 'Backup'])} · ${kb(r.bytes)}</option>`).join('')}
          </select></div>
        <div class="field"><label>${L2('مفتاح التشفير', 'Passphrase')}</label>
          <input name="passphrase" type="password" dir="ltr" autocomplete="off"
                 placeholder="${L2('اتركه فارغًا لاستخدام المفتاح المهيأ', 'Leave empty to use the configured key')}"></div>
        <div class="field"><label>${L2('اكتب الكلمة للتأكيد', 'Type the word to confirm')}</label>
          <input name="confirm" required autocomplete="off" placeholder="${L2('استعادة', 'restore')}"></div>
        <button class="btn danger" ${restorable.length ? '' : 'disabled'}>${L2('استعادة', 'Restore')}</button>
      </form>
      <p class="small muted" style="margin:var(--s1) 0 0">${L2(
        'الاستعادة داخل التطبيق تعمل على قاعدة SQLite. على Postgres تُكتب نسخة الإنقاذ ويُشار إلى أمر scripts/restore.mjs بصلاحية المالك.',
        'In-app restore runs on SQLite. On Postgres the rescue snapshot is written and the screen points to scripts/restore.mjs run as the owner.')}</p>
    </div>
  </div>
  <div class="card">
    <h2>${L2('آخر النسخ', 'Recent backups')}</h2>
    ${rows.length ? `<div class="tscroll"><table>
      <thead><tr>
        <th>${L2('التاريخ', 'When')}</th><th>${L2('النوع', 'Kind')}</th><th>${L2('الحالة', 'Status')}</th>
        <th>${L2('الحجم', 'Size')}</th><th>${L2('الصفوف', 'Rows')}</th><th></th>
      </tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td>${esc(asRun(fmtDateTime(r.finished_at || r.started_at, lang)))}</td>
        <td>${t(KIND[r.kind] || ['نسخة', 'Backup'])}</td>
        <td>${t(STATUS[r.status] || ['—', '—'])}${r.error ? ` <span class="small muted">${esc(r.error)}</span>` : ''}</td>
        <td>${r.bytes ? kb(r.bytes) : '—'}</td>
        <td>${r.rows === null || r.rows === undefined ? '—' : esc(String(r.rows))}</td>
        <td>${r.status === 'ok' && r.file ? `<a class="small" href="/settings/backup/download?id=${esc(String(r.id))}">${L2('تنزيل', 'Download')}</a>` : ''}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : `<p class="muted">${L2('لا سجل بعد.', 'Nothing recorded yet.')}</p>`}
  </div>`;
}
