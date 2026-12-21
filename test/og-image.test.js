// The link preview: a shared /landing link has to show the product's own page as its picture, at the
// size previewers expect, from an absolute URL, with the locale named. A relative image URL is ignored
// by several previewers, and an image that is not there shows nothing at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-og-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const port = mod.server.address().port;

const get = async (p) => {
  const res = await fetch(`http://127.0.0.1:${port}${p}`);
  return { status: res.status, type: res.headers.get('content-type') || '', body: await res.text() };
};

test('the landing page carries an absolute og:image at 1200x630, in the right locale', async () => {
  const page = await get('/landing');
  assert.equal(page.status, 200);
  const html = page.body;
  const meta = (prop) => (html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`)) || [])[1] || '';
  const image = meta('og:image');
  assert.match(image, /^https?:\/\/[^"]+\/static\/qayd-og-1200x630\.png$/, `og:image is not an absolute URL: "${image}"`);
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
  assert.equal(meta('og:type'), 'website');
  assert.equal(meta('og:url').endsWith('/landing'), true, `og:url is "${meta('og:url')}"`);
  assert.ok(['ar_EG', 'en_US'].includes(meta('og:locale')), `og:locale is "${meta('og:locale')}"`);
  assert.ok(meta('og:locale:alternate'), 'the other language is not named');
  assert.notEqual(meta('og:locale'), meta('og:locale:alternate'));
  assert.equal(meta('twitter:card'), 'summary_large_image');
  assert.equal(meta('twitter:image'), image, 'the twitter image and the og image disagree');
});

test('the image the preview points at is served, as a PNG, without a session', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/static/qayd-og-1200x630.png`);
  assert.equal(res.status, 200, 'the preview image is not served');
  assert.equal(res.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG', 'the file is not a PNG');
  // The header carries the real size: 1200x630 is what the meta tags promise.
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.equal(`${width}x${height}`, '1200x630', `the file is ${width}x${height}`);
});

test('the origin comes from the request, so a custom domain needs no code change', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/landing`, { headers: { 'x-forwarded-host': 'qayd.example', 'x-forwarded-proto': 'https' } });
  const html = await res.text();
  assert.match(html, /content="https:\/\/qayd\.example\/static\/qayd-og-1200x630\.png"/,
    'the preview image did not follow the forwarded host');
});
