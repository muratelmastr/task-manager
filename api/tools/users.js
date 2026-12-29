'use strict';

// Team members (replaces the Firebase console user management).
//
//   set DATA_CONNECTION=<storage connection string>
//   node tools/users.js list
//   node tools/users.js add --email ayse@logosoft.com.tr --ad Ayşe --soyad Yılmaz --kullanici Ayse [--sira 8] [--yonetici] [--atama-yok]
//   node tools/users.js remove --email ayse@logosoft.com.tr
//   node tools/users.js set-admin --email ayse@logosoft.com.tr [--off]
//   node tools/users.js set-assignable --email ayse@logosoft.com.tr [--off]
//   set NEW_PASSWORD=...   &   node tools/users.js set-password --email ayse@logosoft.com.tr
//
// A new member can also set a password with "Şifremi unuttum" on the login screen.
// Managers (yonetici) can add, edit and remove users in the app (Ayarlar > Kullanıcılar).

const { args, storage } = require('./common');
const { userKey, isObject } = require('../src/lib/tree');
const { hashPassword } = require('../src/lib/crypto');
const { DEFAULT_ORG_ID, migrateRoot } = require('../src/lib/hierarchy');

(async () => {
  const a = args();
  const cmd = a._[0];
  const { db, auth } = storage();
  const email = String(a.email || '').trim().toLowerCase();

  if (cmd === 'list') {
    const users = Object.values(((await db.get()).value || {}).users || {});
    const creds = ((await auth.get()).value || {}).users || {};
    users.sort((x, y) => (x.sira || 0) - (y.sira || 0)).forEach((u) => {
      const c = creds[u.email.toLowerCase()];
      console.log(`${String(u.sira || '').padStart(2)}  ${u.kullaniciAdi.padEnd(10)} ${`${u.ad} ${u.soyad}`.padEnd(22)} ${u.email.padEnd(32)} ${c && c.hash ? (c.migratedAt ? 'şifre taşındı' : 'şifre var') : 'henüz giriş yapmadı'}${u.yonetici === true ? '  [yönetici]' : ''}${u.atanabilir === false ? '  [atama dışı]' : ''}`);
    });
    return;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('--email gerekli');

  if (cmd === 'add') {
    if (!a.ad || !a.kullanici) throw new Error('--ad ve --kullanici gerekli');
    await db.update((cur) => {
      migrateRoot(cur);
      cur.users = isObject(cur.users) ? cur.users : {};
      if (Object.values(cur.users).some((u) => u.kullaniciAdi === a.kullanici && u.email !== email)) throw new Error(`Kullanıcı adı kullanımda: ${a.kullanici}`);
      const sira = Number(a.sira) || Math.max(0, ...Object.values(cur.users).map((u) => u.sira || 0)) + 1;
      const uk = userKey(email);
      cur.users[uk] = { ad: String(a.ad), soyad: String(a.soyad || ''), kullaniciAdi: String(a.kullanici), email, sira, ...(a.yonetici ? { yonetici: true, sistemYoneticisi: true } : {}), ...(a['atama-yok'] ? { atanabilir: false } : {}) };
      const orgId = String(a.org || DEFAULT_ORG_ID);
      if (isObject(cur.organizations) && isObject(cur.organizations[orgId])) {
        cur.organizations[orgId].members = isObject(cur.organizations[orgId].members) ? cur.organizations[orgId].members : {};
        cur.organizations[orgId].members[uk] = { role: a.yonetici ? 'admin' : 'member', ...(a['atama-yok'] ? { atanabilir: false } : {}) };
      }
      return cur;
    });
    console.log(`Eklendi: ${email}. Şifre için "Şifremi unuttum" kullanılabilir veya set-password çalıştırın.`);
  } else if (cmd === 'remove') {
    await db.update((cur) => {
      const uk = userKey(email);
      if (cur.users) delete cur.users[uk];
      for (const org of Object.values(isObject(cur.organizations) ? cur.organizations : {})) {
        if (isObject(org) && isObject(org.members)) delete org.members[uk];
      }
      for (const ws of Object.values(isObject(cur.workspaces) ? cur.workspaces : {})) {
        if (isObject(ws) && isObject(ws.permissions)) delete ws.permissions[uk];
      }
      for (const board of Object.values(isObject(cur.boards) ? cur.boards : {})) {
        if (isObject(board) && isObject(board.permissions)) delete board.permissions[uk];
      }
      return cur;
    });
    await auth.update((cur) => { if (cur.users) delete cur.users[email]; return cur; });
    console.log(`Kaldırıldı: ${email} (görevleri ve zaman girişleri korunur).`);
  } else if (cmd === 'set-admin') {
    let found = false;
    await db.update((cur) => {
      migrateRoot(cur);
      const uk = userKey(email);
      const u = isObject(cur.users) && cur.users[uk];
      if (!isObject(u)) return undefined;
      found = true;
      if (a.off) { delete u.yonetici; delete u.sistemYoneticisi; }
      else { u.yonetici = true; u.sistemYoneticisi = true; }
      const orgId = String(a.org || DEFAULT_ORG_ID);
      if (isObject(cur.organizations) && isObject(cur.organizations[orgId]) && isObject(cur.organizations[orgId].members) && isObject(cur.organizations[orgId].members[uk])) {
        cur.organizations[orgId].members[uk].role = a.off ? 'member' : 'admin';
      }
      return cur;
    });
    if (!found) throw new Error(`Kullanıcı bulunamadı: ${email}`);
    console.log(`${email}: ${a.off ? 'yöneticilik kaldırıldı' : 'artık yönetici'}.`);
  } else if (cmd === 'set-assignable') {
    let found = false;
    await db.update((cur) => {
      const u = isObject(cur.users) && cur.users[userKey(email)];
      if (!isObject(u)) return undefined;
      found = true;
      if (a.off) u.atanabilir = false; else delete u.atanabilir;
      return cur;
    });
    if (!found) throw new Error(`Kullanıcı bulunamadı: ${email}`);
    console.log(`${email}: ${a.off ? 'atama dışına alındı' : 'atama yapılabilir yapıldı'}.`);
  } else if (cmd === 'set-password') {
    const pw = process.env.NEW_PASSWORD || '';
    if (pw.length < 6) throw new Error('NEW_PASSWORD ortam değişkeni (en az 6 karakter) gerekli');
    const hash = await hashPassword(pw);
    await auth.update((cur) => {
      cur.users = isObject(cur.users) ? cur.users : {};
      const r = cur.users[email] || {};
      cur.users[email] = { ...r, hash, ver: (r.ver || 0) + 1, failed: 0, lockedUntil: 0, updatedAt: new Date().toISOString() };
      return cur;
    });
    console.log(`Şifre ayarlandı: ${email} (açık oturumları kapatıldı).`);
  } else {
    throw new Error('Komut: list | add | remove | set-admin | set-assignable | set-password');
  }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
