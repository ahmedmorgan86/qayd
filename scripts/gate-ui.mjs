import './lib/tmp-root.mjs';
// The UI gate: every page, at both widths, in both languages, in every direction.
//
// Two defects it exists to catch, because both were shipped once and both are invisible in
// a green unit-test run:
//   1. a page wider than the screen, which pushes a control off the edge on a phone;
//   2. a label or an icon that is half hidden, either cut by its own box or hanging off the
//      edge of the screen. A word rendered at a size where it stops saying what it means is
//      the same defect as a logo drawn backwards.
//
// It drives a real Chrome, because only the browser knows the real widths.
//
// Usage: node scripts/gate-ui.mjs http://127.0.0.1:3100 [--themes=clean,words,ledger,console]
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PAGE_ROUTES, NOT_PAGES, showsSearch } from '../src/page-routes.js';

const base = process.argv[2] || 'http://127.0.0.1:3100';
const themesArg = (process.argv.find((a) => a.startsWith('--themes=')) || '').split('=')[1];
// `--themes=all` walks the twelve accents in both modes, which is what CI does: twenty-four themes
// times the sample pages, in both languages at both widths. The local pre-push keeps the two
// shipping themes so a push stays quick, and CI is the one that measures every colour.
const PALETTE_THEMES = (await import('../src/palette.js')).THEME_KEYS;
const THEMES = !themesArg ? ['console', 'console-light']
  : themesArg === 'all' ? ['console', 'console-light', ...PALETTE_THEMES]
  : themesArg.split(',');
const LANGS = ['ar', 'en'];
const WIDTHS = (process.env.GATE_WIDTHS || '390,1280').split(',').map(Number);

// Every page a signed-in person can open. The check below refuses a list that misses a
// route in the server, so a new page cannot quietly stay out of the gate.
const ROUTES = PAGE_ROUTES;

// The pages that carry every kind of layout, repeated for each direction: a dashboard, a
// table and a form. Running the whole matrix in every theme would take a quarter of an hour
// and tell us the same thing.
// The sample stands for every kind of screen: the dashboard, a table, a form, and the two public
// pages a visitor or a customer sees before they have an account.
const THEME_SAMPLE = ['/', '/invoices', '/settings', '/landing', '/pricing'];

function checkRouteCoverage() {
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const literals = [...server.matchAll(/url\.pathname === '(\/[^']*)'/g)].map((m) => m[1]);
  // Action routes: they answer with a redirect, so there is no page to measure.
  const skip = NOT_PAGES;
  const missing = [...new Set(literals)]
    .filter((r) => !skip.has(r))
    .filter((r) => !ROUTES.some((x) => x === r || x.startsWith(r + '/') || x.startsWith(r + '?')));
  return missing;
}

const chrome = process.env.CHROME || 'google-chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A cold Chrome on a loaded runner can take longer than the walk itself to open its debugging
// port, and it does not always start on the first try. A single attempt with a fixed budget
// turned a green build red: the gate stopped at "chrome did not start" with nothing measured.
// Each attempt now gets its own profile, its own port and forty seconds, and a real failure
// carries Chrome's own last words instead of one bare line.
const lastWords = (log) => log.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' | ');
let profile = '';
let port = 0;
let proc = null;
let targets = null;
let chromeLog = '';
for (let attempt = 1; attempt <= 3 && !targets; attempt += 1) {
  profile = mkdtempSync(path.join(tmpdir(), 'qayd-gate-'));
  port = 9300 + Math.floor(Math.random() * 500);
  chromeLog = '';
  const p = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { chromeLog = (chromeLog + d).slice(-4000); });
  p.stderr.on('data', (d) => { chromeLog = (chromeLog + d).slice(-4000); });
  proc = p;
  for (let i = 0; i < 200 && !targets; i += 1) {
    if (p.exitCode !== null) break;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) targets = await r.json();
    } catch { /* not up yet */ }
    if (!targets) await sleep(200);
  }
  if (!targets) {
    try { p.kill('SIGKILL'); } catch { /* already gone */ }
    console.log(`note: chrome opened no debugging port on attempt ${attempt} of 3`
      + `${p.exitCode !== null ? ` (it exited with ${p.exitCode})` : ''}`
      + `${chromeLog ? `: ${lastWords(chromeLog)}` : ''}`);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch { /* left behind */ }
  }
}
if (!targets) throw new Error(`chrome did not start after 3 attempts${chromeLog ? `: ${lastWords(chromeLog)}` : ''}`);
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
});
const send = (method, params = {}) => {
  seq += 1;
  const mine = seq;
  ws.send(JSON.stringify({ id: mine, method, params }));
  return new Promise((r) => waiting.set(mine, r));
};

