'use strict';

// User management (Ayarlar > Kullanıcılar). Only managers (/users/<key>/yonetici = true) may call it;
// the first manager is set with tools/users.js. /users stays read-only through the /db API.
//   GET    /users                 -> { users }
//   POST   /users                 { email, ad, soyad?, kullaniciAdi, yonetici?, atanabilir?, sifreYontemi, sifre? } -> { user, users, mailError? }
//   PATCH  /users/<email>         { ad?, soyad?, yonetici?, atanabilir?, sifreYontemi?, sifre? }                   -> { user, users, mailError? }
//   DELETE /users/<email>                                                                            -> { users }
// sifreYontemi: 'davet' mails a link to set the password (valid INVITE_DAYS days),
//               'belirle' sets the password given in sifre (signs out the user's open sessions).
// The e-mail and the user name can't be changed: tasks, comments and time entries refer to them.
// Removing a user keeps their tasks, comments and time entries.

const { userKey, isObject } = require('./tree');
const { sendMail, buildInviteMail } = require('./mail');
const { MIN_PASSWORD, looksLikeEmail } = require('./auth');

const INVITE_DAYS = 7;
const MAX_NAME = 60;
const MAX_EMAIL = 120;
const USERNAME_RE = /^[\p{L}\p{N}._-]{2,30}$/u;

const bad = (error, status = 400) => ({ status, body: { error } });
const usersOf = (root) => Object.values(isObject(root.users) ? root.users : {}).filter((u) => isObject(u) && u.kullaniciAdi && u.email);
const view = (u) => ({ ad: u.ad || '', soyad: u.soyad || '', kullaniciAdi: u.kullaniciAdi, email: String(u.email).toLowerCase(), sira: u.sira || 0, ...(u.yonetici === true ? { yonetici: true } : {}), ...(u.atanabilir === false ? { atanabilir: false } : {}) });
const listOf = (root) => usersOf(root).map(view).sort((a, b) => a.sira - b.sira || a.kullaniciAdi.localeCompare(b.kullaniciAdi, 'tr'));
const sameName = (a, b) => String(a).toLocaleLowerCase('tr') === String(b).toLocaleLowerCase('tr');
const text = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

class Reject extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function checkPassword(b) {
  if (b.sifreYontemi === 'belirle') {
    if (typeof b.sifre !== 'string' || b.sifre.length < MIN_PASSWORD) return `Şifre en az ${MIN_PASSWORD} karakter olmalı.`;
    if (b.sifre.length > 200) return 'Şifre en fazla 200 karakter olabilir.';
  } else if (b.sifreYontemi !== 'davet' && b.sifreYontemi !== undefined && b.sifreYontemi !== '') {
    return 'Geçersiz şifre yöntemi.';
  }
  return '';
}

function checkNames(b, partial) {
  if (!partial || b.ad !== undefined) {
    const ad = text(b.ad);
    if (!ad) return 'Ad gerekli.';
    if (ad.length > MAX_NAME) return `Ad en fazla ${MAX_NAME} karakter olabilir.`;
  }
  if (b.soyad !== undefined && text(b.soyad).length > MAX_NAME) return `Soyad en fazla ${MAX_NAME} karakter olabilir.`;
  if (b.yonetici !== undefined && typeof b.yonetici !== 'boolean') return 'Geçersiz yönetici değeri.';
  if (b.atanabilir !== undefined && typeof b.atanabilir !== 'boolean') return 'Geçersiz atama yapılabilir değeri.';
  return '';
}

