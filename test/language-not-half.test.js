// "Bilingual" is a promise about every screen, and the way it breaks is a page that is half in one
// language: an English page with an Arabic paragraph left in it, or an Arabic page that is mostly
// English with a translated heading. Neither is visible in a unit test of a template, so this reads
// the text a person actually sees.
//
// The public pages are measured because they carry no user data: a seeded company's Arabic name on
// an English page is data, not a missing translation, and testing it would teach everyone to ignore
// this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-lang-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const ARABIC = /[\u0600-\u06FF]/g;
const LATIN = /[A-Za-z]/g;

// The words a page keeps in Latin even in Arabic: product name, standards, and file formats.
const KEEP = new Set(['QAYD', 'ETA', 'VAT', 'PDF', 'CSV', 'API', 'ID']);

// The language switch names the language it switches to, in that language: an English page carries
// the word العربية on the switch, and that is the one place the other script belongs.
const visibleText = (html) => html
  .replace(/<a[^>]*href="\/lang\/[^"]*"[\s\S]*?<\/a>/gi, ' ')
  .replace(/<form[^>]*action="\/lang\/[^"]*"[\s\S]*?<\/form>/gi, ' ')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&[a-z]+;/gi, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const PAGES = ['/landing', '/pricing', '/plans', '/signin', '/signup'];

test('no public page is half translated, in either language', { timeout: 120000 }, async () => {
  for (const route of PAGES) {
    const en = visibleText(await (await fetch(`${base()}${route}`, { headers: { Cookie: 'qayd_lang=en' } })).text());
    const ar = visibleText(await (await fetch(`${base()}${route}`, { headers: { Cookie: 'qayd_lang=ar' } })).text());

    const arabicOnEnglish = (en.match(ARABIC) || []).length;
    assert.equal(arabicOnEnglish, 0, `${route} in English carries ${arabicOnEnglish} Arabic characters`);

    const arabicLetters = (ar.match(ARABIC) || []).length;
    const latinLetters = (ar.match(LATIN) || []).length;
    const share = arabicLetters / Math.max(1, arabicLetters + latinLetters);
    assert.ok(arabicLetters > 200, `${route} in Arabic is not Arabic at all (${arabicLetters} letters)`);
    assert.ok(share >= 0.5, `${route} in Arabic is mostly English: ${(share * 100).toFixed(0)}% Arabic`);

    // And the two renderings are actually different: a page that ignores the cookie would pass a
    // character count and fail the person.
    assert.notEqual(en.slice(0, 200), ar.slice(0, 200), `${route} renders the same text in both languages`);
  }
});
