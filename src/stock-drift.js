// Two numbers that should be one. The stock layers are the subledger: what each receipt brought and
// what it cost, less what issues and counts took out. Account 110509 is what the books say. They are
// computed by different paths on purpose - fifo.stockValue for the layers, the ledger for the
// account - so comparing them is a real check rather than the same figure twice.
//
// They legitimately differ for a company that carried stock before it costed by fifo: that stock has
// no layer, so issues against it are valued at the item's own cost. That is worth telling a reader
// about, and it is worth telling them where they already look rather than on a screen they may never
// open. A company on weighted average keeps no layers at all, so for it the difference is the method
// and not a gap; nothing is said.
import { setTenant } from './db.js';
import { costMethod, stockValue } from './fifo.js';
import { ACCOUNTS } from './accounts.js';
import { L } from './i18n.js';
import { esc } from './ui.js';
import { fmtMoney } from './money.js';

// One percent of the account. Below it, the difference is rounding and noise; above it, a reader
// should meet it without going looking.
export const DRIFT_THRESHOLD = 0.01;

// The decision on its own, so the boundary can be tested without building a company to sit on it.
export function driftIsMaterial({ method, drift_cents: drift, account_cents: account, threshold = DRIFT_THRESHOLD }) {
  if (method !== 'fifo') return false;
  const d = Number(drift) || 0;
  if (!d) return false;
  const base = Math.abs(Number(account) || 0);
  // Nothing in the account but something in the layers is a difference with no scale to measure it
  // against, and it is never rounding.
  if (!base) return true;
  return Math.abs(d) / base > threshold;
}

export async function stockDrift(db, companyId, { threshold = DRIFT_THRESHOLD } = {}) {
  await setTenant(db, companyId);
  const method = await costMethod(db, companyId);
  const layers = Number(await stockValue(db, companyId)) || 0;
  const row = await db.prepare(`SELECT COALESCE(SUM(debit_cents - credit_cents), 0) AS bal
                                  FROM v_journal_lines WHERE account_code = ?`).get(ACCOUNTS.inventory);
  const account = Number(row && row.bal) || 0;
  const drift = account - layers;
  return {
    method,
    layers_cents: layers,
    account_cents: account,
    drift_cents: drift,
    material: driftIsMaterial({ method, drift_cents: drift, account_cents: account, threshold }),
  };
}

// Items that hold stock the books say is worth nothing: a receipt recorded at no cost leaves the
// shelf full and its value at zero, so every sale of it costs nothing and the profit it reports is
// overstated. The cost itself is not guessed (see stock-cost.js), so the reader is told instead.
export async function zeroValueStock(db, companyId) {
  await setTenant(db, companyId);
  const rows = await db.prepare(`SELECT item_id,
      COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS qty,
      COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS val
    FROM v_stock_movements GROUP BY item_id`).all();
  // The cost of a unit is what the balance divides to (stock-cost.js), rounded to the piastre. A
  // balance worth one piastre over a thousand units costs nothing a sale can deduct, so it is here
  // for the same reason a balance worth zero is: the filter has to be the cost's own test, not the
  // raw value, or an item the books price at zero never reaches the card.
  const empty = rows.filter((r) => {
    const qty = Number(r.qty);
    const val = Number(r.val);
    if (!(qty > 0)) return false;
    return val <= 0 || Math.round((val * 1000) / qty) <= 0;
  }).map((r) => Number(r.item_id));
  if (!empty.length) return [];
  const items = await db.prepare('SELECT id, code, name_ar, name_en FROM v_items').all();
  return items.filter((i) => empty.includes(Number(i.id)));
}

// The sentence itself, apart from where it is shown, so the costing screen and the two screens that
// warn cannot drift into three different ways of saying one thing.
export function driftSentence({ lang, drift }) {
  const layers = fmtMoney(drift.layers_cents);
  const account = fmtMoney(drift.account_cents);
  return L(lang,
    `الطبقات ماسكة ${layers} وحساب المخزون فيه ${account}. الحساب صح والطبقات ناقصة: مخزون على الرف من غير طبقة وراه بيتكلّف بسعر الصنف بدل سعر الطبقة.`,
    `The layers hold ${layers} and the inventory account holds ${account}. The account is right and the layers are incomplete: stock on the shelf with no layer behind it is costed at the item's price rather than a layer's cost.`);
}

// The sentence a reader meets, with a heading and the one line saying what to do next: the gap is a
// fact about layers against an account, not a mistake somebody made.
export function driftNote({ lang, drift, style = '' }) {
  if (!drift || !drift.material) return '';
  const title = L(lang, 'طبقات التكلفة مش مطابقة لحساب المخزون', 'Cost layers and the inventory account do not match');
  // The account is right and the layers are incomplete - that order, in both languages, because the
  // difference between an accountant investigating and an accountant panicking is whether the screen
  // tells them the books are wrong. They are not.
  const body = driftSentence({ lang, drift });
  const next = L(lang, 'شوف تكلفة المخزون والخطوة اللي تناسبك', 'Open stock costing for the step that fits');
  return `<div class="q-alert q-alert-warn q-drift" role="status" style="${style}">
      <b>${esc(title)}</b>
      <span>${esc(body)}</span>
      <a href="/fifo">${esc(next)}</a>
    </div>`;
}
