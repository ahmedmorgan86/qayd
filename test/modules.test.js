// The module graph is part of the design. src/ui.js is the old application stylesheet and the
// screens it still serves; the shell and the component library must be able to work without it,
// or the redesign ends up with two designs that both have to be kept alive.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { esc, money } from '../src/html.js';

const read = (f) => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

test('escaping and money live on their own, and behave as they did', () => {
  assert.equal(esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  assert.equal(esc(null), '');
  assert.equal(money(25000), '<span class="mono">250.00</span>');
  assert.equal(money(-1234), '<span class="mono">-12.34</span>');
});

test('ui.js re-exports them, so the screens that have not been rebuilt need no edit', () => {
  const ui = read('ui.js');
  assert.match(ui, /import \{ esc, money \} from '\.\/html\.js';/, 'ui.js imports them');
  assert.match(ui, /export \{ esc, money \};/, 'and re-exports them');
  assert.ok(!/^export function esc\(/m.test(ui), 'it no longer defines its own');
  assert.ok(!/^export function money\(/m.test(ui), 'either of them');
});

test('the component library no longer imports from ui.js', () => {
  const c = read('components.js');
  assert.match(c, /import \{ esc \} from '\.\/html\.js';/);
  assert.ok(!/from '\.\/ui\.js'/.test(c), 'the import cycle between ui.js and components.js is gone');
});

test('signing out returns to the public site, not to a page with no way home', () => {
  const server = read('server.js');
  const block = server.slice(server.indexOf("if (req.method === 'POST' && isSignout)"), server.indexOf("if (req.method === 'POST' && isSignin)"));
  assert.match(block, /redirect\(res, '\/landing'/, 'out means back to the public site');
  assert.ok(!/redirect\(res, '\/signin'/.test(block), 'not to the sign-in page');
  assert.match(block, /clearSessionCookie/, 'and the session is cleared');
});

test('the sign-in page has a way back to the site', async () => {
  const { authPage } = await import('../src/ui.js');
  const html = authPage({ lang: 'ar', mode: 'signin' });
  assert.match(html, /<a class="auth-brand" href="\/landing"/, 'the brand is the way home');
  assert.match(html, /class="auth-back" href="\/landing">العودة إلى الموقع<\/a>/, 'a visible return link accompanies the brand');
  assert.equal((html.match(/العودة إلى الموقع/g) || []).length, 1, 'the return link appears once');
  const en = authPage({ lang: 'en', mode: 'signin' });
  assert.match(en, /Back to the site/);
});

test('the brand mark on the public site is the approved artwork, not a drawing', () => {
  // The mark is the traced artwork the product already had, in public/static/qayd-mark.svg: a
  // rounded tile holding the ق glyph. The redesign had drawn a different glyph of its own and
  // the owner caught it. Same shape, new colour - never a new shape.
  const css = read('public-ui.js');
  assert.match(css, /\.mark i\{[^}]*mask:url\('\/static\/qayd-mark\.svg'\)/, 'the tile draws the approved file as a mask');
  // The navigation and the footer are one component in the section library now, so the mark is
  // drawn in sections.js; each public page is checked to be built from that library rather than
  // from a copy of the header.
  const library = read('sections.js');
  assert.ok(!/use href="#q-mark"/.test(library), 'the section library draws no hand-made glyph');
  assert.match(library, /<span class="mark"><i aria-hidden="true"><\/i><\/span>/, 'it uses the masked tile');
  for (const f of ['pages-landing.js', 'pages-pricing.js']) {
    const src = read(f);
    assert.ok(!/use href="#q-mark"/.test(src), `${f} no longer draws a hand-made glyph`);
    assert.match(src, /publicNav\(/, `${f} draws its navigation from the library`);
  }
});
