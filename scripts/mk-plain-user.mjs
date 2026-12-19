import { openDb } from '../src/db.js';
import * as Auth from '../src/auth.js';
const db = await openDb(process.env.QAYD_DB);
const email = 'setup@qayd.local';
const password = 'SetupPassw0rd!1';
let user = await Auth.findUserByEmail(db, email);
if (!user) user = await Auth.createUser(db, { email, password, name: 'صاحب الشركة' });
// The screen is a company screen, so the probe account belongs to the seeded company as its owner.
const company = await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get();
if (company) {
  const has = await db.prepare('SELECT 1 AS x FROM memberships WHERE user_id = ? AND company_id = ?').get(user.id, company.id);
  if (!has) await Auth.addMember(db, { userId: user.id, companyId: company.id, role: 'owner' });
}
console.log(JSON.stringify({ email, password }));
process.exit(0);
