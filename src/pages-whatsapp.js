// The WhatsApp screen: which session this company sends from, what it is doing right now, the QR
// to scan when it is waiting, and the last messages that were queued.
//
// Two rules the screen keeps visible, because they are the reason it exists: a company sends from
// its own phone and no one else's, and nothing leaves while that phone is not connected. When the
// server has no provider yet, the screen says so instead of offering a button that cannot work.
import { esc } from './html.js';
import { L } from './i18n.js';
import { badge } from './components.js';
import { WA_STATE_LABEL } from './whatsapp.js';

const STATE_TONE = { disconnected: 'info', waiting_scan: 'warn', connected: 'ok', failed: 'bad' };

const MSG_STATUS = {
  queued: { ar: 'في الانتظار', en: 'Queued', tone: 'info' },
  sent: { ar: 'تم الإرسال', en: 'Sent', tone: 'ok' },
  failed: { ar: 'فشل', en: 'Failed', tone: 'bad' },
  waiting_provider: { ar: 'مستني ربط المزوّد', en: 'Waiting for the provider', tone: 'warn' },
  waiting_session: { ar: 'مستني ربط الجلسة', en: 'Waiting for the session', tone: 'warn' },
};

// The provider's own vocabulary is not the person's. `last_error` holds what the seam recorded -
// "provider_state:FAILED {...}", "provider_422 <body>" - and a screen that prints it puts English
// words and JSON inside an Arabic page. Measured by the owner on 23 Dec. The sentence is ours; the
// raw value stays on the element as data-wa-error, where a developer can read it and a person cannot.
const ERROR_SENTENCE = (lang, raw) => {
  const code = String(raw || '');
  const ar = lang !== 'en';
  const say = (a, e) => (ar ? a : e);
  if (!code) return '';
  if (code.startsWith('provider_not_configured')) return say('مفيش مزوّد واتساب متظبّط على السيرفر.', 'No WhatsApp provider is configured on this server.');
  if (code.startsWith('provider_unreachable')) return say('السيرفر بتاع واتساب مش بيرد.', 'The WhatsApp server is not answering.');
  if (code.startsWith('provider_state')) return say('المزوّد رجّع حالة مش مفهومة. جرّب تحديث الحالة، ولو فضلت، امسح الجلسة وابدأ من جديد.', 'The provider answered with a state this screen does not know. Refresh the state, and if it stays, delete the session and start again.');
  const status = code.match(/^provider_(\d{3})/);
  if (status) {
    const n = status[1];
    if (n === '401' || n === '403') return say('المزوّد رفض التوكن. راجع QAYD_WA_TOKEN.', 'The provider rejected the token. Check QAYD_WA_TOKEN.');
    if (n === '404') return say('الجلسة مش موجودة عند المزوّد. ابدأ ربط جديد.', 'The provider does not have this session. Start a new link.');
    if (n === '422') return say('المزوّد رفض الطلب: الجلسة موجودة بحالة مش بتسمح بده.', 'The provider refused the request: the session is in a state that does not allow it.');
    if (n.startsWith('5')) return say('المزوّد وقع وهو بيجهّز الجلسة. جرّب تاني بعد شوية.', 'The provider failed while starting the session. Try again in a while.');
    return say('المزوّد رفض الطلب.', 'The provider refused the request.');
  }
  return say('حصل خطأ في الربط. جرّب تحديث الحالة.', 'Something went wrong with the link. Refresh the state.');
};