// One expression, run in the page: it reports the page width and names anything that is
// half hidden. Elements inside a fixed panel are skipped: a drawer that is off the screen
// because it is closed was put away on purpose.
const MEASURE = `(() => {
  const inFixed = (el) => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (getComputedStyle(n).position === 'fixed') return true;
    }
    return false;
  };
  // A wide table inside a box that scrolls sideways is reachable: the person swipes it. What
  // must never happen is content pushed off the edge with no way to get to it, so the check
  // follows the ancestors and lets a real scroller through.
  const inScroller = (el) => {
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const ox = getComputedStyle(n).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
      if (ox === 'hidden') return false;
    }
    return false;
  };
  const name = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim()
    ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
  const off = [];
  const cut = [];
  const vcut = [];
  const inkcut = [];
  const clamped = [];
  const tight = [];
  const ARABIC = /[\u0600-\u06FF]/;
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0') continue;
    if (inFixed(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > innerWidth + 1 || r.left < -1) && !inScroller(el)) {
      off.push(name(el) + ' [' + Math.round(r.left) + '..' + Math.round(r.right) + ']');
    }
    if (!el.children.length && el.textContent.trim() && s.overflow !== 'visible'
        && el.scrollWidth > el.clientWidth + 1) {
      cut.push(el.textContent.trim().slice(0, 24) + ' (' + el.scrollWidth + '>' + el.clientWidth + ')');
    }
    // The same cut, from below. Arabic carries its depth under the baseline (ج ي ع) and its marks
    // above it, so a box whose height is a number, or a line box that is too short, cuts the word
    // and the width check never sees it. This is the defect Ahmed saw on the chart months.
    if (!el.children.length && el.textContent.trim() && s.overflow !== 'visible'
        && el.scrollHeight > el.clientHeight + 1) {
      vcut.push(el.textContent.trim().slice(0, 24) + ' (' + el.scrollHeight + '>' + el.clientHeight + ')');
    }
    // The box's own height says nothing about the ink inside it: Cairo's glyphs stand above the
    // line box and hang below it, so a name in a 23px box drew 26px of ink and overflow:hidden cut
    // two pixels off the top. The text's own rectangle is measured against the box it is drawn in.
    if (!el.children.length && el.textContent.trim() && s.overflow !== 'visible') {
      const rgi = document.createRange();
      rgi.selectNodeContents(el);
      const ink = rgi.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      if (ink.height > 0 && (ink.top < box.top - 1 || ink.bottom > box.bottom + 1
          || ink.left < box.left - 1 || ink.right > box.right + 1)) {
        inkcut.push(name(el) + ' ' + el.textContent.trim().slice(0, 24) + ' (ink '
          + Math.round(ink.height) + ' in a ' + Math.round(box.height) + ' box, '
          + Math.round(Math.max(0, box.top - ink.top)) + 'px off the top)');
      }
    }
    const clampLines = s.webkitLineClamp || s.lineClamp;
    if (!el.children.length && el.textContent.trim() && clampLines && clampLines !== 'none'
        && el.scrollHeight > el.clientHeight + 1) {
      clamped.push(el.textContent.trim().slice(0, 24) + ' (line-clamp ' + clampLines + ')');
    }
    // Arabic lines that sit closer than 1.35 times the type size touch each other: the descender of
    // one line lands on the marks of the next. Only text that actually runs to more than one line is
    // measured, because a single line cannot collide with anything.
    if (!el.children.length && ARABIC.test(el.textContent) && s.overflow === 'visible') {
      const fs = parseFloat(s.fontSize);
      const lh = parseFloat(s.lineHeight);
      // Count the line boxes the text is actually drawn on. An element's height includes its
      // padding, so a tall button read as two lines and a tight label was reported that cannot
      // collide with anything.
      const rg = document.createRange();
      rg.selectNodeContents(el);
      const lines = rg.getClientRects().length;
      if (fs > 0 && lh > 0 && lines > 1 && lh < fs * 1.35) {
        tight.push(el.textContent.trim().slice(0, 24) + ' (line-height ' + (lh / fs).toFixed(2) + '×, ' + lines + ' lines)');
      }
    }
  }
  // Contrast, measured on the text that is actually drawn: the colour of the glyphs against
  // the nearest surface behind them, at the size it is drawn. WCAG AA is 4.5:1, or 3:1 for
  // large text. Eyeballing a palette is how a label ends up unreadable in one mode only.
  const chan = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * chan(c[0]) + 0.7152 * chan(c[1]) + 0.0722 * chan(c[2]);
  // No regular expressions here on purpose: a colour is read by stripping everything that is
  // not a number, which cannot be broken by quoting or escaping on the way into the page.
  const parse = (v) => {
    const t = String(v);
    if (!t || t === 'transparent') return null;
    const p = t.replace(/[^0-9.,]/g, '').split(',').map(Number).filter((n) => !Number.isNaN(n));
    if (p.length < 3) return null;
    return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 };
  };
  const surfaceOf = (el) => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.9) { surfaceOf.from = (n.tagName || '') + '.' + String(n.className || '').split(' ')[0]; return c.rgb; }
    }
    return parse(getComputedStyle(document.body).backgroundColor)?.rgb || [255, 255, 255];
  };
  const low = [];
  // A link inside a card or a table is a link a person has to find, and it is the one the eye
  // misses: it sits beside a heading at the same weight as the body text. The walk below measures
  // every leaf, links included, but "every leaf" is a claim that needs a number behind it, so the
  // card links are counted here and compared with the ones measured. A page with card links and no
  // measured card link fails.
  const cardLinks = [...document.querySelectorAll('.q-card a[href], .q-table a[href], table a[href], .q-card-head a[href]')];
  let cardLinksMeasured = 0;
  const measured = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (el.children.length) continue;
    const text = el.textContent.trim();
    if (!text) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) < 1) continue;
    if (s.webkitTextFillColor === 'transparent') continue;
    const fg = parse(s.color);
    if (!fg || fg.a < 0.9) continue;
    const bg = surfaceOf(el);
    const a = lum(fg.rgb); const b = lum(bg);
    const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(s.fontSize);
    const bold = Number(s.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    // The two colours go into the message: a ratio alone says a pair is wrong, not which pair.
    measured.add(el);
    if (r < need) low.push(text.slice(0, 24) + ' ' + r.toFixed(2) + ':1 <' + need + ':1 [' + s.color + ' on rgb(' + bg.join(',') + ')]');
  }
  // The month axis: a label is drawn nowrap over its own bar, so when the axis runs out of
  // room the words collide before anything overflows a box. Two labels that touch are two
  // labels nobody can read, and a width check never sees it. This measured defect shipped
  // once: at 1280 in Arabic أغسطس and سبتمبر were drawn as one word.
  const axis = document.querySelector('.chart-x');
  const axisBad = [];
  if (axis) {
    let clip = axis;
    for (let n = axis.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const cs2 = getComputedStyle(n);
      if (cs2.overflowX !== 'visible' || cs2.overflowY !== 'visible') { clip = n; break; }
    }
    const row = clip.getBoundingClientRect();
    const items = [...axis.querySelectorAll('span')]
      .filter((s) => getComputedStyle(s).visibility !== 'hidden')
      .map((s) => {
        const rg = document.createRange();
        rg.selectNodeContents(s);
        const t = rg.getBoundingClientRect();
        return { text: s.textContent.trim(), left: t.left, right: t.right };
      })
      .sort((a, b) => a.left - b.left);
    for (let i = 0; i < items.length - 1; i += 1) {
      if (items[i].right > items[i + 1].left + 1) axisBad.push(items[i].text + '/' + items[i + 1].text);
    }
    for (const it of items) {
      if (it.left < row.left - 1 || it.right > row.right + 1) axisBad.push(it.text + ' off the axis');
    }
  }
  // Markup that reaches the screen as text: a value built as HTML and escaped on the way in
  // shows up as a literal tag where a number should be. It also blows out the width, which is
  // how this was first caught, but the sentence is worth naming on its own.
  // No regex escapes here: this code lives inside a template literal, where a backslash before
  // a slash starts a comment and the whole expression stops parsing.
  const tagIn = (s) => {
    const i = s.indexOf('<');
    if (i < 0) return '';
    const rest = s.slice(i, i + 40);
    const close = rest.indexOf('>');
    if (close < 2) return '';
    const name = rest.slice(1, close);
    if (!/^[a-zA-Z][a-zA-Z0-9-]*[ /]?/.test(name + ' ')) return '';
    return rest.slice(0, close + 1);
  };
  const raw = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const host = n.parentElement && n.parentElement.tagName;
    if (host === 'SCRIPT' || host === 'STYLE' || host === 'TEXTAREA' || host === 'TITLE') continue;
    const hit = tagIn(n.nodeValue || '');
    if (hit) raw.push((n.parentElement ? n.parentElement.className.toString().slice(0, 18) + ': ' : '') + hit.slice(0, 24));
  }
  // Two kinds of target, measured separately. A control is aimed at, so it is 44x44; a link in
  // running text or in a table cell is read and then clicked, so WCAG 2.2 AA asks 24x24 with
  // space around it. One number for both would either pass a 30px button or fail a 22px link in a
  // sentence, which is how a real floor turns into a number nobody trusts.
  const tapSmall = [];
  {
    const seen = [...document.querySelectorAll('a[href],button,input:not([type="hidden"]),select,summary,[role="button"]')]
      .filter((el) => { const b = el.getBoundingClientRect(); const cs2 = getComputedStyle(el); return b.width > 0 && b.height > 0 && cs2.visibility !== 'hidden' && cs2.display !== 'none'; })
      .filter((el) => !(el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)));
    const control = (el) => /^(BUTTON|SELECT|SUMMARY|INPUT)$/.test(el.tagName)
      || el.getAttribute('role') === 'button'
      || /btn|tab|chip|tb-ic|q-ic|menu-btn/.test(String(el.className));
    for (const el of seen) {
      const b = el.getBoundingClientRect();
      const floor = control(el) ? 44 : 24;
      if (b.height < floor || b.width < floor) {
        tapSmall.push(el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : '')
          + ' ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' <' + floor);
      }
    }
  }
  // A control the browser paints itself. Chrome's own button face is rgb(239, 239, 239); a product
  // button is painted by the product in every theme. The dashboard's "Show" shipped as a system
  // button because the legacy .btn class was not in that page's stylesheet, and nothing else could
  // see it: the control was the right size, the text was readable, the theme was correct.
  const systemBtn = [];
  for (const el of document.querySelectorAll('button,a[class*="btn"],[role="button"],input[type="submit"]')) {
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    const cs2 = getComputedStyle(el);
    if (cs2.visibility === 'hidden' || cs2.display === 'none') continue;
    if (cs2.backgroundColor === 'rgb(239, 239, 239)') {
      systemBtn.push(el.tagName.toLowerCase() + '.' + String(el.className || '(none)').split(' ')[0]
        + ' "' + (el.textContent || el.value || '').trim().slice(0, 18) + '"');
    }
  }
  // A select whose open list is the browser's own. The closed field has been ours for a while; the
  // list that opens under it was a white box with a blue highlight until the stylesheet asked for
  // base-select, which is the only way a page may draw that list itself. A select that does not
  // report base-select here is one whose list the browser will draw, whatever the field looks like.
  const systemSelect = [];
  // The list that opens under a select, not just the closed field. 61e4b46 had to give it its padding
  // and its shadow a second time because the bundle on the invoices page carries no spacing token, so
  // the rule resolved to nothing on live while the tree looked right. Measured here on every screen
  // that has a select, including the ones behind sign-in that the live check cannot open.
  const pickerBad = [];
  for (const el of document.querySelectorAll('select')) {
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    const cs2 = getComputedStyle(el);
    if (cs2.visibility === 'hidden' || cs2.display === 'none') continue;
    if (cs2.appearance !== 'base-select') {
      systemSelect.push((el.className ? '.' + String(el.className).split(' ')[0] + ' ' : '')
        + 'appearance:' + cs2.appearance + ' ' + (el.textContent || '').trim().slice(0, 16));
      continue;
    }
    const pk = getComputedStyle(el, '::picker(select)');
    const name = (el.className ? '.' + String(el.className).split(' ')[0] + ' ' : '') + (el.textContent || '').trim().slice(0, 16);
    if (pk.padding === '0px') pickerBad.push(name + ' has no padding');
    if (!pk.boxShadow || pk.boxShadow === 'none') pickerBad.push(name + ' has no shadow');
    // The arrow is ours too. It is a background image at 16px 16px in both bundles, and a bundle that
    // swaps or drops the image leaves the field looking like the browser's again - the last thing the
    // closed select still showed after the picker was taken over.
    if (cs2.backgroundImage && cs2.backgroundImage !== 'none' && !/16px 16px/.test(cs2.backgroundSize)) {
      pickerBad.push(name + ' arrow is ' + cs2.backgroundSize);
    }
  }
  // A paragraph that sits on a card it does not belong to. The landing hero did exactly that and only
  // a person looking at the page caught it, so live-check has measured it on the five public pages
  // since 873dc54. It is not a clipping case - the text is whole and the card is whole - so none of
  // the cut/overflow checks above see it. Measured here on every screen, including the ones behind
  // sign-in that the live check cannot open.
  const textOnCard = [];
  const cardBoxes = [...document.querySelectorAll('.plan,.card,[class*="plan"],[class*="price"],[class*="kcard"]')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 120 && r.height > 120; });
  for (const t of document.querySelectorAll('p,li,small,h1,h2,h3')) {
    if ((t.textContent || '').trim().length <= 24) continue;
    const tr = t.getBoundingClientRect();
    if (!tr.width || !tr.height) continue;
    for (const c of cardBoxes) {
      if (c.contains(t) || t.contains(c)) continue;
      const cr = c.getBoundingClientRect();
      const ox = Math.min(tr.right, cr.right) - Math.max(tr.left, cr.left);
      const oy = Math.min(tr.bottom, cr.bottom) - Math.max(tr.top, cr.top);
      if (ox > 4 && oy > 4) textOnCard.push((t.textContent || '').trim().slice(0, 20) + ' over .' + String(c.className).split(' ')[0]);
    }
  }
  return { systemSelect: [...new Set(systemSelect)].slice(0, 4), pickerBad: [...new Set(pickerBad)].slice(0, 4), textOnCard: [...new Set(textOnCard)].slice(0, 4), systemBtn: [...new Set(systemBtn)].slice(0, 6), surface: (() => { const c = parse(getComputedStyle(document.body).backgroundColor); return c && c.a > 0.5 ? c.rgb : null; })(), tapSmall: [...new Set(tapSmall)].slice(0, 6), theme: document.documentElement.dataset.theme, lowCount: low.length, raw: [...new Set(raw)].slice(0, 6), scrollWidth: document.documentElement.scrollWidth, innerWidth, off: [...new Set(off)].slice(0, 8),
    cut: [...new Set(cut)].slice(0, 8), vcut: [...new Set(vcut)].slice(0, 8), clamped: [...new Set(clamped)].slice(0, 8),
    tight: [...new Set(tight)].slice(0, 8), inkcut: [...new Set(inkcut)].slice(0, 8), axis: [...new Set(axisBad)].slice(0, 6), low: [...new Set(low)].slice(0, 6),
    cardLinks: cardLinks.length,
    // A link whose text sits in child elements is not itself a leaf, so the walk measures the child
    // that carries the words. Either the link or something inside it has to be in the measured set.
    cardLinksMeasured: cardLinks.filter((a) => measured.has(a) || [...measured].some((m) => a.contains(m))).length };
})()`;

