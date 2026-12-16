// All money is stored as integer piastres (1 EGP = 100). No floats in the ledger.
// Quantities are stored as thousandths (integer), so 2.5 kg is 2500.

export function roundHalfUp(n, d) {
  // integer division n/d rounded half away from zero, d > 0
  if (n >= 0) return Math.floor((n + Math.floor(d / 2)) / d);
  return -Math.floor((-n + Math.floor(d / 2)) / d);
}

export function mulDiv(a, b, d) {
  return roundHalfUp(a * b, d);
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

export function parseAmount(input) {
  if (input === null || input === undefined) return 0;
  const t = String(input).replace(/[,\s\u066c]/g, '').trim();
  if (t === '') return 0;
  if (!/^-?\d*(\.\d{0,6})?$/.test(t)) return NaN;
  return Math.round(parseFloat(t) * 100);
}

export function parseQty(input) {
  if (input === null || input === undefined) return 0;
  const t = String(input).replace(/[,\s]/g, '').trim();
  if (t === '') return 0;
  if (!/^\d*(\.\d{0,6})?$/.test(t)) return NaN;
  return Math.round(parseFloat(t) * 1000);
}

// ETA wants decimals with up to 5 digits.
export function etaDecimal(cents) {
  return Number((cents / 100).toFixed(5));
}

export function etaDecimalFromQty(milli) {
  return Number((milli / 1000).toFixed(5));
}