export function whatsappBody({ lang, session, messages, configured }) {
  // With no provider on the server, "disconnected" reads like something a person can fix by pressing
  // connect. Nothing can be connected: sending is off until the server is given a provider, and the
  // badge has to say that instead of inviting a click.
  const stateLabel = configured
    ? (WA_STATE_LABEL[session.state] || WA_STATE_LABEL.unknown)
    : { ar: 'الإرسال متوقف — مفيش مزوّد', en: 'Sending is off - no provider' };
  const state = `<div class="q-card" style="margin:0">
    <div class="q-card-head">
      <h2>${esc(L(lang, 'جلسة واتساب الشركة', "The company's WhatsApp session"))}</h2>
      <span data-wa-badge>${badge({ label: L(lang, stateLabel.ar, stateLabel.en), tone: configured ? (STATE_TONE[session.state] || 'info') : 'bad' })}</span>
    </div>
    <p class="small muted" style="margin:0 0 var(--s2)">${esc(L(lang,
      `الجلسة اسمها ${session.session_name}. كل شركة ليها جلسة لوحدها، والرسايل بتخرج من تليفون الشركة بس.`,
      `The session is ${session.session_name}. Every company has its own, and messages leave from the company's own phone only.`))}</p>
    ${session.phone ? `<p class="small muted" style="margin:0 0 var(--s2)">${esc(L(lang, `الرقم المتصل: ${session.phone}`, `Connected number: ${session.phone}`))}</p>` : ''}
    ${session.last_error ? `<p class="small muted" data-wa-error="${esc(session.last_error)}" style="margin:0 0 var(--s2)">${esc(ERROR_SENTENCE(lang, session.last_error))}</p>` : ''}
    ${configured ? '' : `<div class="q-note" style="margin-bottom:var(--s2)">${esc(L(lang,
      'الإرسال مش شغال، ومش محتاج تدوس «ربط»: مفيش مزوّد واتساب على السيرفر أصلًا. الرسايل بتتحفظ في الانتظار لحد ما المزوّد يتظبط، ومش هتخرج ولا واحدة قبل كده.',
      'Sending is off, and pressing connect will not change that: this server has no WhatsApp provider at all. Messages wait in the queue and none of them leave until it does.'))}
      <p class="small muted" style="margin:var(--s1) 0 0">${esc(L(lang,
        'اللي محتاجينه: خدمة WAHA شغالة على سيرفر الشركة، ومتغيّرين على السيرفر: QAYD_WA_URL (رابط الخدمة) وQAYD_WA_TOKEN (التوكن بتاعها). بعدها الزرار بيظهر هنا.',
        'What it needs: a WAHA service running on the company server, and two variables on this server: QAYD_WA_URL (its address) and QAYD_WA_TOKEN (its token). The button appears here once they are set.'))}</p></div>`}
    ${session.state === 'waiting_scan' && session.qr_data_url ? `<div style="display:grid;gap:var(--s1);justify-items:center;margin-bottom:var(--s2)">
      <img src="${esc(session.qr_data_url)}" alt="${esc(L(lang, 'كود ربط واتساب', 'WhatsApp link code'))}" width="240" height="240" style="max-width:100%;height:auto;background:#fff;padding:var(--s1);border-radius:var(--r-in)">
      <p class="small muted" style="margin:0;text-align:center">${esc(L(lang,
        'افتح واتساب على تليفون الشركة، الأجهزة المرتبطة، ربط جهاز، وامسح الكود.',
        'Open WhatsApp on the company phone, Linked devices, Link a device, and scan the code.'))}</p>
    </div>` : ''}
    ${session.state === 'waiting_scan' && !session.qr_data_url ? `<div data-wa-wait data-url="/settings/whatsapp/state" data-wa-labels="${esc(JSON.stringify({
      connected: L(lang, WA_STATE_LABEL.connected.ar, WA_STATE_LABEL.connected.en),
      failed: L(lang, WA_STATE_LABEL.failed.ar, WA_STATE_LABEL.failed.en),
      // The badge and the note are read from the same answer, so a screen can never say "waiting" in
      // the badge and "failed" underneath: every state the provider can report has a word here.
      waiting_scan: L(lang, WA_STATE_LABEL.waiting_scan.ar, WA_STATE_LABEL.waiting_scan.en),
      disconnected: L(lang, WA_STATE_LABEL.disconnected.ar, WA_STATE_LABEL.disconnected.en),
      failedNote: L(lang, 'المزوّد فشل في بدء الجلسة. جرّب تاني، ولو فشل برضه امسح الجلسة وابدأ من جديد.',
        'The provider failed to start the session. Try again, and if it fails again delete the session and start over.'),
      connectedNote: L(lang, 'الجلسة اتصلت.', 'The session is connected.'),
      unknown: L(lang, WA_STATE_LABEL.unknown.ar, WA_STATE_LABEL.unknown.en),
      tones: { disconnected: 'info', waiting_scan: 'warn', connected: 'ok', failed: 'bad' },
    }))}">
      <p class="small muted" data-wa-note style="margin:0 0 var(--s2)">${esc(L(lang,
        'بنجهّز الكود… ',
        'Preparing the code… '))}<b data-wa-tick>0</b>${esc(L(lang, ' ثانية', 's'))}</p>
      <div data-wa-late hidden>
        <p class="small" style="margin:0 0 var(--s1)">${esc(L(lang,
          'المزوّد ما جابش كود في 240 ثانية. ده مش عيب في النت عندك، وده مش فشل: بدء الجلسة على السيرفر بياخد وقت متغيّر. جرّب تاني، ولو ما جاش برضه امسح الجلسة وابدأ من جديد.',
          'The provider produced no code in 240 seconds. That is not your connection and not a failure: starting a session on the server takes a variable amount of time. Try again, and if it still does not come, delete the session and start over.'))}</p>
        <div style="display:flex;gap:var(--s1);flex-wrap:wrap;margin:0 0 var(--s2)">
          <form method="post" action="/settings/whatsapp/start" style="margin:0">
            <button class="btn sm" type="submit">${esc(L(lang, 'جرّب تاني', 'Try again'))}</button>
          </form>
          <form method="post" action="/settings/whatsapp/delete" style="margin:0">
            <button class="btn ghost sm" type="submit">${esc(L(lang, 'امسح الجلسة', 'Delete the session'))}</button>
          </form>
        </div>
      </div>
    </div>
    <script>(function(){
      var box=document.querySelector('[data-wa-wait]');if(!box)return;
      var url=box.getAttribute('data-url'),note=box.querySelector('[data-wa-note]'),late=box.querySelector('[data-wa-late]');
      var tick=box.querySelector('[data-wa-tick]');
      var labels={};try{labels=JSON.parse(box.getAttribute('data-wa-labels')||'{}');}catch(e){labels={};}
      var badgeEl=document.querySelector('[data-wa-badge]');
      // The state the provider reports is an internal name. A screen that prints "failed" in the
      // middle of an Arabic page is a screen that stopped speaking the language it was written in.
      var showState=function(d){
        // One answer drives both: the badge and the sentence under it come from the same state, so
        // the screen cannot say "waiting" at the top and "failed" underneath. A state this build has
        // no word for gets the page's own "unknown", never the provider's English token - and the
        // provider's raw reason is not appended to the sentence, because that is where the word
        // "FAILED" used to land in the middle of an Arabic page.
        var word=labels[d.state]||labels.unknown||'';
        if(badgeEl){
          var b=badgeEl.querySelector('.q-pill,span,div')||badgeEl;
          b.textContent=word;
          var tone=(labels.tones||{})[d.state]||'info';
          b.className=b.className.replace(/\s*q-pill-\w+/g,'')+' q-pill-'+tone;
        }
        if(!note)return;
        if(d.state==='failed'){note.textContent=labels.failedNote||word;}
        else if(d.state==='connected'){note.textContent=labels.connectedNote||word;}
        else {note.textContent=word;}
      };
      var tries=0,stopped=false,secs=0;
      // A count that moves. Three minutes of a still page is a page people leave, even when the work
      // behind it is going fine - and this wait is normally a minute or two.
      var clock=setInterval(function(){if(stopped){clearInterval(clock);return;}secs+=1;if(tick)tick.textContent=String(secs);},1000);
      var ask=function(){
        if(stopped)return;
        fetch(url,{headers:{'Accept':'application/json'},cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
          if(stopped)return;
          if(d&&d.has_qr&&d.qr){
            stopped=true;clearInterval(clock);
            var img=document.createElement('img');
            img.src=d.qr;img.alt='';img.width=240;img.height=240;
            img.style.cssText='max-width:100%;height:auto;background:#fff;padding:var(--s1);border-radius:var(--r-in);display:block;margin:0 auto var(--s2)';
            box.insertBefore(img,note);if(note)note.parentNode.removeChild(note);
            return;
          }
          if(d&&d.state&&d.state!=='waiting_scan'){
            stopped=true;clearInterval(clock);showState(d);
            // A failure or a dropped session is not a wait: the person gets the two ways out now,
            // not after four minutes of a counter that is no longer waiting for anything.
            if((d.state==='failed'||d.state==='disconnected')&&late)late.hidden=false;
            return;
          }
          tries+=1;
          if(tries>=120){stopped=true;clearInterval(clock);if(note)note.parentNode.removeChild(note);late.hidden=false;return;}
          setTimeout(ask,2000);
        }).catch(function(){tries+=1;if(tries>=120){stopped=true;clearInterval(clock);late.hidden=false;return;}setTimeout(ask,2000);});
      };
      setTimeout(ask,1000);
    })();</script>` : ''}
    <div class="q-page-actions" style="display:flex;gap:var(--s1);flex-wrap:wrap">
      ${configured ? `<form method="post" action="/settings/whatsapp/start"><button class="btn sm">${esc(L(lang, 'ربط / كود جديد', 'Link / new code'))}</button></form>` : ''}
      ${configured ? `<form method="post" action="/settings/whatsapp/refresh"><button class="btn ghost sm">${esc(L(lang, 'تحديث الحالة', 'Refresh state'))}</button></form>` : ''}
      ${session.state === 'connected' ? `<form method="post" action="/settings/whatsapp/close"><button class="btn ghost sm">${esc(L(lang, 'فصل', 'Disconnect'))}</button></form>` : ''}
      ${configured ? `<form method="post" action="/settings/whatsapp/delete"><button class="btn ghost sm" type="submit">${esc(L(lang, 'امسح الجلسة من السيرفر', 'Delete the session from the server'))}</button></form>` : ''}
    </div>
  </div>`;

  // A message the provider did not answer for is still in the queue, and the queue's own word for
  // that ("provider_unreachable") is not a sentence a person can act on. The screen says what is
  // happening and when it tries again; the raw value stays in the title, where whoever debugs it can
  // read it and the owner does not have to.
  const clockOf = (iso, lang) => {
    const when = iso ? new Date(iso) : null;
    if (!when || Number.isNaN(when.getTime())) return '';
    return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'ar-EG',
      { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(when);
  };
  const reasonText = (m) => {
    const raw = String(m.error || '');
    if (!raw) return '';
    const unreachable = raw.startsWith('provider_unreachable');
    if (unreachable && (m.status === 'queued' || m.status === 'waiting_session')) {
      const at = clockOf(m.next_at, lang);
      return L(lang,
        `خدمة واتساب مش بترد دلوقتي، والرسالة لسه في الطابور — هتحاول تاني لوحدها${at ? ` الساعة ${at}` : ''}. مفيش حاجة محتاجة منك.`,
        `The WhatsApp service is not answering, so the message is still queued — it will try again by itself${at ? ` at ${at}` : ''}. Nothing is needed from you.`);
    }
    if (unreachable && m.status === 'failed') {
      return L(lang,
        `ماوصلتش بعد ${m.attempts} محاولات، وخدمة واتساب ما بتردش. ابعتها تاني لما الخدمة ترجع.`,
        `It did not go out after ${m.attempts} attempts, and the WhatsApp service is not answering. Send it again once the service is back.`);
    }
    return raw;
  };
  const rows = messages.map((m) => {
    const st = MSG_STATUS[m.status] || { ar: m.status, en: m.status, tone: 'info' };
    return `<tr>
      <td class="mono" dir="ltr">${esc(m.phone)}</td>
      <td>${esc(L(lang, { invoice: 'فاتورة', statement: 'كشف حساب', reminder: 'تذكير', test: 'تجربة', inbound: 'واردة' }[m.kind] || m.kind,
        { invoice: 'Invoice', statement: 'Statement', reminder: 'Reminder', test: 'Test', inbound: 'Incoming' }[m.kind] || m.kind))}</td>
      <td>${badge({ label: L(lang, st.ar, st.en), tone: st.tone })}</td>
      <td class="mono" dir="ltr">${esc(String(m.attempts))}</td>
      <td class="small muted"${m.error ? ` title="${esc(String(m.error))}"` : ''}>${esc(reasonText(m))}</td>
    </tr>`;
  }).join('');

  // The channel can only be proven by a message that leaves. Waiting for the first invoice to find
  // out whether sending works means finding out from a customer, so the screen sends one itself.
  const probe = configured ? `<div class="q-card" style="margin:var(--s2) 0 0">
    <div class="q-card-head"><h2>${esc(L(lang, 'جرّب الإرسال', 'Try sending'))}</h2></div>
    <p class="small muted" style="margin:0 0 var(--s2)">${esc(L(lang,
      'رسالة تجربة واحدة بتخرج من تليفون الشركة، وبتقولك إن القناة شغالة قبل ما تعتمد عليها في فاتورة.',
      'One test message leaves from the company phone, so the channel is proven before an invoice depends on it.'))}</p>
    <form method="post" action="/settings/whatsapp/test">
      <div class="row2">
        <div class="field"><label>${esc(L(lang, 'الرقم', 'Number'))}</label><input name="phone" required dir="ltr" inputmode="tel" placeholder="01000000000"></div>
        <div class="field" style="align-self:end"><button class="btn ghost" type="submit">${esc(L(lang, 'ابعت رسالة تجربة', 'Send a test message'))}</button></div>
      </div>
    </form>
  </div>` : '';

  const outbox = `<div class="q-card" style="margin:var(--s2) 0 0">
    <div class="q-card-head"><h2>${esc(L(lang, 'آخر الرسايل', 'The last messages'))}</h2></div>
    ${messages.length ? `<div class="account-table-scroll" tabindex="0" role="region" aria-label="${esc(L(lang, 'جدول الرسايل', 'Messages table'))}">
      <table class="account-table">
        <thead><tr>
          <th scope="col">${esc(L(lang, 'الرقم', 'Number'))}</th>
          <th scope="col">${esc(L(lang, 'النوع', 'Kind'))}</th>
          <th scope="col">${esc(L(lang, 'الحالة', 'State'))}</th>
          <th scope="col">${esc(L(lang, 'المحاولات', 'Attempts'))}</th>
          <th scope="col">${esc(L(lang, 'السبب', 'Reason'))}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>` : `<p class="small muted" style="margin:0">${esc(L(lang,
        'مفيش رسايل في الطابور. الفاتورة أو كشف الحساب بيتحط هنا لما تتبعت.',
        'Nothing is queued. An invoice or a statement lands here when it is sent.'))}</p>`}
  </div>`;

  return state + probe + outbox;
}
