// Every list that offers an import must have one behind it. The panel and the entity live in two
// different files, so a screen can show "import" while the route behind it has nothing to answer
// with, and the person finds out by clicking. This test reads the screens and checks the pair.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ENTITIES, template } from '../src/import.js';

const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const offered = [...server.matchAll(/importPanel\(\{[^}]*entity:\s*'([a-z-]+)'/g)].map((m) => m[1]);

test('the screens offer import on at least the five lists it was built for', () => {
  assert.ok(offered.length >= 5, `found ${offered.length} screens offering import`);
  for (const entity of offered) assert.ok(ENTITIES[entity], `the ${entity} screen offers an import with no entity behind it`);
});

test('every entity has a template whose columns are the ones the preview reads', () => {
  for (const [name, e] of Object.entries(ENTITIES)) {
    const t = template(name, 'ar');
    assert.ok(t && t.length > 0, `${name} has a template`);
    for (const c of e.columns) assert.ok(c.key && c.ar && c.en, `${name}: column ${c.key} is labelled in both languages`);
    assert.ok(e.columns.some((c) => c.required), `${name} says which columns are required`);
    // A list of rows is written one row at a time; a sheet that is one entry (opening balances) is
    // written as a whole, so it carries `batch` instead.
    assert.ok(typeof e.record === 'function' && (typeof e.insert === 'function' || typeof e.batch === 'function'),
      `${name} can read a row and write it`);
    assert.ok(e.route.startsWith('/'), `${name} says which screen it belongs to`);
  }
});

test('a list with no import says so instead of offering a broken one', () => {
  // The screens that carry documents (invoices, purchases, entries) are not in the entity map: their
  // import is a different shape (a document is many rows) and is not built yet. Nothing may offer it.
  for (const name of ['invoices', 'purchases', 'journal-entries', 'entries']) {
    assert.equal(ENTITIES[name], undefined, `${name} has no single-row import`);
    assert.ok(!offered.includes(name), `no screen offers an import for ${name}`);
  }
});
