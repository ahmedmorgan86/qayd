// All money is stored as integer piastres (1 EGP = 100). No floats in the ledger.
// Quantities are stored as thousandths (integer), so 2.5 kg is 2500.

export function roundHalfUp(n, d) {
  // integer division n/d rounded half away from zero, d > 0
  if (n >= 0) return Math.floor((n + Math.floor(d / 2)) / d);
  return -Math.floor((-n + Math.floor(d / 2)) / d);
}

export function mulDiv(a, b, d) {
  // The product has to be exact before it is divided. Past Number.MAX_SAFE_INTEGER it is not, and a
  // number that is not exact here is a number that stops balancing further down: 1e12 x 1e12 from an
  // ordinary invoice screen produced a trial balance of 2.394e27 against 2.3940000000000003e27. The
  // guard is in the one function every money multiplication goes through, so no caller can forget it.
  const product = a * b;
  if (!Number.isSafeInteger(product)) throw new RangeError('money_product_unsafe');
  return roundHalfUp(product, d);
}

export function fmtMoney(cents) {
  const c = Number(cents) || 0;
  const neg = c < 0;
  const v = Math.abs(c);
  const whole = Math.floor(v / 100).toLocaleString('en-US');
  const frac = String(v % 100).padStart(2, '0');
  return (neg ? '-' : '') + whole + '.' + frac;
}

export function fmtQty(milli) {
  const v = (Number(milli) || 0) / 1000;
  return (Math.round(v * 1000) / 1000).toString();
}

export function parseFixed(input, places, allowNegative) {
  const text = String(input ?? '').replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/\u066b/g, '.').replace(/[,\s\u066c]/g, '');
  if (text === '') return 0;
  const parts = /^(-?)(\d*)(?:\.(\d{0,6}))?$/.exec(text);
  if (!parts) return NaN;
  const [, sign, whole, fraction = ''] = parts;
  if ((!whole && !fraction) || (sign && !allowNegative)) return NaN;
  const scaled = BigInt(whole + fraction.slice(0, places).padEnd(places, '0'));
  const rounded = scaled + (Number(fraction[places]) >= 5 ? 1n : 0n);
  const value = Number(sign ? -rounded : rounded);
  return Number.isSafeInteger(value) ? value : NaN;
}

export function parseAmount(input) {
  return parseFixed(input, 2, true);
}

export function parseQty(input) {
  return parseFixed(input, 3, false);
}

// ETA wants decimals with up to 5 digits.
export function etaDecimal(cents) {
  return Number((cents / 100).toFixed(5));
}

export function etaDecimalFromQty(milli) {
  return Number((milli / 1000).toFixed(5));
}

// The ETA checks its own arithmetic: "itemData[*].totalSale = itemData[*].quantity * itemData[*].unitPrice"
// (https://sdk.invoicing.eta.gov.eg/main-calculations/, rule 11, read 21 December 2026), at up to five
// decimals. Our quantity carries three decimals and our price two, so the product is exact at five and
// rounding it to the piastre first is what makes the document fail: 1.005 at 1.00 is 1.005, and a
// salesTotal of 1.01 is a number the authority computes differently from us. The books still hold
// piastres - this is the figure on the document, built from the integers so nothing is lost to a float.
export function etaProduct(qtyMilli, unitEgp) {
  const unitCents = Math.round(Number(unitEgp) * 100);
  return exactFromInts(Math.round(Number(qtyMilli)) * unitCents);
}

// The same figure for a sum of lines: the integer numerators are added first, so a thousand exact lines
// do not drift.
export function etaProductSum(parts) {
  return exactFromInts(parts.reduce((s, [qtyMilli, unitEgp]) => s + Math.round(Number(qtyMilli)) * Math.round(Number(unitEgp) * 100), 0));
}

// numerator is in hundred-thousandths of a pound: 3 decimals of quantity times 2 of price.
function exactFromInts(n) {
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  const whole = Math.floor(a / 100000);
  const frac = String(a % 100000).padStart(5, '0').replace(/0+$/, '');
  return Number(`${sign}${whole}${frac ? `.${frac}` : ''}`);
}
