// WhatsApp as a sending channel: an invoice, a statement, a payment reminder.
//
// Five rules, each one a thing that goes wrong in real use:
//  · Nothing is sent to a partner who did not agree to be messaged. The state is per
//    partner and stored, not assumed.
//  · Nothing is sent at night. Quiet hours are per company and the clock is Cairo's, not
//    the server's.
//  · A message is a record in a queue before it is a send. A failed send keeps its reason
//    and is retried with a growing gap, so a provider that is down for an hour does not
//    lose the invoice that was supposed to go out.
//  · Without a provider configured nothing is sent and nothing pretends to be: the row
//    says it is waiting for the connection.
//  · The link in the message is signed and expires, because it opens a page with the
//    customer's own invoice on it.
import crypto from 'node:crypto';
import { detach, setPlatformListing, setTenant, withConnection } from './db.js';

export const WA_KINDS = ['invoice', 'statement', 'reminder', 'test'];
export const MAX_ATTEMPTS = 5;

export class WaError extends Error {
  constructor(code, messageAr, messageEn) {
    super(messageEn || code);
    this.code = code;
    this.messageAr = messageAr;
    this.messageEn = messageEn;
  }
}

export function waConfig(env = process.env) {
  return {
    url: (env.QAYD_WA_URL || '').replace(/\/+$/, ''),
    token: env.QAYD_WA_TOKEN || '',
    session: env.QAYD_WA_SESSION || 'qayd',
    linkSecret: env.QAYD_LINK_SECRET || '',
    linkDays: Number(env.QAYD_LINK_DAYS || 30),
    quietFrom: env.QAYD_WA_QUIET_FROM || '21:00',
    quietTo: env.QAYD_WA_QUIET_TO || '09:00',
    timezone: env.QAYD_TZ || 'Africa/Cairo',
    // Where the provider should post its events, and the header that proves the call is its own.
    // Set on the session when it is created, so nothing has to be configured on the WAHA box by hand.
    hookUrl: env.QAYD_WA_HOOK_URL || '',
    hookSecret: env.QAYD_WA_HOOK_SECRET || '',
  };
}

// The four states a company's connection can be in. Nothing else is stored, so a screen can
// always say what is happening without guessing from a provider's own vocabulary.
export const WA_STATES = ['disconnected', 'waiting_scan', 'connected', 'failed'];
export const WA_STATE_LABEL = {
  disconnected: { ar: 'غير متصل', en: 'Not connected' },
  waiting_scan: { ar: 'بانتظار مسح الكود', en: 'Waiting for the QR to be scanned' },
  connected: { ar: 'متصل', en: 'Connected' },
  failed: { ar: 'الربط فشل', en: 'Connection failed' },
  // The provider can report a word this product has never seen. The screen still has to speak the
  // page's language, so an unknown state has a name of its own instead of printing the raw token.
  unknown: { ar: 'حالة غير معروفة', en: 'Unknown state' },
};

// The session name is the company's, always: two companies on one server must never send from
// one phone, so the name is derived from the tenant and never read from a shared setting.
export const sessionNameFor = (companyId) => `qayd-c${Number(companyId)}`;

// What the provider calls a state, in the four words the product uses.
// Two providers, two vocabularies: wppconnect says CONNECTED and QRCODE, WAHA says WORKING and
// SCAN_QR_CODE. The product knows four states and translates both, so the screen never has to.
export function mapProviderStatus(raw) {
  const v = String(raw || '').toUpperCase();
  if (v === 'CONNECTED' || v === 'ISLOGGED' || v === 'WORKING') return 'connected';
  if (v === 'QRCODE' || v === 'SCAN_QR_CODE' || v === 'INITIALIZING' || v === 'STARTING' || v === 'PHONECODE' || v === 'MAIN') return 'waiting_scan';
  if (v === 'CLOSED' || v === 'DISCONNECTED' || v === 'STOPPED' || v === '') return 'disconnected';
  return 'failed';
}

export function providerReady(config = waConfig()) {
  return Boolean(config.url && config.token);
}

// ---------- templates ----------
// The words a customer receives. {placeholders} are filled from the document, and a
// placeholder with no value is reported instead of being sent as an empty gap.
export const TEMPLATES = {
  invoice: {
    ar: 'مرحبًا {name}،\nفاتورة رقم {number} بتاريخ {date} بمبلغ {total} {currency}.\nللاطلاع والطباعة: {link}\n— {company}',
    en: 'Hello {name},\nInvoice {number} dated {date} for {total} {currency}.\nView and print: {link}\n— {company}',
  },
  statement: {
    ar: 'مرحبًا {name}،\nرصيد حسابك مع {company}: {balance} {currency}.\nعدد الفواتير غير المسددة: {open}.\n— {company}',
    en: 'Hello {name},\nYour balance with {company}: {balance} {currency}.\nOpen invoices: {open}.\n— {company}',
  },
  reminder: {
    ar: 'مرحبًا {name}،\nتذكير ودّي: فاتورة رقم {number} بمبلغ {total} {currency} مستحقة بتاريخ {due}.\n— {company}',
    en: 'Hello {name},\nA friendly reminder: invoice {number} for {total} {currency} is due on {due}.\n— {company}',
  },
  test: {
    ar: 'رسالة تجربة من قيد. لو وصلتك، القناة تعمل.',
    en: 'A test message from Qayd. If you can read this, the channel works.',
  },
};

