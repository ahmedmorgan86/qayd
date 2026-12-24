// The connection string, from one variable or from its parts.
//
// The whole point of the parts is that only the password has to move, and that it can move through
// the vault: a value that is copied by hand ends up in a message or a screenshot sooner or later.
// These three checks hold the shape: the whole string still wins, the parts assemble into the same
// string, and a platform with neither refuses instead of quietly starting on a SQLite file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseUrlFor, resolveDatabaseUrl } from '../src/db.js';

test('a whole DATABASE_URL is used as it is', () => {
  const url = 'postgres://someone:secret@db.example:5432/books?sslmode=require';
  assert.equal(resolveDatabaseUrl({ DATABASE_URL: url, PGHOST: 'ignored', PGUSER: 'x', PGDATABASE: 'y' }), url);
});

test('the parts assemble into one string, and it asks for ssl', () => {
  const url = resolveDatabaseUrl({
    PGHOST: 'ep-quiet-1234.eu-central-1.aws.neon.tech',
    PGUSER: 'qayd_app',
    PGPASSWORD: 'p@ss word/with?chars',
    PGDATABASE: 'neondb',
    PGPORT: '5432',
  });
  assert.match(url, /^postgres:\/\/qayd_app:p%40ss%20word%2Fwith%3Fchars@ep-quiet-1234\.eu-central-1\.aws\.neon\.tech:5432\/neondb\?sslmode=require$/);
  // The password is escaped, not pasted: an unescaped @ or / would move the host and break the URL.
  assert.ok(!url.includes('p@ss'), 'the password went in raw');
});

test('the port is optional and the password may be absent', () => {
  const url = resolveDatabaseUrl({ PGHOST: 'db.internal', PGUSER: 'qayd', PGDATABASE: 'books' });
  assert.equal(url, 'postgres://qayd@db.internal:5432/books?sslmode=require');
});

test('neither shape means no url, and the platform refuses to start on that', () => {
  assert.equal(resolveDatabaseUrl({}), '');
  assert.equal(resolveDatabaseUrl({ PGHOST: 'db.internal', PGUSER: 'qayd' }), '', 'half the parts are not a database');
});

test('the precedence every reader uses: DATABASE_URL, then POSTGRES_URL, then the parts', () => {
  const whole = 'postgres://a:b@whole:5432/one';
  const postgres = 'postgres://a:b@postgres-url:5432/two';
  const parts = { PGHOST: 'parts-host', PGUSER: 'qayd', PGPASSWORD: 'p', PGDATABASE: 'three' };
  assert.equal(databaseUrlFor({ ...parts, POSTGRES_URL: postgres, DATABASE_URL: whole }), whole);
  assert.equal(databaseUrlFor({ ...parts, POSTGRES_URL: postgres }), postgres);
  assert.equal(databaseUrlFor(parts), 'postgres://qayd:p@parts-host:5432/three?sslmode=require');
  assert.equal(databaseUrlFor({}), '');
});

test('a loopback host does not demand TLS, and PGSSLMODE overrides both', () => {
  assert.equal(resolveDatabaseUrl({ PGHOST: '127.0.0.1', PGUSER: 'q', PGDATABASE: 'd', PGPORT: '5444' }),
    'postgres://q@127.0.0.1:5444/d');
  assert.equal(resolveDatabaseUrl({ PGHOST: '127.0.0.1', PGUSER: 'q', PGDATABASE: 'd', PGSSLMODE: 'require' }),
    'postgres://q@127.0.0.1:5432/d?sslmode=require');
  assert.equal(resolveDatabaseUrl({ PGHOST: 'db.example', PGUSER: 'q', PGDATABASE: 'd', PGSSLMODE: 'prefer' }),
    'postgres://q@db.example:5432/d?sslmode=prefer');
});
