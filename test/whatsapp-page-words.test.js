// The WhatsApp screen in a person's words.
//
// The owner read a page that said "آخر حالة: provider_state:FAILED {...json...}" inside an Arabic
// screen, and a badge that said one thing over a note that said another. Both are held here: no
// English word or JSON reaches the page, and every state the poller can report has a word.
import test from 'node:test';
import assert from 'node:assert/strict';
import { whatsappBody } from '../src/pages-whatsapp.js';

const session = (over = {}) => ({
  session_name: 'qayd-c32', state: 'failed', qr_data_url: null, phone: null,
  last_error: 'provider_state:FAILED {"status":"FAILED","engine":"WEBJS"}', updated_at: null, ...over,
});

test('the provider\'s own words never reach an Arabic page', () => {
  const html = whatsappBody({ lang: 'ar', session: session(), messages: [], configured: true });
  // What a person reads is the page with its attributes stripped: a code kept in data-wa-error is
  // for whoever debugs the seam, not for the screen.
  const visible = html.replace(/<[^>]*>/g, ' ');
  assert.doesNotMatch(visible, /provider_state/, 'the raw code is printed');
  assert.doesNotMatch(visible, /FAILED/, 'the provider\'s English word is printed');
  assert.doesNotMatch(visible, /\{"status"/, 'the provider\'s JSON body is printed');
  assert.match(html, /حالة مش مفهومة/, 'the page does not say what happened in words a person reads');
  // The raw value is still there for whoever has to debug it, out of the person's way.
  assert.match(html, /data-wa-error="provider_state/, 'the raw reason was thrown away instead of kept aside');
});

test('every code the seam records becomes a sentence, in both languages', () => {
  const cases = [
    ['provider_not_configured', /مفيش مزوّد/, /no WhatsApp provider/i],
    ['provider_unreachable', /مش بيرد/, /not answering/i],
    ['provider_401', /QAYD_WA_TOKEN/, /QAYD_WA_TOKEN/],
    ['provider_503 boom', /وقع|تاني/, /try again/i],
  ];
  for (const [code, ar, en] of cases) {
    const a = whatsappBody({ lang: 'ar', session: session({ last_error: code }), messages: [], configured: true });
    const e = whatsappBody({ lang: 'en', session: session({ last_error: code }), messages: [], configured: true });
    assert.match(a, ar, `the Arabic sentence for ${code} is missing`);
    assert.match(e, en, `the English sentence for ${code} is missing`);
    assert.doesNotMatch(a.replace(/data-wa-error="[^"]*"/, ''), new RegExp(code.split(' ')[0]), `${code} is printed raw`);
  }
});

test('the badge and the note are read from the same answer', () => {
  const html = whatsappBody({ lang: 'ar', session: session({ state: 'waiting_scan' }), messages: [], configured: true });
  const labels = JSON.parse(html.match(/data-wa-labels="([^"]+)"/)[1].replace(/&quot;/g, '"'));
  // Every state the poller can hand back has a word, so it cannot leave the badge on "waiting"
  // while it writes "failed" underneath.
  for (const state of ['connected', 'failed', 'disconnected', 'waiting_scan']) {
    assert.ok(labels[state], `the poller has no word for ${state}`);
  }
});
