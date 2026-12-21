// An import that fails unexpectedly used to answer with whatever the layer below said. The verifier
// caught the concurrent case: a 400 whose body was a raw Postgres string naming the constraint. The
// same hole answers a file that is not a spreadsheet with the reader's own words - uploading a PDF
// renamed to .xlsx returned {"error":"not a zip file"} - which tells the person nothing and tells a
// stranger how the inside is built.
//
// Two things are asserted here: the person gets a sentence meant for them, and the body carries none
// of the raw text. The second is the one that would have caught the original report.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-leak-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = () => `http://127.0.0.1:${mod.server.address().port}`;

test('a file that is not a spreadsheet is refused by name, not with the reader\'s own words', { timeout: 30000 }, async () => {
  const res = await fetch(`${base()}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'import-leak@qayd.example', password: 'import-leak-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const cookie = res.headers.getSetCookie().map((c) => String(c).split(';')[0]).join('; ');
  const garbage = Buffer.from('this is a text file that somebody renamed to xlsx').toString('base64');
  for (const what of ['preview', 'commit']) {
    const r = await fetch(`${base()}/import/partners/${what}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Cookie: cookie }, redirect: 'manual',
      body: JSON.stringify({ file: garbage, mode: 'skip' }),
    });
    const text = await r.text();
    assert.equal(r.status, 400, `${what} answered ${r.status}: ${text}`);
    assert.match(text, /ملف إكسل صالح/, `${what} did not answer in a sentence for the person who uploaded it: ${text}`);
    assert.doesNotMatch(text, /zip|End of data|Corrupted|duplicate key|constraint|violates|column|relation/i,
      `${what} passed the raw error text to the client: ${text}`);
  }
});