// The bottom bar sits above the page, so the page owes it room. When it does not, the last
// card on the screen is drawn under a fixed bar: the person scrolls as far as the page goes and
// the bottom of the thing they were reading is still behind the bar. A screenshot caught this
// once and a width check never would, because every element is inside the screen.
//
// Measured at the end of the scroll, which is the only place it can happen, and only where the
// bar exists: public pages and the wordmark-only themes have no bar and are not asked for room.
const BAR = `(async () => {
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  // Scroll until the page stops growing under us: a chart that draws after load, or a list that
  // fills a moment later, makes the first jump land short of the end. Measuring there would
  // blame the bar for content that is simply further down the page.
  for (let i = 0; i < 8; i += 1) {
    const before = window.scrollY;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await raf();
    if (Math.abs(window.scrollY - before) < 1) break;
  }
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
  // Two shells draw a bar at the bottom of a phone: the console's .bottomnav and the report
  // shell's .q-bottom. Naming one of them would leave the other unchecked, which is exactly how
  // a page looks checked and never was, so the probe takes a named bar when it finds one and
  // otherwise any fixed strip hugging the bottom edge with links in it.
  let bar = [...document.querySelectorAll('.bottomnav, .q-bottom')].filter((e) => e.getClientRects().length)[0];
  if (!bar) {
    for (const el of document.querySelectorAll('body *')) {
      if (getComputedStyle(el).position !== 'fixed') continue;
      const rb = el.getBoundingClientRect();
      if (rb.height < 30 || rb.height > 200) continue;
      if (rb.width < innerWidth * 0.6) continue;
      if (Math.abs(rb.bottom - innerHeight) > 2) continue;
      if (el.querySelectorAll('a,button').length < 2) continue;
      bar = el; break;
    }
  }
  if (!bar) return { present: false };
  const br = bar.getBoundingClientRect();
  if (br.height < 8) return { present: false };
  const name = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim()
    ? '.' + el.className.trim().split(/\\s+/)[0] : '');
  const under = [];
  for (const el of document.querySelectorAll('body *')) {
    if (bar.contains(el)) continue;
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) continue;
    if (el.children.length && ![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
    const text = (el.textContent || '').trim();
    if (!text) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    // Only the part of the box that is really on the screen counts: a cell scrolled out of its
    // own table box is clipped by that box, so the bar is not covering it, the table is.
    let top = r.top, bottom = r.bottom, left = r.left, right = r.right;
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const cs2 = getComputedStyle(n);
      if (cs2.overflow === 'visible' && cs2.overflowX === 'visible' && cs2.overflowY === 'visible') continue;
      const nr = n.getBoundingClientRect();
      top = Math.max(top, nr.top); bottom = Math.min(bottom, nr.bottom);
      left = Math.max(left, nr.left); right = Math.min(right, nr.right);
    }
    if (bottom - top < 2 || right - left < 2) continue;
    if (bottom > br.top + 1 && top < br.bottom) {
      under.push(name(el) + ' ' + Math.round(top) + '..' + Math.round(bottom) + ' over bar top ' + Math.round(br.top) + ': ' + text.slice(0, 24));
    }
  }
  if (!atEnd) return { present: true, barTop: Math.round(br.top), barHeight: Math.round(br.height),
    stuckAt: Math.round(window.scrollY + window.innerHeight) + '/' + document.documentElement.scrollHeight, under: [] };
  return { present: true, barTop: Math.round(br.top), barHeight: Math.round(br.height), atEnd,
    pagePadding: Math.round(parseFloat(getComputedStyle(document.body).paddingBottom) || 0),
    under: [...new Set(under)].slice(0, 6) };
})()`;

async function cookiesFor(lang, theme) {
  const u = new URL(base);
  await send('Network.setCookie', { name: 'qayd_lang', value: lang, domain: u.hostname, path: '/' });
  await send('Network.setCookie', { name: 'qayd_theme', value: theme, domain: u.hostname, path: '/' });
}

// A cached response would hand back the page as another theme drew it, and the gate would
// pass while measuring the wrong thing. Nothing here may come from the cache.
// A headless page that was never clicked is not a focused document, and Chrome does not paint
// :focus in an unfocused document. Without this the ring check below would report a defect
// that only exists because nobody had clicked the window.
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });

const failures = [];
let checked = 0;

