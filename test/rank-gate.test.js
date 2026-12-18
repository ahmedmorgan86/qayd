// A rank puts four different jobs on one number, so a permission written as "rank at least
// accountant" gives a role added tomorrow everything that number carries. The server decides
// writes from the person's own switches instead, and these tests hold that line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const auth = fs.readFileSync(new URL('../src/auth.js', import.meta.url), 'utf8');
const perms = await import('../src/permissions.js');

test('no route is gated by a role rank', () => {
  assert.doesNotMatch(server, /Auth\.atLeast\(/, 'a write or a page must not be decided by a rank');
  assert.doesNotMatch(server, /ROLE_RANK/, 'the rank table stays out of the router');
});

test('the owner-only routes name the owner, not a rank', () => {
  assert.match(server, /OWNER_ONLY\.some\(\(p\) => url\.pathname\.startsWith\(p\)\) && role !== 'owner'/,
    'owner-only is the owner role itself');
  assert.match(server, /const canManagePeople = !!session && role === 'owner';/,
    'and managing people is the same test');
});

test('the rank table says it decides nothing, and atLeast says it is not a permission', () => {
  assert.match(auth, /It decides no permission/, 'the table carries the reason it is not a gate');
  assert.match(auth, /never for a\s*\n?\/\/ permission/, 'and atLeast says the same');
});

test('every area in the permission model answers for itself, so a new role has to be written out', () => {
  for (const role of perms.ROLES) {
    const set = perms.defaultPerms(role);
    for (const area of perms.AREA_CODES) {
      assert.ok(set[area] && typeof set[area].view === 'boolean', `${role} has an explicit answer for ${area}`);
      for (const action of perms.ACTIONS) {
        assert.equal(typeof set[area][action], 'boolean', `${role}/${area}/${action} is written out`);
      }
    }
  }
});

test('a cashier keeps the drawer and loses the chart', () => {
  const cashier = perms.defaultPerms('cashier');
  assert.equal(perms.can(cashier, 'cash', 'create'), true, 'opening a shift is the cashier job');
  assert.equal(perms.can(cashier, 'cash', 'edit'), true, 'closing it is too');
  assert.equal(perms.can(cashier, 'accounts', 'create'), false, 'posting an entry is not');
  assert.equal(perms.can(cashier, 'people', 'view'), false, 'and neither is the people screen');
});

test('a storekeeper cannot post an invoice, and an accountant cannot manage people', () => {
  assert.equal(perms.can(perms.defaultPerms('storekeeper'), 'invoices', 'create'), false);
  assert.equal(perms.can(perms.defaultPerms('accountant'), 'people', 'edit'), false);
  assert.equal(perms.can(perms.defaultPerms('accountant'), 'invoices', 'create'), true);
});
