// The seat price was never approved, so no figure is printed. Saying nothing was the other failure:
// a customer reads a missing line as an unfinished page and has to ask. The line now says the price
// is on request, in both languages, and no number appears in either.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-seat-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const text = (html) => html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('the seat line says the price is on request, and prints no figure', { timeout: 120000 }, async () => {
  const ar = text(await (await fetch(`${base()}/pricing`, { headers: { Cookie: 'qayd_lang=ar' } })).text());
  const en = text(await (await fetch(`${base()}/pricing`, { headers: { Cookie: 'qayd_lang=en' } })).text());

  assert.match(ar, /المقعد الزيادة عن حدود الباقة سعره عند الطلب/, 'the Arabic page says it is priced on request');
  assert.match(en, /extra seat beyond the plan is priced on request/i, 'and so does the English one');

  // The invented figures stay off the page: 150 per seat, and the ten-month year.
  for (const page of [ar, en]) {
    assert.doesNotMatch(page, /150\s*(?:جنيه|EGP|LE)/i, 'no invented seat price');
    assert.doesNotMatch(page, /(?:10|عشر|ten)\s*(?:شهور|months)/i, 'no ten-month year');
  }
});