async function check(route, lang, theme, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, theme);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  // QAYD_GATE_CLIP_SELFTEST=1 puts two Arabic boxes on the page that are cut on purpose, one by a
  // fixed height and one by a line clamp. The probes above must catch both, or nobody has seen them
  // work and a green run means nothing.
  if (process.env.QAYD_GATE_CLIP_SELFTEST) {
    await send('Runtime.evaluate', { expression: "(() => {"
      + "const t = 'قيد محاسبة وفاتورة إلكترونية مصرية بتتقطع من تحت';"
      + "const a = document.createElement('div'); a.style.cssText = 'overflow:hidden;height:14px;font-size:16px;line-height:1.2'; a.textContent = t; document.body.appendChild(a);"
      + "const b = document.createElement('div'); b.style.cssText = 'overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;font-size:16px'; b.textContent = t; document.body.appendChild(b);"
      + "})()" });
  }
  const r = await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
  if (process.env.QAYD_GATE_DEBUG) console.log('DEBUG raw:', JSON.stringify(r).slice(0, 300));
  const v = r.result && r.result.result ? r.result.result.value : undefined;
  const landed = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true });
  const at = landed.result.result ? landed.result.result.value : '';
  checked += 1;
  const where = `${route} ${lang} ${theme} ${width}`;
  // A page that could not be measured is not a page that passed. Say why, then move on.
  if (!v || typeof v !== 'object') {
    const why = r.exceptionDetails
      ? (r.exceptionDetails.exception && (r.exceptionDetails.exception.description || r.exceptionDetails.exception.value)) || r.exceptionDetails.text
      : 'the measurement returned nothing';
    failures.push(`${where}: the page could not be measured -> ${String(why).split('\n')[0].slice(0, 160)}`);
    return;
  }
  // A page that redirected was never measured. Landing on the sign-in page means the gate
  // is looking at one screen 30 times and calling it a pass.
  // A route may carry a query string; what must match is the page it names.
  if (at !== route.split('?')[0]) {
    failures.push(`${where}: landed on ${at}, so this page was not checked`);
    return;
  }
  if (v.scrollWidth > width) failures.push(`${where}: the page is ${v.scrollWidth} wide, wider than the ${width} screen`);
  if (v.off.length) failures.push(`${where}: half hidden off the edge -> ${v.off.join(', ')}`);
  if (v.cut.length) failures.push(`${where}: cut by its own box -> ${v.cut.join(', ')}`);
  if (v.vcut.length) failures.push(`${where}: cut from below by its own box -> ${v.vcut.join(', ')}`);
  if (v.inkcut.length) failures.push(`${where}: ink outside its clipping box -> ${v.inkcut.join(', ')}`);
  if (v.clamped.length) failures.push(`${where}: clamped text -> ${v.clamped.join(', ')}`);
  if (v.tight.length) failures.push(`${where}: Arabic lines closer than 1.35x the type size -> ${v.tight.join(', ')}`);
  if (v.axis.length) failures.push(`${where}: chart labels touching -> ${v.axis.join(', ')}`);
  if (v.tapSmall && v.tapSmall.length) failures.push(`${where}: target under its floor -> ${v.tapSmall.join(', ')}`);
  if (v.systemBtn && v.systemBtn.length) failures.push(`${where}: painted by the browser, not the product -> ${v.systemBtn.join(', ')}`);
  if (v.systemSelect && v.systemSelect.length) failures.push(`${where}: the open list is the browser's, not the product -> ${v.systemSelect.join(', ')}`);
  if (v.pickerBad && v.pickerBad.length) failures.push(`${where}: the open list is not the product's -> ${v.pickerBad.join(', ')}`);
  if (v.textOnCard && v.textOnCard.length) failures.push(`${where}: text sitting on a card -> ${v.textOnCard.join(' | ')}`);
  if (v.raw && v.raw.length) failures.push(`${where}: markup printed as text -> ${v.raw.join(', ')}`);
  if (v.low.length) failures.push(`${where}: text under the contrast floor -> ${v.low.join(', ')}`);
  if (v.cardLinks > 0 && v.cardLinksMeasured === 0) {
    failures.push(`${where}: ${v.cardLinks} links inside cards or tables, none of them measured`);
  }
  // The surface has to belong to the mode the theme names. A page that keeps its light background
  // and only takes the accent looks themed and is not: the dashboard did exactly that, and every
  // contrast check passed because the text was dark on a light surface.
  const mode = theme.endsWith('-dark') ? 'dark' : theme.endsWith('-light') ? 'light' : null;
  if (mode) {
    const bg = v.surface;
    if (bg) {
      const [r, g, b] = bg;
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      if (mode === 'dark' && lum > 0.35) failures.push(`${where}: a dark theme with a light surface -> rgb(${bg.join(',')})`);
      if (mode === 'light' && lum < 0.45) failures.push(`${where}: a light theme with a dark surface -> rgb(${bg.join(',')})`);
    }
  }
  // The bottom bar, measured where it can actually cover something: at the end of the scroll on
  // a phone. This is the one check that needs the page scrolled, so it runs on its own.
  if (width < 600) {
    // QAYD_GATE_BAR_SELFTEST=1 takes the room away on purpose. A check that only ever passes is
    // a check nobody has seen work, so the gate can be asked to prove it still bites.
    if (process.env.QAYD_GATE_BAR_SELFTEST) {
      await send('Runtime.evaluate', { expression: "(() => { const s = document.createElement('style'); s.textContent = 'body{padding-bottom:0 !important}'; document.head.appendChild(s); })()" });
    }
    const barRes = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: BAR });
    const b = barRes.result && barRes.result.result ? barRes.result.result.value : null;
    if (b && b.present && b.stuckAt) {
      failures.push(`${where}: the page would not scroll to its end (${b.stuckAt}), so the last of it cannot be reached`);
    } else if (b && b.present && b.under && b.under.length) {
      failures.push(`${where}: covered by the bottom bar (bar top ${b.barTop}, page keeps ${b.pagePadding}px) -> ${b.under.join(' | ')}`);
    } else if (b && b.present && process.env.QAYD_GATE_DEBUG) {
      console.log('DEBUG bar ok:', where, JSON.stringify({ barTop: b.barTop, pagePadding: b.pagePadding }));
    }
  }
  // The font has to be the product's own, not a system fallback: every measurement above is about
  // how real glyphs sit in their boxes, and a headless browser that quietly substitutes a default
  // face would report on a page nobody sees. The proof is the CSS Font Loading API, which only
  // reports a family as available once a face for it is loaded, plus the fact that the page asks
  // for it first in its stack. The digit check is separate and is the standing guard on the
  // tabular figures the money columns depend on: Cairo draws all ten at one width.
  const f = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
    await document.fonts.ready;
    const loaded = [...document.fonts].filter((x) => x.family.replace(/["']/g, '') === 'Cairo' && x.status === 'loaded').length;
    const c = document.createElement('canvas').getContext('2d');
    c.font = '100px Cairo';
    const one = c.measureText('1').width; const eight = c.measureText('8').width;
    const zero = c.measureText('0').width; const four = c.measureText('4').width;
    return { check: document.fonts.check('400 16px Cairo'), loaded, one, eight, zero, four,
      family: getComputedStyle(document.body).fontFamily };
  })()` });
  const fv = f.result.result.value || {};
  const first = String(fv.family || '').replace(/["']/g, '').split(',')[0].trim();
  if (!fv.check || !fv.loaded) failures.push(`${where}: Cairo is not loaded, so this page was measured in a fallback font`);
  else if (first !== 'Cairo') failures.push(`${where}: the page asks for ${first} first, not Cairo`);
  else if (Math.max(fv.one, fv.eight, fv.zero, fv.four) - Math.min(fv.one, fv.eight, fv.zero, fv.four) > 0.01) {
    failures.push(`${where}: the digits are not fixed width (1 ${fv.one.toFixed(2)}, 8 ${fv.eight.toFixed(2)}), so money columns cannot line up`);
  }
}


// Money columns have to be columns. A journal entry where the two 250.00s do not sit under their
// own headers is a screen that cannot be read, and no width or contrast check sees it: every cell
// is inside its own box, the numbers are simply in the wrong place.
//
// Two assertions per table: the cell boxes of a column share one right edge across the header, the
// body and the footer, and the ink of a numeric cell ends on that same edge. One pixel of slack for
// subpixel layout, nothing more.
async function checkNumberColumns(route, lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const out = [];
    let tables = 0, stacked = 0;
    for (const table of document.querySelectorAll('table.q-table')) {
      tables += 1;
      const head = [...table.querySelectorAll('thead th')];
      // Below the stacking breakpoint the head is hidden and each row becomes its own block,
      // so there is no column to line up with. Say so instead of measuring against zero.
      if (!head.length || !head[0].getClientRects().length) { stacked += 1; continue; }
      const colRight = head.map((th) => Math.round(th.getBoundingClientRect().right));
      // The amount cells in a column must share one right edge: header, every line, and the total.
      const byCol = new Map();
      const push = (i, label) => { if (!byCol.has(i)) byCol.set(i, []); byCol.get(i).push(label); };
      const inkOf = (el) => {
        const rg = document.createRange(); rg.selectNodeContents(el);
        return Math.round(rg.getBoundingClientRect().right);
      };
      head.forEach((th, i) => { if (th.classList.contains('q-num')) push(i, 'head:' + inkOf(th)); });
      for (const tr of table.querySelectorAll('tbody tr')) {
        [...tr.children].forEach((td, i) => {
          if (colRight[i] == null) return;
          const right = Math.round(td.getBoundingClientRect().right);
          if (Math.abs(right - colRight[i]) > 1) out.push('cell ' + (i + 1) + ' box ' + right + ' vs header ' + colRight[i]);
          if (td.classList.contains('q-num') && td.textContent.trim()) push(i, 'line:' + inkOf(td));
        });
      }
      for (const tr of table.querySelectorAll('tfoot tr')) {
        [...tr.children].forEach((th, i) => {
          if (colRight[i] == null) return;
          const right = Math.round(th.getBoundingClientRect().right);
          if (Math.abs(right - colRight[i]) > 1) out.push('footer ' + (i + 1) + ' ' + right + ' vs header ' + colRight[i]);
          if (th.classList.contains('q-num') && th.textContent.trim()) push(i, 'total:' + inkOf(th));
        });
      }
      // Each amount column is judged on its own: two columns sit at different x, that is the point.
      for (const [i, edges] of byCol) {
        const nums = edges.map((e) => Number(e.split(':')[1]));
        const lo = Math.min(...nums), hi = Math.max(...nums);
        if (hi - lo > 1) out.push('column ' + (i + 1) + ' right edges ' + lo + '..' + hi + ' -> ' + edges.slice(0, 6).join(' '));
      }
    }
    return { off: [...new Set(out)].slice(0, 6), tables, stacked };
  })()` });
  const v = r.result.result.value || {};
  checked += 1;
  const where = `number columns ${route} ${lang} ${width}`;
  if (!v.tables) { failures.push(`${where}: no table found, so nothing was checked`); return; }
  if (v.off.length) failures.push(`${where}: a money column does not line up -> ${v.off.join(', ')}`);
}

