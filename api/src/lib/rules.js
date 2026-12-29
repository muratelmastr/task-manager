'use strict';

// Server-side port of database.rules.json. A request is allowed only if every written path passes.
// canWrite(path, oldRoot, newRoot, me, nowMs): oldRoot/newRoot are the whole tree before/after the
// request (newRoot already contains all writes of the request, like Firebase's newData/root).

const { getAt, splitPath, isObject } = require('./tree');
const {
  isMigrated,
  resolveBoardPermissions,
  taskBoardId,
  timesheetBoardId,
  fallbackBoardIdOf,
} = require('./hierarchy');

const COLLECTIONS = ['users', 'tasks', 'lists', 'taskNumbers', 'details', 'attachments', 'files', 'timesheets', 'assignmentMails', 'comments', 'commentMails', 'logs'];
const MAX_COMMENT = 600;
const DONE = 'Tamamlandı';
const DAY_MS = 86400000;

const isStr = (v, max, min = 0) => typeof v === 'string' && v.length >= min && v.length <= max;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isDate = (v) => typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v);
const has = (o, keys) => isObject(o) && keys.every((k) => o[k] !== undefined && o[k] !== null);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Validates the children of a record that this request changes ($other: false for unknown ones).
function fieldsOk(oldRec, newRec, validators) {
  for (const [k, v] of Object.entries(newRec)) {
    if (isObject(oldRec) && same(oldRec[k], v)) continue; // untouched by this write
    const check = validators[k];
    if (!check || !check(v)) return false;
  }
  return true;
}

function changedFields(oldRec, newRec) {
  const keys = new Set([...Object.keys(isObject(oldRec) ? oldRec : {}), ...Object.keys(isObject(newRec) ? newRec : {})]);
  const out = [];
  for (const k of keys) {
    if (!same(isObject(oldRec) ? oldRec[k] : undefined, isObject(newRec) ? newRec[k] : undefined)) out.push(k);
  }
  return out;
}

function emailForActor(root, me, email) {
  if (email) return String(email).toLowerCase();
  if (!isObject(root) || !isObject(root.users) || !me) return '';
  const u = Object.values(root.users).find((x) => isObject(x) && x.kullaniciAdi === me && x.email);
  return u ? String(u.email).toLowerCase() : '';
}

const TASK_FIELDS = {
  id: (v) => isStr(v, 120),
  boardId: (v) => isStr(v, 64, 1),
  gorev: (v) => isStr(v, 1000),
  alan: (v) => isStr(v, 200),
  sahip: (v) => isStr(v, 200),
  durum: (v) => isStr(v, 200, 1),
  oncelik: (v) => typeof v === 'string' && ['', 'Yüksek', 'Orta', 'Düşük'].includes(v),
  ortam: (v) => isStr(v, 200),
  tamamlanmaTarihi: (v) => v === '' || isDate(v),
  completedAt: (v) => isStr(v, 40),
  createdAt: (v) => isStr(v, 40),
  updatedAt: (v) => isStr(v, 40),
  createdBy: (v) => isStr(v, 120, 1),
  no: (v) => isNum(v) && v >= 1 && v <= 9999999,
  aciklamaVar: (v) => v === true,
  ekSayisi: (v) => isNum(v) && v >= 1 && v <= 1000,
  yorumSayisi: (v) => isNum(v) && v >= 1 && v <= 100000,
};
const COMMENT_FIELDS = {
  yazan: (v) => isStr(v, 120, 1),
  metin: (v) => isStr(v, MAX_COMMENT, 1) && v.trim().length > 0,
  tarih: (v) => isStr(v, 40, 1),
  duzenlenme: (v) => isStr(v, 40, 1),
};
const DETAIL_FIELDS = {
  aciklama: (v) => isStr(v, 3000000), // HTML incl. embedded images (data URIs)
  updatedAt: (v) => isStr(v, 40),
  updatedBy: (v) => isStr(v, 120),
};
const ATTACHMENT_FIELDS = {
  ad: (v) => isStr(v, 255, 1),
  boyut: (v) => isNum(v) && v >= 1 && v <= 10485760,
  tur: (v) => isStr(v, 200),
  yukleyen: (v) => isStr(v, 120, 1),
  yuklenmeTarihi: (v) => isStr(v, 40),
  parca: (v) => isNum(v) && v >= 1 && v <= 40,
};
const TIMESHEET_FIELDS = {
  boardId: (v) => isStr(v, 64, 1),
  gorevId: (v) => isStr(v, 120, 1),
  kullanici: (v) => isStr(v, 120, 1),
  tarih: isDate,
  gun: isNum,
  saat: (v) => isNum(v) && v > 0 && v <= 24 && (v * 4) % 1 === 0,
  not: (v) => isStr(v, 200),
  gorevNo: (v) => isNum(v) && v >= 1,
  gorevAdi: (v) => isStr(v, 1000),
  alan: (v) => isStr(v, 200),
  createdAt: (v) => isStr(v, 40),
  updatedAt: (v) => isStr(v, 40),
};
const MAIL_FIELDS = {
  sahip: (v) => isStr(v, 200, 1),
  at: (v) => isStr(v, 40),
};

