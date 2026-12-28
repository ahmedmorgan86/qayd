// The import panel that sits beside each page's own form. It never replaces manual entry:
// the page keeps its form, and this adds a way to bring the same rows in from a file.
const L = (lang, ar, en) => (lang === 'en' ? en : ar);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function importPanel({ lang, entity, title, kind }) {
  return `
  <section class="q-card q-import" data-entity="${esc(entity)}" data-label="${esc(title)}">
    <div class="q-card-head">
      <h2>${esc(L(lang, 'استيراد من Excel', 'Import from Excel'))}</h2>
      <span class="q-import-note">${esc(L(lang, 'الإدخال اليدوي زي ما هو، والاستيراد جنبه', 'Manual entry stays as it is; import sits beside it'))}</span>
    </div>
    <div class="q-import-body">
      <div class="q-import-row">
        <span class="q-import-step" aria-hidden="true">1</span>
        <div class="q-import-cell">
          <div class="q-import-title">${esc(L(lang, 'نزّل القالب وعبّيه', 'Download the template and fill it in'))}</div>
          <ul class="q-import-links">
            <li><a class="q-import-link" href="/import/${esc(entity)}/template.xlsx?lang=ar" download>${esc(L(lang, 'قالب عربي', 'Arabic template'))}</a></li>
            <li><a class="q-import-link" href="/import/${esc(entity)}/template.xlsx?lang=en" download>${esc(L(lang, 'قالب إنجليزي', 'English template'))}</a></li>
            <li><a class="q-import-link" href="/export/${esc(entity)}.xlsx" download>${esc(L(lang, 'نزّل الموجود دلوقتي', 'Download what is there now'))}</a></li>
          </ul>
        </div>
      </div>
      <div class="q-import-row">
        <span class="q-import-step" aria-hidden="true">2</span>
        <div class="q-import-cell">
          <label class="q-import-title" for="q-import-file-${esc(entity)}">${esc(L(lang, 'ارفع الملف', 'Upload the file'))}</label>
          <!-- The browser's own file control is a grey English "Choose File" box with a second English
               "No file chosen" beside it, dropped in the middle of an Arabic screen. The input stays,
               hidden but focusable, and a real button of ours opens it and names the file. -->
          <div class="q-import-pick">
            <input id="q-import-file-${esc(entity)}" class="q-import-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
            <label class="q-btn q-btn-sm q-btn-ghost q-import-pickbtn" for="q-import-file-${esc(entity)}">${esc(L(lang, 'اختار ملف', 'Choose a file'))}</label>
            <span class="q-import-fname" data-empty="1">${esc(L(lang, 'مفيش ملف مختار', 'No file chosen'))}</span>
          </div>
          <p class="q-hint">${esc(L(lang, 'ملف xlsx، وأقصى حجم 4 ميجا.', 'An .xlsx file, up to 4 MB.'))}</p>
          ${entity === 'partners' ? `<div class="q-field" style="margin-block:var(--s2)">
            <label for="q-import-kind-${esc(entity)}">${esc(L(lang, 'الملف ده بيتكلم عن', 'This file is about'))}</label>
            <select id="q-import-kind-${esc(entity)}" class="q-import-kind">
              <option value="customer"${kind === 'supplier' ? '' : ' selected'}>${esc(L(lang, 'عملاء', 'Customers'))}</option>
              <option value="supplier"${kind === 'supplier' ? ' selected' : ''}>${esc(L(lang, 'موردين', 'Suppliers'))}</option>
            </select>
          </div>` : ''}
          <fieldset class="q-import-mode">
            <legend>${esc(L(lang, 'لو الكود موجود بالفعل', 'If the code already exists'))}</legend>
            <label><input type="radio" name="q-mode-${esc(entity)}" value="skip" checked> ${esc(L(lang, 'اتخطّاه', 'Skip it'))}</label>
            <label><input type="radio" name="q-mode-${esc(entity)}" value="update"> ${esc(L(lang, 'حدّث بياناته', 'Update it'))}</label>
          </fieldset>
          <button class="q-btn q-btn-sm" type="button" data-act="preview">${esc(L(lang, 'معاينة قبل الحفظ', 'Preview before saving'))}</button>
        </div>
      </div>
      <div class="q-import-out" role="status" aria-live="polite"></div>
      <p class="q-import-scrollhint" id="q-import-scrollhint-${esc(entity)}" hidden>${esc(L(lang, 'فيه أعمدة تانية — اسحب الجدول أفقيًا', 'More columns to the side — drag the table sideways'))}</p>
    </div>
  </section>
  <style>
    .q-import{margin-block-start:var(--s4)}
    .q-import-note{font-size:.8rem;color:var(--muted)}
    .q-import-body{padding:var(--s3)}
    .q-import-row{display:flex;gap:var(--s2);align-items:flex-start;padding-block:var(--s2)}
    .q-import-step{width:1.75rem;height:1.75rem;flex:none;border-radius:999px;background:var(--c-surface-2,var(--surface-2));color:var(--c-ink,var(--ink));display:grid;place-items:center;font-weight:700;font-size:.85rem}
    .q-import-cell{min-width:0;flex:1}
    .q-import-title{font-weight:600;display:block;margin-block-end:var(--s1)}
    .q-import-links{display:flex;gap:var(--s2);flex-wrap:wrap;list-style:none;margin:0;padding:0}
    .q-import-link{font-size:.9rem;display:inline-flex;align-items:center;min-height:44px}
    /* On a phone the heading and its explanation are two columns of a card that has room for one:
       the note drops under the heading instead of squeezing beside it. */
    @media(max-width:40rem){.q-import .q-card-head{display:block}.q-import-note{display:block;margin-block-start:var(--s1)}}
    /* The file input fills the strip and is transparent: the visible control is our button, but the
       thing a click or a tap actually lands on is the real input, so it keeps its full tap area and
       its place in the tab order. */
    .q-import-pick{position:relative;display:flex;align-items:center;gap:var(--s2);flex-wrap:wrap;
      margin-block:var(--s1);min-height:48px;padding-block:var(--s1)}
    .q-import-pickbtn{cursor:pointer;pointer-events:none}
    .q-import-file{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;border:0;padding:0}
    .q-import-fname{font-size:.9rem;line-height:1.9;color:var(--muted);max-width:22rem;overflow:hidden;
      text-overflow:ellipsis;white-space:nowrap;pointer-events:none}
    .q-import-mode{border:0;padding:0;margin:var(--s2) 0;display:flex;gap:var(--s3);flex-wrap:wrap}
    .q-import-mode legend{font-size:.85rem;color:var(--muted);padding:0;margin-block-end:var(--s1)}
    .q-import-mode label{display:flex;gap:var(--s1);align-items:center;font-size:.9rem}
    .q-import-out:empty{display:none}
    .q-import-sum{margin-block:var(--s2);display:flex;gap:var(--s2);flex-wrap:wrap;font-size:.9rem}
    .q-import-warn{margin-block:var(--s2);padding:var(--s2);border:1px solid var(--warn);background:var(--warn-soft);border-radius:var(--r-in);color:var(--ink);font-size:.9rem}
    .q-import-warn ul{margin:var(--s1) 0;padding-inline-start:1.1rem}
    .q-import-warn li{margin-block:2px}
    .q-import-sum b{font-variant-numeric:tabular-nums}
    .q-import-tablewrap{overflow-x:auto;margin-block-start:var(--s2)}
    .q-import-scrollhint{margin:var(--s1) 0 0;font-size:.8rem;color:var(--muted,#6b7280)}
    .q-import-table{width:100%;border-collapse:collapse;font-size:.85rem;min-width:40rem}
    .q-import-table th,.q-import-table td{white-space:nowrap}
    .q-import-table th:last-child,.q-import-table td:last-child{white-space:normal;min-width:8.5rem;max-width:12rem}
    .q-import-table .q-import-name{white-space:normal;min-width:8rem}
    .q-import-table th,.q-import-table td{padding:var(--s1) var(--s2);text-align:start;border-block-end:1px solid var(--line,#e5e7eb);vertical-align:top}
    .q-import-table td.mono{white-space:nowrap}
    .q-import-bad{color:#a1121b}
    .q-import-ok{color:#0b6b3a}
    .q-import-actions{margin-block-start:var(--s2);display:flex;gap:var(--s2);align-items:center;flex-wrap:wrap}
  </style>
  <script>
  (function () {
    var root = document.querySelector('.q-import[data-entity="${esc(entity)}"]');
    if (!root) return;
    var entity = root.dataset.entity;
    var out = root.querySelector('.q-import-out');
    var input = root.querySelector('.q-import-file');
    var fname = root.querySelector('.q-import-fname');
    // The button only opens the picker; the file's name has to appear next to it, or the person
    // cannot tell whether the file they chose is the one that will be read.
    function showName() {
      if (!fname) return;
      var f = input.files && input.files[0];
      fname.textContent = f ? f.name : fname.getAttribute('data-empty-text') || '';
      if (f) fname.removeAttribute('data-empty'); else fname.setAttribute('data-empty', '1');
    }
    if (fname && !fname.getAttribute('data-empty-text')) fname.setAttribute('data-empty-text', fname.textContent);
    if (input) input.addEventListener('change', showName);
    var btn = root.querySelector('[data-act="preview"]');
    var kindEl = root.querySelector('.q-import-kind');
    var AR = ${JSON.stringify(lang !== 'en')};
    function t(ar, en) { return AR ? ar : en; }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function mode() { var m = root.querySelector('input[type=radio]:checked'); return m ? m.value : 'skip'; }
    function readFile(file) {
      return new Promise(function (res, rej) {
        var r = new FileReader();
        r.onload = function () { var s = String(r.result || ''); res(s.slice(s.indexOf(',') + 1)); };
        r.onerror = rej;
        r.readAsDataURL(file);
      });
    }
    function state(row) {
      if (row.errors.length) return '<span class="q-import-bad">' + t('فيه مشكلة', 'Problem') + '</span>';
      if (row.action === 'insert') return '<span class="q-import-ok">' + t('جاهز', 'Ready') + '</span>';
      if (row.action === 'update') return '<span class="q-import-ok">' + t('هيتحدّث', 'Will update') + '</span>';
      if (row.action === 'total') return '<span class="muted">' + t('صف إجمالي، متخطى', 'Total row, skipped') + '</span>';
      return '<span class="q-import-bad">' + t('مكرر، هيتخطى', 'Duplicate, skipped') + '</span>';
    }
    function render(data, commit) {
      var s = data.summary;
      var keys = (data.columns || []).map(function (c) { return c.key; });
      var labels = {};
      (data.columns || []).forEach(function (c) { labels[c.key] = c.label; });
      var head = '<tr><th>' + t('السطر', 'Row') + '</th><th>' + t('الحالة', 'State') + '</th>'
        + keys.map(function (k) { return '<th>' + esc(labels[k] || k) + '</th>'; }).join('') + '</tr>';
      var body = data.rows.slice(0, 200).map(function (r) {
        var msg = r.errors.map(function (e) { return (e.column ? e.column + ': ' : '') + e.message; }).join(' · ');
        return '<tr><td class="mono">' + r.line + '</td><td>' + state(r) + (msg ? '<div class="q-import-bad">' + esc(msg) + '</div>' : '') + '</td>'
          + keys.map(function (k) { return '<td' + (k === 'name_ar' ? ' class="q-import-name"' : '') + '>' + esc(r.values[k]) + '</td>'; }).join('') + '</tr>';
      }).join('');
      var html = '<div class="q-import-sum">'
        + '<span>' + t('أسطر', 'Rows') + ' <b>' + s.total + '</b></span>'
        + '<span>' + t('جاهز', 'Ready') + ' <b class="q-import-ok">' + s.ok + '</b></span>'
        + '<span>' + t('فيه مشكلة', 'Problems') + ' <b class="q-import-bad">' + s.errors + '</b></span>'
        + '<span>' + t('مكرر', 'Duplicates') + ' <b>' + s.duplicates + '</b></span>'
        + (data.sheet ? '<span>' + t('الشيت', 'Sheet') + ' <b>' + esc(data.sheet) + '</b></span>' : '')
        + (s.totals ? '<span>' + t('صف إجمالي متخطى', 'Total rows skipped') + ' <b>' + s.totals + '</b></span>' : '')
        + (s.warnings ? '<span>' + t('تحذيرات', 'Warnings') + ' <b>' + s.warnings + '</b></span>' : '')
        + '</div>';
      // A warning is not a refusal: the rows are saved. It is said here, before the reader leaves the
      // screen, because what a zero cost does shows up weeks later on the stock and profit screens.
      if (s.warnings && (data.warnings || []).length) {
        html += '<div class="q-import-warn"><b>' + t('اتحفظ، بس في حاجة تاخد بالك منها', 'Saved, with something to know')
          + '</b><ul>' + data.warnings.map(function (w) {
            return '<li>' + t('السطر ', 'Row ') + '<span class="mono">' + esc(String(w.line)) + '</span>: ' + esc(w.message) + '</li>';
          }).join('') + '</ul>'
          + '<div class="q-hint">' + t('الكمية اتحفظت زي ما هي. صحّح التكلفة بتسوية مخزون بالتكلفة الصح.', 'The quantity is saved as it is. Correct the cost with a stock adjustment at the right cost.') + '</div></div>';
      }
      if (s.errors) html += '<p class="q-import-bad">' + t('ملف فيه أخطاء مش هيتحفظ منه ولا سطر. صلّح الأسطر المعلّمة وارفع تاني.', 'Nothing is saved while the file has errors. Fix the marked rows and upload again.') + '</p>';
      html += '<div class="q-import-tablewrap"><table class="q-import-table">' + head + body + '</table></div>';
      if (commit) {
        html += '<div class="q-import-actions"><button class="btn" type="button" data-act="commit">'
          + t('حفظ ' + s.ok + ' سطر', 'Save ' + s.ok + ' rows') + '</button>'
          + '<span class="q-hint">' + t('الحفظ مرة واحدة: يا كل الأسطر تتحفظ يا ولا سطر.', 'All at once: either every row is saved or none is.') + '</span></div>';
      }
      out.innerHTML = html;
      // A sheet with more columns than the box is a scroll, not a cut: say so where the reader can
      // see it, instead of leaving half a column as the only clue. The line is in the panel's own
      // markup and starts hidden, so it only appears when the measurement says the table overflows.
      var wrap = out.querySelector('.q-import-tablewrap');
      var hint = document.getElementById('q-import-scrollhint-' + entity);
      if (wrap && hint) hint.hidden = !(wrap.scrollWidth > wrap.clientWidth + 1);
      var cb = out.querySelector('[data-act="commit"]');
      if (cb) cb.addEventListener('click', function () { send('commit', cb); });
    }
    function send(kind, button) {
      if (!input.files || !input.files[0]) { out.innerHTML = '<p class="q-import-bad">' + t('اختار ملف الأول.', 'Choose a file first.') + '</p>'; return; }
      if (input.files[0].size > 4 * 1024 * 1024) { out.innerHTML = '<p class="q-import-bad">' + t('الملف أكبر من 4 ميجا.', 'The file is larger than 4 MB.') + '</p>'; return; }
      if (button) button.disabled = true;
      out.innerHTML = '<p class="q-hint">' + t('جاري القراءة…', 'Reading…') + '</p>';
      var staleHint = document.getElementById('q-import-scrollhint-' + entity);
      if (staleHint) staleHint.hidden = true;
      readFile(input.files[0]).then(function (b64) {
        return fetch('/import/' + entity + '/' + kind, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file: b64, mode: mode(), kind: kindEl ? kindEl.value : undefined }),
        });
      }).then(function (r) { return r.json(); }).then(function (data) {
        if (data.error) throw new Error(data.error);
        if (kind === 'commit') {
          if (data.summary.errors) { render(data, false); return; }
          window.location.href = location.pathname + '?ok=' + encodeURIComponent(t('تم استيراد ' + data.summary.inserted + ' سطر وتحديث ' + data.summary.updated, 'Imported ' + data.summary.inserted + ' rows, updated ' + data.summary.updated));
          return;
        }
        render(data, data.summary.errors === 0 && data.summary.ok > 0);
      }).catch(function (err) {
        out.innerHTML = '<p class="q-import-bad">' + esc(err && err.message ? err.message : t('فشل قراءة الملف', 'Could not read the file')) + '</p>';
        if (button) button.disabled = false;
      });
    }
    btn.addEventListener('click', function () { send('preview', btn); });
  })();
  </script>`;
}
