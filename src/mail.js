// Sending mail, when the installation has been given a mailbox to send from.
//
// Nothing here holds a secret: the account comes from the environment
// (QAYD_SMTP_HOST, QAYD_SMTP_PORT, QAYD_SMTP_USER, QAYD_SMTP_PASS, QAYD_MAIL_FROM), and an
// installation without them has no sender at all. That state is not an error: the product says
// plainly that the mail will not arrive and shows the link to copy instead of pretending it was
// sent.
const DEFAULTS = { port: 587, secure: false };

export function mailConfig(env = process.env) {
  const port = Number(env.QAYD_SMTP_PORT || DEFAULTS.port);
  return {
    host: String(env.QAYD_SMTP_HOST || '').trim(),
    port: Number.isFinite(port) && port > 0 ? port : DEFAULTS.port,
    // 465 is implicit TLS; 587 starts plain and upgrades. The variable wins when it is set.
    secure: env.QAYD_SMTP_SECURE ? String(env.QAYD_SMTP_SECURE) === '1' || String(env.QAYD_SMTP_SECURE) === 'true' : port === 465,
    user: String(env.QAYD_SMTP_USER || '').trim(),
    pass: String(env.QAYD_SMTP_PASS || ''),
    from: String(env.QAYD_MAIL_FROM || env.QAYD_SMTP_USER || '').trim(),
    fromName: String(env.QAYD_MAIL_FROM_NAME || 'قيد').trim(),
  };
}

// A sender needs a host and a from address. A username without a password is not a sender, and
// neither is a password without a username: both are reported as "not configured" rather than
// failing at the first attempt to send.
export function mailReady(config = mailConfig()) {
  const hasAuth = Boolean(config.user) === Boolean(config.pass);
  return Boolean(config.host && config.from && hasAuth);
}

// Why there is no sender, in the words a person needs to fix it. Never includes a value.
export function mailMissing(config = mailConfig()) {
  const missing = [];
  if (!config.host) missing.push('QAYD_SMTP_HOST');
  if (!config.from) missing.push('QAYD_MAIL_FROM');
  if (Boolean(config.user) !== Boolean(config.pass)) missing.push(config.user ? 'QAYD_SMTP_PASS' : 'QAYD_SMTP_USER');
  return missing;
}

// One send, with a deadline. A mail that hangs must not hang the request that asked for it.
export async function sendMail({ to, subject, text, html }, config = mailConfig()) {
  if (!mailReady(config)) return { ok: false, code: 'mail_not_configured', missing: mailMissing(config) };
  const address = String(to || '').trim();
  if (!address || !address.includes('@')) return { ok: false, code: 'mail_to_invalid' };
  let transport;
  try {
    const { default: nodemailer } = await import('nodemailer');
    transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
    const info = await transport.sendMail({
      from: config.fromName ? `"${config.fromName}" <${config.from}>` : config.from,
      to: address,
      subject: String(subject || '').slice(0, 200),
      text: String(text || ''),
      html: html ? String(html) : undefined,
    });
    return { ok: true, messageId: info && info.messageId ? String(info.messageId) : '' };
  } catch (error) {
    // The provider's own text can name the account, so only the code and a short reason travel.
    const code = error && error.code ? String(error.code) : 'mail_failed';
    return { ok: false, code, detail: String(error && error.message || error).slice(0, 160) };
  } finally {
    if (transport && typeof transport.close === 'function') { try { transport.close(); } catch { /* already closed */ } }
  }
}