// The invoice line cells: the money and its rate must be two runs with a real gap between them,
// and on a phone the quantity line must be quantity, the multiplication sign and the price as
// three. Two numbers with no gap render as one number - "14%1,400.00", "200.0020" - and no width,
// clipping or contrast check above sees it: every box is inside the screen and every colour is
// legible. This was measured by a headless Chrome the test suite launched for itself, and it lives
// here now, where a browser is already running at a real width.
const CELL_RUNS = `(() => {
  const runs = (sel, kids) => [...document.querySelectorAll(sel)].map((cell) =>
    [...cell.querySelectorAll(kids)].map((k) => {
      const r = k.getBoundingClientRect();
      return { l: Math.round(r.left), r: Math.round(r.right), x: k.textContent.trim() };
    }));
  return { vat: runs('.invline .li-vat', 'bdi'), qx: runs('.invline .li-qx', 'bdi, .op') };
})()`;

async function checkInvoiceCells(lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  const open = async (route) => {
    await send('Page.navigate', { url: base + route });
    for (let i = 0; i < 40; i += 1) {
      await sleep(100);
      const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
      if (st.result.result.value === 'complete') break;
    }
  };
  // The documents are found on the list rather than assumed: a change to the seed must not leave
  // this measuring whatever the server answers at a guessed id.
  await open('/invoices');
  const list = await send('Runtime.evaluate', { returnByValue: true, expression:
    `[...new Set([...document.querySelectorAll('a[href^="/invoices/"]')].map((a) => a.getAttribute('href')).filter((h) => /^\\/invoices\\/\\d+$/.test(h)))]` });
  const ids = (list.result.result.value || []).slice(0, 3);
  const where = `invoice line cells ${lang} ${width}`;
  if (!ids.length) { failures.push(`${where}: no invoice on the list, so nothing was measured`); return; }
  const gaps = (cell) => {
    const sorted = [...cell].sort((a, b) => a.l - b.l);
    const out = [];
    for (let i = 1; i < sorted.length; i += 1) out.push(sorted[i].l - sorted[i - 1].r);
    return out;
  };
  for (const id of ids) {
    await open(id);
    const landed = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true });
    const at = landed.result.result.value || '';
    if (at !== id) { failures.push(`${where}: ${id} landed on ${at}, so it was not measured`); continue; }
    // QAYD_GATE_CELLS_SELFTEST=1 drags the rate and the price onto the number before them, which is
    // the defect this check exists for. A check nobody has seen bite is a check that may not work.
    if (process.env.QAYD_GATE_CELLS_SELFTEST) {
      // The sabotage has to drag the second number ONTO the first, and "onto" is a direction: in
      // Arabic the rate sits to the left of the amount, in English to the right. An inline-start
      // margin only ever proved the English direction, and the defect this check exists for was an
      // RTL-adjacent one, so the nudge is physical and picks its side from the document.
      await send('Runtime.evaluate', { expression: `(() => {
        const dx = document.documentElement.getAttribute('dir') === 'rtl' ? '40px' : '-40px';
        const nudge = (el) => { if (el) { el.style.position = 'relative'; el.style.left = dx; } };
        nudge(document.querySelectorAll('.li-vat bdi')[1]);
        const q = document.querySelectorAll('.li-qx bdi');
        nudge(q[1]);
      })()` });
    }
    const r = await send('Runtime.evaluate', { returnByValue: true, expression: CELL_RUNS });
    const p = r.result && r.result.result ? r.result.result.value : null;
    checked += 1;
    if (!p) { failures.push(`${where}: ${id} could not be measured`); continue; }
    if (!p.vat.length) { failures.push(`${where}: ${id} has no VAT cell to measure`); continue; }
    for (const cell of p.vat) {
      if (cell.length !== 2) { failures.push(`${where}: ${id} VAT cell is ${cell.length} runs, not two -> ${cell.map((k) => k.x).join('|')}`); continue; }
      for (const g of gaps(cell)) if (g < 2) failures.push(`${where}: ${id} VAT amount and rate are ${g}px apart -> ${cell.map((k) => k.x).join(' ')}`);
    }
    if (width === 390) {
      if (!p.qx.length) { failures.push(`${where}: ${id} has no stacked quantity line to measure`); continue; }
      for (const cell of p.qx) {
        if (cell.length !== 3) { failures.push(`${where}: ${id} quantity line is ${cell.length} runs, not three -> ${cell.map((k) => k.x).join('|')}`); continue; }
        for (const g of gaps(cell)) if (g < 2) failures.push(`${where}: ${id} quantity, sign and price are ${g}px apart -> ${cell.map((k) => k.x).join(' ')}`);
      }
    }
  }
}

// Switching language must not repaint the app. The theme is the person's choice and the
// language is a different choice; the walk above checks both themes in both languages but
// never asks whether the switch itself moves the theme, which is the way a bug would hide.
async function checkLangKeepsTheme(route, lang, theme) {
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await cookiesFor(lang, theme);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result && st.result.result.value === 'complete') break;
  }
  const before = await send('Runtime.evaluate', { expression: 'document.documentElement.dataset.theme', returnByValue: true });
  const other = lang === 'ar' ? 'en' : 'ar';
  await send('Page.navigate', { url: base + '/lang/' + other });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result && st.result.result.value === 'complete') break;
  }
  const after = await send('Runtime.evaluate', { expression: '({ theme: document.documentElement.dataset.theme, lang: document.documentElement.lang })', returnByValue: true });
  const a = before.result.result && before.result.result.value;
  const b = after.result.result && after.result.result.value;
  checked += 1;
  const where = `language switch ${route} ${lang}->${other} ${theme}`;
  if (!b) { failures.push(`${where}: the page after the switch could not be read`); return; }
  if (b.theme !== a) failures.push(`${where}: the theme changed from ${a} to ${b.theme}`);
  if (b.lang !== other) failures.push(`${where}: the language did not switch, it is still ${b.lang}`);
}

