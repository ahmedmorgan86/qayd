// Every list that offers an import must have one behind it. The panel and the entity live in two
// different files, so a screen can show "import" while the route behind it has nothing to answer
// with, and the person finds out by clicking. This test reads the screens and checks the pair.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ENTITIES, template } from '../src/import.js';

const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
// The entity argument only: a screen that chooses between two sheets (sales or purchases) names
// both, and both have to be entities behind them.
const offered = [...server.matchAll(/entity:\s*([^,}]+)/g)]
  .flatMap((m) => [...m[1].matchAll(/'([a-z-]+)'/g)].map((x) => x[1]));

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

test('a sheet of documents is written as a batch, not a row at a time', () => {
  // A document is many rows, so the three document sheets carry `batch` and no `insert`: the whole
  // sheet is grouped, checked, and written once. A single-row insert here would post one document
  // per line.
  for (const name of ['invoices', 'purchases', 'opening-entries']) {
    assert.ok(ENTITIES[name], `${name} is an entity`);
    assert.equal(typeof ENTITIES[name].batch, 'function', `${name} writes the sheet as a whole`);
    assert.equal(ENTITIES[name].insert, undefined, `${name} does not write one row at a time`);
    assert.ok(offered.includes(name), `a screen offers the ${name} import`);
  }
});

test('a list with no import says so instead of offering a broken one', () => {
  // Credit notes are not imported: a credit note has to point at an issued invoice, and a sheet
  // cannot say which line of which invoice it reduces. Nothing may offer it.
  for (const name of ['credit-notes', 'journal-entries', 'entries']) {
    assert.equal(ENTITIES[name], undefined, `${name} has no import`);
    assert.ok(!offered.includes(name), `no screen offers an import for ${name}`);
  }
});