export function renderTemplate(kind, lang, vars = {}, custom = null) {
  const source = (custom && custom[lang]) || (TEMPLATES[kind] && TEMPLATES[kind][lang]) || '';
  if (!source) throw new WaError('wa_template_missing', 'لا يوجد قالب لهذه الرسالة', 'There is no template for that message');
  const missing = [];
  const body = source.replace(/\{(\w+)\}/g, (whole, key) => {
    const value = vars[key];
    if (value === undefined || value === null || value === '') { missing.push(key); return whole; }
    return String(value);
  });
  return { body, missing };
}

// ---------- consent ----------
export async function optInState(db, companyId, partnerId) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT state FROM wa_optins WHERE company_id = ? AND partner_id = ?').get(companyId, partnerId);
  return row ? row.state : 'unknown';
}

export async function setOptIn(db, companyId, partnerId, state, actor = 0, now = new Date()) {
  if (!['in', 'out'].includes(state)) throw new WaError('wa_optin_invalid', 'حالة الموافقة غير صحيحة', 'That consent state is not valid');
  await setTenant(db, companyId);
  await db.prepare(`INSERT INTO wa_optins (company_id, partner_id, state, changed_at, actor)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (company_id, partner_id) DO UPDATE SET state = excluded.state,
                      changed_at = excluded.changed_at, actor = excluded.actor`)
    .run(companyId, partnerId, state, now.toISOString(), actor);
}

// ---------- quiet hours ----------
const minutesOf = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function localMinutes(now, timezone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour').value);
  const minute = Number(parts.find((p) => p.type === 'minute').value);
  return hour * 60 + minute;
}

// A window that crosses midnight (21:00 to 09:00) is the normal case, and it is the one a
// naive "from <= now < to" gets wrong.
export function inQuietHours(now, from = '21:00', to = '09:00', timezone = 'Africa/Cairo') {
  const start = minutesOf(from);
  const end = minutesOf(to);
  if (start === null || end === null || start === end) return false;
  const at = localMinutes(now, timezone);
  return start < end ? (at >= start && at < end) : (at >= start || at < end);
}

// When the quiet window ends, as a real instant, so the queue can say "after nine".
export function quietEndsAt(now, to = '09:00', timezone = 'Africa/Cairo') {
  const end = minutesOf(to) ?? 540;
  const at = localMinutes(now, timezone);
  const waitMinutes = at < end ? end - at : (24 * 60 - at) + end;
  return new Date(now.getTime() + waitMinutes * 60000);
}

