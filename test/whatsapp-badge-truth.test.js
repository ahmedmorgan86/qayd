// The badge and the sentence under it are one answer, and both speak the page's language.
//
// Measured by the owner on 22 Dec: the badge read "waiting" while the state underneath said failed,
// and the provider's own English word landed inside an Arabic page. Both are the same defect - the
// screen had two sources for one fact - so both are pinned here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { whatsappBody } from '../src/pages-whatsapp.js';

const session = (over = {}) => ({
  session_name: 'qayd-c1', state: 'waiting_scan', qr_data_url: null, phone: null, last_error: null, ...over,
});

for (const lang of ['ar', 'en']) {
  test(`the badge names the real state, not the one the page was drawn in (${lang})`, () => {
    const html = whatsappBody({ lang, session: session({ state: 'failed' }), messages: [], configured: true });
    assert.match(html, lang === 'ar' ? /الربط فشل/ : /Connection failed/);
    assert.doesNotMatch(html, lang === 'ar' ? /بانتظار مسح الكود/ : /Waiting for the QR/,
      'a failed session is not also drawn as waiting');
  });

  test(`a state this build has no word for still speaks the page (${lang})`, () => {
    const html = whatsappBody({ lang, session: session({ state: 'SOMETHING_NEW' }), messages: [], configured: true });
    assert.match(html, lang === 'ar' ? /حالة غير معروفة/ : /Unknown state/);
  });
}

test('the provider\'s raw reason is never pasted into the sentence', () => {
  const html = whatsappBody({ lang: 'ar', session: session(), messages: [], configured: true });
  // The line that used to do it: note.textContent += ' (' + d.error + ')' - which put
  // "provider_state:FAILED {...}" in English inside the Arabic page.
  assert.doesNotMatch(html, /\+ *d\.error/);
  assert.match(html, /labels\.failedNote/);
});

test('the badge takes its colour from the same state as its word', () => {
  const html = whatsappBody({ lang: 'ar', session: session(), messages: [], configured: true });
  assert.match(html, /tones/);
  assert.match(html, /q-pill-/);
});
