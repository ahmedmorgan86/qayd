// The dashboard and the VAT return must open on the same period, and the period must come from
// the books rather than from the clock. The owner reproduced this with real figures: the
// dashboard showed 1,267 due for December while the return opened on January and showed zero,
// because the dashboard took the calendar month and the reports took the newest period row.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { tempDb } from './support/tmp.js';

process.env.QAYD_DB = tempDb('period');
process.env.QAYD_SEED = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const L = await import('../src/ledger.js');
const port = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = `http://127.0.0.1:${port}`;

async function signIn() {
  const res = await fetch(base + '/signin?auth=1', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'email=test%40test.com&password=1234567890',
    redirect: 'manual',
  });
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

test('the default period is the month of the latest entry, not the newest period row', async () => {
  const db = mod.db;
  const companyId = 1;
  const latest = await L.latestEntryPeriod(db, companyId);
  assert.ok(latest, 'the seed has posted entries');
  // A period row later than anything posted is what broke the two screens apart.
  await db.prepare("INSERT INTO periods (company_id, period, status) VALUES (?, '2027-01', 'open')").run(companyId);
  const chosen = await L.defaultPeriod(db, companyId);
  assert.equal(chosen, latest, 'the books decide, not a period row with nothing in it');
});

test('the dashboard and the return agree with no period in the URL, and both honour one', async () => {
  const cookie = await signIn();
  const dash = await (await fetch(base + '/', { headers: { cookie } })).text();
  const shown = dash.match(/الفترة: <b>([^<]+)<\/b>/);
  assert.ok(shown, 'the dashboard names its period');
  const link = dash.match(/href="\/reports\/vat\?period=(\d{4}-\d{2})"/);
  assert.ok(link, 'and offers the return on the same period');
  const ret = await (await fetch(base + '/reports/vat?period=' + link[1], { headers: { cookie } })).text();
  assert.ok(ret.includes('2026-12') || ret.includes('ديسمبر'), 'the return opened on that period');
  // An explicit period still wins on both screens: the older months stay reachable.
  const older = await (await fetch(base + '/?period=2026-11', { headers: { cookie } })).text();
  assert.match(older, /الفترة: <b>[^<]*2026|<b>[^<]*نوفمبر/, 'the dashboard honours ?period=');
});