// deps: { db, auth (createAuth), mail (settings or null), appUrl, now?, log?, fetchFn?, createTransport? }
// req: { method, target (e-mail after /users/, may be ''), email (caller), body }
async function handleUsers(deps, { method, target, email, body }) {
  const { db, auth, log = {} } = deps;
  try {
    const member = await db.memberOf(email);
    if (!member) return bad('Bu hesabın uygulamaya erişimi yok.', 403);
    if (member.user.yonetici !== true) return bad('Kullanıcıları yalnızca yöneticiler yönetebilir.', 403);
    const me = String(email).toLowerCase();
    const b = isObject(body) ? body : {};

    // Sends the password link; returns '' or the reason it couldn't be sent (the change itself stays).
    async function mailLink(user, isNew) {
      try {
        const token = await auth.issuePasswordLink(user.email, INVITE_DAYS * 86400000);
        const link = `${deps.appUrl}?sifre=${encodeURIComponent(token)}`;
        const m = buildInviteMail({ user, inviter: member.user, link, days: INVITE_DAYS, isNew });
        await sendMail(deps.mail, { to: user.email, toName: [user.ad, user.soyad].filter(Boolean).join(' '), subject: m.subject, html: m.html, text: m.text, idempotencyKey: `invite/${token}` }, deps);
        return '';
      } catch (err) {
        if (log.warn) log.warn('invite mail failed', err.message);
        return err.message || 'Mail gönderilemedi.';
      }
    }

    async function applyPassword(user, isNew) {
      if (b.sifreYontemi === 'belirle') { await auth.setPassword(user.email, b.sifre); return ''; }
      if (b.sifreYontemi === 'davet') return mailLink(user, isNew);
      return '';
    }

    if (method === 'GET' && !target) return { status: 200, body: { users: listOf(member.root) } };

    if (method === 'POST' && !target) {
      const addr = text(b.email).toLowerCase();
      const kullaniciAdi = text(b.kullaniciAdi);
      if (!looksLikeEmail(addr) || addr.length > MAX_EMAIL) return bad('Geçerli bir e-posta adresi girin.');
      if (!USERNAME_RE.test(kullaniciAdi)) return bad('Kullanıcı adı 2–30 karakter olmalı; yalnızca harf, rakam, nokta, tire ve alt çizgi içerebilir.');
      const problem = checkNames(b, false) || checkPassword(b);
      if (problem) return bad(problem);
      if (!b.sifreYontemi) return bad('Şifrenin nasıl belirleneceğini seçin.');
      if (b.sifreYontemi === 'davet' && !deps.mail) return bad('Mail gönderimi yapılandırılmamış; şifreyi siz belirleyin.', 503);
      let user;
      await db.doc.update((cur) => {
        cur.users = isObject(cur.users) ? cur.users : {};
        const all = usersOf(cur);
        if (cur.users[userKey(addr)]) throw new Reject(409, 'Bu e-posta adresiyle bir kullanıcı zaten var.');
        if (all.some((u) => sameName(u.kullaniciAdi, kullaniciAdi))) throw new Reject(409, `"${kullaniciAdi}" kullanıcı adı kullanımda.`);
        user = {
          ad: text(b.ad),
          soyad: text(b.soyad),
          kullaniciAdi,
          email: addr,
          sira: Math.max(0, ...all.map((u) => Number(u.sira) || 0)) + 1,
          ...(b.yonetici === true ? { yonetici: true } : {}),
          ...(b.atanabilir === false ? { atanabilir: false } : {}),
        };
        cur.users[userKey(addr)] = user;
        return cur;
      });
      await auth.forget(addr); // a password left over from an earlier account with this address
      const mailError = await applyPassword(user, true);
      return { status: 201, body: { user: view(user), users: listOf(await db.root()), ...(mailError ? { mailError } : {}) } };
    }

    if (!target) return bad('Bulunamadı.', 404);
    const addr = target.toLowerCase();
    const key = userKey(addr);
    if (!isObject(member.root.users) || !isObject(member.root.users[key])) return bad('Kullanıcı bulunamadı.', 404);

    if (method === 'PATCH') {
      const problem = checkNames(b, true) || checkPassword(b);
      if (problem) return bad(problem);
      if (b.email !== undefined && text(b.email).toLowerCase() !== addr) return bad('E-posta adresi değiştirilemez.');
      if (b.kullaniciAdi !== undefined && text(b.kullaniciAdi) !== member.root.users[key].kullaniciAdi) return bad('Kullanıcı adı değiştirilemez.');
      if (addr === me && b.yonetici === false) return bad('Kendi yöneticiliğinizi kaldıramazsınız.');
      if (b.sifreYontemi === 'davet' && !deps.mail) return bad('Mail gönderimi yapılandırılmamış; şifreyi siz belirleyin.', 503);
      let user;
      await db.doc.update((cur) => {
        const u = isObject(cur.users) && isObject(cur.users[key]) ? cur.users[key] : null;
        if (!u) throw new Reject(404, 'Kullanıcı bulunamadı.');
        if (b.ad !== undefined) u.ad = text(b.ad);
        if (b.soyad !== undefined) u.soyad = text(b.soyad);
        if (b.yonetici === true) u.yonetici = true;
        else if (b.yonetici === false) delete u.yonetici;
        if (b.atanabilir === false) u.atanabilir = false;
        else if (b.atanabilir === true) delete u.atanabilir;
        user = { ...u };
        return cur;
      });
      const mailError = await applyPassword(user, false);
      return { status: 200, body: { user: view(user), users: listOf(await db.root()), ...(mailError ? { mailError } : {}) } };
    }

    if (method === 'DELETE') {
      if (addr === me) return bad('Kendi hesabınızı silemezsiniz.');
      await db.doc.update((cur) => {
        if (!isObject(cur.users) || !cur.users[key]) return undefined;
        delete cur.users[key];
        return cur;
      });
      await auth.forget(addr);
      return { status: 200, body: { users: listOf(await db.root()) } };
    }

    return bad('Method not allowed', 405);
  } catch (err) {
    if (err instanceof Reject) return bad(err.message, err.status);
    throw err;
  }
}

module.exports = { handleUsers, INVITE_DAYS };