// ---------- the link ----------
export function signDocLink(companyId, docId, expiresAt, secret) {
  if (!secret) throw new WaError('wa_link_secret_missing', 'مفتاح روابط الفواتير غير مهيأ', 'The invoice-link secret is not configured');
  const payload = `${companyId}:${docId}:${Math.floor(expiresAt / 1000)}`;
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${Math.floor(expiresAt / 1000)}.${mac}`;
}

export function verifyDocLink(companyId, docId, token, secret, now = Date.now()) {
  if (!secret) return false;
  const [stamp, mac] = String(token || '').split('.');
  const seconds = Number(stamp);
  if (!Number.isFinite(seconds) || !mac) return false;
  if (seconds * 1000 < now) return false;
  const payload = `${companyId}:${docId}:${seconds}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- queue ----------
export async function queueMessage(db, companyId, {
  kind, partnerId, phone, lang = 'ar', vars = {}, docId = null, actor = 0, now = new Date(), custom = null,
}) {
  if (!WA_KINDS.includes(kind)) throw new WaError('wa_kind_invalid', 'نوع الرسالة غير معروف', 'That message kind is not known');
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (digits.length < 10 || digits.length > 15) throw new WaError('wa_phone_invalid', 'رقم الهاتف غير صحيح', 'That phone number is not valid');
  if (partnerId) {
    const state = await optInState(db, companyId, partnerId);
    if (state !== 'in') {
      throw new WaError('wa_no_consent', 'العميل لم يوافق على الرسائل', 'That customer has not agreed to be messaged');
    }
  }
  const { body, missing } = renderTemplate(kind, lang, vars, custom);
  if (missing.length) {
    throw new WaError('wa_template_vars_missing', `بيانات ناقصة في الرسالة: ${missing.join(', ')}`,
      `The message is missing: ${missing.join(', ')}`);
  }
  await setTenant(db, companyId);
  // The same invoice is not sent to the same person twice in one day by accident.
  // "The same message twice in a day" is the same document to the same person. The phone is part of
  // the identity: without it one test message to one number refused a test to every other number for
  // the rest of the day, which reads as "the button does nothing".
  // COALESCE instead of `IS ?`: the Postgres adapter numbers the placeholders, and a null bound to
  // `partner_id IS ?` desynchronised them into `syntax error at or near "$2"`. That path was only
  // reached when the message had no partner or no document - which is every test message - so it
  // went unnoticed until this screen sent one.
  const duplicate = await db.prepare(`SELECT id FROM wa_messages
      WHERE company_id = ? AND kind = ? AND created_at >= ? AND phone = ?
        AND COALESCE(partner_id, 0) = COALESCE(?, 0) AND COALESCE(doc_id, 0) = COALESCE(?, 0)
        AND status IN ('queued','sent')`).get(companyId, kind,
    new Date(now.getTime() - 24 * 3600 * 1000).toISOString(), digits, partnerId ?? null, docId ?? null);
  if (duplicate) return { queued: false, id: Number(duplicate.id), reason: 'duplicate' };
  const info = await db.prepare(`INSERT INTO wa_messages
      (company_id, partner_id, doc_id, kind, lang, phone, body, status, attempts, next_at, created_at, actor)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?)`)
    .run(companyId, partnerId ?? null, docId ?? null, kind, lang, digits, body, now.toISOString(), now.toISOString(), actor);
  return { queued: true, id: Number(info.lastInsertRowid) };
}

export async function listMessages(db, companyId, limit = 50) {
  await setTenant(db, companyId);
  return db.prepare(`SELECT id, kind, phone, status, attempts, next_at, created_at, sent_at, error, partner_id, doc_id
                       FROM wa_messages WHERE company_id = ? ORDER BY id DESC LIMIT ?`).all(companyId, Math.min(200, Math.max(1, limit)));
}

// ---------- the company's own session ----------
// One row per company, written when the state changes. A company with no row has never been
// connected, which is the same thing as disconnected.
export async function getSession(db, companyId) {
  await setTenant(db, companyId);
  const row = await db.prepare(`SELECT company_id, session_name, state, qr_data_url, phone, last_error, updated_at
                                  FROM wa_sessions WHERE company_id = ?`).get(companyId);
  return row || {
    company_id: Number(companyId), session_name: sessionNameFor(companyId), state: 'disconnected',
    qr_data_url: null, phone: null, last_error: null, updated_at: null,
  };
}

export async function setSessionState(db, companyId, state, { qrDataUrl = null, phone = null, error = null, now = new Date() } = {}) {
  if (!WA_STATES.includes(state)) {
    throw new WaError('wa_state_invalid', 'حالة الجلسة غير معروفة', 'That session state is not known');
  }
  await setTenant(db, companyId);
  const name = sessionNameFor(companyId);
  const exists = await db.prepare('SELECT 1 AS one FROM wa_sessions WHERE company_id = ?').get(companyId);
  if (exists) {
    await db.prepare(`UPDATE wa_sessions SET session_name = ?, state = ?, qr_data_url = ?, phone = ?,
                        last_error = ?, updated_at = ? WHERE company_id = ?`)
      .run(name, state, qrDataUrl, phone, error, now.toISOString(), companyId);
  } else {
    await db.prepare(`INSERT INTO wa_sessions (company_id, session_name, state, qr_data_url, phone, last_error, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, name, state, qrDataUrl, phone, error, now.toISOString());
  }
  // What waited for the phone goes back in the queue the moment the phone is there, rather than
  // sitting in a state nothing picks up.
  if (state === 'connected') {
    await db.prepare(`UPDATE wa_messages SET status = 'queued', error = NULL, next_at = ?
                        WHERE company_id = ? AND status = 'waiting_session'`).run(now.toISOString(), companyId);
  }
  return getSession(db, companyId);
}

// ---------- provider ----------
// WAHA on the company's own server: one POST, an API key, and a session name. No paid gateway, no
// per-message price. (The comment here said wppconnect until 22 Dec: the provider moved and the
// words did not, which is how a person ends up installing the wrong service.)
export async function sendViaProvider(message, config = waConfig(), fetchImpl = fetch) {
  const sent = await waFetch(config, fetchImpl, 'POST', '/api/sendText', {
    session: config.session,
    chatId: `${String(message.phone).replace(/[^0-9]/g, '')}@c.us`,
    text: message.body,
  });
  if (!sent.ok) return { ok: false, code: sent.code, detail: sent.detail };
  const id = sent.data && sent.data.id;
  return { ok: true, ref: String((id && (id._serialized || id.id || id)) || '') };
}

// The provider is WAHA on the company's own server: one HTTP API, an API key, and a session name.
// No paid gateway, no per-message price. The endpoints are WAHA's, and the test below pins them: a
// provider whose API shape drifts fails at 2am with a message nobody can read.
const wahaHeaders = (config) => ({ 'Content-Type': 'application/json', 'X-Api-Key': config.token });

// How long one call to the provider may take. Eight seconds is measured, not chosen: on the live
// box the provider answers in 0.55s including the TLS handshake and a session read comes back well
// inside a second, so a call that has not answered in eight is not going to. The send keeps the
// longer fifteen - the provider waits for the phone to acknowledge a send, and that wait is the
// phone's, not the server's.
export const WA_TIMEOUT_MS = 8000;
export const WA_SEND_TIMEOUT_MS = 15000;
const isSendCall = (pathName) => String(pathName).startsWith('/api/send');

async function waFetch(config, fetchImpl, method, pathName, body = null) {
  if (!providerReady(config)) return { ok: false, code: 'provider_not_configured' };
  const timeoutMs = isSendCall(pathName) ? WA_SEND_TIMEOUT_MS : WA_TIMEOUT_MS;
  const once = async () => {
  try {
    const res = await fetchImpl(`${config.url}${pathName}`, {
      method,
      headers: wahaHeaders(config),
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    // The QR comes back as a PNG when the provider is asked for an image and as JSON when it is asked
    // for the raw code. Both are read here, so the caller never has to know which it got.
    const type = String((res.headers && res.headers.get && res.headers.get('content-type')) || '');
    if (res.ok && type.startsWith('image/')) {
      const bytes = Buffer.from(await res.arrayBuffer());
      return { ok: true, data: { mimetype: type.split(';')[0], data: bytes.toString('base64') } };
    }
    const text = await res.text();
    if (!res.ok) return { ok: false, code: `provider_${res.status}`, detail: text.slice(0, 200) };
    try { return { ok: true, data: JSON.parse(text) }; } catch { return { ok: true, data: {} }; }
  } catch (error) {
    // The reason is kept, not just the code: "provider_unreachable" alone cannot tell a timeout from
    // a refused connection from a name that did not resolve, and those are three different problems.
    return { ok: false, code: 'provider_unreachable', detail: String((error && (error.cause && error.cause.message || error.message)) || error).slice(0, 200) };
  }
  };
  const first = await once();
  // One immediate second try, only where asking twice cannot do the thing twice: a read, or the
  // create/restart of the company's own session. A send is left to the queue's own retry with its
  // growing gap, because a send that timed out may already have gone out, and a customer who gets
  // the same invoice twice trusts the number less than one who gets it a minute late.
  if (first.ok || isSendCall(pathName) || first.code !== 'provider_unreachable') return first;
  return once();
}

// The code a person scans. WAHA answers with { mimetype, data } where data is base64, or with a
// ready data URL; wppconnect answers with qrcode or base64. All three end up as one <img src>.
export function qrDataUrlFrom(payload) {
  // WAHA's raw answer is { value }, wppconnect's is { qrcode } or { base64 }, and an image answer is
  // already a data URL. All of them end up as one <img src>.
  const raw = payload && (payload.value || payload.qrcode || payload.qr || payload.base64 || payload.data || '');
  const text = String(raw || '');
  if (!text) return null;
  if (text.startsWith('data:image')) return text;
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(text) && text.length > 200) return `data:image/png;base64,${text.replace(/\s+/g, '')}`;
  return null;
}

// A diagnostic the platform owner can run when a company says "the code never appears": three calls
// to the provider, and the facts only. The API key never leaves this function - it goes into the
// header and nothing else - and no session token or customer detail is returned. Delete this
// function and its one route and the product is exactly as it was.
export async function probeProvider(config = waConfig(), sessionName = '', fetchImpl = fetch) {
  if (!providerReady(config)) return { configured: false };
  const call = async (pathName) => {
    const started = Date.now();
    try {
      const res = await fetchImpl(`${config.url}${pathName}`, {
        headers: wahaHeaders(config),
        signal: AbortSignal.timeout(15000),
      });
      const type = String((res.headers && res.headers.get && res.headers.get('content-type')) || '');
      const text = await res.text();
      return {
        path: pathName,
        status: res.status,
        content_type: type,
        ms: Date.now() - started,
        bytes: Buffer.byteLength(text),
        // An image is bytes: the size and the type are the facts, never the bytes themselves.
        body: type.startsWith('image/') ? '(image)' : text.slice(0, 200),
      };
    } catch (error) {
      return { path: pathName, error: String((error && error.message) || error).slice(0, 120), ms: Date.now() - started };
    }
  };
  const name = encodeURIComponent(sessionName || config.session || '');
  return {
    configured: true,
    session: String(sessionName || config.session || ''),
    version: await call('/api/version'),
    state: await call(`/api/sessions/${name}`),
    qr: await call(`/api/${name}/auth/qr?format=image`),
  };
}

// One session per company, and the name is how that is kept: qayd-c<id>. A session left on the
// provider under another name - the old shared default, or one a person started by hand - is closed
// here, so the provider does not accumulate sessions nobody owns.
async function closeStaleSessions(config, fetchImpl) {
  const listed = await waFetch(config, fetchImpl, 'GET', '/api/sessions');
  if (!listed.ok || !Array.isArray(listed.data)) return { closed: [] };
  const mine = config.session;
  const stale = listed.data
    .map((s) => String((s && s.name) || ''))
    .filter((n) => n && n !== mine && !/^qayd-c\d+$/.test(n));
  for (const n of stale) await waFetch(config, fetchImpl, 'POST', `/api/sessions/${encodeURIComponent(n)}/logout`);
  return { closed: stale };
}

export async function startSession(db, companyId, config = waConfig(), fetchImpl = fetch) {
  const one = { ...config, session: sessionNameFor(companyId) };
  if (!providerReady(one)) {
    await setSessionState(db, companyId, 'disconnected', { error: 'provider_not_configured' });
    return { state: 'disconnected', code: 'provider_not_configured' };
  }
  await closeStaleSessions(one, fetchImpl);
  const body = { name: one.session, start: true };
  if (one.hookUrl) {
    body.config = {
      webhook: {
        url: one.hookUrl,
        events: ['message', 'message.any', 'session.status'],
        customHeaders: one.hookSecret ? [{ name: 'X-Qayd-Hook-Secret', value: one.hookSecret }] : [],
      },
    };
  }
  // Creating is a POST; updating an existing session is a PUT. This used to be PUT only, on the
  // assumption that the provider answers 422 for a session that is already there - measured 22 Dec
  // on the micro: a PUT for a session that did NOT exist answered 404, so a company pressing link
  // for the first time never got a session and never got a QR. The create is tried first, and the
  // PUT is the fallback for a provider that does answer 422 to a second create.
  let saved = await waFetch(one, fetchImpl, 'POST', '/api/sessions', { ...body });
  if (!saved.ok && saved.code === 'provider_422') {
    saved = await waFetch(one, fetchImpl, 'PUT', `/api/sessions/${encodeURIComponent(one.session)}`, body);
  }
  if (!saved.ok && saved.code !== 'provider_422') {
    await setSessionState(db, companyId, 'failed', { error: saved.code });
    return { state: 'failed', code: saved.code, detail: saved.detail };
  }
  // The provider needs a moment before it has a code to show, and the screen reads the stored row -
  // so asking once, immediately, stores "waiting" with no code and nothing asks again. Measured
  // 22 Dec: the provider listed SCAN_QR_CODE at +20s and +40s while the page showed no code at all.
  // That wait does not belong inside this call. Holding the HTTP request open for it is a request
  // that any proxy, or a phone on a weak network, cuts before the answer arrives - and the person,
  // seeing a button that did nothing, presses it again and starts the session a second time. So the
  // press reads the truth once (a session that is already connected must read connected, not
  // "preparing") and hands the waiting to waitForCode, which fills the row in behind the answer.
  let state = await refreshSession(db, companyId, config, fetchImpl);
  // A session the provider holds in FAILED does not come back from start ("session is already
  // running"); restart is the call that means it, and it is the one a person pressing "link" means.
  if (state.state === 'failed') {
    const restarted = await waFetch(one, fetchImpl, 'POST', `/api/sessions/${encodeURIComponent(one.session)}/restart`);
    if (restarted.ok || restarted.code === 'provider_422') state = await refreshSession(db, companyId, config, fetchImpl);
  }
  if (state.state !== 'waiting_scan' || state.has_qr) return state;
  // Detached on purpose: the wait outlives this request, so it must not keep writing on this
  // request's connection after the answer has gone out.
  return { ...state, preparing: true, ready: detach(() => waitForCode(db, companyId, config, fetchImpl)) };
}

// How long the code is waited for, in the background, and the number is measured, not chosen.
// 22 Dec on the live screen, company 32, twice: no code at +52s and the code at +110s on one
// attempt; no code at +177s on the next. So the provider's start is a variable delay on one vCPU,
// not a failure and not a fixed number. The wait is 240 seconds: the longest we have watched is
// 177, plus room. A shorter wait tells the person there is no code while the provider is still
// making one, and a longer one keeps them looking at a screen for nothing.
// Both numbers are environment-settable so a test does not pay the clock to watch a wait.
export const qrWaitAttempts = () => Number(process.env.QAYD_WA_QR_POLLS ?? 48);
export const qrWaitMs = () => Number(process.env.QAYD_WA_QR_WAIT_MS ?? 5000);
// A plain timer, on purpose: an unref'd one lets a test that awaits this wait hang forever, because
// nothing is left to wake the loop. The suite shortens the interval instead of the timer's nature.
const rest = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// One wait per company at a time. A second press supersedes the first rather than stacking a second
// loop on the same row: the older loop sees it is no longer the current one at its next tick and
// stops without touching the provider. The newest press is the one whose answer the person is
// looking at, so the newest one is the one that writes.
const qrWaits = new Map();
export function waitForCode(db, companyId, config = waConfig(), fetchImpl = fetch) {
  const key = String(companyId);
  const generation = (qrWaits.get(key) || 0) + 1;
  qrWaits.set(key, generation);
  const current = () => qrWaits.get(key) === generation;
  return (async () => {
    let last = null;
    let sawCode = false;
    let restarted = false;
    try {
      for (let attempt = 0; attempt < qrWaitAttempts(); attempt += 1) {
        await rest(qrWaitMs());
        if (!current()) return last;
        // Through withConnection, like the worker: a background write must take its turn with the
        // requests around it. On the single-connection Postgres it would otherwise land in the
        // middle of somebody else's read, which is how a screen shows the wrong company's row.
        last = await withConnection(db, () => refreshSession(db, companyId, config, fetchImpl));
        if (last.has_qr) sawCode = true;
        // A session that dies before it ever showed a code is a cold start, not a person's mistake.
        // Measured on the live box on 23 Dec: SCAN_QR_CODE twice and then FAILED inside 40 seconds,
        // and pressing the button again produced the code in one. The person should not have to press
        // twice because a server was cold, so this restarts once by itself and keeps waiting.
        if (last.state === 'failed' && !sawCode && !restarted) {
          restarted = true;
          const one = { ...config, session: sessionNameFor(companyId) };
          const again = await waFetch(one, fetchImpl, 'POST', `/api/sessions/${encodeURIComponent(one.session)}/restart`);
          if (again.ok || again.code === 'provider_422') continue;
        }
        // The code is in the row, or the session has moved on to connected or failed: either way
        // there is nothing left to wait for.
        if (last.has_qr || last.state !== 'waiting_scan') break;
      }
    } catch {
      // The row keeps whatever the last read wrote. A background wait that throws must not become
      // an unhandled rejection in the server.
    } finally {
      if (current()) qrWaits.delete(key);
    }
    return last;
  })();
}

// One read of the truth: ask the provider what the session is doing, and write that down. The QR
// is fetched only while the session is waiting to be scanned, so a connected company keeps no
// stale code on its screen.
export async function refreshSession(db, companyId, config = waConfig(), fetchImpl = fetch) {
  const one = { ...config, session: sessionNameFor(companyId) };
  if (!providerReady(one)) {
    await setSessionState(db, companyId, 'disconnected', { error: 'provider_not_configured' });
    return { state: 'disconnected', code: 'provider_not_configured' };
  }
  const status = await waFetch(one, fetchImpl, 'GET', `/api/sessions/${encodeURIComponent(one.session)}`);
  if (!status.ok) {
    const failed = status.code === 'provider_unreachable' || String(status.code).startsWith('provider_5');
    // The provider's own words travel with the code. "failed" with nothing after it is a screen that
    // looks like it knows why and does not.
    const reason = status.detail ? `${status.code} ${String(status.detail).slice(0, 200)}` : status.code;
    await setSessionState(db, companyId, failed ? 'failed' : 'disconnected', { error: reason });
    return { state: failed ? 'failed' : 'disconnected', code: status.code, detail: status.detail };
  }
  const payload = status.data || {};
  const rawStatus = String(payload.status || payload.state || '');
  const state = mapProviderStatus(rawStatus);
  if (state === 'failed') {
    // Measured 22 Dec: a session came back failed with last_error null, because the state was read
    // from the provider and the reason was not. The raw status and the body are recorded here, with
    // nothing masked but credentials (the provider's session body carries none).
    const reason = `provider_state:${rawStatus || '(none)'} ${JSON.stringify(payload).slice(0, 240)}`;
    const row = await setSessionState(db, companyId, 'failed', { error: reason });
    return { state: row.state, phone: row.phone, has_qr: false, code: 'provider_state' };
  }
  const phone = String(payload.me?.id || payload.phone || payload.me || payload.wid || '') || null;
  let qr = null;
  if (state === 'waiting_scan') {
    // WAHA draws the code as a PNG when it is asked for an image (format=image, 292x292) and answers
    // { value } when it is asked for the raw code - and the raw value is the QR's content, not a
    // picture. The page needs a picture, so it asks for the image.
    const code = await waFetch(one, fetchImpl, 'GET', `/api/${encodeURIComponent(one.session)}/auth/qr?format=image`);
    if (code.ok) qr = qrDataUrlFrom(code.data);
    // A code the provider sent and we could not read is a fact worth keeping: without it the screen
    // says "the code has not arrived", which blames the wrong side of the wire.
    if (!qr) {
      // Waiting to be scanned with no code on the screen is a state the person has to be able to
      // understand, so the call itself is recorded: which endpoint answered, with what, and how much.
      // Measured 22 Dec: 30 seconds of waiting_scan with no QR and a null reason - the screen knew
      // nothing and said nothing.
      const endpoint = `/api/${one.session}/auth/qr?format=image`;
      const bodySize = code.data ? JSON.stringify(code.data).length : 0;
      const reason = code.ok
        ? `qr_unreadable ${endpoint} ${bodySize}b`
        : `qr_${code.code} ${endpoint}${code.detail ? ` ${String(code.detail).slice(0, 120)}` : ''}`;
      const row = await setSessionState(db, companyId, state, { phone, error: reason });
      return { state: row.state, phone: row.phone, has_qr: false, code: code.ok ? 'qr_unreadable' : code.code };
    }
  }
  const row = await setSessionState(db, companyId, state, { qrDataUrl: qr, phone });
  return { state: row.state, phone: row.phone, has_qr: Boolean(row.qr_data_url) };
}

// Closing a session logs the phone out and leaves the session on the server, waiting. A session
// waiting for a QR that nobody is going to scan is a door left open, so there is a second verb: this
// one deletes it from the provider and puts the local row back to disconnected, which is the truth
// about a company with no session at all.
export async function deleteSession(db, companyId, config = waConfig(), fetchImpl = fetch) {
  const one = { ...config, session: sessionNameFor(companyId) };
  const out = providerReady(one)
    ? await waFetch(one, fetchImpl, 'DELETE', `/api/sessions/${encodeURIComponent(one.session)}`)
    : { ok: false, code: 'provider_not_configured' };
  const row = await setSessionState(db, companyId, 'disconnected', { error: out.ok ? null : out.code });
  return { state: row.state, deleted: Boolean(out.ok), code: out.ok ? null : out.code };
}

export async function closeSession(db, companyId, config = waConfig(), fetchImpl = fetch) {
  const one = { ...config, session: sessionNameFor(companyId) };
  if (providerReady(one)) await waFetch(one, fetchImpl, 'POST', `/api/sessions/${encodeURIComponent(one.session)}/logout`);
  await setSessionState(db, companyId, 'disconnected', {});
  return { state: 'disconnected' };
}

// ---------- the run ----------
// One pass over what is due. Quiet hours postpone instead of dropping, a failure keeps its
// reason and comes back with a longer gap, and a message that keeps failing stops being
// retried instead of hammering the provider forever.
export async function processQueue(db, companyId, { send = sendViaProvider, now = new Date(), limit = 25, config = waConfig() } = {}) {
  await setTenant(db, companyId);
  const due = await db.prepare(`SELECT id, kind, phone, body, attempts FROM wa_messages
                                 WHERE company_id = ? AND status = 'queued' AND next_at <= ?
                                 ORDER BY id LIMIT ?`).all(companyId, now.toISOString(), limit);
  const out = { sent: 0, failed: 0, postponed: 0, waiting: 0 };
  if (!due.length) return out;
  // Nothing leaves without the company's own session being connected. A queued message waits with
  // its reason written down instead of going out from somebody else's phone or failing five times.
  const session = await getSession(db, companyId);
  if (session.state !== 'connected') {
    for (const row of due) {
      await db.prepare(`UPDATE wa_messages SET status = 'waiting_session', error = ? WHERE id = ?`)
        .run(`session_${session.state}`, row.id);
    }
    out.waiting = due.length;
    return out;
  }
  const sessionConfig = { ...config, session: session.session_name };
  if (inQuietHours(now, config.quietFrom, config.quietTo, config.timezone)) {
    const until = quietEndsAt(now, config.quietTo, config.timezone).toISOString();
    for (const row of due) {
      await db.prepare(`UPDATE wa_messages SET next_at = ? WHERE id = ?`).run(until, row.id);
    }
    out.postponed = due.length;
    return out;
  }
  for (const row of due) {
    const result = await send(row, sessionConfig);
    if (result.ok) {
      await db.prepare(`UPDATE wa_messages SET status = 'sent', sent_at = ?, attempts = attempts + 1,
                          provider_ref = ?, error = NULL WHERE id = ?`)
        .run(now.toISOString(), result.ref || '', row.id);
      out.sent += 1;
      continue;
    }
    const attempts = Number(row.attempts) + 1;
    // The row keeps the reason the provider gave, not only the name we gave it. A person reading
    // "provider_unreachable" cannot act on it; "provider_unreachable: The operation was aborted due
    // to timeout" says which of the three things went wrong.
    const why = `${result.code || 'failed'}${result.detail ? `: ${String(result.detail).slice(0, 140)}` : ''}`;
    if (result.code === 'provider_not_configured') {
      await db.prepare(`UPDATE wa_messages SET status = 'waiting_provider', error = ? WHERE id = ?`)
        .run('provider_not_configured', row.id);
      out.waiting += 1;
      continue;
    }
    if (attempts >= MAX_ATTEMPTS) {
      await db.prepare(`UPDATE wa_messages SET status = 'failed', attempts = ?, error = ? WHERE id = ?`)
        .run(attempts, why.slice(0, 240), row.id);
      out.failed += 1;
      continue;
    }
    const backoffMinutes = 2 ** attempts;
    await db.prepare(`UPDATE wa_messages SET attempts = ?, next_at = ?, error = ? WHERE id = ?`)
      .run(attempts, new Date(now.getTime() + backoffMinutes * 60000).toISOString(), why.slice(0, 240), row.id);
    out.failed += 1;
  }
  return out;
}

// The companies the queue walks. The walk is a read above any one tenant, and under the companies
// policy a read with nothing set returns no row at all - so this pass used to find nothing and send
// nothing, silently. The grant is named here, once, and the test that installs the policy calls it.
export async function companiesForQueue(db) {
  await setPlatformListing(db);
  return db.prepare('SELECT id FROM companies ORDER BY id').all();
}

export async function runAllCompanies(db, options = {}) {
  const companies = await companiesForQueue(db);
  const total = { sent: 0, failed: 0, postponed: 0, waiting: 0 };
  for (const c of companies) {
    const one = await processQueue(db, Number(c.id), options);
    for (const k of Object.keys(total)) total[k] += one[k];
  }
  return total;
}

// A message that was waiting for the connection is picked up again as soon as one exists:
// the row keeps its place in the queue instead of being written off.
export async function reviveWaiting(db) {
  const info = await db.prepare(`UPDATE wa_messages SET status = 'queued', next_at = created_at
                                  WHERE status = 'waiting_provider'`).run();
  return Number(info.changes || 0);
}

// A deploy is the one moment the reason a message stopped may be gone: the provider was down, or the
// code that talked to it was. So a message that gave up on an unreachable provider gets one more run
// of attempts, once, at boot. Not on every tick - that would hammer a provider that is really down -
// and not never, which leaves the owner pressing a button the product should have pressed.
// Only the last day, and only sends that never left: an old row is history, and a message the
// provider refused for its own reasons (a bad number, a missing template) is not unreachable and
// comes back unchanged.
export async function reviveUnreachable(db, { now = new Date(), windowHours = 24 } = {}) {
  const since = new Date(now.getTime() - windowHours * 3600 * 1000).toISOString();
  const info = await db.prepare(`UPDATE wa_messages
                                    SET status = 'queued', attempts = 0, next_at = ?, error = NULL
                                  WHERE status = 'failed' AND sent_at IS NULL
                                    AND created_at >= ? AND error LIKE 'provider_unreachable%'`)
    .run(now.toISOString(), since);
  return Number(info.changes || 0);
}

export function startWorker(db, { intervalMs = 60 * 1000, config = waConfig() } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (!providerReady(config)) return;
      // A worker is not a request: there is no connection in scope, and on Postgres every query
      // outside withConnection() is refused because the tenant would be undefined. The queue walks
      // the companies and sets the tenant for each one, so the whole pass runs inside one
      // connection.
      await withConnection(db, () => runAllCompanies(db, { config, now: new Date() }));
    } catch (error) {
      console.error('whatsapp worker:', error && error.code || error && error.message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return { stop: () => clearInterval(timer), tick };
}

// ---------- the webhook ----------
// The provider tells us two things we cannot ask for on a schedule: that the session changed state,
// and that a message arrived. Both are written down as facts on the company's own rows, and the
// session name is what maps a call back to a company - never a company id in the body, which would
// let a caller write into somebody else's books.
// The provider sends a session name and nothing else, so the name has to lead somewhere. It leads
// to the tenant it was written for - and then the row is required to exist with that exact name. The
// row is the record, written when the session was created; the name only says which tenant to ask.
// Reading it without a tenant returns nothing at all under row level security, which is what made
// every call answer unknown_session on production while the tests were green.
export async function companyForSessionName(db, sessionName) {
  const name = String(sessionName || '');
  const m = name.match(/^qayd-c(\d+)$/);
  if (!m) return null;
  const candidate = Number(m[1]);
  await setTenant(db, candidate);
  const row = await db.prepare('SELECT company_id FROM wa_sessions WHERE company_id = ? AND session_name = ?')
    .get(candidate, name);
  return row?.company_id || null;
}

export async function recordInbound(db, companyId, { phone, body, providerRef, now = new Date() }) {
  await setTenant(db, companyId);
  const at = now.toISOString();
  await db.prepare(`INSERT INTO wa_messages (company_id, partner_id, doc_id, kind, lang, phone, body, status, attempts, next_at, created_at, sent_at, provider_ref, error, actor)
    VALUES (?, NULL, NULL, 'inbound', 'ar', ?, ?, 'received', 0, ?, ?, ?, ?, NULL, NULL)`)
    .run(companyId, String(phone || ''), String(body || ''), at, at, at, String(providerRef || ''));
  return { recorded: true };
}

// One entry point for whatever the provider posts. It answers 200 for anything it understood and
// 400 for anything it did not, so the provider can retry the second kind and forget the first.
export async function handleWebhook(db, payload, config = waConfig()) {
  const event = String(payload?.event || payload?.type || '').toLowerCase();
  const session = payload?.session || payload?.payload?.session || '';
  const companyId = await companyForSessionName(db, session);
  if (!companyId) {
    // Said out loud, once per call, with the name that arrived: a silent 202 is a bug nobody can
    // find, and this is the one place where a provider call can be about a session we do not have.
    console.warn(`whatsapp webhook: unknown session "${String(session || '')}" for event "${event || ''}"`);
    return { ok: false, code: 'unknown_session', session: String(session || '') };
  }
  const data = payload?.payload || {};
  if (event.includes('session') || event === 'status') {
    const raw = String(data.status || data.state || '');
    const state = mapProviderStatus(raw);
    // This is who was erasing the reason. Every session.status event the provider sends wrote
    // `error: null` over the row, so a reason recorded by the QR call was gone by the next read -
    // measured 22 Dec: 167 seconds of waiting_scan with a null last_error after the recording was
    // already live. A failure now carries the provider's own words, and a waiting state keeps the
    // reason it already had instead of clearing it.
    let error = null;
    if (state === 'failed') {
      error = `provider_event:${raw || '(none)'} ${JSON.stringify(data).slice(0, 200)}`;
    }
    let qrDataUrl = null;
    if (state === 'waiting_scan') {
      // The same defect as the reason, one field over: this call passed no QR, and setSessionState
      // writes what it is given - so the code the app had just fetched and stored was wiped by the
      // provider's own status event a moment later. Measured 22 Dec: the provider returned a valid
      // 9,760-byte PNG in 145ms while the screen showed no code at all and no reason either.
      const current = await getSession(db, companyId);
      error = current.last_error || null;
      qrDataUrl = current.qr_data_url || null;
    }
    await setSessionState(db, companyId, state, { phone: data.me || data.phone || null, error, qrDataUrl });
    return { ok: true, code: 'session', state };
  }
  if (event === 'message' || event === 'message.any' || event === 'message_any') {
    if (data.fromMe === true) return { ok: true, code: 'outbound_echo' };
    const from = String(data.from || '').replace(/@.*$/, '');
    await recordInbound(db, companyId, { phone: from, body: data.body || '', providerRef: data.id || '' });
    return { ok: true, code: 'inbound' };
  }
  return { ok: true, code: 'ignored', event };
}