// The phone menu is a fixed sheet, so the page measurement above never sees it. It is the
// only place the navigation exists below 900px, and a sideways scrollbar there is the same
// defect as one on the page: a control the thumb has to chase.
async function checkSheet(route, lang, theme, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, theme);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  // The shell keeps the rest of the navigation behind a details element; a screen still on the
  // old frame keeps a #menu sheet. Either way the sheet is opened and measured the same way.
  await send('Runtime.evaluate', { expression: `(() => {
    const m = document.querySelector('.q-more');
    if (m) { m.setAttribute('open',''); return 'shell'; }
    document.body.setAttribute('data-menu','open');
    return 'old';
  })()` });
  await sleep(150);
  const r = await send('Runtime.evaluate', { expression: `(() => {
    const s = document.querySelector('.q-more[open] .q-more-in') || document.getElementById('menu');
    if (!s) return { missing: true };
    const wide = [...s.querySelectorAll('a,div,span,b')]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); })
      .map((e) => e.textContent.trim().slice(0, 20));
    return { scroll: s.scrollWidth, client: s.clientWidth, doc: document.documentElement.scrollWidth, wide: [...new Set(wide)].slice(0, 5) };
  })()`, returnByValue: true });
  const v = r.result.result.value;
  const where = `menu ${route} ${lang} ${theme} ${width}`;
  checked += 1;
  if (v.missing) { failures.push(`${where}: no menu sheet`); return; }
  if (v.doc > width) failures.push(`${where}: page is ${v.doc} wide with the menu open`);
  if (v.scroll > v.client + 1) failures.push(`${where}: the sheet scrolls sideways ${v.scroll}>${v.client}`);
  if (v.wide.length) failures.push(`${where}: items off the edge -> ${v.wide.join(', ')}`);
}

for (const theme of THEMES) {
  for (const route of ['/', '/settings', '/invoices']) {
    await checkSheet(route, 'ar', theme, 390);
  }
}

// A focus ring that never paints is a keyboard user with no idea which field they are in.
// This is measured the way a person sees it: focus the first field on a form page, then read
// the shadow the browser is actually painting, not the rule that was meant to paint it.
const RING_ROUTES = ['/invoices/new', '/items', '/settings'];

// Two fields side by side on a screen too narrow for them is a form a person fills in with
// their nose against the glass. Measured at 768, a tablet in portrait, which is the width the
// rule is written for and the width the gate otherwise never visits.
async function checkOneColumn(route, lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  const expr = `(() => {
    const pairs = [...document.querySelectorAll('.row2')];
    const sideBySide = [];
    for (const pair of pairs) {
      const kids = [...pair.children].map((k) => Math.round(k.getBoundingClientRect().left));
      if (new Set(kids).size > 1) sideBySide.push(kids.join('/'));
    }
    return { pairs: pairs.length, sideBySide };
  })()`;
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  const v = r.result.result.value || { pairs: 0, sideBySide: [] };
  checked += 1;
  const where = `${route} ${lang} ${THEMES[0]} ${width}`;
  if (v.sideBySide.length) failures.push(`${where}: ${v.sideBySide.length} of ${v.pairs} field pairs are still side by side at 768`);
}
// Every control on a form, one at a time. The single-element check above proves the stylesheet has
// a ring; this one proves each control actually paints it, which is what a person tabbing through
// the form meets. A component with its own outline:none used to slip through unseen.
async function checkFormRings(route, lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  const expr = `(() => {
    const seen = [...document.querySelectorAll('main form input, main form select, main form textarea, main form button, main form a[href]')]
      .filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; });
    const noRing = [];
    for (const el of seen) {
      el.focus();
      const cs = getComputedStyle(el);
      const shadowPaints = cs.boxShadow && cs.boxShadow !== 'none' && !/^rgba\\(0, 0, 0, 0\\) 0px 0px 0px 0px$/.test(cs.boxShadow);
      const outlinePaints = parseFloat(cs.outlineWidth) > 0;
      if (!shadowPaints && !outlinePaints) {
        noRing.push(el.tagName.toLowerCase() + (el.name ? '[name=' + el.name + ']' : '') + (el.className ? '.' + String(el.className).split(' ')[0] : ''));
      }
    }
    return { total: seen.length, noRing: [...new Set(noRing)].slice(0, 8) };
  })()`;
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  const v = (r.result && r.result.result && r.result.result.value) || {};
  checked += 1;
  const where = `${route} ${lang} ${THEMES[0]} ${width}`;
  if (!v.total) { failures.push(`${where}: no control to focus in the form, so the rings were not checked`); return; }
  if (v.noRing.length) failures.push(`${where}: ${v.noRing.length} controls paint no focus ring -> ${v.noRing.join(', ')}`);
}

async function checkRing(route, lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  const expr = `(() => {
    // The first control a person can actually reach. A hidden field cannot take focus, so it
    // cannot paint a ring either: picking it made the check pass on an element nobody sees.
    const el = [...document.querySelectorAll('input:not([type="hidden"]), select, textarea, button, a[href]')]
      .find((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; });
    if (!el) return { none: true };
    el.focus();
    const cs = getComputedStyle(el);
    return { shadow: cs.boxShadow, outline: cs.outlineWidth, ring: cs.getPropertyValue('--ring').trim() };
  })()`;
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  const v = r.result.result.value || {};
  checked += 1;
  const where = `${route} ${lang} ${THEMES[0]} ${width}`;
  if (v.none) { failures.push(`${where}: no field to focus, so the ring was not checked`); return; }
  const shadowPaints = v.shadow && v.shadow !== 'none' && !/^rgba\(0, 0, 0, 0\) 0px 0px 0px 0px$/.test(v.shadow);
  const outlinePaints = v.outline && parseFloat(v.outline) > 0;
  if (!shadowPaints && !outlinePaints) {
    failures.push(`${where}: the focus ring does not paint -> box-shadow: ${v.shadow}, outline: ${v.outline}`);
  }
  if (v.outline === '0px') failures.push(`${where}: the focus ring has no outline`);
}

