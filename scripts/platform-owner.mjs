#!/usr/bin/env node
// Who runs this installation. The flag lives on one user row and is read in one place
// (src/auth.js isPlatformOwner). Nothing used to set it, so /platform and the backup screen answered
// 403 to the person who owns the product, and there was no way to change that from inside the app.
//
//   node scripts/platform-owner.mjs owner@example.com     # give the flag to this account
//   node scripts/platform-owner.mjs --show                # who holds it now
//   node scripts/platform-owner.mjs --clear owner@...     # take it back
//
// The app also reads QAYD_PLATFORM_OWNER_EMAIL at boot and when that account signs in, so on a hosted
// install an environment variable is enough. This script is for the case where nobody can reach the
// host's settings: it needs DATABASE_URL (or QAYD_DB for a local file) and nothing else.
const target = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const show = process.argv.includes('--show');
const clear = process.argv.includes('--clear');

const { openDb } = await import('../src/db.js');
// DATABASE_URL wins, exactly as in the app: on a hosted install the books are in Postgres and a local
// file here would report "nobody holds the flag" from an empty database and look like the truth.
const db = await openDb(process.env.QAYD_DB || 'data/qayd.db');

const holders = async () => db.prepare('SELECT id, email, name FROM users WHERE is_platform_owner = 1 ORDER BY id').all();

if (show || (!target.length && !clear)) {
  const rows = await holders();
  if (!rows.length) {
    console.log('platform owner: nobody. /platform and the backup screen refuse everyone until one account is flagged.');
    console.log('  node scripts/platform-owner.mjs <email>');
  } else {
    for (const r of rows) console.log(`platform owner: ${r.email} (#${r.id})${r.name ? ` — ${r.name}` : ''}`);
  }
  process.exit(0);
}

if (!target.length) {
  console.error('platform-owner: name the account, or pass --show');
  process.exit(1);
}

const email = String(target[0]).trim().toLowerCase();
const user = await db.prepare('SELECT id, email, is_platform_owner FROM users WHERE lower(email) = ?').get(email);
if (!user) {
  // The whole installation's accounts, so a typo is answered with the real names instead of "not found".
  const all = await db.prepare('SELECT email FROM users ORDER BY id LIMIT 40').all();
  console.error(`platform-owner: no account with ${email}. Accounts here: ${all.map((u) => u.email).join(', ') || '(none)'}`);
  process.exit(1);
}

const value = clear ? 0 : 1;
await db.prepare('UPDATE users SET is_platform_owner = ? WHERE id = ?').run(value, Number(user.id));
console.log(clear
  ? `platform owner: ${user.email} (#${user.id}) no longer holds the flag`
  : `platform owner: ${user.email} (#${user.id}) now holds the flag`);
const rows = await holders();
if (!rows.length) console.log('platform owner: nobody holds it now, so /platform and the backup screen refuse everyone.');
process.exit(0);
