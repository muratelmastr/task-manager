'use strict';

// Task activity log (the "Log" tab of a task). Every /db write that changes a task, its
// description, comments, attachments or time entries appends entries to logs/<taskKey>/<id>,
// in the same atomic update, with the signed-in user and the server time. Clients can only read
// the log (rules.js). Entry: { kim, tarih, tur, islem?, alan?, eski?, yeni? }
//   tur 'olustur'                          task created
//   tur 'alan'  alan, eski, yeni           a task field changed (gorev = title)
//   tur 'aciklama' islem                   description added / changed / removed
//   tur 'yorum' islem, eski?, yeni?        comment added / edited / deleted (text preview)
//   tur 'ek'    islem, eski? | yeni?       attachment added / deleted (file name)
//   tur 'zaman' islem, eski?, yeni?        time entry { saat, tarih, not? } added / changed / deleted
// islem: 'ekle' | 'guncelle' | 'sil'. A deleted task takes its log with it.

const { getAt, splitPath, isObject, encodeKey } = require('./tree');

const FIELDS = ['gorev', 'alan', 'sahip', 'durum', 'oncelik', 'ortam', 'tamamlanmaTarihi', 'boardId'];
const PREVIEW = 200;
const MAX_PER_TASK = 1000;

const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
const preview = (v) => { const s = text(v); return s.length > PREVIEW ? `${s.slice(0, PREVIEW - 1)}…` : s; };

// Same defaults as the client: a missing priority is "Orta", a missing Ortam is "N/A".
function fieldValue(rec, f) {
  const v = rec[f];
  if (f === 'oncelik') return v === undefined || v === null ? 'Orta' : text(v);
  if (f === 'ortam') return text(v) || 'N/A';
  return text(v);
}

const islemOf = (o, n) => (o == null ? 'ekle' : n == null ? 'sil' : 'guncelle');
const children = (root, coll, key) => { const v = getAt(root, [coll, key]); return isObject(v) ? v : {}; };

function timeSummary(e) {
  if (!isObject(e)) return undefined;
  const out = { saat: Number(e.saat) || 0, tarih: text(e.tarih) };
  if (text(e.not)) out.not = preview(e.not);
  return out;
}

// prev/next: the whole tree before/after the request (next is changed in place).
function recordLogs(prev, next, writes, me, nowMs) {
  const add = []; // [taskKey, entry]
  const seen = new Set();
  const tasksTouched = new Set();
  for (const [path] of writes) {
    const [coll, key] = splitPath(path);
    if (!key || seen.has(`${coll}/${key}`)) continue;
    seen.add(`${coll}/${key}`);
    if (coll === 'tasks') {
      tasksTouched.add(key);
      const o = getAt(prev, ['tasks', key]);
      const n = getAt(next, ['tasks', key]);
      if (!isObject(n)) continue;
      if (!isObject(o)) { add.push([key, { tur: 'olustur' }]); continue; }
      for (const f of FIELDS) {
        const a = fieldValue(o, f);
        const b = fieldValue(n, f);
        if (a !== b) add.push([key, { tur: 'alan', alan: f, eski: a, yeni: b }]);
      }
    } else if (coll === 'details') {
      const o = getAt(prev, ['details', key]);
      const n = getAt(next, ['details', key]);
      if (text(o && o.aciklama) !== text(n && n.aciklama)) {
        add.push([key, { tur: 'aciklama', islem: islemOf(text(o && o.aciklama) || null, text(n && n.aciklama) || null) }]);
      }
    } else if (coll === 'comments' || coll === 'attachments') {
      const before = children(prev, coll, key);
      const after = children(next, coll, key);
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const o = isObject(before[id]) ? before[id] : null;
        const n = isObject(after[id]) ? after[id] : null;
        if (coll === 'comments') {
          if (o && n && text(o.metin) === text(n.metin)) continue;
          const e = { tur: 'yorum', islem: islemOf(o, n) };
          if (o) e.eski = preview(o.metin);
          if (n) e.yeni = preview(n.metin);
          add.push([key, e]);
        } else if (!o !== !n) {
          add.push([key, { tur: 'ek', islem: islemOf(o, n), [o ? 'eski' : 'yeni']: text((o || n).ad) }]);
        }
      }
    } else if (coll === 'timesheets') {
      const o = getAt(prev, ['timesheets', key]);
      const n = getAt(next, ['timesheets', key]);
      const oTask = isObject(o) ? text(o.gorevId) : '';
      const nTask = isObject(n) ? text(n.gorevId) : '';
      const a = timeSummary(o);
      const b = timeSummary(n);
      if (oTask && nTask && oTask !== nTask) {
        add.push([encodeKey(oTask), { tur: 'zaman', islem: 'sil', eski: a }]);
        add.push([encodeKey(nTask), { tur: 'zaman', islem: 'ekle', yeni: b }]);
      } else if ((oTask || nTask) && JSON.stringify(a) !== JSON.stringify(b)) {
        const e = { tur: 'zaman', islem: islemOf(a, b) };
        if (a) e.eski = a;
        if (b) e.yeni = b;
        add.push([encodeKey(oTask || nTask), e]);
      }
    }
  }

  // A deleted task takes its log with it.
  if (isObject(next.logs)) {
    for (const key of tasksTouched) if (getAt(next, ['tasks', key]) == null) delete next.logs[key];
    if (!Object.keys(next.logs).length) delete next.logs;
  }

  const tarih = new Date(nowMs).toISOString();
  const stamp = Math.floor(nowMs).toString(36).padStart(9, '0');
  const salt = Math.random().toString(36).slice(2, 7);
  add.forEach(([key, entry], i) => {
    if (!isObject(getAt(next, ['tasks', key]))) return; // e.g. a description written before its task
    if (!isObject(next.logs)) next.logs = {};
    if (!isObject(next.logs[key])) next.logs[key] = {};
    const log = next.logs[key];
    log[`${stamp}-${String(i).padStart(3, '0')}-${salt}`] = { kim: me, tarih, ...entry };
    const ids = Object.keys(log);
    if (ids.length > MAX_PER_TASK) for (const id of ids.sort().slice(0, ids.length - MAX_PER_TASK)) delete log[id];
  });
}

module.exports = { recordLogs };
