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
const {
  DEFAULT_ORG_ID,
  isSystemAdmin,
  isOrgAdmin,
  getOrgRole,
  getUserOrgIds,
  sanitizePermInput,
} = require('./hierarchy');

const INVITE_DAYS = 7;
const MAX_NAME = 60;
const MAX_EMAIL = 120;
const USERNAME_RE = /^[\p{L}\p{N}._-]{2,30}$/u;

const bad = (error, status = 400) => ({ status, body: { error } });
const usersOf = (root) => Object.values(isObject(root.users) ? root.users : {}).filter((u) => isObject(u) && u.kullaniciAdi && u.email);
const view = (u, orgMember) => ({
  ad: u.ad || '',
  soyad: u.soyad || '',
  kullaniciAdi: u.kullaniciAdi,
  email: String(u.email).toLowerCase(),
  sira: u.sira || 0,
  ...(u.yonetici === true || u.sistemYoneticisi === true || (orgMember && orgMember.role === 'admin') ? { yonetici: true } : {}),
  ...(u.sistemYoneticisi === true ? { sistemYoneticisi: true } : {}),
  ...(orgMember ? { orgRole: orgMember.role } : {}),
  ...((orgMember && typeof orgMember.atanabilir === 'boolean' ? orgMember.atanabilir : u.atanabilir !== false) === false ? { atanabilir: false } : {}),
});
function listOf(root, orgId) {
  if (orgId && isObject(root.organizations) && isObject(root.organizations[orgId])) {
    const members = isObject(root.organizations[orgId].members) ? root.organizations[orgId].members : {};
    return Object.entries(members)
      .map(([uk, m]) => (isObject(root.users) && isObject(root.users[uk]) ? view(root.users[uk], m) : null))
      .filter(Boolean)
      .sort((a, b) => a.sira - b.sira || a.kullaniciAdi.localeCompare(b.kullaniciAdi, 'tr'));
  }
  return usersOf(root).map((u) => view(u, null)).sort((a, b) => a.sira - b.sira || a.kullaniciAdi.localeCompare(b.kullaniciAdi, 'tr'));
}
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
  if (b.sistemYoneticisi !== undefined && typeof b.sistemYoneticisi !== 'boolean') return 'Geçersiz sistem yöneticisi değeri.';
  if (b.orgRole !== undefined && b.orgRole !== 'admin' && b.orgRole !== 'member') return 'Geçersiz organizasyon rolü.';
  if (b.atanabilir !== undefined && typeof b.atanabilir !== 'boolean') return 'Geçersiz atama yapılabilir değeri.';
  return '';
}

function pickCallerOrgId(root, email, requested) {
  if (requested && isObject(root.organizations) && isObject(root.organizations[requested])) return requested;
  const adminOrgs = getUserOrgIds(root, email).filter((oid) => isOrgAdmin(root, email, oid));
  if (adminOrgs.includes(DEFAULT_ORG_ID)) return DEFAULT_ORG_ID;
  return adminOrgs[0] || (isObject(root.organizations) ? Object.keys(root.organizations)[0] : null);
}

function cleanUserFromOrg(cur, orgId, uk) {
  const org = isObject(cur.organizations) && cur.organizations[orgId];
  if (isObject(org) && isObject(org.members)) delete org.members[uk];
  for (const ws of Object.values(isObject(cur.workspaces) ? cur.workspaces : {})) {
    if (isObject(ws) && ws.orgId === orgId && isObject(ws.permissions)) delete ws.permissions[uk];
  }
  for (const board of Object.values(isObject(cur.boards) ? cur.boards : {})) {
    if (isObject(board) && board.orgId === orgId && isObject(board.permissions)) delete board.permissions[uk];
  }
}

