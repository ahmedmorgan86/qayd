// Google sign-in: a second door into an account that already exists.
//
// The rules this module exists to keep:
//   - Google proves an address; it does not create a company. An account here belongs to a company
//     and is made by sign-up or by an invitation, so an address nobody here holds is refused and
//     told to sign up first, never handed a tenant nobody asked for.
//   - The state is a value this server wrote into the person's browser and reads back. A code that
//     arrives without it, or with another one, is never exchanged: that is the difference between a
//     callback and someone replaying one.
//   - A Google identity, once attached, stays attached to one account. An address that already
//     answers to a different Google identity is refused rather than quietly re-pointed.
//
// The token is used once, against Google, and dropped. Nothing about the Google session is kept:
// the person gets the same qayd_session every other door gives them.
import crypto from 'node:crypto';
import { normaliseEmail } from './auth.js';

export const STATE_COOKIE = 'qayd_google_state';
export const STATE_MS = 10 * 60 * 1000;

// The three addresses are read from the environment so a test can point them at a local stand-in
// and hold this module to the protocol rather than to Google being reachable.
const endpoints = () => ({
  authorize: process.env.GOOGLE_AUTHORIZE_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
  token: process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
  userinfo: process.env.GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo',
});

export function googleConfig() {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return { clientId, clientSecret, ready: Boolean(clientId && clientSecret) };
}

export const stateCookie = (value) =>
  `${STATE_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(STATE_MS / 1000)}`;
export const clearStateCookie = `${STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export const newState = () => crypto.randomBytes(24).toString('base64url');

export function authorizeUrl({ state, redirectUri, clientId }) {
  const u = new URL(endpoints().authorize);
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('state', state);
  // The account picker is the point: the person chooses which Google account answers, so a shared
  // browser does not silently reuse whichever one happens to be signed in.
  u.searchParams.set('prompt', 'select_account');
  return u.toString();
}

// The cookie carries the state and, after a dot, the page the person was going to. Both are read
// back here and nowhere else.
export function stateMatches(cookieValue, given) {
  const stored = String(cookieValue || '').split('.')[0];
  const answer = String(given || '');
  if (!stored || !answer || stored.length !== answer.length) return false;
  return crypto.timingSafeEqual(Buffer.from(stored), Buffer.from(answer));
}

export function nextFromStateCookie(cookieValue) {
  const parts = String(cookieValue || '').split('.');
  return parts.length > 1 ? parts.slice(1).join('.') : '';
}

export async function exchangeCode({ code, redirectUri, clientId, clientSecret }) {
  const body = new URLSearchParams({
    code: String(code),
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  let res;
  try {
    res = await fetch(endpoints().token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
    });
  } catch (err) {
    return { error: `token_network` };
  }
  if (!res.ok) return { error: `token_${res.status}` };
  const json = await res.json().catch(() => null);
  if (!json || !json.access_token) return { error: 'token_shape' };
  return { accessToken: String(json.access_token) };
}

// The profile is read from Google's userinfo endpoint over TLS rather than decoded out of the id
// token here: one fewer signature to verify, and the answer is the same three facts.
export async function profileFor(accessToken) {
  let res;
  try {
    res = await fetch(endpoints().userinfo, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
  } catch (err) {
    return { error: 'userinfo_network' };
  }
  if (!res.ok) return { error: `userinfo_${res.status}` };
  const p = await res.json().catch(() => null);
  if (!p || !p.sub) return { error: 'userinfo_shape' };
  const verified = p.email_verified === true || p.email_verified === 'true';
  // An address Google has not verified is not an identity: anyone can type one into a Google
  // profile. It is refused before it is compared to an account.
  if (!p.email || !verified) return { error: 'email_unverified' };
  return { sub: String(p.sub), email: normaliseEmail(p.email), name: String(p.name || '') };
}

// The account this Google identity belongs to, or the reason there is none. Linking happens once,
// on the first sign-in, and is recorded on the account row.
export async function findOrLinkUser(db, { sub, email }) {
  const bySub = await db.prepare('SELECT * FROM users WHERE google_sub = ?').get(sub);
  if (bySub) return { user: bySub };
  const byEmail = await db.prepare('SELECT * FROM users WHERE email = ?').get(normaliseEmail(email));
  if (!byEmail) return { error: 'google_no_account' };
  if (byEmail.google_sub && byEmail.google_sub !== sub) return { error: 'google_linked_elsewhere' };
  await db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(sub, byEmail.id);
  return { user: await db.prepare('SELECT * FROM users WHERE id = ?').get(byEmail.id) };
}
