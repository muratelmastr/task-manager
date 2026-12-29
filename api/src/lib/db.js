'use strict';

// Firebase Realtime Database compatible REST handler:
//   GET    <path>.json [?shallow=true | ?orderBy="child"&startAt=..&endAt=..&equalTo=..]
//   PUT    <path>.json   body = value
//   PATCH  <path>.json   body = { "relative/path": value, ... }   (multi-path, atomic)
//   DELETE <path>.json
// Every request is checked against the rules (rules.js). Attachment chunks
// (files/<key>/<fileId>/p/<i>) are stored as separate blobs; everything else lives in db.json.
// Task changes are recorded in logs/<taskKey> by the server (logs.js).

const { splitPath, getAt, setAt, clone, isObject, userKey, encodeKey } = require('./tree');
const { canRead, canWrite } = require('./rules');
const { recordLogs } = require('./logs');
const {
  isMigrated,
  migrateRoot,
  getUser,
  accessibleBoardIds,
  visibleUserKeys,
  taskBoardId,
  timesheetBoardId,
  fallbackBoardIdOf,
  resolveBoardFields,
  assignableUsersForBoard,
  PARAMETRIC_FIELDS,
} = require('./hierarchy');

class DbError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const denied = () => new DbError(403, 'Permission denied');

const isPartsPath = (segs) => segs[0] === 'files' && segs.length >= 4 && segs[3] === 'p';

function parseQueryValue(v) {
  try { return JSON.parse(v); } catch (e) { throw new DbError(400, `Invalid query parameter: ${v}`); }
}

function applyQuery(value, query) {
  if (query.get('shallow') === 'true') {
    return isObject(value) ? Object.fromEntries(Object.keys(value).map((k) => [k, true])) : value;
  }
  if (!query.has('orderBy')) return value;
  const child = parseQueryValue(query.get('orderBy'));
  if (typeof child !== 'string') throw new DbError(400, 'orderBy must be a string');
  const eq = query.has('equalTo') ? parseQueryValue(query.get('equalTo')) : undefined;
  const start = query.has('startAt') ? parseQueryValue(query.get('startAt')) : undefined;
  const end = query.has('endAt') ? parseQueryValue(query.get('endAt')) : undefined;
  const pick = (x, k) => (child === '$key' ? k : child === '$value' ? x : x && x[child]);
  return Object.fromEntries(Object.entries(isObject(value) ? value : {}).filter(([k, x]) => {
    const c = pick(x, k);
    if (eq !== undefined) return c === eq;
    return (start === undefined || c >= start) && (end === undefined || c <= end);
  }));
}

// Splits the request into db.json writes and chunk operations, applies the rules and returns
// { next, puts, clears } where clears are { key, fileId?, keep:Set } prefixes to clean up.
function plan(current, writes, me, nowMs, email = null) {
  const next = clone(current) || {};
  const puts = [];
  const clears = [];
  const partsOf = (key, fileId, p) => {
    for (const [i, data] of Object.entries(isObject(p) ? p : {})) if (typeof data === 'string') puts.push({ key, fileId, i, data });
  };
  for (const [path, value] of writes) {
    const segs = splitPath(path);
    if (segs[0] === 'files') {
      const [, key, fileId, , i] = segs;
      if (isPartsPath(segs)) {
        if (segs.length > 5) throw denied();
        if (segs.length === 5) {
          if (value === null) clears.push({ key, fileId, only: i });
          else if (typeof value === 'string') puts.push({ key, fileId, i, data: value });
          else throw denied();
        } else {
          clears.push({ key, fileId });
          partsOf(key, fileId, value);
        }
      } else if (segs.length === 3) {
        clears.push({ key, fileId });
        if (isObject(value)) partsOf(key, fileId, value.p);
      } else if (segs.length === 2) {
        clears.push({ key });
        for (const [f, node] of Object.entries(isObject(value) ? value : {})) partsOf(key, f, node && node.p);
      } else if (segs.length === 1) {
        throw denied();
      }
    }
    setAt(next, segs, value);
  }
  // Ensure new/updated tasks and timesheets carry boardId in migrated v2 databases.
  if (isMigrated(next)) {
    const fallbackBid = fallbackBoardIdOf(next);
    for (const [path] of writes) {
      const segs = splitPath(path);
      if (segs[0] === 'tasks' && segs[1]) {
        const t = getAt(next, ['tasks', segs[1]]);
        if (isObject(t) && !t.boardId) {
          const prevT = getAt(current, ['tasks', segs[1]]);
          t.boardId = (isObject(prevT) && prevT.boardId) || fallbackBid;
        }
      } else if (segs[0] === 'timesheets' && segs[1]) {
        const e = getAt(next, ['timesheets', segs[1]]);
        if (isObject(e) && !e.boardId) {
          const t = e.gorevId && isObject(next.tasks) ? next.tasks[encodeKey(e.gorevId)] : null;
          e.boardId = (isObject(t) && t.boardId) || fallbackBid;
        }
      }
    }
  }
  for (const [path] of writes) if (!canWrite(path, current, next, me, nowMs, email)) throw denied();
  recordLogs(current || {}, next, writes, me, nowMs);
  // Chunks are not stored in db.json.
  for (const files of Object.values(isObject(next.files) ? next.files : {})) {
    for (const node of Object.values(isObject(files) ? files : {})) if (isObject(node)) delete node.p;
  }
  return { next, puts, clears };
}

