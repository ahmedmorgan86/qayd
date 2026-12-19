// Time-based one-time passwords (RFC 6238), so an owner can add a second factor without paying for a
// service. The algorithm is small enough to own: HMAC-SHA1 over a counter of 30-second steps, the low
// four bits of the digest picking where in the digest to read, six digits out. The test holds it
// against the published vectors, which is the only way to know a hand-written HOTP is right.
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;
export const DIGITS = 6;

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  const clean = String(text || '').toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('base32_invalid');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

// The counter is the number of whole steps since the epoch, big-endian on eight bytes.
export function hotp(secret, counter, digits = DIGITS) {
  const key = base32Decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter % 0x100000000, 4);
  const digest = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8) | (digest[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function codeAt(secret, atMs = Date.now(), step = STEP_SECONDS) {
  return hotp(secret, Math.floor(atMs / 1000 / step));
}

// A window of one step each way, because a phone's clock and ours drift a little. Anything wider
// hands an attacker a longer replay window for no benefit.
export function verifyCode(secret, code, { atMs = Date.now(), window = 1, step = STEP_SECONDS } = {}) {
  const given = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(given)) return false;
  const counter = Math.floor(atMs / 1000 / step);
  for (let offset = -window; offset <= window; offset += 1) {
    if (hotp(secret, counter + offset) === given) return true;
  }
  return false;
}

// What an authenticator app scans. The label is the account, the issuer is the product name.
export function otpauthUrl(secret, account, issuer = 'Qayd') {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}
