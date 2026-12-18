// Report exports: the workbook is a real zip of the XML Excel reads, the CSV cannot carry a
// formula, the print page is a page, and the limits say their number instead of timing out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';

const dbFile = path.join(os.tmpdir(), `qayd-export-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_SEED = '1';
process.env.QAYD_BACKUP_SCHEDULE = 'off';

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const X = await import('../src/export.js');

after(async () => {
  try { await db.close?.(); } catch { /* gone */ }
  mod.server.closeAllConnections?.();
  await new Promise((r) => mod.server.close(r));
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

// The smallest reader that proves the file is a zip Excel can open: local headers, inflate,
// and the parts a workbook must contain.
function unzip(buffer) {
  const files = new Map();
  let at = 0;
  while (at + 30 <= buffer.length && buffer.readUInt32LE(at) === 0x04034b50) {
    const method = buffer.readUInt16LE(at + 8);
    const size = buffer.readUInt32LE(at + 18);
    const nameLen = buffer.readUInt16LE(at + 26);
    const extraLen = buffer.readUInt16LE(at + 28);
    const name = buffer.subarray(at + 30, at + 30 + nameLen).toString('utf8');
    const data = buffer.subarray(at + 30 + nameLen + extraLen, at + 30 + nameLen + extraLen + size);
    files.set(name, method === 8 ? zlib.inflateRawSync(data) : data);
    at += 30 + nameLen + extraLen + size;
  }
  return files;
}

test('the workbook is a zip holding the parts Excel needs', async () => {
  const buffer = X.workbook([{ name: 'ميزان', columns: [{ label: 'كود', width: 8 }, { label: 'مدين', type: 'money' }], rows: [['1110', 1250.5]] }]);
  assert.equal(buffer.readUInt32LE(0), 0x04034b50, 'it starts with a zip local header');
  const files = unzip(buffer);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']) {
    assert.ok(files.has(part), `${part} is in the file`);
  }
  const sheet = files.get('xl/worksheets/sheet1.xml').toString('utf8');
  assert.match(sheet, /rightToLeft="1"/, 'the sheet reads right to left');
  assert.match(sheet, /<v>1250.5<\/v>/, 'a money cell is a number, not text');
  assert.match(sheet, /t="inlineStr"/, 'text is an inline string');
});

test('a value that looks like a formula is written as text', async () => {
  const buffer = X.workbook([{ name: 'x', columns: [{ label: 'الاسم' }], rows: [['=1+1'], ['+201001234567'], ['@SUM(A1)']] }]);
  const sheet = unzip(buffer).get('xl/worksheets/sheet1.xml').toString('utf8');
  assert.ok(!/<f>/.test(sheet), 'no formula element is written');
  assert.ok(!/<v>1\+1/.test(sheet), 'the value is not a numeric cell');
  assert.match(sheet, /inlineStr/);
});

test('CSV quotes, keeps two decimals for money, and defuses a leading equals', () => {
  const text = X.csvText([{
    columns: [{ label: 'الاسم' }, { label: 'المبلغ', type: 'money' }],
    rows: [['=cmd|calc', 12.5], ['شركة "النيل"', 1000]],
  }]);
  assert.ok(text.startsWith('\ufeff'), 'the BOM is there so Excel reads Arabic');
  assert.match(text, /"'=cmd\|calc"/, 'the formula is prefixed with an apostrophe');
  assert.match(text, /"12.50"/, 'money keeps two decimals');
  assert.match(text, /"1000.00"/);
  assert.match(text, /"شركة ""النيل"""/, 'a quote inside a value is doubled');
});

test('the print page escapes what came from the data', () => {
  const html = X.printHtml({
    sheets: [{ columns: [{ label: 'الاسم' }], rows: [['<script>alert(1)</script>']] }],
    title: 'ميزان', subtitle: 'حتى اليوم', company: 'شركة النيل', lang: 'ar', generatedAt: '2026-12-18 03:00',
  });
  assert.ok(!html.includes('<script>alert(1)</script>'), 'the tag is escaped, not executed');
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /طباعة \/ حفظ PDF/);
});

test('a report past the limit says the number and what to narrow', () => {
  const big = [{ columns: [{ label: 'a' }], rows: Array.from({ length: X.EXPORT_LIMITS.rowsPerSheet + 1 }, (_, i) => [i]) }];
  assert.throws(() => X.assertWithinLimits(big, 'xlsx'),
    (err) => err instanceof X.ExportLimitError && err.numbers.limit === X.EXPORT_LIMITS.rowsPerSheet
      && /50000/.test(err.messageEn) && /50000/.test(err.messageAr));
  const printSize = [{ columns: [{ label: 'a' }], rows: Array.from({ length: X.EXPORT_LIMITS.printRows + 1 }, (_, i) => [i]) }];
  assert.throws(() => X.assertWithinLimits(printSize, 'print'), (err) => err.code === 'export_too_large_print');
  assert.equal(X.assertWithinLimits([{ columns: [], rows: [[1], [2]] }], 'print'), 2);
});

test('every report route answers with a file, and an unknown report answers 404', async () => {
  const get = (p) => fetch(base + p, { redirect: 'manual' });
  for (const [kind, query] of [
    ['trial-balance', ''], ['income', ''], ['balance-sheet', ''], ['vat', ''], ['cost-centers', ''],
  ]) {
    const res = await get(`/reports/${kind}/export?format=xlsx${query}`);
    assert.equal(res.status, 200, `${kind} xlsx`);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.readUInt32LE(0), 0x04034b50, `${kind} is a zip`);
  }
  const csv = await get('/reports/trial-balance/export?format=csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const text = await csv.text();
  assert.ok(text.includes('الكود'), 'the Arabic header is in the file');

  const print = await get('/reports/vat/export?format=print');
  assert.equal(print.status, 200);
  assert.match(await print.text(), /<!doctype html>/i);

  assert.equal((await get('/reports/nope/export?format=csv')).status, 404);
});

test('the report screen carries the three export buttons, with the same period', async () => {
  const res = await fetch(`${base}/reports/income?period=${new Date().toISOString().slice(0, 7)}`);
  const html = await res.text();
  assert.match(html, /\/reports\/income\/export\?period=\d{4}-\d{2}[^"]*format=xlsx/, 'Excel keeps the period');
  assert.match(html, /format=csv/);
  assert.match(html, /format=print/);
});
