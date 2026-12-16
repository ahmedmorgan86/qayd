// Local check of the gate against the SQLite demo: with a password row present every
// route is refused until the right password is posted, and the cookie it sets is httpOnly.
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

const dbFile = '/tmp/gate-test.db';
for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) { try { fs.unlinkSync(f); } catch {} }

const password = 'gate-test-password';
const salt = crypto.randomBytes(16);
const stored = `scrypt$${salt.toString('hex')}$${crypto.scryptSync(password, salt, 32).toString('hex')}`;

// Create the schema through the app's own driver, then plant the password row.
const { openDb, withConnection } = await import('/workspace/qayd/src/db.js');
const db = await openDb(dbFile);
await withConnection(db, () => db.prepare('INSERT INTO app_access (id, password_hash) VALUES (1, ?)').run(stored));
await db.close();

process.env.QAYD_DB = dbFile;
process.env.PORT = '4987';
// Importing the module binds the port itself (that is what it does off Vercel).
const { server } = await import('/workspace/qayd/src/server.js');
for (let i = 0; i < 50; i += 1) {
  try { await fetch('http://127.0.0.1:4987/fonts/x'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
}

const base = 'http://127.0.0.1:4987';
const check = (label, got, want) => {
  const ok = got === want;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${got}${ok ? '' : ` (wanted ${want})`}`);
  if (!ok) process.exitCode = 1;
};

let r = await fetch(base + '/');
check('GET / without the cookie', r.status, 401);
const gateHtml = await r.text();
check('the gate page is served', /name="password"/.test(gateHtml) ? 'yes' : 'no', 'yes');
check('no dashboard leaked', /لوحة التحكم/.test(gateHtml) ? 'leaked' : 'clean', 'clean');

r = await fetch(base + '/reports/vat');
check('GET a report without the cookie', r.status, 401);

r = await fetch(base + '/api/anything');
check('GET an api path without the cookie', r.status, 401);
check('api refusal is json', (r.headers.get('content-type') || '').includes('application/json') ? 'json' : 'html', 'json');

r = await fetch(base + '/invoices/new', { method: 'POST', body: new URLSearchParams({ description: 'x' }) });
check('POST a form without the cookie', r.status, 401);

r = await fetch(base + '/gate', { method: 'POST', body: new URLSearchParams({ password: 'wrong' }), redirect: 'manual' });
check('wrong password', r.status, 401);

r = await fetch(base + '/gate', { method: 'POST', body: new URLSearchParams({ password }), redirect: 'manual' });
check('right password redirects', r.status, 302);
const cookie = r.headers.get('set-cookie') || '';
check('cookie is httpOnly', /HttpOnly/i.test(cookie) ? 'yes' : 'no', 'yes');
check('cookie is SameSite', /SameSite=Lax/i.test(cookie) ? 'yes' : 'no', 'yes');
const jar = cookie.split(';')[0];

r = await fetch(base + '/', { headers: { cookie: jar } });
check('GET / with the cookie', r.status, 200);
const dash = await r.text();
check('the dashboard renders', /لوحة التحكم/.test(dash) ? 'yes' : 'no', 'yes');

r = await fetch(base + '/', { headers: { cookie: jar.split('=')[0] + '=forged-value' } });
check('forged cookie', r.status, 401);

server.close();
console.log('gate check done');
