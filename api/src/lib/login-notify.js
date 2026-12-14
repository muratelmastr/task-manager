'use strict';

// Login notifications: mails configured recipients whenever a watched user signs in
// (password login, password-reset sign-in) or opens the app with a saved session (/login-notify).
// Rules come from the LOGIN_NOTIFY_RULES Function App setting so watched/recipient addresses stay
// out of the repository and browser code:
//   LOGIN_NOTIFY_RULES="watched@example.com:recipient@example.com"
//   Multiple recipients: "watched@example.com:a@example.com,b@example.com"
//   Multiple rules:      "u1@example.com:a@example.com;u2@example.com:b@example.com"
//   ("=" is also accepted in place of ":" between watched address and recipients.)

const crypto = require('crypto');
const { userKey, isObject } = require('./tree');
const { sendMail, buildLoginMail, fullName } = require('./mail');

const looksLikeEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

// Parses LOGIN_NOTIFY_RULES into a null-prototype map { [watchedEmail]: [recipientEmail, ...] }.
// Also accepts an object mapping watched email -> recipient list (string or array) for tests.
function parseLoginNotifyRules(raw, log = {}) {
  const rules = Object.create(null);
  const add = (watched, toList) => {
    const w = String(watched || '').trim().toLowerCase();
    if (!looksLikeEmail(w)) {
      if (log && log.warn) log.warn('Invalid LOGIN_NOTIFY_RULES watched email', watched);
      return;
    }
    const valid = [];
    for (const item of toList) {
      const addr = String(item || '').trim().toLowerCase();
      if (!addr) continue;
      if (!looksLikeEmail(addr)) {
        if (log && log.warn) log.warn('Invalid LOGIN_NOTIFY_RULES recipient email', item);
        continue;
      }
      if (!valid.includes(addr)) valid.push(addr);
    }
    if (!valid.length) {
      if (log && log.warn) log.warn('LOGIN_NOTIFY_RULES entry has no valid recipients', watched);
      return;
    }
    const existing = rules[w] || (rules[w] = []);
    for (const addr of valid) if (!existing.includes(addr)) existing.push(addr);
  };

  if (!raw) return rules;
  if (typeof raw === 'string') {
    for (const entry of raw.split(/[;\r\n]+/)) {
      const line = entry.trim();
      if (!line) continue;
      const sep = line.search(/[:=]/);
      if (sep <= 0) {
        if (log && log.warn) log.warn('Invalid LOGIN_NOTIFY_RULES entry', line);
        continue;
      }
      add(line.slice(0, sep), line.slice(sep + 1).split(','));
    }
    return rules;
  }
  if (isObject(raw)) {
    for (const [w, to] of Object.entries(raw)) {
      add(w, Array.isArray(to) ? to : String(to || '').split(','));
    }
  }
  return rules;
}

// deps: { db, mail (settings or null), appUrl?, loginNotifyRules?, now?, fetchFn?, createTransport?, log? }
// opts: { email, user?, root?, method ('password' | 'reset' | 'session'), eventId? }
// Never throws: a mail failure must not block sign-in or app loading.
async function notifyLogin(deps, { email, user, root, method = 'password', eventId } = {}) {
  const log = (deps && deps.log) || {};
  try {
    const addr = String(email || '').trim().toLowerCase();
    if (!addr) return { status: 'skipped', reason: 'no-email' };
    const rules = (typeof deps.loginNotifyRules === 'string' || isObject(deps.loginNotifyRules))
      ? parseLoginNotifyRules(deps.loginNotifyRules, log)
      : null;
    const recipients = rules && Object.prototype.hasOwnProperty.call(rules, addr) ? rules[addr] : null;
    if (!recipients || !recipients.length) return { status: 'skipped', reason: 'not-watched' };
    if (!deps.mail) {
      if (log.warn) log.warn('login notify skipped: mail not configured', addr);
      return { status: 'skipped', reason: 'mail-not-configured' };
    }

    const dbRoot = isObject(root) ? root : await deps.db.root();
    const users = isObject(dbRoot.users) ? dbRoot.users : {};
    const rawUser = user || users[userKey(addr)];
    if (!isObject(rawUser)) return { status: 'skipped', reason: 'unknown-user' };
    const actor = { ...rawUser, email: rawUser.email || addr };

    const at = new Date(deps.now ? deps.now() : Date.now()).toISOString();
    const id = eventId || crypto.randomUUID();
    const redirected = !!deps.mail.redirectTo;
    const sent = [];
    const failed = [];

    for (const toEmail of recipients) {
      const recUser = users[userKey(toEmail)];
      const recipient = isObject(recUser) ? { ...recUser, email: recUser.email || toEmail } : { email: toEmail };
      const hasRecName = !!(recipient.ad || recipient.soyad || recipient.kullaniciAdi);
      const recipientLabel = hasRecName ? `${fullName(recipient)} <${recipient.email}>` : recipient.email;
      const m = buildLoginMail({ user: actor, recipient, method, at, appUrl: deps.appUrl || '', redirected });
      try {
        await sendMail(deps.mail, {
          to: redirected ? deps.mail.redirectTo : recipient.email,
          toName: redirected ? '' : (hasRecName ? fullName(recipient) : ''),
          subject: redirected ? `[Test → ${recipientLabel}] ${m.subject}` : m.subject,
          html: m.html,
          text: m.text,
          idempotencyKey: `login/${addr}/${toEmail}/${id}`,
        }, deps);
        sent.push(toEmail);
      } catch (err) {
        if (log.warn) log.warn('login notify mail failed', addr, toEmail, err.message);
        failed.push({ to: toEmail, error: err.message });
      }
    }
    return { status: failed.length && !sent.length ? 'failed' : 'sent', sent, failed };
  } catch (err) {
    if (log.warn) log.warn('login notify error', err && err.message ? err.message : err);
    return { status: 'failed', sent: [], failed: [{ error: err && err.message ? err.message : String(err) }] };
  }
}

// POST /login-notify: called once when the app opens with a saved session.
// Always replies { ok: true } for valid members so the browser never learns whether a user is watched.
async function handleLoginNotify(deps, { email }) {
  const member = await deps.db.memberOf(email);
  if (!member) return { status: 403, body: { error: 'Bu hesabın uygulamaya erişimi yok.' } };
  await notifyLogin(deps, { email, user: member.user, root: member.root, method: 'session' });
  return { status: 200, body: { ok: true } };
}

module.exports = { parseLoginNotifyRules, notifyLogin, handleLoginNotify };
