'use strict';

// Task reminders ("Hatırlatıcı Ekle"): a member picks a date and time for a task and gets a mail
// about it then. Reminders are private (everyone lists and deletes only their own) and live in their
// own document, so the minute timer reads a small file instead of db.json:
//   reminders.json { items: { <id>: { id, email, gorevId, zaman (ISO, UTC), not?, createdAt, deneme?, sonraki? } } }
// A sent reminder is removed. A failed send is retried with growing gaps and dropped a day later.
//   GET    /reminders[?task=<id>]   the caller's pending reminders (oldest first)
//   POST   /reminders               { task, zaman, not? } -> { reminder }
//   DELETE /reminders/<id>

const crypto = require('crypto');
const { encodeKey, isObject } = require('./tree');
const { sendMail, buildReminderMail, fullName } = require('./mail');
const { resolveBoardPermissions, accessibleBoardIds, taskBoardId, boardContextLabel } = require('./hierarchy');

const MAX_KEY = 120;
const MAX_NOTE = 200;
const MAX_PER_USER = 100;
const MAX_AHEAD_MS = 366 * 86400000;
const GIVE_UP_MS = 86400000;
const RETRY_MINUTES = [1, 5, 10, 15, 30, 60];

const itemsOf = (doc) => (isObject(doc) && isObject(doc.items) ? doc.items : {});
const own = (items, id, email) => Object.prototype.hasOwnProperty.call(items, id) && isObject(items[id]) && items[id].email === email;
const byTime = (a, b) => Date.parse(a.zaman) - Date.parse(b.zaman);
const view = (r) => ({ id: r.id, gorevId: r.gorevId, zaman: r.zaman, ...(r.not ? { not: r.not } : {}), createdAt: r.createdAt });
const bad = (error) => ({ status: 400, body: { error } });

// deps: { db, remindersDoc, mail (settings or null), now?, log? }
// req: { method, id (after /reminders/), email, body, query: URLSearchParams }
async function handleReminders(deps, { method, id, email, body, query }) {
  const { db, remindersDoc, log = {} } = deps;
  const now = deps.now ? deps.now() : Date.now();
  try {
    const member = await db.memberOf(email);
    if (!member) return { status: 403, body: { error: 'Bu hesabın uygulamaya erişimi yok.' } };
    const me = String(email).toLowerCase();

    if (method === 'GET' && !id) {
      const task = query ? query.get('task') : null;
      const myBoards = accessibleBoardIds(member.root, me);
      const list = Object.values(itemsOf((await remindersDoc.get()).value))
        .filter((r) => {
          if (!isObject(r) || r.email !== me) return false;
          if (task && r.gorevId !== task) return false;
          const t = member.root.tasks && member.root.tasks[encodeKey(r.gorevId)];
          return isObject(t) && myBoards.has(taskBoardId(member.root, t));
        })
        .sort(byTime)
        .map(view);
      return { status: 200, body: { reminders: list } };
    }

    if (method === 'POST' && !id) {
      if (!deps.mail) return { status: 503, body: { error: 'Mail gönderimi yapılandırılmamış.' } };
      const b = isObject(body) ? body : {};
      const taskId = typeof b.task === 'string' ? b.task : '';
      const at = typeof b.zaman === 'string' ? Date.parse(b.zaman) : NaN;
      const note = typeof b.not === 'string' ? b.not.trim() : '';
      if (!taskId || taskId.length > MAX_KEY) return bad('Geçersiz görev.');
      if (!Number.isFinite(at)) return bad('Geçerli bir tarih ve saat seçin.');
      if (at <= now) return bad('Hatırlatma zamanı gelecekte olmalı.');
      if (at > now + MAX_AHEAD_MS) return bad('Hatırlatıcı en fazla 1 yıl sonrası için kurulabilir.');
      if (note.length > MAX_NOTE) return bad(`Not en fazla ${MAX_NOTE} karakter olabilir.`);
      const task = member.root.tasks && member.root.tasks[encodeKey(taskId)];
      if (!isObject(task)) return { status: 404, body: { error: 'Görev bulunamadı.' } };
      if (!resolveBoardPermissions(member.root, me, taskBoardId(member.root, task)).view) {
        return { status: 403, body: { error: 'Bu göreve erişim yetkiniz yok.' } };
      }
      const r = { id: crypto.randomUUID(), email: me, gorevId: taskId, zaman: new Date(at).toISOString(), createdAt: new Date(now).toISOString() };
      if (note) r.not = note;
      let full = false;
      await remindersDoc.update((cur) => {
        if (!isObject(cur.items)) cur.items = {};
        full = Object.values(cur.items).filter((x) => isObject(x) && x.email === me).length >= MAX_PER_USER;
        if (full) return undefined;
        cur.items[r.id] = r;
        return cur;
      });
      if (full) return bad(`En fazla ${MAX_PER_USER} bekleyen hatırlatıcınız olabilir.`);
      return { status: 200, body: { reminder: view(r) } };
    }

    if (method === 'DELETE' && id) {
      let found = false;
      await remindersDoc.update((cur) => {
        found = own(itemsOf(cur), id, me);
        if (!found) return undefined;
        delete cur.items[id];
        return cur;
      });
      return found ? { status: 200, body: { status: 'deleted' } } : { status: 404, body: { error: 'Hatırlatıcı bulunamadı; gönderilmiş veya silinmiş olabilir.' } };
    }

    return { status: 405, body: { error: 'Method not allowed' } };
  } catch (err) {
    if (log.error) log.error('reminders failed', err);
    return { status: 500, body: { error: 'Beklenmeyen hata.' } };
  }
}