// A line on an invoice at 768: four values are typed on the row and three open per line. The
// item name is the field a mistake costs money in, so it is the one that must not be squeezed;
// and the three that are folded away must still be reachable, or the row is a lie.
async function checkLineTable(route, lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  const closed = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const rows = [...document.querySelectorAll('.entryline')];
    if (!rows.length) return { none: true };
    const vis = (el) => el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
    const names = ['item_id', 'description', 'qty', 'price', 'discount', 'tax_code_id'];
    const out = { rows: rows.length, narrowItem: 0, missing: 0, hiddenOnRow: 0 };
    for (const r of rows) {
      const sel = r.querySelector('[name=item_id]');
      if (sel && sel.getBoundingClientRect().width < 180) out.narrowItem += 1;
      for (const n of names) if (!r.querySelector('[name=' + n + ']')) out.missing += 1;
      for (const n of ['description', 'discount', 'tax_code_id']) {
        if (vis(r.querySelector('[name=' + n + ']'))) out.hiddenOnRow += 1;
      }
    }
    const more = rows[0].querySelector('.line-more');
    if (more) more.click();
    return out;
  })()` });
  const c = closed.result.result.value || {};
  checked += 1;
  const where = `${route} ${lang} ${THEMES[0]} ${width}`;
  if (c.none) { failures.push(`${where}: no invoice lines to check`); return; }
  if (c.narrowItem) failures.push(`${where}: ${c.narrowItem} item fields are too narrow to read a name in`);
  if (c.missing) failures.push(`${where}: ${c.missing} line fields are missing from the row`);
  if (c.hiddenOnRow) failures.push(`${where}: ${c.hiddenOnRow} folded fields are still taking a column on the row`);
  const opened = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const vis = (el) => el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
    const row = document.querySelector('.entryline');
    const names = ['item_id', 'description', 'qty', 'price', 'discount', 'tax_code_id'];
    return { visible: names.filter((n) => vis(row.querySelector('[name=' + n + ']'))).length,
      expanded: row.querySelector('.line-more') && row.querySelector('.line-more').getAttribute('aria-expanded') };
  })()` });
  const o = opened.result.result.value || {};
  if (o.visible !== 6) failures.push(`${where}: opening a line shows ${o.visible} of its 6 fields`);
  // A field that leaves its column loses the heading that named it, so it needs its own label
  // or a value that says what it is. An unlabelled box is a field the user has to guess at.
  const labelled = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const vis = (el) => el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
    const heads = { 'c-item': 'h-item', 'c-desc2': 'h-desc', 'c-qty': 'h-qty', 'c-price': 'h-price',
      'c-disc': 'h-disc', 'c-tax': 'h-tax' };
    const row = document.querySelector('.entryline');
    const out = [];
    for (const f of row.querySelectorAll('input,select')) {
      if (!vis(f)) continue;
      const cell = f.closest('[class*="c-"]');
      const own = cell && [...cell.querySelectorAll('.fl')].some(vis);
      const cls = cell ? [...cell.classList].find((c) => heads[c]) : null;
      const headEl = cls ? document.querySelector('.lines7 .entryhead .' + heads[cls]) : null;
      const named = own || vis(headEl);
      if (!named) out.push(f.name);
    }
    return out;
  })()` });
  const unlabelled = labelled.result.result.value || [];
  if (unlabelled.length) failures.push(`${where}: fields with nothing naming them on an open line: ${unlabelled.join(', ')}`);
  if (o.expanded !== 'true') failures.push(`${where}: the details control did not report itself open`);
}

// The dashboard's latest-documents table is a table on a wide screen and one card per document on a
// phone, like every other list. It was missed: at 390 the five columns were squeezed until a date
// wrapped one character per line and the status pill sat on top of the amount.
async function checkDashboardDocs(lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  await send('Page.navigate', { url: base + '/landing' });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const h = [...document.querySelectorAll('h2')].find((x) => x.textContent.includes('آخر المستندات') || x.textContent.includes('Latest documents'));
    if (!h) return { none: true };
    const card = h.closest('.card');
    const table = card.querySelector('table');
    if (!table) return { none: true };
    const rows = [...card.querySelectorAll('tbody tr')];
    const ths = [...table.querySelectorAll('thead th')].map((x) => x.textContent.trim());
    const head = table.querySelector('thead');
    const cells = rows.flatMap((tr) => [...tr.children].map((td) => ({
      label: td.getAttribute('data-label') || (td.classList.contains('stack-title') ? 'title' : ''),
      h: Math.round(td.getBoundingClientRect().height),
      wrap: Math.round(td.getBoundingClientRect().width) < 40,
    })));
    return {
      rows: rows.length,
      headShown: head ? getComputedStyle(head).display !== 'none' : false,
      headerLabels: ths.filter(Boolean).length,
      unlabelled: cells.filter((c) => !c.label).length,
      tall: cells.filter((c) => c.h > 60).length,
      squeezed: cells.filter((c) => c.wrap).length,
      rowHeights: rows.map((tr) => Math.round(tr.getBoundingClientRect().height)),
      overflow: Math.round(table.parentElement.scrollWidth - table.parentElement.clientWidth),
    };
  })()` });
  const c = r.result.result.value || {};
  checked += 1;
  const where = `dashboard documents ${lang} ${width}`;
  // A company with no documents yet draws its empty state instead of a table; there is nothing to
  // measure and nothing wrong with that.
  if (c.none) return;
  if (c.headShown) failures.push(`${where}: the column header is still drawn on a phone`);
  if (c.headerLabels !== 5) failures.push(`${where}: the table header lost its labels (${c.headerLabels} of 5)`);
  if (c.unlabelled) failures.push(`${where}: ${c.unlabelled} cells have no label on their card`);
  if (c.tall) failures.push(`${where}: ${c.tall} cells wrap over more than a line`);
  if (c.squeezed) failures.push(`${where}: ${c.squeezed} cells are squeezed under 40px wide`);
  if (c.overflow > 0) failures.push(`${where}: the list scrolls sideways by ${c.overflow}px`);
}

// A card's first line is the thing the card is about. When that line happens to be a code - an
// account number, a cost-centre code - the Latin string takes its own direction inside an RTL card
// and jumps to the far edge, so the element that leads the card is the one element on the wrong
// side. Measured on the text itself, not on its box.
async function checkCardTitles(lang, width) {
  const routes = ['/', '/items', '/accounts', '/inventory', '/entries', '/cost-centers', '/partners'];
  for (const route of routes) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    await cookiesFor(lang, THEMES[0]);
    await send('Page.navigate', { url: base + route });
    for (let i = 0; i < 40; i += 1) {
      await sleep(100);
      const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
      if (st.result.result.value === 'complete') break;
    }
    const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const rtl = document.documentElement.dir === 'rtl';
      return [...document.querySelectorAll('.stack td.stack-title')].slice(0, 4).map((td) => {
        const card = td.closest('tr').getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(td);
        const t = range.getBoundingClientRect();
        return { text: td.textContent.trim().slice(0, 14),
          near: Math.round(rtl ? card.right - t.right : t.left - card.left),
          far: Math.round(rtl ? t.left - card.left : card.right - t.right) };
      });
    })()` });
    const titles = r.result.result.value || [];
    checked += 1;
    const where = `card titles ${route} ${lang} ${width}`;
    if (!titles.length) continue;
    for (const t of titles) {
      if (t.near > 24) failures.push(`${where}: the title "${t.text}" sits ${t.near}px from the card edge, on the wrong side`);
      if (t.far < t.near) failures.push(`${where}: the title "${t.text}" leans away from the reading edge`);
    }
  }
}

// The public landing page is the front door, and it is the page most likely to be broken by the
// thing that makes it look good. The rule: with motion switched off, and with scripting switched
// off, the page is complete - every section visible, every link clickable - because the animation
// is an enhancement and never the page itself.
async function checkLanding(lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  // Signed out: this page is for someone who has no session yet. The cookies the rest of the walk
  // depends on are put back afterwards, so this check cannot sign the gate out of every later page.
  const before = (await send('Network.getAllCookies')).cookies || [];
  await send('Network.clearBrowserCookies');
  await cookiesFor(lang, THEMES[0]);
  const probe = async () => {
    const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const secs = [...document.querySelectorAll('section')];
      const links = [...document.querySelectorAll('a[href]')];
      const bad = [];
      for (const s of secs) {
        const box = s.getBoundingClientRect();
        const cs = getComputedStyle(s);
        if (box.height < 20 || cs.visibility === 'hidden' || Number(cs.opacity) < 0.9) bad.push('section ' + (s.id || s.className));
      }
      for (const a of links) {
        const box = a.getBoundingClientRect();
        const cs = getComputedStyle(a);
        if (box.width < 10 || box.height < 10 || cs.visibility === 'hidden' || cs.pointerEvents === 'none') {
          bad.push('link ' + (a.textContent || '').trim().slice(0, 16));
        }
      }
      // The header navigation must be the same in both languages: a phone visitor in English
      // cannot reach the page's own sections if the links are missing there and present in Arabic.
      const nav = [...document.querySelectorAll('.lp-nav a')].filter((a) => {
        const box = a.getBoundingClientRect();
        return box.width > 10 && box.height > 10 && getComputedStyle(a).visibility !== 'hidden';
      }).length;
      return { isLanding: !!document.querySelector('.lp-hero'), sections: secs.length, links: links.length, bad, nav,
        overflow: document.documentElement.scrollWidth - window.innerWidth };
    })()` });
    return r.result.result.value || {};
  };

  // 1. Motion off.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Page.navigate', { url: base + '/landing' });
  for (let i = 0; i < 40; i += 1) {
    await sleep(100);
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
  }
  const still = await probe();
  checked += 1;
  const where = `landing ${lang} ${width} with motion off`;
  if (!still.isLanding) { failures.push(`${where}: a visitor without a session does not get the landing page`); }
  else {
    if (!still.sections) failures.push(`${where}: no sections on the page`);
    if (still.bad && still.bad.length) failures.push(`${where}: not visible with motion off: ${still.bad.slice(0, 4).join(', ')}`);
    if (still.overflow > 0) failures.push(`${where}: the page scrolls sideways by ${still.overflow}px`);
    if (still.nav !== 4) failures.push(`${where}: the header exposes ${still.nav} links, not the four the other language has`);
  }

  // 2. Scripting off. Same page, same rule.
  await send('Emulation.setScriptExecutionDisabled', { value: true });
  await send('Page.navigate', { url: base + '/landing' });
  await sleep(700);
  const noJs = await probe();
  await send('Emulation.setScriptExecutionDisabled', { value: false });
  checked += 1;
  const whereJs = `landing ${lang} ${width} without scripting`;
  if (!noJs.isLanding || !noJs.sections) failures.push(`${whereJs}: the page is not there without its script`);
  else if (noJs.bad && noJs.bad.length) failures.push(`${whereJs}: not visible without scripting: ${noJs.bad.slice(0, 4).join(', ')}`);
  await send('Emulation.setEmulatedMedia', { features: [] });
  await send('Network.clearBrowserCookies');
  for (const c of before) {
    await send('Network.setCookie', {
      name: c.name, value: c.value, domain: c.domain, path: c.path,
      ...(c.expires && c.expires > 0 ? { expires: c.expires } : {}),
    }).catch(() => {});
  }
}

