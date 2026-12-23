// A form that refuses one value must not throw away the other twenty.
//
// The app answers a refused form with a redirect that carries the sentence and the field it belongs
// to, which is right: the message sits under the control it is about. The redirect cannot carry what
// was typed - an invoice is twenty lines, and a URL that long is refused by proxies and by the
// browser - so on every refusal the person lost the whole document and had to type it again. That is
// the defect Ahmed named in GymEG («الدفع الزيادة بيفضي الفورم»), and a twenty-line invoice is the
// worst place in this product to meet it.
//
// So the values are kept in this process under a one-time key, and the redirect carries only the key.
// The key is removed the first time it is read; anything older than fifteen minutes is dropped, and
// the store is capped so a script posting bad forms cannot grow it.
//
// The store lives in the process. On a deployment with more than one instance, the next request can
// land on another one and the form comes back empty - which is exactly what happened before this file
// existed. That is the only failure mode, and it is not a new one.
import crypto from 'node:crypto';

const TTL_MS = 15 * 60 * 1000;
const MAX = 400;
const MAX_BYTES = 24 * 1024;

// A password, a PIN or a one-time code is never worth restoring into a page, and keeping it in memory
// for fifteen minutes is worse than making someone type it again. Nothing that matches this crosses.
const NEVER = /pass|pin$|_pin|secret|token|otp|2fa|recovery/i;
const ALSO_NEVER = new Set(['confirm_name', 'confirm', 'csrf']);

const drafts = new Map(); // key -> { at, values }

function prune(now) {
  for (const [k, v] of drafts) if (now - v.at > TTL_MS) drafts.delete(k);
  while (drafts.size > MAX) drafts.delete(drafts.keys().next().value);
}

// What is worth keeping out of a submitted form: the fields a person typed, without the ones that
// must never sit in memory. An empty body keeps nothing.
export function valuesOf(body) {
  if (!body || typeof body !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (NEVER.test(k) || ALSO_NEVER.has(k)) continue;
    if (typeof v === 'string' || typeof v === 'number') {
      if (String(v).length <= 500) out[k] = String(v);
    } else if (Array.isArray(v)) {
      const kept = v.filter((x) => typeof x === 'string' || typeof x === 'number').map(String).slice(0, 60);
      if (kept.length) out[k] = kept;
    }
  }
  if (!Object.keys(out).length) return null;
  return out;
}

export function put(body, now = Date.now()) {
  const values = valuesOf(body);
  if (!values) return '';
  let size = 0;
  try { size = JSON.stringify(values).length; } catch { return ''; }
  if (size > MAX_BYTES) return '';
  prune(now);
  const key = crypto.randomBytes(9).toString('base64url');
  drafts.set(key, { at: now, values });
  return key;
}

// Reading a key uses it up: a reload after the message has been read is a fresh form, not the same
// refusal replayed.
export function take(key, now = Date.now()) {
  const k = String(key || '');
  if (!k) return null;
  const hit = drafts.get(k);
  if (!hit) return null;
  drafts.delete(k);
  if (now - hit.at > TTL_MS) return null;
  return hit.values;
}

export const size = () => drafts.size;

const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

// The document form's lines come back as parallel arrays, the way the browser submits them.
export function linesOf(body) {
  const item = arr(body.item_id);
  const desc = arr(body.description);
  const qty = arr(body.qty);
  const price = arr(body.price);
  const discount = arr(body.discount);
  const tax = arr(body.tax_code_id);
  const n = Math.max(item.length, desc.length, qty.length, price.length, discount.length, tax.length);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const line = {
      item_id: item[i] || '',
      description: desc[i] || '',
      qty: qty[i] || '',
      price: price[i] || '',
      discount: discount[i] || '',
      tax_code_id: tax[i] || '',
    };
    // A row the person never touched is not a line; restoring it would add empty rows on every retry.
    if (line.item_id || line.description || line.price) out.push(line);
  }
  return out;
}

// The journal form's rows, in the shape its renderer reads.
export function entryValuesOf(body) {
  if (!body) return null;
  const acc = arr(body.account_code);
  const deb = arr(body.debit);
  const cre = arr(body.credit);
  const cc = arr(body.cost_center);
  const desc = arr(body.description);
  const n = Math.max(acc.length, deb.length, cre.length, cc.length, desc.length);
  const lines = [];
  for (let i = 0; i < n; i += 1) {
    const line = { account_code: acc[i] || '', debit: deb[i] || '', credit: cre[i] || '', cost_center: cc[i] || '', description: desc[i] || '' };
    if (line.debit || line.credit || line.description) lines.push(line);
  }
  return { date: body.date || '', memo: body.memo || '', lines: lines.length ? lines : null };
}