// Mails the reminders whose time has come (called every minute by the timer).
// deps: { doc, remindersDoc, mail, appUrl, now?, fetchFn?, createTransport?, log? }
async function runDueReminders(deps) {
  const now = deps.now ? deps.now() : Date.now();
  const log = deps.log || {};
  const report = { sent: [], failed: [], dropped: [] };
  const due = Object.values(itemsOf((await deps.remindersDoc.get()).value))
    .filter((r) => isObject(r) && Date.parse(r.zaman) <= now && !(Date.parse(r.sonraki) > now))
    .sort(byTime);
  if (!due.length) return report;

  const root = (await deps.doc.get()).value || {};
  const users = Object.values(isObject(root.users) ? root.users : {}).filter((u) => isObject(u) && u.kullaniciAdi && u.email);
  const changes = new Map(); // id -> null (remove) | { deneme, sonraki }
  for (const r of due) {
    const user = users.find((u) => String(u.email).toLowerCase() === r.email);
    const task = root.tasks && root.tasks[encodeKey(r.gorevId)];
    const bid = isObject(task) ? taskBoardId(root, task) : '';
    const hasAccess = user && isObject(task) && resolveBoardPermissions(root, user.email, bid).view;
    if (!user || !isObject(task) || !hasAccess) {
      report.dropped.push({ id: r.id, email: r.email, reason: !user ? 'no-user' : !isObject(task) ? 'no-task' : 'no-access' });
      changes.set(r.id, null);
      continue;
    }
    try {
      if (!deps.mail) throw new Error('Mail gönderimi yapılandırılmamış.');
      const redirected = !!deps.mail.redirectTo;
      const owner = task.sahip ? users.find((u) => u.kullaniciAdi === task.sahip) || null : null;
      const link = task.no ? `${deps.appUrl}?gorev=${task.no}` : deps.appUrl;
      const boardLabel = boardContextLabel(root, bid);
      const m = buildReminderMail({ reminder: r, task, user, owner, link, redirected, boardLabel });
      await sendMail(deps.mail, {
        to: redirected ? deps.mail.redirectTo : user.email,
        toName: redirected ? '' : fullName(user),
        subject: redirected ? `[Test → ${fullName(user)} <${user.email}>] ${m.subject}` : m.subject,
        html: m.html,
        text: m.text,
        idempotencyKey: `reminder/${r.id}`,
      }, deps);
      report.sent.push({ id: r.id, email: r.email });
      changes.set(r.id, null);
    } catch (err) {
      if (log.warn) log.warn('reminder mail failed', r.id, err.message);
      if (now - Date.parse(r.zaman) >= GIVE_UP_MS) {
        report.dropped.push({ id: r.id, email: r.email, reason: 'mail-failed', error: err.message });
        changes.set(r.id, null);
      } else {
        const n = (Number(r.deneme) || 0) + 1;
        report.failed.push({ id: r.id, email: r.email, error: err.message });
        changes.set(r.id, { deneme: n, sonraki: new Date(now + RETRY_MINUTES[Math.min(n, RETRY_MINUTES.length) - 1] * 60000).toISOString() });
      }
    }
  }
  await deps.remindersDoc.update((cur) => {
    const items = itemsOf(cur);
    for (const [id, change] of changes) {
      if (!isObject(items[id])) continue; // deleted meanwhile
      if (change === null) delete items[id];
      else Object.assign(items[id], change);
    }
    return cur;
  });
  return report;
}

module.exports = { handleReminders, runDueReminders };