async function checkSignupPlan(lang, width) {
  const route = '/signup?plan=growth';
  await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  await send('Page.navigate', { url: base + route });
  let result;
  for (let i = 0; i < 40; i += 1) {
    const probe = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      if (location.pathname + location.search !== '/signup?plan=growth' || document.readyState !== 'complete') return null;
      const pick = document.querySelector('.plan-pick');
      const field = document.querySelector('[name="company"]');
      if (!pick || !field) return null;
      const before = field.getBoundingClientRect().top + scrollY;
      pick.querySelector('summary').click();
      const menu = pick.querySelector('.pp-menu').getBoundingClientRect();
      const fieldTop = field.getBoundingClientRect().top;
      const radio = pick.querySelector('[value="pro"]');
      const result = {
        clear: menu.height > 0 && fieldTop >= menu.bottom,
        moved: fieldTop + scrollY > before,
        fits: document.documentElement.scrollWidth <= innerWidth,
        aligned: radio.getBoundingClientRect().width < menu.width / 4,
      };
      radio.click();
      result.plan = new URL(document.querySelector('#auth-language').href).searchParams.get('next');
      radio.focus();
      radio.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      result.closed = !pick.open && document.activeElement === pick.querySelector('summary');
      return result;
    })()` });
    result = probe.result.result.value;
    if (result) break;
    await sleep(100);
  }
  checked += 1;
  const where = `signup plan ${lang} ${width}`;
  if (!result?.clear || !result.moved) failures.push(`${where}: the open plan list overlaps the company field`);
  if (!result?.fits || !result.aligned) failures.push(`${where}: the plan list or radio controls do not fit`);
  if (result?.plan !== '/signup?plan=pro' || !result.closed) failures.push(`${where}: selection or Escape handling failed`);
}

// The documents search is a list-screen tool. This walks the routes that must not have it and the
// ones that must, so a page cannot quietly grow a search box for documents it does not list.
async function checkSearchPlacement(route, lang, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cookiesFor(lang, THEMES[0]);
  await send('Page.navigate', { url: base + route });
  for (let i = 0; i < 40; i += 1) {
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.result.value === 'complete') break;
    await sleep(100);
  }
  const r = await send('Runtime.evaluate', {
    expression: `(() => {
      const el = document.querySelector('.q-search, .tb-search');
      if (!el) return { present: false };
      const b = el.getBoundingClientRect();
      return { present: true, visible: b.width > 0 && b.height > 0 };
    })()`,
    returnByValue: true,
  });
  const v = r.result && r.result.result ? r.result.result.value : null;
  checked += 1;
  const where = `search ${route} ${lang} ${width}`;
  const want = showsSearch(route);
  if (!v) { failures.push(`${where}: the top bar could not be read`); return; }
  // Below 901 the shell hides the top-bar search on purpose and the bottom bar carries the menu,
  // so presence is only demanded where the design shows it. Absence is demanded everywhere.
  if (want && width > 900 && !(v.present && v.visible)) failures.push(`${where}: the search box is missing on a list screen`);
  if (!want && v.present) failures.push(`${where}: a documents search is on a screen that lists no documents`);
}

const missing = checkRouteCoverage();
if (missing.length) {
  console.log(`FAIL routes missing from the gate: ${missing.join(', ')}`);
  failures.push(`routes missing from the gate: ${missing.join(', ')}`);
}

// --sample-only skips the full page walk and measures only the sample, for every theme given. It is
// how a theme-by-theme run is done without re-walking all 300+ pages each time: the full walk is the
// job of the run that has no --sample-only.
const SAMPLE_ONLY = process.argv.includes('--sample-only');
for (const route of (SAMPLE_ONLY ? [] : ROUTES)) {
  for (const lang of LANGS) {
    for (const width of WIDTHS) await check(route, lang, THEMES[0], width);
  }
}
// Every page the search must stay off, and the list page it must stay on. The list is the rule
// in src/page-routes.js, so a route added there is covered without touching this loop.
for (const route of ['/audit', '/invoices/new', '/settings', '/reports/vat', '/']) {
  for (const lang of LANGS) for (const width of WIDTHS) await checkSearchPlacement(route, lang, width);
}
for (const route of ['/invoices', '/partners', '/items']) {
  for (const lang of LANGS) for (const width of WIDTHS) await checkSearchPlacement(route, lang, width);
}
for (const theme of (SAMPLE_ONLY ? THEMES : THEMES.slice(1))) {
  for (const route of THEME_SAMPLE) {
    for (const lang of LANGS) {
      for (const width of WIDTHS) await check(route, lang, theme, width);
    }
  }
}

// Teardown is not a test result. This gate once went red on the runner while every page it
// checked was clean: the browser was still writing its profile when the directory was
// removed, rmSync threw ENOTEMPTY, and the job exited 1. So the browser is asked to close
// and is waited for, the removal retries while a file is still in flight, and a cleanup
// that still fails is printed loudly without turning a green walk into a red job.
for (const route of RING_ROUTES) {
  for (const lang of LANGS) await checkRing(route, lang, 390);
}
// The document form, control by control, at both widths and in both languages: the ring is the
// thing a person sees while filling it in.
for (const lang of LANGS) {
  for (const width of WIDTHS) await checkFormRings('/invoices/new', lang, width);
}
for (const route of ['/invoices/new', '/items', '/inventory', '/payroll']) {
  for (const lang of LANGS) await checkOneColumn(route, lang, 768);
}
for (const lang of LANGS) await checkLineTable('/invoices/new', lang, 768);
for (const lang of LANGS) for (const width of WIDTHS) await checkNumberColumns('/entries/1', lang, width);
for (const lang of LANGS) for (const width of WIDTHS) await checkInvoiceCells(lang, width);
for (const lang of LANGS) for (const theme of THEMES) await checkLangKeepsTheme('/entries', lang, theme);
for (const lang of LANGS) await checkDashboardDocs(lang, 390);
for (const lang of LANGS) await checkCardTitles(lang, 390);
for (const lang of LANGS) for (const width of WIDTHS) await checkSignupPlan(lang, width);
for (const lang of LANGS) {
  for (const w of [390, 768, 1280]) await checkLanding(lang, w);
}

// The sign-out page is not in PAGE_ROUTES because asking for it ends the session, and it is served
// at whatever URL the person asked for. That is why nothing walked it - and it is the only page a
// person whose company was deleted ever sees, with one link that was 21px tall.
for (const lang of LANGS) {
  for (const width of WIDTHS) await check('/signout', lang, THEMES[0], width);
}

// The customer portal is a page we ship to people who have no account here, and nothing above walks
// it: the routes are signed and dynamic, so they are not in PAGE_ROUTES. A cut or an unreadable line
// there reaches a customer, not us, which is the worst place for it to land.
if (process.env.QAYD_LINK_SECRET) {
  const { signPartnerLink } = await import('../src/portal.js');
  const token = signPartnerLink(1, 1, Date.now() + 86400000, process.env.QAYD_LINK_SECRET);
  const portalRoutes = [`/p/1/1/${token}`, '/p/1/1/not-a-real-token'];
  for (const route of portalRoutes) {
    for (const lang of LANGS) {
      for (const theme of THEMES) {
        for (const width of WIDTHS) await check(route, lang, theme, width);
      }
    }
  }
}

ws.close();
const exited = new Promise((resolve) => {
  if (proc.exitCode !== null || proc.signalCode) { resolve(true); return; }
  proc.once('exit', () => resolve(true));
  setTimeout(() => resolve(false), 10000);
});
proc.kill('SIGTERM');
let closed = await exited;
if (!closed) {
  proc.kill('SIGKILL');
  closed = await exited;
}
let cleanupError = null;
try {
  rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
} catch (err) {
  cleanupError = err;
}
if (cleanupError) {
  console.log(`note: the browser profile at ${profile} could not be removed (${cleanupError.code || cleanupError.message}). The walk itself is unaffected.`);
}

for (const f of failures.slice(0, 40)) console.log(`FAIL ${f}`);
console.log(`${failures.length ? 'FAIL' : 'ok  '} ${checked} pages checked at ${WIDTHS.join('/')} in ${LANGS.join('/')}, themes ${THEMES.join('/')}`);
if (!closed) console.log('note: the browser did not confirm exit within ten seconds; it was killed.');
process.exit(failures.length ? 1 : 0);

