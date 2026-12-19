// The day the books are dated. The server keeps UTC; the books are kept in Cairo time, and at
// 01:00 in Cairo a UTC date is still yesterday. A payment taken after midnight was dated a day
// early, and on the first of a month it landed in the previous period - which is the kind of
// mistake that shows up as a wrong VAT return a month later.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-cairo-day-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const { todayIsoCairo, fmtDayFirst, parseDayFirst } = await import('../src/i18n.js');
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('just after midnight in Cairo the day is the new one, not the UTC one', () => {
  // 23:30 UTC on 19 December is 01:30 on 20 December in Cairo.
  assert.equal(todayIsoCairo(new Date('2026-12-19T23:30:00Z')), '2026-12-20');
  assert.equal(new Date('2026-12-19T23:30:00Z').toISOString().slice(0, 10), '2026-12-19',
    'the UTC date this replaces is the previous day, which is the bug being fixed');
});

test('before midnight in Cairo it is still that day', () => {
  // 21:00 UTC on 19 December is 23:00 in Cairo.
  assert.equal(todayIsoCairo(new Date('2026-12-19T21:00:00Z')), '2026-12-19');
  // And 00:30 Cairo on the 20th is 22:30 UTC on the 19th.
  assert.equal(todayIsoCairo(new Date('2026-12-19T22:30:00Z')), '2026-12-20');
});

test('summer time is the offset the clock is on, not a fixed two hours', () => {
  // Egypt keeps daylight saving from the last Friday of April to the last Thursday of October.
  // 22:30 UTC on 1 August is 01:30 on 2 August in Cairo (UTC+3), not 00:30.
  assert.equal(todayIsoCairo(new Date('2026-08-01T22:30:00Z')), '2026-08-02');
  assert.equal(todayIsoCairo(new Date('2026-08-01T20:30:00Z')), '2026-08-01');
});

test('a blank date typed on a form reads as the Cairo day', () => {
  assert.equal(parseDayFirst('', undefined), todayIsoCairo());
});

test('the new invoice form opens on the Cairo day', async () => {
  const form = (fields) => {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(fields)) body.append(k, v);
    return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
  };
  const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة اليوم', email: 'owner@day.example', password: 'a-long-password', plan: 'growth' }));
  const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
  const html = await (await fetch(base + '/invoices/new', { headers: { cookie } })).text();
  const field = html.match(/name="issue_date"[^>]*value="([^"]*)"/) || html.match(/value="([^"]*)"[^>]*name="issue_date"/);
  assert.ok(field, 'the invoice form has no issue date field');
  assert.equal(field[1], fmtDayFirst(todayIsoCairo()), 'the form is dated in UTC, not in Cairo');
});