function canRead(segs) {
  return segs.length > 0 && COLLECTIONS.includes(segs[0]);
}

function canWrite(path, oldRoot, newRoot, me, nowMs = Date.now(), email = null) {
  const segs = splitPath(path);
  const [coll, key] = segs;
  if (!coll || !key || !me) return false; // no .write at the root or on whole collections
  const oldV = getAt(oldRoot, [coll, key]);
  const newV = getAt(newRoot, [coll, key]);
  const today = nowMs / DAY_MS;
  const migrated = isMigrated(oldRoot) || isMigrated(newRoot);
  const actorEmail = emailForActor(oldRoot, me, email) || emailForActor(newRoot, me, email);
  const permsOn = (root, bid) => (migrated ? resolveBoardPermissions(root, actorEmail, bid) : { view: true, createTask: true, editTask: true, deleteTask: true, comment: true, timesheet: true, manageLists: true });

  switch (coll) {
    case 'tasks': {
      if (newV == null) {
        if (oldV && oldV.durum === DONE) return false;
        if (!oldV) return true;
        return permsOn(oldRoot, taskBoardId(oldRoot, oldV)).deleteTask;
      }
      if (key.length > 120 || !has(newV, ['id', 'gorev', 'durum'])) return false;
      if (oldV && oldV.createdBy !== undefined && newV.createdBy !== oldV.createdBy) return false;
      if (oldV && oldV.no !== undefined && newV.no !== oldV.no) return false;
      if (!fieldsOk(oldV, newV, TASK_FIELDS)) return false;

      const newBid = taskBoardId(newRoot, newV);
      if (migrated && (!isObject(newRoot.boards) || !isObject(newRoot.boards[newBid]))) return false;
      if (!oldV) {
        return permsOn(newRoot, newBid).createTask;
      }
      const oldBid = taskBoardId(oldRoot, oldV);
      const oldPerms = permsOn(oldRoot, oldBid);
      if (oldBid !== newBid) {
        if (!migrated) return false;
        const srcB = oldRoot.boards && oldRoot.boards[oldBid];
        const dstB = newRoot.boards && newRoot.boards[newBid];
        if (!isObject(srcB) || !isObject(dstB) || srcB.orgId !== dstB.orgId) return false;
        return oldPerms.editTask && permsOn(newRoot, newBid).createTask;
      }
      const diff = changedFields(oldV, newV);
      if (!diff.length) return oldPerms.view;
      // Allow comment-only users to sync yorumSayisi (+ updatedAt) when adding/deleting their own comments.
      if (diff.every((f) => f === 'yorumSayisi' || f === 'updatedAt')) return oldPerms.comment || oldPerms.editTask;
      // Allow task creators (without full editTask) to claim the initial task number or save initial desc/attachment counters.
      if (diff.every((f) => f === 'no') && oldV.no === undefined) return oldPerms.editTask || oldPerms.createTask;
      if (oldV.createdBy === me && diff.every((f) => f === 'aciklamaVar' || f === 'ekSayisi' || f === 'updatedAt')) {
        return oldPerms.editTask || oldPerms.createTask;
      }
      return oldPerms.editTask;
    }
    case 'lists': {
      if (!(newV != null && ['alan', 'sahip', 'durum', 'ortam'].includes(key) && isStr(newV, 20000))) return false;
      if (!migrated) return true;
      return permsOn(oldRoot, fallbackBoardIdOf(oldRoot)).manageLists;
    }
    case 'taskNumbers': {
      if (!(oldV === undefined && newV != null && /^[1-9][0-9]{0,6}$/.test(key) && isStr(newV, 120))) return false;
      if (!migrated) return true;
      const t = isObject(newRoot.tasks) ? (newRoot.tasks[newV] || Object.values(newRoot.tasks).find((x) => isObject(x) && x.id === newV)) : null;
      if (isObject(t)) {
        const p = permsOn(newRoot, taskBoardId(newRoot, t));
        return p.createTask || p.editTask;
      }
      return Object.keys(isObject(newRoot.boards) ? newRoot.boards : {}).some((bid) => {
        const p = permsOn(newRoot, bid);
        return p.createTask || p.editTask;
      });
    }
    case 'details': {
      const oldTask = getAt(oldRoot, ['tasks', key]);
      const newTask = getAt(newRoot, ['tasks', key]);
      if (newV == null) {
        if (!oldTask && !newTask) {
          return !migrated || !oldV || oldV.updatedBy === me || oldV.updatedBy === actorEmail
            || Object.keys(isObject(oldRoot.boards) ? oldRoot.boards : {}).some((bid) => permsOn(oldRoot, bid).orgAdmin);
        }
        const p = permsOn(oldRoot, taskBoardId(oldRoot, oldTask || newTask));
        return newTask == null ? p.deleteTask : p.editTask;
      }
      if (!(key.length <= 120 && has(newV, ['aciklama']) && fieldsOk(oldV, newV, DETAIL_FIELDS))) return false;
      if (!migrated) return true;
      const task = newTask || oldTask;
      if (!isObject(task)) {
        // New or duplicated task: the client saves /details/<key> before pushing /tasks/<key>.
        if (oldV != null && oldV.updatedBy !== me && oldV.updatedBy !== actorEmail) return false;
        if (newV.updatedBy !== undefined && newV.updatedBy !== me && newV.updatedBy !== actorEmail) return false;
        return Object.keys(isObject(newRoot.boards) ? newRoot.boards : {}).some((bid) => permsOn(newRoot, bid).createTask);
      }
      const p = permsOn(newRoot, taskBoardId(newRoot, task));
      if (p.editTask) return true;
      // Allow createTask-only users to save description on a newly created task.
      return p.createTask && oldV == null && (!oldTask || task.createdBy === me);
    }
    case 'assignmentMails': {
      if (newV != null && !(key.length <= 120 && has(newV, ['sahip', 'at']) && fieldsOk(oldV, newV, MAIL_FIELDS))) return false;
      if (!migrated) return true;
      const task = getAt(newRoot, ['tasks', key]) || getAt(oldRoot, ['tasks', key]);
      if (!isObject(task)) return newV == null;
      const p = permsOn(newRoot, taskBoardId(newRoot, task));
      return p.editTask || p.createTask || (newV == null && p.deleteTask);
    }
    case 'timesheets': {
      if (oldV == null && newV == null) return true;
      const writeOk = (oldV == null && newV && newV.kullanici === me)
        || (oldV && oldV.kullanici === me && oldV.gun >= today - 31 && (newV == null || newV.kullanici === me));
      if (!writeOk) return false;
      if (newV == null) {
        return !migrated || permsOn(oldRoot, timesheetBoardId(oldRoot, oldV)).timesheet;
      }
      const valid = key.length <= 64 && has(newV, ['gorevId', 'kullanici', 'tarih', 'gun', 'saat'])
        && newV.gun >= today - 31 && newV.gun <= today + 1 && fieldsOk(oldV, newV, TIMESHEET_FIELDS);
      if (!valid) return false;
      if (!migrated) return true;
      const targetBid = timesheetBoardId(newRoot, newV);
      if (!isObject(newRoot.boards) || !isObject(newRoot.boards[targetBid])) return false;
      // If the referenced task exists, ensure boardId matches the task's board.
      const task = isObject(newRoot.tasks)
        ? Object.values(newRoot.tasks).find((t) => isObject(t) && t.id === newV.gorevId)
        : null;
      if (task && newV.boardId && newV.boardId !== taskBoardId(newRoot, task)) return false;
      return permsOn(newRoot, task ? taskBoardId(newRoot, task) : targetBid).timesheet;
    }
    case 'comments': {
      const oldTask = getAt(oldRoot, ['tasks', key]);
      const newTask = getAt(newRoot, ['tasks', key]);
      // $key level: a deleted task takes its comments with it.
      if (newV == null && newTask == null) {
        return !migrated || !oldTask || permsOn(oldRoot, taskBoardId(oldRoot, oldTask)).deleteTask;
      }
      if (segs.length < 3) return false;
      const cid = segs[2];
      const o = getAt(oldRoot, [coll, key, cid]);
      const n = getAt(newRoot, [coll, key, cid]);
      // Everyone writes only their own comments; the author never changes.
      const ok = (o == null && n && n.yazan === me && newTask != null)
        || (o != null && o.yazan === me && (n == null || n.yazan === me));
      if (!ok) return false;
      if (migrated) {
        const task = newTask || oldTask;
        if (!isObject(task) || !permsOn(newRoot, taskBoardId(newRoot, task)).comment) return false;
      }
      if (n == null) return true;
      return cid.length <= 64 && has(n, ['yazan', 'metin', 'tarih']) && (o == null || n.tarih === o.tarih) && fieldsOk(o, n, COMMENT_FIELDS);
    }
    case 'commentMails': {
      // Written by the comment-notify function only; removed together with the task.
      const oldTask = getAt(oldRoot, ['tasks', key]);
      return newV == null && getAt(newRoot, ['tasks', key]) == null
        && (!migrated || !oldTask || permsOn(oldRoot, taskBoardId(oldRoot, oldTask)).deleteTask);
    }
    case 'attachments':
    case 'files': {
      const oldTask = getAt(oldRoot, ['tasks', key]);
      const newTask = getAt(newRoot, ['tasks', key]);
      // $key level: a deleted task takes all of its attachments with it.
      const cascade = newV == null && newTask == null;
      if (cascade) return !migrated || !oldTask || permsOn(oldRoot, taskBoardId(oldRoot, oldTask)).deleteTask;
      if (segs.length < 3) return false;
      const fid = segs[2];
      const o = getAt(oldRoot, [coll, key, fid]);
      const n = getAt(newRoot, [coll, key, fid]);
      if (migrated) {
        const task = newTask || oldTask;
        if (!isObject(task)) return false;
        const p = permsOn(newRoot, taskBoardId(newRoot, task));
        const allowed = p.editTask || (p.createTask && task.createdBy === me && o == null);
        if (!allowed) return false;
      }
      if (coll === 'attachments') {
        const ok = (o == null && n && n.yukleyen === me) || (o != null && n == null && o.yukleyen === me);
        if (!ok) return false;
        if (n == null) return true;
        return fid.length <= 64 && has(n, ['ad', 'boyut', 'yukleyen', 'yuklenmeTarihi', 'parca']) && fieldsOk(o, n, ATTACHMENT_FIELDS);
      }
      const ok = (o == null && n && n.yukleyen === me) || (o != null && o.yukleyen === me);
      if (!ok) return false;
      if (n == null) return true;
      if (fid.length > 64 || !has(n, ['yukleyen']) || !isStr(n.yukleyen, 120) || (o && n.yukleyen !== o.yukleyen)) return false;
      for (const [k, v] of Object.entries(n)) {
        if (k === 'yukleyen') continue;
        if (k !== 'p' || !isObject(v)) return false;
        for (const [i, part] of Object.entries(v)) {
          if (o && o.p && o.p[i] === part) continue;
          if (!/^[0-9]{1,2}$/.test(i) || !isStr(part, 600000)) return false;
        }
      }
      return true;
    }
    default:
      return false; // users, logs, organizations, workspaces, boards are closed here
  }
}

module.exports = { canRead, canWrite, COLLECTIONS, MAX_COMMENT };
