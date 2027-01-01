// The assistant as a circle at the corner of every screen, in one place.
//
// Two frames still draw the product - the old one in ui.js and the shell in shell.js - and the
// circle has to be in both, or the person who found it on the dashboard loses it on settings. It
// lives here rather than twice, because the second copy is what makes one of them stop matching.
//
// It is not a row in the navigation: it is one question away at any moment, and it must not sit on
// a card, a table or a button. The sidebar is on the inline-start edge, so the circle takes the
// inline-end one - which flips by itself between Arabic and English - and it sits above the phone's
// bottom bar where that bar exists.
import { esc } from './html.js';
import { L } from './i18n.js';

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.9 8.9 0 0 1-3.8-.8L3 21l1.9-4.6A8.4 8.4 0 0 1 12 3.1a8.4 8.4 0 0 1 9 8.4z"/></svg>';

export const FAB_CSS = `
.q-fab-wrap{position:fixed;inset-inline-end:16px;bottom:16px;z-index:40;display:flex;flex-direction:column;align-items:center;gap:8px}
.q-fab{display:flex;align-items:center;justify-content:center;width:52px;height:52px;padding:0;border-radius:var(--r-pill,999px);
  border:1px solid var(--c-border);background:var(--c-brand);color:var(--c-brand-ink);cursor:pointer;font:inherit;
  box-shadow:var(--sh-2,0 8px 24px rgba(0,0,0,.22))}
.q-fab svg{width:24px;height:24px}
.q-fab-cap{font-size:11px;font-weight:600;color:var(--c-ink);background:var(--c-surface);border:1px solid var(--c-border);
  border-radius:var(--r-pill,999px);padding:2px 10px;box-shadow:var(--sh-1,0 2px 8px rgba(0,0,0,.10));white-space:nowrap}
.q-fab[aria-expanded="true"]{background:var(--c-brand-soft);color:var(--c-brand)}
.q-ap{position:fixed;inset-inline-end:16px;bottom:88px;width:min(360px,calc(100vw - 32px));max-height:min(70vh,520px);
  display:flex;flex-direction:column;background:var(--c-surface);border:1px solid var(--c-border);border-radius:var(--r-out,24px);
  box-shadow:var(--sh-3,0 18px 48px rgba(0,0,0,.26));overflow:hidden;z-index:41}
.q-ap[hidden]{display:none}
.q-ap-head{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--c-border)}
.q-ap-head h2{margin:0;font-size:14px;font-weight:700}
.q-ap-head .grow{flex:1}
.q-ap-close{border:0;background:transparent;color:var(--c-muted);font:inherit;font-size:22px;line-height:1;cursor:pointer;padding:2px 8px;border-radius:var(--r-pill,999px)}
.q-ap-log{flex:1;overflow:auto;padding:12px 16px;display:flex;flex-direction:column;gap:10px;min-height:120px}
.q-ap-q{align-self:flex-end;max-width:90%;background:var(--c-brand-soft);color:var(--c-ink);border-radius:var(--r-in,16px);padding:8px 12px;font-size:14px}
.q-ap-a{max-width:95%;font-size:14px;line-height:1.7;white-space:pre-line}
.q-ap-a a{display:block;margin-top:6px;font-size:13px}
.q-ap-form{display:flex;gap:8px;padding:12px;border-top:1px solid var(--c-border)}
.q-ap-form input{flex:1;min-width:0;font:inherit;padding:10px 12px;border:1px solid var(--c-border);border-radius:var(--r-in,16px);background:var(--c-bg);color:var(--c-ink)}
.q-ap-form button{font:inherit;padding:10px 16px;border-radius:var(--r-in,16px);border:1px solid var(--c-brand);background:var(--c-brand);color:var(--c-brand-ink);cursor:pointer}
/* Room at the end of every page, at every width, so the last control can be scrolled clear of the
   circle. Measured on the live build at 1280 on /pos: the circle sat 39px over the right end of
   "Take payment and issue the invoice", which is the one button on that screen nobody may lose. The
   padding is the circle's own footprint (52 + 16 margin, plus air) reserved at the bottom of the
   document, so a page that scrolls ends above the circle instead of under it. */
/* One screen keeps the circle off entirely: settings draws the colour swatches as a grid of
   controls, and a fixed circle has no lane that misses them at any width. Measured on the live build
   3beb905: at 390 it sat on the purple swatch and the tap chose the assistant instead of the colour;
   at 1280 it covered the edge of the card beside the grid. A shortcut is not worth covering a
   control, and settings is one tap from the navigation, so the circle steps aside there. */
[data-page="/settings"] .q-fab-wrap{display:none}
.q-body,.main{padding-bottom:calc(88px + env(safe-area-inset-bottom))}
@media (max-width:900px){
  /* The phone also has a bottom bar, so the circle sits above it - and the room reserved at the end
     of the page has to clear that whole stack (bar + gap + circle), not just the circle. Measured on
     /pos at 390: 96px left the pay button 42px inside the circle. */
  .q-body,.main{padding-bottom:calc(148px + env(safe-area-inset-bottom))}
  .q-fab-wrap{bottom:calc(80px + env(safe-area-inset-bottom));inset-inline-end:12px}
  /* On a phone the circle is the whole control: the caption beside it is wider than the gap between
     the circle and the edge of a card, so at 390 it lay across the card's own text (measured on the
     live build, /invoices at 390). The name stays on the button as its accessible label and in the
     panel's heading, so nothing is lost by not drawing it twice. */
  .q-fab-cap{display:none}
  .q-ap{inset-inline:12px;bottom:calc(84px + env(safe-area-inset-bottom));width:auto;max-height:70vh}
}
`;

