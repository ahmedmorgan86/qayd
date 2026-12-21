// Foreign currency. A rate is EGP for one unit of the currency, entered on a date by a person, and a
// document is converted with the latest rate on or before its own date. There is no default rate and
// no rate of one: if nobody entered a rate, the conversion fails and says so, because a wrong rate is
// worse than a stopped document. The rate is kept as text so its digits survive the round trip, and
// the EGP amount is rounded to the piastre with half away from zero.
import { setTenant } from './db.js';
import { DomainError, nowIso } from './ledger.js';

const fail = (code, ar, en) => new DomainError(code, ar, en);

export const BASE = 'EGP';

export async function addCurrency(db, companyId, { code, name_ar, name_en, decimals = 2, is_base = false }, actor = 'owner') {
  await setTenant(db, companyId);
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) throw fail('currency_code_invalid', 'كود العملة لازم يكون ثلاث حروف', 'A currency code is three letters');
  if (!name_ar || !String(name_ar).trim()) throw fail('currency_name_required', 'اسم العملة مطلوب', 'A currency name is required');
  const dup = await db.prepare('SELECT id FROM v_currencies WHERE code = ?').get(c);
  if (dup) throw fail('currency_exists', 'العملة مسجلة بالفعل', 'That currency is already there');
  if (is_base) {
    const other = await db.prepare('SELECT code FROM v_currencies WHERE is_base = 1').get();
    if (other) throw fail('base_currency_exists', `العملة الأساسية موجودة بالفعل (${other.code})`, `A base currency is already set (${other.code})`);
  }
  const ts = await nowIso();
  const info = await db.prepare(`INSERT INTO currencies (company_id, code, name_ar, name_en, decimals, is_base)
                                 VALUES (?, ?, ?, ?, ?, ?)`)
    .run(companyId, c, String(name_ar).trim(), String(name_en || name_ar).trim(), Number(decimals), is_base ? 1 : 0);
  return { id: Number(info.lastInsertRowid), code: c };
}

export async function listCurrencies(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_currencies ORDER BY is_base DESC, code').all();
}

// A rate with no date or a rate of zero is not a rate.
export async function setRate(db, companyId, { currency_code, rate_date, rate_to_egp, source }, actor = 'owner') {
  await setTenant(db, companyId);
  const code = String(currency_code || '').trim().toUpperCase();
  const cur = await db.prepare('SELECT * FROM v_currencies WHERE code = ?').get(code);
  if (!cur) throw fail('currency_missing', 'العملة مش مسجلة', 'That currency is not registered');
  if (cur.is_base) throw fail('rate_for_base', 'العملة الأساسية سعرها 1 ومش محتاجة سعر', 'The base currency needs no rate');
  const date = String(rate_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail('rate_date_required', 'تاريخ السعر مطلوب', 'The date of the rate is required');
  const rate = Number(rate_to_egp);
  if (!Number.isFinite(rate) || rate <= 0) throw fail('rate_invalid', 'السعر لازم يكون أكبر من صفر', 'The rate must be above zero');
  const ts = await nowIso();
  await db.prepare(`INSERT INTO fx_rates (company_id, currency_code, rate_date, rate_to_egp, source, entered_by, entered_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (company_id, currency_code, rate_date)
                    DO UPDATE SET rate_to_egp = excluded.rate_to_egp, source = excluded.source,
                                  entered_by = excluded.entered_by, entered_at = excluded.entered_at`)
    .run(companyId, code, date, String(rate), source ? String(source) : null, actor, ts);
  return { currency_code: code, rate_date: date, rate_to_egp: String(rate) };
}

// The latest rate on or before the date. Nothing older is used silently: the caller is told which day
// the rate belongs to, and may refuse it if that day is too far from the document.
export async function rateOn(db, companyId, currencyCode, date) {
  await setTenant(db, companyId);
  const code = String(currencyCode || '').trim().toUpperCase();
  const cur = await db.prepare('SELECT * FROM v_currencies WHERE code = ?').get(code);
  if (!cur) throw fail('currency_missing', 'العملة مش مسجلة', 'That currency is not registered');
  if (cur.is_base) return { rate: 1, rate_date: String(date).slice(0, 10), base: true, decimals: Number(cur.decimals) };
  const row = await db.prepare(`SELECT * FROM v_fx_rates WHERE currency_code = ? AND rate_date <= ?
                                ORDER BY rate_date DESC LIMIT 1`).get(code, String(date).slice(0, 10));
  if (!row) throw fail('fx_rate_missing', `مفيش سعر مسجل لـ ${code} في ${date}`, `No ${code} rate is on record for ${date}`);
  return { rate: Number(row.rate_to_egp), rate_date: row.rate_date, base: false, source: row.source, decimals: Number(cur.decimals) };
}

// One conversion, used by everything that turns a foreign amount into the books: the rate is per
// whole unit, the amount is scaled from the currency's decimals to two, and the result is rounded
// half away from zero.
export function convertMinor(amountMinor, rate, decimals = 2) {
  const minor = Math.round(Number(amountMinor));
  if (!Number.isFinite(minor)) throw fail('fx_amount_invalid', 'المبلغ غير صحيح', 'The amount is invalid');
  const scale = Math.pow(10, 2 - Number(decimals ?? 2));
  return Math.sign(minor) * Math.round(Math.abs(minor) * Number(rate) * scale);
}

// Convert minor units of a foreign currency to EGP piastres, rounded half away from zero.
export async function toEgp(db, companyId, amountMinor, currencyCode, date, { maxAgeDays = 7 } = {}) {
  const { rate, rate_date: rateDate, base, decimals } = await rateOn(db, companyId, currencyCode, date);
  if (!base && maxAgeDays != null) {
    const age = Math.round((Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`) - Date.parse(`${rateDate}T00:00:00Z`)) / 86400000);
    if (age > maxAgeDays) {
      throw fail('fx_rate_stale', `آخر سعر لـ ${currencyCode} بتاريخ ${rateDate} أقدم من ${maxAgeDays} يوم`, `The latest ${currencyCode} rate (${rateDate}) is older than ${maxAgeDays} days`);
    }
  }
  // EGP piastres for an amount in the currency's minor units.
  return { egp_cents: convertMinor(amountMinor, rate, decimals), rate, rate_date: rateDate };
}
