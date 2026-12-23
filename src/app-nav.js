// Moving between screens without throwing the document away.
//
// The product is server-rendered on purpose: the server is the only thing that knows what a page may
// show. That does not mean every press has to download the stylesheet, the theme, the shell and the
// icons again - 96 KB and about a second, measured on /invoices at 1280 (scripts/measure-nav.mjs).
// So this is one script that keeps the rendering where it is and swaps only what changed: the
// <main> element, the title in the top bar, and the highlighted navigation row.
//
// It is progressive: without it every link and form still works, because nothing about them changed.
// With it, the same server answers, the same HTML comes back, and only the parts that differ are
// replaced.
//
// Two rules decide whether it may intercept, and both are about not making something worse:
//  · A page handler that already called preventDefault wins. The assistant's panel posts to its own
//    JSON route; intercepting that would navigate the page out from under the panel.
//  · Anything that must rebuild the session, or that does not answer HTML, is a full reload:
//    sign-out, switching company, a download, a print view, a PDF, an error.
export const NAV_JS = `
(function(){
  if (window.__qaydNav) return;
  window.__qaydNav = 1;
  var doc = document;
  doc.documentElement.setAttribute('data-nav','on');

  function teardown(){
    try {
      var list = window.__qaydTeardown || [];
      window.__qaydTeardown = [];
      for (var i = 0; i < list.length; i++) { try { list[i](); } catch (e) {} }
      doc.dispatchEvent(new CustomEvent('qayd:leave'));
    } catch (e) {}
  }

  // A script inserted with innerHTML never runs. Screens carry their own (the QR wait, the jobs
  // poller, the charts), so each one is rebuilt as a fresh element and appended.
  function runScripts(root){
    if (!root) return;
    var scripts = root.querySelectorAll('script');
    for (var i = 0; i < scripts.length; i++) {
      var old = scripts[i];
      var type = old.getAttribute('type');
      if (type && type !== 'text/javascript' && type !== 'module') continue;
      var s = doc.createElement('script');
      for (var j = 0; j < old.attributes.length; j++) s.setAttribute(old.attributes[j].name, old.attributes[j].value);
      s.textContent = old.textContent;
      old.parentNode.replaceChild(s, old);
    }
  }

  function markActive(path){
    var links = doc.querySelectorAll('.q-nav a[href], .q-bottom a[href], .nav a[href]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var u;
      try { u = new URL(a.href, location.href); } catch (e) { continue; }
      var on = u.pathname === path || (u.pathname !== '/' && path.indexOf(u.pathname + '/') === 0);
      if (on) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
    }
  }

  function swap(html, url, push){
    var next = new DOMParser().parseFromString(html, 'text/html');
    var nextMain = next.querySelector('main');
    var curMain = doc.querySelector('main');
    if (!nextMain || !curMain) { location.assign(url); return; }
    teardown();
    curMain.replaceWith(doc.importNode(nextMain, true));
    // The page title and subtitle live in the top bar, outside <main>, so they are copied across.
    var nextTop = next.querySelector('.q-top-t'), curTop = doc.querySelector('.q-top-t');
    if (nextTop && curTop) curTop.innerHTML = nextTop.innerHTML;
    if (next.title) doc.title = next.title;
    if (push) history.pushState({ qayd: 1 }, '', url);
    markActive(location.pathname);
    runScripts(doc.querySelector('main'));
    window.scrollTo(0, 0);
    var h = doc.querySelector('main h1');
    if (h) { h.setAttribute('tabindex','-1'); try { h.focus({ preventScroll: true }); } catch (e) { h.focus(); } }
    doc.body.removeAttribute('data-loading');
  }

  function load(url, push){
    return fetch(url, { headers: { 'Accept': 'text/html' }, credentials: 'same-origin', redirect: 'follow' })
      .then(function(res){
        var type = (res.headers.get('content-type') || '');
        if (!res.ok || type.indexOf('text/html') !== 0) { location.assign(url); return; }
        return res.text().then(function(html){ swap(html, res.url || url, push); });
      })
      .catch(function(){ location.assign(url); });
  }

  doc.addEventListener('click', function(e){
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || a.target || a.hasAttribute('download') || a.hasAttribute('data-full-nav')) return;
    var href = a.getAttribute('href') || '';
    if (href.charAt(0) === '#' || href.indexOf('mailto:') === 0 || href.indexOf('tel:') === 0) return;
    var u;
    try { u = new URL(a.href, location.href); } catch (err) { return; }
    if (u.origin !== location.origin) return;
    if (u.pathname === location.pathname && u.search === location.search) return;
    e.preventDefault();
    doc.body.setAttribute('data-loading','1');
    load(u.href, true);
  }, false);

  doc.addEventListener('submit', function(e){
    var f = e.target;
    if (!f || f.tagName !== 'FORM') return;
    // The page's own handler ran first (this is the bubble phase): if it took the submit, it owns it.
    if (e.defaultPrevented || f.hasAttribute('data-full-nav') || f.target) return;
    var method = (f.getAttribute('method') || 'get').toLowerCase();
    if (method !== 'post' && method !== 'get') return;
    var enc = (f.getAttribute('enctype') || '').toLowerCase();
    if (enc.indexOf('multipart') === 0) return;
    var u;
    try { u = new URL(f.getAttribute('action') || location.href, location.href); } catch (err) { return; }
    if (u.origin !== location.origin) return;
    e.preventDefault();
    var init = { method: method.toUpperCase(), headers: { 'Accept': 'text/html' }, credentials: 'same-origin', redirect: 'follow' };
    if (method === 'post') {
      var body = new URLSearchParams();
      new FormData(f).forEach(function(v, k){ body.append(k, typeof v === 'string' ? v : ''); });
      if (e.submitter && e.submitter.name) body.append(e.submitter.name, e.submitter.value);
      init.body = body;
      init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    } else {
      var q = new URLSearchParams();
      new FormData(f).forEach(function(v, k){ q.append(k, typeof v === 'string' ? v : ''); });
      u.search = q.toString();
    }
    doc.body.setAttribute('data-loading','1');
    fetch(u.href, init)
      .then(function(res){
        var type = (res.headers.get('content-type') || '');
        if (!res.ok || type.indexOf('text/html') !== 0) { location.assign(u.href); return; }
        return res.text().then(function(html){ swap(html, res.url || u.href, true); });
      })
      .catch(function(){ location.assign(u.href); });
  }, false);

  addEventListener('popstate', function(){ load(location.href, false); });
})();
`;
