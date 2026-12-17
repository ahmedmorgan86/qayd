/* Qayd motion: one file, no framework, nothing the page needs to work.
   Every word and figure is already in the markup; this only decides when it becomes
   visible, and a reader who asked for less motion never loads any of it. */
(function () {
  var root = document.documentElement;
  var quiet = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (quiet || !('IntersectionObserver' in window)) return;

  root.className += ' motion';

  var count = function (el) {
    var target = Number(el.getAttribute('data-count'));
    if (!isFinite(target) || !target) return;
    var suffix = el.getAttribute('data-suffix') || '';
    var start = null;
    var step = function (ts) {
      if (start === null) start = ts;
      var p = Math.min(1, (ts - start) / 700);
      el.textContent = Math.round(target * p) + suffix;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  var show = function (el) {
    el.classList.add('in');
    [].forEach.call(el.querySelectorAll('[data-count]'), count);
    if (el.hasAttribute('data-count')) count(el);
  };

  var pending = [];
  var reveal = function (el) {
    var i = pending.indexOf(el);
    if (i >= 0) pending.splice(i, 1);
    seen.unobserve(el);
    show(el);
  };

  var seen = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { if (e.isIntersecting) reveal(e.target); });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });

  /* A jump - an anchor link, End, a restored scroll position - skips over whatever is in
     between, and an observer only reports what it saw cross the screen. So anything at or
     above the fold is revealed as well, and content can never stay hidden behind a jump. */
  var sweep = function () {
    pending.slice().forEach(function (el) {
      if (el.getBoundingClientRect().top < window.innerHeight) reveal(el);
    });
    if (!pending.length) window.removeEventListener('scroll', onScroll);
  };
  var ticking = false;
  var onScroll = function () {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () { ticking = false; sweep(); });
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  [].forEach.call(document.querySelectorAll('[data-reveal]'), function (el) {
    pending.push(el);
    seen.observe(el);
  });
  /* What is on screen when the page opens appears at once: a reveal that waits for a scroll
     nobody makes would leave the top of the page blank. */
  sweep();

  /* The language switch redraws the same page in the other direction. A cross-fade says
     that nothing was lost; without support it is an ordinary link. */
  if (document.startViewTransition) {
    document.addEventListener('click', function (ev) {
      var a = ev.target.closest && ev.target.closest('a[href^="/lang/"]');
      if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return;
      ev.preventDefault();
      document.startViewTransition(function () { location.href = a.href; });
    });
  }
})();
