// Fixtures for `companies`, written the way the product writes them.
//
// `companies` is tenant-scoped like every other tenant table, so a test that reaches for
// `SELECT id FROM companies ORDER BY id DESC LIMIT 1` is reading it the way no request ever does:
// with nothing set. Those reads pass while the policy is at the gate and fail the moment it is
// applied, which is why this module exists instead of another bare SELECT.
//
// Two paths, and both are the product's own:
//   * createCompany - the signup window (qayd.company_new), the one INSERT that has no company yet;
//   * companyIdOf   - the sign-in path (qayd.user_id), which is how a person's company is found:
//                     the membership row, not a guess at the newest id.
import { setActor, setPlatformListing, setSignupWindow, setTenant, withConnection } from '../../src/db.js';

// Creates a company the way /signup does: the narrow grant is opened for the statement and closed
// after it, and the id comes back from RETURNING rather than from a second read.
export async function createCompany(db, fields = {}) {
  const now = fields.created_at || new Date().toISOString();
  const nameAr = fields.name_ar || fields.nameAr || 'شركة تجريبية';
  const nameEn = fields.name_en || fields.nameEn || 'Test Co';
  const rin = fields.rin || '';
  const activity = fields.activity_code || fields.activityCode || '6201';
  await setSignupWindow(db, true);
  try {
    const row = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
      VALUES (?, ?, ?, ?, ?) RETURNING id`).get(nameAr, nameEn, rin, activity, now);
    return Number(row.id);
  } finally {
    await setSignupWindow(db, false);
  }
}

// The company a signed-in person belongs to: the membership row is read under that person's own
// grant, exactly as the sign-in does, and the tenant is left set so the rest of the test runs
// inside it.
export async function companyIdOf(db, email) {
  const user = await db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (!user) throw new Error(`companyIdOf: no user with email ${email}`);
  await setActor(db, user.id);
  const membership = await db.prepare('SELECT company_id FROM memberships WHERE user_id = ? ORDER BY company_id LIMIT 1').get(user.id);
  if (!membership) throw new Error(`companyIdOf: ${email} belongs to no company`);
  await setTenant(db, membership.company_id);
  return Number(membership.company_id);
}

// Every company on the installation, read the way the platform owner reads them: through the named
// grant the policy defines. A test that reads all companies without it is not testing isolation -
// under the policy it silently sees nothing and its assertions pass on an empty set.
export async function allCompanies(db, columns = 'id') {
  return withConnection(db, async () => {
    await setPlatformListing(db);
    return db.prepare(`SELECT ${columns} FROM companies ORDER BY id`).all();
  });
}

export async function allCompanyIds(db) {
  return (await allCompanies(db, 'id')).map((r) => Number(r.id));
}

// The platform owner's view of one company, for the reads that follow a listing.
export async function withPlatform(db, fn) {
  return withConnection(db, async () => {
    await setPlatformListing(db);
    return fn();
  });
}

// A company by its Arabic name, read through the platform grant: a test that names a company is
// asking about a row outside whichever tenant it happens to be in, and under the policy a bare
// read of that name returns nothing.
export async function companyIdByName(db, nameAr) {
  const row = await withPlatform(db, () => db.prepare('SELECT id FROM companies WHERE name_ar = ?').get(nameAr));
  if (!row) throw new Error(`companyIdByName: no company named ${nameAr}`);
  return Number(row.id);
}