// deps: { db, auth (createAuth), mail (settings or null), appUrl, now?, log?, fetchFn?, createTransport? }
// req: { method, target (e-mail after /users/, may be ''), email (caller), body, query? }
async function handleUsers(deps, { method, target, email, body, query }) {
  const { db, auth, log = {} } = deps;
  try {
    const member = await db.memberOf(email);
    if (!member) return bad('Bu hesabın uygulamaya erişimi yok.', 403);
    const me = String(email).toLowerCase();
    const b = isObject(body) ? body : {};
    const sysAdmin = isSystemAdmin(member.root, me);
    const requestedOrgId = text((query && query.get('orgId')) || b.orgId);
    const scopeOrgId = pickCallerOrgId(member.root, me, requestedOrgId);

    if (requestedOrgId && (!isObject(member.root.organizations) || !isObject(member.root.organizations[requestedOrgId]))) {
      return bad('Organizasyon bulunamadı.', 404);
    }
    const canManage = sysAdmin || (scopeOrgId && isOrgAdmin(member.root, me, scopeOrgId));
    if (!canManage) return bad('Kullanıcıları yalnızca organizasyon veya sistem yöneticileri yönetebilir.', 403);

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

    if (method === 'GET' && !target) {
      return { status: 200, body: { users: listOf(member.root, requestedOrgId || (sysAdmin ? null : scopeOrgId)) } };
    }

    if (method === 'POST' && !target) {
      const addr = text(b.email).toLowerCase();
      const kullaniciAdi = text(b.kullaniciAdi);
      if (!looksLikeEmail(addr) || addr.length > MAX_EMAIL) return bad('Geçerli bir e-posta adresi girin.');
      if (!USERNAME_RE.test(kullaniciAdi)) return bad('Kullanıcı adı 2–30 karakter olmalı; yalnızca harf, rakam, nokta, tire ve alt çizgi içerebilir.');
      const problem = checkNames(b, false) || checkPassword(b);
      if (problem) return bad(problem);
      if (!b.sifreYontemi) return bad('Şifrenin nasıl belirleneceğini seçin.');
      if (b.sifreYontemi === 'davet' && !deps.mail) return bad('Mail gönderimi yapılandırılmamış; şifreyi siz belirleyin.', 503);
      if (b.sistemYoneticisi === true && !sysAdmin) return bad('Sistem yöneticisi yetkisini yalnızca sistem yöneticileri verebilir.', 403);
      const targetOrgId = requestedOrgId || scopeOrgId;
      const orgRole = b.orgRole || (b.yonetici === true ? 'admin' : 'member');
      const makeSysAdmin = sysAdmin && b.sistemYoneticisi === true;
      let user;
      let orgMember = null;
      await db.doc.update((cur) => {
        cur.users = isObject(cur.users) ? cur.users : {};
        const all = usersOf(cur);
        if (cur.users[userKey(addr)]) throw new Reject(409, 'Bu e-posta adresiyle bir kullanıcı zaten var.');
        if (all.some((u) => sameName(u.kullaniciAdi, kullaniciAdi))) throw new Reject(409, `"${kullaniciAdi}" kullanıcı adı kullanımda.`);
        const uk = userKey(addr);
        user = {
          ad: text(b.ad),
          soyad: text(b.soyad),
          kullaniciAdi,
          email: addr,
          sira: Math.max(0, ...all.map((u) => Number(u.sira) || 0)) + 1,
          ...(makeSysAdmin ? { sistemYoneticisi: true, yonetici: true } : orgRole === 'admin' ? { yonetici: true } : {}),
          ...(b.atanabilir === false ? { atanabilir: false } : {}),
        };
        cur.users[uk] = user;
        if (targetOrgId && isObject(cur.organizations) && isObject(cur.organizations[targetOrgId])) {
          const org = cur.organizations[targetOrgId];
          org.members = isObject(org.members) ? org.members : {};
          orgMember = { role: orgRole, ...(b.atanabilir === false ? { atanabilir: false } : {}) };
          org.members[uk] = orgMember;
          // Optional initial workspace/board grant when creating a member from an org context.
          if (orgRole !== 'admin' && b.boardId && isObject(cur.boards) && isObject(cur.boards[b.boardId]) && cur.boards[b.boardId].orgId === targetOrgId) {
            const clean = sanitizePermInput(b.initialPerms, 'board');
            if (clean) {
              cur.boards[b.boardId].permissions = isObject(cur.boards[b.boardId].permissions) ? cur.boards[b.boardId].permissions : {};
              cur.boards[b.boardId].permissions[uk] = clean;
            }
          }
          if (orgRole !== 'admin' && b.workspaceId && isObject(cur.workspaces) && isObject(cur.workspaces[b.workspaceId]) && cur.workspaces[b.workspaceId].orgId === targetOrgId) {
            const clean = sanitizePermInput(b.initialWorkspacePerms, 'workspace');
            if (clean) {
              cur.workspaces[b.workspaceId].permissions = isObject(cur.workspaces[b.workspaceId].permissions) ? cur.workspaces[b.workspaceId].permissions : {};
              cur.workspaces[b.workspaceId].permissions[uk] = clean;
            }
          }
        }
        return cur;
      });
      await auth.forget(addr); // a password left over from an earlier account with this address
      const mailError = await applyPassword(user, true);
      const latest = await db.root();
      return {
        status: 201,
        body: {
          user: view(user, orgMember),
          users: listOf(latest, requestedOrgId || (sysAdmin ? null : scopeOrgId)),
          ...(mailError ? { mailError } : {}),
        },
      };
    }

    if (!target) return bad('Bulunamadı.', 404);
    const addr = target.toLowerCase();
    const key = userKey(addr);
    if (!isObject(member.root.users) || !isObject(member.root.users[key])) return bad('Kullanıcı bulunamadı.', 404);
    const targetOrgId = requestedOrgId || scopeOrgId;
    if (!sysAdmin && (!targetOrgId || getOrgRole(member.root, addr, targetOrgId) === null)) {
      return bad('Bu kullanıcı organizasyonunuza ait değil.', 403);
    }

    if (method === 'PATCH') {
      const problem = checkNames(b, true) || checkPassword(b);
      if (problem) return bad(problem);
      if (b.email !== undefined && text(b.email).toLowerCase() !== addr) return bad('E-posta adresi değiştirilemez.');
      if (b.kullaniciAdi !== undefined && text(b.kullaniciAdi) !== member.root.users[key].kullaniciAdi) return bad('Kullanıcı adı değiştirilemez.');
      if (b.sistemYoneticisi !== undefined && !sysAdmin) return bad('Sistem yöneticisi yetkisini yalnızca sistem yöneticileri değiştirebilir.', 403);
      if (addr === me && (b.yonetici === false || b.orgRole === 'member' || b.sistemYoneticisi === false)) {
        return bad('Kendi yöneticiliğinizi kaldıramazsınız.');
      }
      if (b.sifreYontemi === 'davet' && !deps.mail) return bad('Mail gönderimi yapılandırılmamış; şifreyi siz belirleyin.', 503);
      let user;
      let orgMember = null;
      await db.doc.update((cur) => {
        const u = isObject(cur.users) && isObject(cur.users[key]) ? cur.users[key] : null;
        if (!u) throw new Reject(404, 'Kullanıcı bulunamadı.');
        if (b.ad !== undefined) u.ad = text(b.ad);
        if (b.soyad !== undefined) u.soyad = text(b.soyad);
        if (b.atanabilir === false) u.atanabilir = false;
        else if (b.atanabilir === true) delete u.atanabilir;
        if (sysAdmin && b.sistemYoneticisi !== undefined) {
          if (b.sistemYoneticisi) u.sistemYoneticisi = true;
          else delete u.sistemYoneticisi;
        }
        if (targetOrgId && isObject(cur.organizations) && isObject(cur.organizations[targetOrgId])) {
          const org = cur.organizations[targetOrgId];
          org.members = isObject(org.members) ? org.members : {};
          const existing = isObject(org.members[key]) ? org.members[key] : null;
          if (existing) {
            if (b.orgRole !== undefined) existing.role = b.orgRole;
            else if (b.yonetici !== undefined) existing.role = b.yonetici ? 'admin' : 'member';
            if (b.atanabilir === false) existing.atanabilir = false;
            else if (b.atanabilir === true) delete existing.atanabilir;
            orgMember = { ...existing };
          }
        }
        const anyOrgAdmin = Object.values(isObject(cur.organizations) ? cur.organizations : {})
          .some((o) => isObject(o) && isObject(o.members) && isObject(o.members[key]) && o.members[key].role === 'admin');
        if (u.sistemYoneticisi === true || anyOrgAdmin) u.yonetici = true;
        else delete u.yonetici;
        user = { ...u };
        return cur;
      });
      const mailError = await applyPassword(user, false);
      const latest = await db.root();
      return {
        status: 200,
        body: {
          user: view(user, orgMember),
          users: listOf(latest, requestedOrgId || (sysAdmin ? null : scopeOrgId)),
          ...(mailError ? { mailError } : {}),
        },
      };
    }

    if (method === 'DELETE') {
      if (addr === me) return bad('Kendi hesabınızı silemezsiniz.');
      let removedGlobally = false;
      await db.doc.update((cur) => {
        if (!isObject(cur.users) || !cur.users[key]) return undefined;
        const memberOrgs = Object.values(isObject(cur.organizations) ? cur.organizations : {})
          .filter((o) => isObject(o) && isObject(o.members) && isObject(o.members[key]))
          .map((o) => o.id);
        if (requestedOrgId && memberOrgs.length > 1) {
          // User belongs to other organizations too: detach from requestedOrgId only.
          cleanUserFromOrg(cur, requestedOrgId, key);
          return cur;
        }
        if (!sysAdmin && memberOrgs.some((oid) => !isOrgAdmin(cur, me, oid))) {
          // Caller isn't admin of user's other orgs: detach from caller's org only.
          cleanUserFromOrg(cur, targetOrgId, key);
          return cur;
        }
        for (const oid of Object.keys(isObject(cur.organizations) ? cur.organizations : {})) {
          cleanUserFromOrg(cur, oid, key);
        }
        delete cur.users[key];
        removedGlobally = true;
        return cur;
      });
      if (removedGlobally) await auth.forget(addr);
      return { status: 200, body: { users: listOf(await db.root(), requestedOrgId || (sysAdmin ? null : scopeOrgId)) } };
    }

    return bad('Method not allowed', 405);
  } catch (err) {
    if (err instanceof Reject) return bad(err.message, err.status);
    throw err;
  }
}

module.exports = { handleUsers, INVITE_DAYS };