export function fabMarkup(lang) {
  const label = esc(L(lang, 'مساعد قيد', 'Qayd assistant'));
  return `<div class="q-fab-wrap" data-q-fab data-ask="/assistant/ask"
       data-sending="${esc(L(lang, 'بفكر…', 'Thinking…'))}"
       data-failed="${esc(L(lang, 'مش قادر أجاوب دلوقتي. جرّب تاني.', 'I could not answer just now. Try again.'))}"
       data-open="${esc(L(lang, 'افتح الشاشة', 'Open the screen'))}">
    <span class="q-fab-cap" aria-hidden="true">${label}</span>
    <button class="q-fab" type="button" aria-expanded="false" aria-controls="q-assistant" aria-label="${label}">${ICON}</button>
    <section class="q-ap" id="q-assistant" hidden aria-label="${label}">
      <div class="q-ap-head">
        <h2>${label}</h2><span class="grow"></span>
        <button class="q-ap-close" type="button" aria-label="${esc(L(lang, 'إغلاق', 'Close'))}">&times;</button>
      </div>
      <div class="q-ap-log" data-log aria-live="polite"></div>
      <form class="q-ap-form" method="get" action="/assistant">
        <input name="q" autocomplete="off" aria-label="${esc(L(lang, 'سؤالك', 'Your question'))}" placeholder="${esc(L(lang, 'اكتب سؤالك', 'Type your question'))}">
        <button type="submit">${esc(L(lang, 'اسأل', 'Ask'))}</button>
      </form>
    </section>
  </div>`;
}

// The panel asks the same question the full screen asks, through the JSON route, so an answer names
// where it came from the same way in both places. The form still posts to /assistant on its own, so
// the panel works with this script switched off.
export const FAB_JS = `
(function(){
  var wrap = document.querySelector('[data-q-fab]');
  if(!wrap) return;
  var btn = wrap.querySelector('.q-fab'), panel = wrap.querySelector('.q-ap'),
      log = wrap.querySelector('[data-log]'), form = wrap.querySelector('.q-ap-form'),
      input = form && form.querySelector('input'), close = wrap.querySelector('.q-ap-close'),
      cap = wrap.querySelector('.q-fab-cap');
  if(!btn || !panel || !form) return;
  var url = wrap.getAttribute('data-ask') || '/assistant/ask';
  var sending = wrap.getAttribute('data-sending') || '...';
  var failed = wrap.getAttribute('data-failed') || '...';
  var openLabel = wrap.getAttribute('data-open') || '';
  // A screen can pin its own bar to the bottom of the viewport - the till's "take payment" button
  // does - and a fixed circle at the same corner sits on top of it. Measured on the live build at
  // 390 on /pos: the circle covered the right end of that button by 42px. So the circle asks the
  // page where the bottom furniture is and stands above it, instead of every screen having to know
  // the circle exists.
  function place(){
    var base = parseFloat(getComputedStyle(wrap).bottom) || 16;
    var fr = wrap.getBoundingClientRect();
    var lift = 0;
    var all = document.querySelectorAll('body *');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (wrap.contains(el)) continue;
      var cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      var b = el.getBoundingClientRect();
      // Only what is in the bottom of the viewport and in the circle's own column: a bar can sit
      // above another bar (the till's pay button above the phone's navigation), so reaching the
      // very bottom is not the test - being in the corner is.
      if (!b.height || b.top < innerHeight * 0.6) continue;
      if (b.right < fr.left || b.left > fr.right) continue;
      var raise = innerHeight - b.top + 8;
      if (raise > lift) lift = raise;
    }
    wrap.style.bottom = (lift > base ? lift : base) + 'px';
  }
  place();
  addEventListener('resize', place);
  addEventListener('load', place);
  function open(){ panel.hidden = false; btn.setAttribute('aria-expanded','true'); if(cap) cap.hidden = true;
    if(input) setTimeout(function(){ input.focus(); }, 30); }
  function shut(){ panel.hidden = true; btn.setAttribute('aria-expanded','false'); if(cap) cap.hidden = false; btn.focus(); }
  btn.addEventListener('click', function(){ if(panel.hidden) open(); else shut(); });
  if(close) close.addEventListener('click', shut);
  document.addEventListener('keydown', function(e){ if(e.key === 'Escape' && !panel.hidden) shut(); });
  function add(cls, text){
    var d = document.createElement('div'); d.className = cls; d.textContent = text;
    log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
  }
  form.addEventListener('submit', function(e){
    e.preventDefault();
    var q = ((input && input.value) || '').trim();
    if(!q) return;
    if(input) input.value = '';
    add('q-ap-q', q);
    var wait = add('q-ap-a', sending);
    fetch(url + '?q=' + encodeURIComponent(q), { headers: { 'Accept': 'application/json' }, cache: 'no-store' })
      .then(function(r){ return r.json(); })
      .then(function(d){
        wait.textContent = (d && d.answer) || failed;
        if(d && d.href){
          var a = document.createElement('a'); a.href = d.href; a.textContent = openLabel; wait.appendChild(a);
        }
        log.scrollTop = log.scrollHeight;
      })
      .catch(function(){ wait.textContent = failed; });
  });
})();
`;