const TASK_SCOPED_COLLECTIONS = new Set(['details', 'attachments', 'files', 'comments', 'commentMails', 'assignmentMails', 'logs']);

function createDb({ doc, adapter, now = () => Date.now() }) {
  async function ensureMigrated(r) {
    if (!isObject(r) || !Object.keys(r).length || isMigrated(r)) return r || {};
    return (await doc.update((cur) => (migrateRoot(cur, now()) ? cur : undefined))) || r;
  }

  async function root() {
    const r = (await doc.get()).value || {};
    return ensureMigrated(r);
  }

  async function memberOf(email) {
    const r = await root();
    const user = r.users && r.users[userKey(email)];
    return user && user.kullaniciAdi ? { root: r, user } : null;
  }

  function filterReadValue(r, segs, query, email) {
    const coll = segs[0];
    if (!email || !isMigrated(r)) {
      const v = getAt(r, segs);
      return v === undefined ? null : applyQuery(v, query);
    }

    const myBoards = accessibleBoardIds(r, email);

    if (coll === 'users') {
      const myUsers = visibleUserKeys(r, email);
      if (segs.length === 1) {
        const filtered = {};
        for (const [uk, u] of Object.entries(isObject(r.users) ? r.users : {})) {
          if (myUsers.has(uk)) filtered[uk] = u;
        }
        return applyQuery(filtered, query);
      }
      if (!myUsers.has(segs[1])) throw denied();
      const v = getAt(r, segs);
      return v === undefined ? null : applyQuery(v, query);
    }

    if (coll === 'tasks') {
      if (segs.length === 1) {
        const filtered = {};
        for (const [k, t] of Object.entries(isObject(r.tasks) ? r.tasks : {})) {
          if (isObject(t) && myBoards.has(taskBoardId(r, t))) filtered[k] = t;
        }
        return applyQuery(filtered, query);
      }
      const task = getAt(r, ['tasks', segs[1]]);
      if (isObject(task) && !myBoards.has(taskBoardId(r, task))) throw denied();
      const v = getAt(r, segs);
      return v === undefined ? null : applyQuery(v, query);
    }

    if (TASK_SCOPED_COLLECTIONS.has(coll)) {
      if (segs.length === 1) {
        const filtered = {};
        const src = isObject(r[coll]) ? r[coll] : {};
        for (const [k, val] of Object.entries(src)) {
          const t = isObject(r.tasks) ? r.tasks[k] : null;
          if (isObject(t) && myBoards.has(taskBoardId(r, t))) filtered[k] = val;
        }
        return applyQuery(filtered, query);
      }
      const task = isObject(r.tasks) ? r.tasks[segs[1]] : null;
      if (isObject(task) && !myBoards.has(taskBoardId(r, task))) throw denied();
      if (!isObject(task)) {
        const existing = getAt(r, [coll, segs[1]]);
        const caller = getUser(r, email);
        const ownPendingDetail = coll === 'details' && isObject(existing) && caller
          && (existing.updatedBy === caller.kullaniciAdi || existing.updatedBy === String(email).toLowerCase());
        if (existing !== undefined && !ownPendingDetail) throw denied();
      }
      const v = getAt(r, segs);
      return v === undefined ? null : applyQuery(v, query);
    }

    if (coll === 'timesheets') {
      if (segs.length === 1) {
        const filtered = {};
        for (const [id, entry] of Object.entries(isObject(r.timesheets) ? r.timesheets : {})) {
          if (isObject(entry) && myBoards.has(timesheetBoardId(r, entry))) filtered[id] = entry;
        }
        return applyQuery(filtered, query);
      }
      const entry = getAt(r, ['timesheets', segs[1]]);
      if (isObject(entry) && !myBoards.has(timesheetBoardId(r, entry))) throw denied();
      const v = getAt(r, segs);
      return v === undefined ? null : applyQuery(v, query);
    }

    if (coll === 'taskNumbers') {
      // shallow=true returns only { "<no>": true } for globally unique number allocation (no task info leaked).
      if (segs.length === 1 && query.get('shallow') === 'true') {
        const v = getAt(r, segs);
        return v === undefined ? null : applyQuery(v, query);
      }
      if (segs.length === 1) {
        const filtered = {};
        for (const [no, tid] of Object.entries(isObject(r.taskNumbers) ? r.taskNumbers : {})) {
          const t = isObject(r.tasks) ? (r.tasks[encodeKey(tid)] || r.tasks[tid]) : null;
          if (isObject(t) && myBoards.has(taskBoardId(r, t))) filtered[no] = tid;
        }
        return applyQuery(filtered, query);
      }
      const tid = getAt(r, ['taskNumbers', segs[1]]);
      if (tid !== undefined) {
        const t = isObject(r.tasks) ? (r.tasks[encodeKey(tid)] || r.tasks[tid]) : null;
        if (!isObject(t) || !myBoards.has(taskBoardId(r, t))) throw denied();
      }
      return tid === undefined ? null : tid;
    }

    if (coll === 'lists') {
      const reqBid = query.get('boardId');
      const targetBid = reqBid && myBoards.has(reqBid)
        ? reqBid
        : (myBoards.has(fallbackBoardIdOf(r)) ? fallbackBoardIdOf(r) : [...myBoards][0]);
      if (!targetBid) return segs.length === 1 ? {} : null;
      const fields = resolveBoardFields(r, targetBid, email);
      const out = {
        sahip: assignableUsersForBoard(r, targetBid).join('\n'),
      };
      for (const f of PARAMETRIC_FIELDS) out[f] = fields && fields[f] ? fields[f].values.join('\n') : '';
      if (segs.length === 1) return applyQuery(out, query);
      const v = out[segs[1]];
      return v === undefined ? null : v;
    }

    const v = getAt(r, segs);
    return v === undefined ? null : applyQuery(v, query);
  }

  async function read(segs, query, email = null) {
    const r = await root();
    if (isPartsPath(segs)) {
      const [, key, fileId, , i] = segs;
      if (email && isMigrated(r)) {
        const task = isObject(r.tasks) ? r.tasks[key] : null;
        const myBoards = accessibleBoardIds(r, email);
        if (!isObject(task) || !myBoards.has(taskBoardId(r, task))) throw denied();
      }
      if (segs.length === 5) return adapter.getPart(key, fileId, i);
      if (segs.length > 5) return null;
      const list = await adapter.listParts(key, fileId);
      const out = {};
      for (const x of list) out[x.i] = await adapter.getPart(key, fileId, x.i);
      return Object.keys(out).length ? applyQuery(out, query) : null;
    }
    return filterReadValue(r, segs, query, email);
  }

  async function write(writes, me, email = null) {
    let result;
    const done = new Set();
    await doc.update(async (current) => {
      if (isObject(current) && Object.keys(current).length && !isMigrated(current)) {
        migrateRoot(current, now());
      }
      result = plan(current, writes, me, now(), email);
      // Chunks first, so metadata never points at missing data; repeated on a retry only if new.
      for (const p of result.puts) {
        const id = `${p.key}/${p.fileId}/${p.i}`;
        if (!done.has(id)) { await adapter.putPart(p.key, p.fileId, p.i, p.data); done.add(id); }
      }
      return result.next;
    });
    const kept = new Set(result.puts.map((p) => `${p.key}/${p.fileId}/${p.i}`));
    for (const c of result.clears) {
      const list = c.only !== undefined ? [{ key: c.key, fileId: c.fileId, i: c.only }] : await adapter.listParts(c.key, c.fileId);
      for (const x of list) if (!kept.has(`${x.key}/${x.fileId}/${x.i}`)) await adapter.deletePart(x.key, x.fileId, x.i);
    }
  }

  // req: { method, path, query: URLSearchParams, body: string|undefined, email }
  async function handle(req) {
    try {
      const member = await memberOf(req.email);
      if (!member) throw denied();
      const segs = splitPath(req.path);
      if (req.method === 'GET') {
        if (!canRead(segs)) throw denied();
        return { status: 200, body: await read(segs, req.query || new URLSearchParams(), req.email) };
      }
      let body = null;
      if (req.method !== 'DELETE') {
        try { body = JSON.parse(req.body || 'null'); } catch (e) { throw new DbError(400, 'Invalid data; couldn\'t parse JSON object.'); }
      }
      let writes;
      if (req.method === 'PUT') writes = [[segs.join('/'), body]];
      else if (req.method === 'DELETE') writes = [[segs.join('/'), null]];
      else if (req.method === 'PATCH') {
        if (!isObject(body)) throw new DbError(400, 'PATCH body must be an object');
        writes = Object.entries(body).map(([k, v]) => [[...segs, ...splitPath(k)].join('/'), v]);
      } else throw new DbError(405, 'Method not allowed');
      if (!writes.length) return { status: 200, body };
      await write(writes, member.user.kullaniciAdi, req.email);
      return { status: 200, body: req.method === 'DELETE' ? null : body };
    } catch (err) {
      if (err instanceof DbError) return { status: err.status, body: { error: err.message } };
      throw err;
    }
  }

  return { handle, root, memberOf, read, write, plan, doc };
}

module.exports = { createDb, plan, DbError };
