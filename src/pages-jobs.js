// Background delivery, on screen: what was asked for, how far it got, and the file when it is ready.
//
// The rule the page keeps is that the screen never claims more than it knows. It polls the job until
// it answers, and when it stops asking it says so plainly and points at the queue instead of spinning
// a bar forever: the work carries on in the background whether or not this tab is open.
import { esc } from './html.js';
import { badge } from './components.js';

const L = (lang, ar, en) => (lang === 'en' ? en : ar);

const KIND = {
  period_close: ['إغلاق فترة', 'Period close'],
  export_report: ['تصدير تقرير', 'Report export'],
  report_big: ['تقرير كبير', 'Large report'],
  eta_submit: ['إرسال للمصلحة', 'Submission to the authority'],
};

const STATE = {
  queued: ['في الانتظار', 'Queued', 'info'],
  running: ['شغّال', 'Running', 'info'],
  done: ['خلص', 'Done', 'ok'],
  failed: ['فشل', 'Failed', 'bad'],
};

export const jobKindLabel = (kind, lang) => {
  const k = KIND[kind];
  return k ? L(lang, k[0], k[1]) : String(kind || '');
};

export function jobsBody({ lang, jobs = [], request = '' }) {
  const asked = jobs.find((j) => j.request_id === request) || null;
  const rows = jobs.map((j) => {
    const st = STATE[j.status] || { 0: j.status, 1: j.status, 2: 'neutral' };
    return `<tr>
      <td>${esc(jobKindLabel(j.kind, lang))}</td>
      <td>${badge({ label: L(lang, st[0], st[1]), tone: st[2] })}</td>
      <td class="mono small" dir="ltr">${esc(String(j.request_id).slice(0, 8))}</td>
      <td class="small muted">${esc(String(j.created_at || '').replace('T', ' ').slice(0, 16))}</td>
      <td class="small muted" style="max-width:34ch;overflow-wrap:anywhere">${esc(j.error || '')}</td>
      <td><a class="btn ghost sm" href="/jobs?request=${encodeURIComponent(j.request_id)}">${esc(L(lang, 'افتح', 'Open'))}</a></td>
    </tr>`;
  }).join('');

  // The panel is always in the markup and only polls when it was given a request: a page whose
  // script reaches for an element that is not there is a page that throws on the first line.
  const panel = `<div class="card" id="job-live" data-request="${esc(request)}" style="margin-top:var(--gap)">
      <div class="actions">
        <h2>${esc(L(lang, 'الشغل اللي في الخلفية', 'Work running in the background'))}</h2>
        <span id="job-status">${esc(asked ? L(lang, STATE[asked.status] ? STATE[asked.status][0] : asked.status, STATE[asked.status] ? STATE[asked.status][1] : asked.status) : '')}</span>
      </div>
      <p class="small muted" id="job-note">${esc(request
        ? L(lang, 'الصفحة بتسأل عن الحالة كل ثانيتين. لو طال، بتسيب الشغل ماشي وتقولك ترجع تشوف.',
          'This page asks for the status every two seconds. If it runs long, it stops asking and tells you to come back.')
        : L(lang, 'اختار شغل من القايمة تحت، أو ابدأ تصدير من أي شاشة تقارير.',
          'Pick a job from the list below, or start an export from any report screen.'))}</p>
      <div id="job-out"></div>
      <p class="warn small" id="job-late" hidden>${esc(L(lang,
        'الصفحة بطّلت تسأل بعد دقيقتين. الشغل مكمّل في الخلفية — ارجع للصفحة دي بعد شوية وهتلاقي النتيجة.',
        'This page stopped asking after two minutes. The work carries on in the background: come back to this page later and the result will be here.'))}
        <a href="/jobs">${esc(L(lang, 'تحديث', 'Refresh'))}</a></p>
    </div>`;

  return `${panel}
    <div class="card" style="margin-top:var(--gap)">
      <div class="actions"><h2>${esc(L(lang, 'آخر الطلبات', 'Recent requests'))}</h2>
        <span class="muted small">${esc(L(lang, 'آخر 20 طلب للشركة دي', 'The last 20 requests for this company'))}</span></div>
      ${jobs.length ? `<div style="overflow-x:auto"><table class="q-table">
        <thead><tr>
          <th>${esc(L(lang, 'النوع', 'Kind'))}</th>
          <th>${esc(L(lang, 'الحالة', 'Status'))}</th>
          <th>${esc(L(lang, 'الطلب', 'Request'))}</th>
          <th>${esc(L(lang, 'اتطلب', 'Asked'))}</th>
          <th>${esc(L(lang, 'السبب', 'Reason'))}</th>
          <th></th>
        </tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="muted">${esc(L(lang, 'مفيش طلبات لسه.', 'No requests yet.'))}</p>`}
    </div>
    <script>(function(){
      var panel=document.getElementById('job-live');
      if(!panel)return;
      var rid=panel.getAttribute('data-request')||'';
      if(!rid)return;
      var statusEl=document.getElementById('job-status');
      var noteEl=document.getElementById('job-note');
      var outEl=document.getElementById('job-out');
      var lateEl=document.getElementById('job-late');
      var tries=0,stopped=false;
      var names={queued:['في الانتظار','Queued'],running:['شغّال','Running'],done:['خلص','Done'],failed:['فشل','Failed']};
      var isEn=document.documentElement.getAttribute('lang')==='en';
      function label(s){var n=names[s];return n?(isEn?n[1]:n[0]):String(s);}
      function line(text,cls){var p=document.createElement('p');if(cls)p.className=cls;p.textContent=text;return p;}
      function show(d){
        if(statusEl)statusEl.textContent=label(d.status);
        if(d.status==='failed'){
          stopped=true;
          if(noteEl&&noteEl.parentNode)noteEl.parentNode.removeChild(noteEl);
          outEl.appendChild(line(isEn?'The job failed. The reason it recorded:':'الشغل فشل. السبب اللي اتسجل:',null));
          var pre=document.createElement('pre');
          pre.dir='ltr';
          pre.style.cssText='white-space:pre-wrap;word-break:break-word;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-in);padding:var(--s1);margin:0;font-size:13px';
          pre.textContent=String(d.error||'');
          outEl.appendChild(pre);
          return;
        }
        if(d.status==='done'){
          stopped=true;
          if(noteEl&&noteEl.parentNode)noteEl.parentNode.removeChild(noteEl);
          var r=d.result||{};
          if(r.file&&r.file.download){
            var a=document.createElement('a');
            a.className='btn';a.href=r.file.download;a.setAttribute('download',r.file.filename||'');
            a.textContent=(isEn?'Download ':'نزّل ')+(r.file.filename||'');
            outEl.appendChild(a);
            outEl.appendChild(line((isEn?'':'حجم الملف ')+Math.round(Number(r.file.byte_size||0)/1024)+' KB','small muted'));
            return;
          }
          if(typeof r.row_count==='number'){
            outEl.appendChild(line((isEn?'Rows in the report: ':'عدد الصفوف في التقرير: ')+r.row_count,'small'));
          }
          if(r.state){
            outEl.appendChild(line((isEn?'Submission state: ':'حالة الإرسال: ')+r.state,'small'));
          }
          if(r.missing&&r.missing.length){
            var names2=r.missing.map(function(x){return isEn?(x.en||x):(x.ar||x);}).join(' · ');
            outEl.appendChild(line((isEn?'Waiting on: ':'متوقف على: ')+names2,'warn small'));
          }
        }
      }
      function ask(){
        fetch('/jobs/'+encodeURIComponent(rid),{credentials:'same-origin',headers:{'Accept':'application/json'}})
          .then(function(r){return r.json();})
          .then(function(d){
            if(stopped)return;
            show(d);
            if(stopped)return;
            tries+=1;
            if(tries>=60){stopped=true;if(lateEl)lateEl.hidden=false;return;}
            setTimeout(ask,2000);
          })
          .catch(function(){
            if(stopped)return;
            tries+=1;
            if(tries>=60){stopped=true;if(lateEl)lateEl.hidden=false;return;}
            setTimeout(ask,2000);
          });
      }
      ask();
    })();</script>`;
}
