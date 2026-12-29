'use strict';

// Structure, permission, and scoped parametric list management API (/api/structure/*):
//   GET    /structure
//   POST   /structure/orgs                              { ad }
//   PATCH  /structure/orgs/:orgId                       { ad }
//   DELETE /structure/orgs/:orgId
//   PUT    /structure/orgs/:orgId/members/:email        { role: 'admin'|'member', atanabilir? }
//   DELETE /structure/orgs/:orgId/members/:email
//   PUT    /structure/orgs/:orgId/parametric/:field     { enabledMode?, workspaceIds?, boardIds?, valueScope?, values?, rename? }
//   POST   /structure/workspaces                        { orgId, ad, aciklama? }
//   PATCH  /structure/workspaces/:wsId                  { ad?, aciklama?, sira? }
//   DELETE /structure/workspaces/:wsId
//   PUT    /structure/workspaces/:wsId/permissions/:email { perms }
//   PUT    /structure/workspaces/:wsId/lists/:field     { values: string[]|null, rename? }
//   POST   /structure/boards                            { workspaceId, ad, aciklama? }
//   PATCH  /structure/boards/:boardId                   { ad?, aciklama?, sira?, varsayilan? }
//   DELETE /structure/boards/:boardId
//   PUT    /structure/boards/:boardId/permissions/:email { perms }
//   PUT    /structure/boards/:boardId/lists/:field      { values: string[]|null, rename? }

const crypto = require('crypto');
const { userKey, isObject } = require('./tree');
const {
  DEFAULT_BOARD_ID,
  DONE,
  DEFAULT_ORTAM,
  PARAMETRIC_FIELDS,
  ENABLED_MODES,
  VALUE_SCOPES,
  sameText,
  normalizeListValues,
  defaultParametric,
  normalizeParametricConfig,
  sanitizePermInput,
  getUser,
  isSystemAdmin,
  getOrgRole,
  isOrgAdmin,
  isOrgMember,
  getUserOrgIds,
  resolveWorkspacePermissions,
  resolveBoardPermissions,
  accessibleBoardIds,
  accessibleWorkspaceIds,
  resolveBoardFields,
  boardsUsingList,
  assignableUsersForBoard,
  taskBoardId,
  timesheetBoardId,
} = require('./hierarchy');

const MAX_NAME = 80;
const MAX_DESC = 300;
const MAX_LIST_VALUES = 200;
const MAX_VALUE_LEN = 200;

const text = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const bad = (error, status = 400) => ({ status, body: { error } });
const shortId = (prefix) => `${prefix}-${crypto.randomBytes(6).toString('hex')}`;

class Reject extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function userSummary(u, orgMember) {
  const atanabilir = orgMember && typeof orgMember.atanabilir === 'boolean'
    ? orgMember.atanabilir
    : u.atanabilir !== false;
  return {
    ad: u.ad || '',
    soyad: u.soyad || '',
    kullaniciAdi: u.kullaniciAdi,
    email: String(u.email).toLowerCase(),
    sira: Number(u.sira) || 0,
    atanabilir,
    orgRole: orgMember ? orgMember.role : null,
    ...(u.sistemYoneticisi === true ? { sistemYoneticisi: true } : {}),
  };
}

function orgMembersList(root, org) {
  const users = isObject(root.users) ? root.users : {};
  const members = isObject(org.members) ? org.members : {};
  const out = [];
  for (const [uk, m] of Object.entries(members)) {
    const u = users[uk];
    if (!isObject(u) || !u.kullaniciAdi || !u.email) continue;
    out.push(userSummary(u, m));
  }
  return out.sort((a, b) => a.sira - b.sira || a.kullaniciAdi.localeCompare(b.kullaniciAdi, 'tr'));
}

function permMapForView(root, rawPerms) {
  if (!isObject(rawPerms)) return {};
  const users = isObject(root.users) ? root.users : {};
  const out = {};
  for (const [uk, p] of Object.entries(rawPerms)) {
    const u = users[uk];
    if (!isObject(u) || !u.email || !isObject(p)) continue;
    out[String(u.email).toLowerCase()] = { ...p };
  }
  return out;
}

function countTasksInBoards(root, boardIds) {
  const set = new Set(boardIds);
  let tasks = 0;
  for (const t of Object.values(isObject(root.tasks) ? root.tasks : {})) {
    if (isObject(t) && set.has(taskBoardId(root, t))) tasks += 1;
  }
  let timesheets = 0;
  for (const e of Object.values(isObject(root.timesheets) ? root.timesheets : {})) {
    if (isObject(e) && set.has(timesheetBoardId(root, e))) timesheets += 1;
  }
  return { tasks, timesheets };
}

function countFieldUsage(root, boardIds, field, value) {
  const set = new Set(boardIds);
  let n = 0;
  for (const t of Object.values(isObject(root.tasks) ? root.tasks : {})) {
    if (!isObject(t) || !set.has(taskBoardId(root, t))) continue;
    const v = field === 'ortam' ? (text(t.ortam) || DEFAULT_ORTAM) : text(t[field]);
    if (v === value) n += 1;
  }
  return n;
}

// Keep legacy root.lists synced with the default board's resolved lists so old tooling stays coherent.
function syncLegacyLists(root) {
  const boardId = isObject(root.boards) && isObject(root.boards[DEFAULT_BOARD_ID])
    ? DEFAULT_BOARD_ID
    : (isObject(root.boards) ? Object.keys(root.boards)[0] : null);
  if (!boardId) return;
  const fields = resolveBoardFields(root, boardId, null);
  if (!fields) return;
  root.lists = isObject(root.lists) ? root.lists : {};
  for (const f of PARAMETRIC_FIELDS) {
    root.lists[f] = fields[f].values.join('\n');
  }
}

function buildStructureView(root, email) {
  const meUser = getUser(root, email);
  if (!meUser) return null;
  const sysAdmin = isSystemAdmin(root, email);
  const myOrgIds = getUserOrgIds(root, email);
  const myWsIds = accessibleWorkspaceIds(root, email);
  const myBoardIds = accessibleBoardIds(root, email);

  const organizations = myOrgIds.map((oid) => {
    const org = root.organizations[oid];
    const orgAdmin = isOrgAdmin(root, email, oid);
    const parametric = {};
    for (const f of PARAMETRIC_FIELDS) {
      parametric[f] = normalizeParametricConfig(f, isObject(org.parametric) ? org.parametric[f] : null);
    }
    return {
      id: org.id,
      ad: org.ad,
      sira: Number(org.sira) || 0,
      myRole: orgAdmin ? 'admin' : (getOrgRole(root, email, oid) || 'member'),
      canManageOrg: orgAdmin,
      parametric,
      members: orgMembersList(root, org),
    };
  });

  const workspaces = Object.values(isObject(root.workspaces) ? root.workspaces : {})
    .filter((ws) => isObject(ws) && myOrgIds.includes(ws.orgId) && myWsIds.has(ws.id))
    .sort((a, b) => (a.sira || 0) - (b.sira || 0) || text(a.ad).localeCompare(text(b.ad), 'tr'))
    .map((ws) => {
      const myPerms = resolveWorkspacePermissions(root, email, ws.id);
      const lists = {};
      if (isObject(ws.lists)) {
        for (const f of PARAMETRIC_FIELDS) {
          if (Array.isArray(ws.lists[f])) lists[f] = [...ws.lists[f]];
        }
      }
      return {
        id: ws.id,
        orgId: ws.orgId,
        ad: ws.ad,
        aciklama: ws.aciklama || '',
        sira: Number(ws.sira) || 0,
        myPerms,
        lists,
        ...(myPerms.canManageWorkspace ? { permissions: permMapForView(root, ws.permissions) } : {}),
      };
    });

  const boards = Object.values(isObject(root.boards) ? root.boards : {})
    .filter((b) => isObject(b) && myOrgIds.includes(b.orgId) && myBoardIds.has(b.id))
    .sort((a, b) => (a.sira || 0) - (b.sira || 0) || text(a.ad).localeCompare(text(b.ad), 'tr'))
    .map((b) => {
      const myPerms = resolveBoardPermissions(root, email, b.id);
      const lists = {};
      if (isObject(b.lists)) {
        for (const f of PARAMETRIC_FIELDS) {
          if (Array.isArray(b.lists[f])) lists[f] = [...b.lists[f]];
        }
      }
      return {
        id: b.id,
        orgId: b.orgId,
        workspaceId: b.workspaceId,
        ad: b.ad,
        aciklama: b.aciklama || '',
        varsayilan: b.varsayilan === true,
        sira: Number(b.sira) || 0,
        myPerms,
        fields: resolveBoardFields(root, b.id, email),
        assignableUsers: assignableUsersForBoard(root, b.id),
        lists,
        ...(myPerms.canManageBoard ? { permissions: permMapForView(root, b.permissions) } : {}),
      };
    });

  // System admins can also see all global users so they can assign an existing user to another org.
  const allUsers = sysAdmin
    ? Object.values(isObject(root.users) ? root.users : {})
      .filter((u) => isObject(u) && u.kullaniciAdi && u.email)
      .map((u) => ({
        ad: u.ad || '',
        soyad: u.soyad || '',
        kullaniciAdi: u.kullaniciAdi,
        email: String(u.email).toLowerCase(),
        sira: Number(u.sira) || 0,
        atanabilir: u.atanabilir !== false,
        ...(u.sistemYoneticisi === true ? { sistemYoneticisi: true } : {}),
      }))
      .sort((a, b) => a.sira - b.sira || a.kullaniciAdi.localeCompare(b.kullaniciAdi, 'tr'))
    : undefined;

  return {
    me: {
      email: String(meUser.email).toLowerCase(),
      kullaniciAdi: meUser.kullaniciAdi,
      ad: meUser.ad || '',
      soyad: meUser.soyad || '',
      sistemYoneticisi: sysAdmin,
      yonetici: sysAdmin || organizations.some((o) => o.canManageOrg),
    },
    organizations,
    workspaces,
    boards,
    ...(allUsers ? { allUsers } : {}),
  };
}

function validateValuesArray(field, rawValues) {
  if (!Array.isArray(rawValues)) throw new Reject(400, 'Liste değerleri dizi olmalıdır.');
  if (rawValues.length > MAX_LIST_VALUES) throw new Reject(400, `En fazla ${MAX_LIST_VALUES} değer eklenebilir.`);
  const cleaned = [];
  for (const raw of rawValues) {
    const v = text(raw);
    if (!v) continue;
    if (v.length > MAX_VALUE_LEN) throw new Reject(400, `Değer en fazla ${MAX_VALUE_LEN} karakter olabilir.`);
    if (cleaned.some((x) => sameText(x, v))) throw new Reject(400, `"${v}" listede birden fazla kez geçiyor.`);
    cleaned.push(v);
  }
  if (field === 'durum') {
    const open = cleaned.filter((v) => !sameText(v, DONE));
    if (!open.length) throw new Reject(400, '"Tamamlandı" dışında en az bir durum değeri bulunmalıdır.');
    return [...open, DONE];
  }
  if (field === 'ortam') {
    return [DEFAULT_ORTAM, ...cleaned.filter((v) => !sameText(v, DEFAULT_ORTAM))];
  }
  return cleaned;
}

// Applies a list update (and optional rename) while verifying removed values aren't used by tasks
// on affected boards and updating affected tasks atomically on rename.
function applyListUpdate(cur, orgId, level, targetId, field, currentValues, body, nowIso) {
  const affectedBoardIds = boardsUsingList(cur, orgId, level, targetId, field);
  let nextValues = null;

  if (body.rename && isObject(body.rename)) {
    const from = text(body.rename.from);
    const to = text(body.rename.to);
    if (!from || !to) throw new Reject(400, 'Yeniden adlandırma için eski ve yeni değer gerekli.');
    if (to.length > MAX_VALUE_LEN) throw new Reject(400, `Değer en fazla ${MAX_VALUE_LEN} karakter olabilir.`);
    if ((field === 'durum' && sameText(from, DONE)) || (field === 'ortam' && sameText(from, DEFAULT_ORTAM))) {
      throw new Reject(400, `"${from}" sabit değerdir ve yeniden adlandırılamaz.`);
    }
    const idx = currentValues.indexOf(from);
    if (idx < 0) throw new Reject(404, `"${from}" listede bulunamadı.`);
    if (currentValues.some((v, i) => i !== idx && sameText(v, to))) {
      throw new Reject(400, `"${to}" zaten listede var.`);
    }
    nextValues = [...currentValues];
    nextValues[idx] = to;
    nextValues = validateValuesArray(field, nextValues);
    // Atomically update tasks on boards governed by this list.
    const set = new Set(affectedBoardIds);
    for (const t of Object.values(isObject(cur.tasks) ? cur.tasks : {})) {
      if (!isObject(t) || !set.has(taskBoardId(cur, t))) continue;
      if (t[field] === from) {
        t[field] = to;
        t.updatedAt = nowIso;
      }
    }
    return nextValues;
  }

  if (body.values === null) {
    if (level === 'org') throw new Reject(400, 'Organizasyon varsayılan listesi boşaltılamaz.');
    return null;
  }

  nextValues = validateValuesArray(field, body.values);
  // Check if any removed value is still used by a task on affected boards.
  for (const oldVal of currentValues) {
    if (nextValues.includes(oldVal)) continue;
    const used = countFieldUsage(cur, affectedBoardIds, field, oldVal);
    if (used > 0) {
      throw new Reject(409, `"${oldVal}" ${used} görevde kullanılıyor. Önce bu görevlerin değerini değiştirin.`);
    }
  }
  return nextValues;
}

// deps: { db, now? }
// req: { method, rest (path after /structure), email, body }
async function handleStructure(deps, { method, rest, email, body }) {
  const { db } = deps;
  const nowMs = deps.now ? deps.now() : Date.now();
  const ts = new Date(nowMs).toISOString();

  try {
    const member = await db.memberOf(email);
    if (!member) return bad('Bu hesabın uygulamaya erişimi yok.', 403);
    const me = String(email).toLowerCase();
    const b = isObject(body) ? body : {};

    const rawSegs = String(rest || '').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    const segs = [];
    for (const s of rawSegs) {
      try { segs.push(decodeURIComponent(s)); } catch (e) { return bad('Geçersiz adres.'); }
    }

    // GET /structure
    if (method === 'GET' && segs.length === 0) {
      return { status: 200, body: buildStructureView(member.root, me) };
    }

    // ---------- Organizations ----------
    // POST /structure/orgs
    if (method === 'POST' && segs.length === 1 && segs[0] === 'orgs') {
      if (!isSystemAdmin(member.root, me)) return bad('Yeni organizasyon yalnızca sistem yöneticileri tarafından oluşturulabilir.', 403);
      const ad = text(b.ad);
      if (!ad || ad.length > MAX_NAME) return bad(`Organizasyon adı 1–${MAX_NAME} karakter olmalı.`);
      let created;
      await db.doc.update((cur) => {
        if (!isSystemAdmin(cur, me)) throw new Reject(403, 'Yetkiniz yok.');
        cur.organizations = isObject(cur.organizations) ? cur.organizations : {};
        const all = Object.values(cur.organizations).filter(isObject);
        if (all.some((o) => sameText(o.ad, ad))) throw new Reject(409, `"${ad}" adında bir organizasyon zaten var.`);
        const id = shortId('org');
        const wsId = shortId('ws');
        const boardId = shortId('board');
        const sira = Math.max(0, ...all.map((o) => Number(o.sira) || 0)) + 1;
        created = {
          id,
          ad,
          sira,
          createdAt: ts,
          updatedAt: ts,
          members: { [userKey(me)]: { role: 'admin' } },
          parametric: defaultParametric(null, true),
        };
        cur.organizations[id] = created;
        // Create a starter workspace & default board so the org is immediately usable.
        cur.workspaces = isObject(cur.workspaces) ? cur.workspaces : {};
        cur.workspaces[wsId] = {
          id: wsId,
          orgId: id,
          ad: text(b.workspaceAd) || 'Genel',
          aciklama: '',
          sira: 1,
          createdAt: ts,
          updatedAt: ts,
          permissions: {},
        };
        cur.boards = isObject(cur.boards) ? cur.boards : {};
        cur.boards[boardId] = {
          id: boardId,
          orgId: id,
          workspaceId: wsId,
          ad: text(b.boardAd) || 'Ana Board',
          aciklama: '',
          varsayilan: true,
          sira: 1,
          createdAt: ts,
          updatedAt: ts,
          permissions: {},
        };
        return cur;
      });
      return { status: 201, body: { id: created.id, structure: buildStructureView(await db.root(), me) } };
    }

    // PATCH /structure/orgs/:orgId
    if (method === 'PATCH' && segs.length === 2 && segs[0] === 'orgs') {
      const orgId = segs[1];
      if (!isOrgAdmin(member.root, me, orgId)) return bad('Organizasyonu yalnızca organizasyon yöneticileri düzenleyebilir.', 403);
      const ad = text(b.ad);
      if (!ad || ad.length > MAX_NAME) return bad(`Organizasyon adı 1–${MAX_NAME} karakter olmalı.`);
      await db.doc.update((cur) => {
        const org = isObject(cur.organizations) && cur.organizations[orgId];
        if (!isObject(org)) throw new Reject(404, 'Organizasyon bulunamadı.');
        if (!isOrgAdmin(cur, me, orgId)) throw new Reject(403, 'Yetkiniz yok.');
        if (Object.values(cur.organizations).some((o) => isObject(o) && o.id !== orgId && sameText(o.ad, ad))) {
          throw new Reject(409, `"${ad}" adında bir organizasyon zaten var.`);
        }
        org.ad = ad;
        org.updatedAt = ts;
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // DELETE /structure/orgs/:orgId
    if (method === 'DELETE' && segs.length === 2 && segs[0] === 'orgs') {
      const orgId = segs[1];
      if (!isSystemAdmin(member.root, me)) return bad('Organizasyonu yalnızca sistem yöneticileri silebilir.', 403);
      await db.doc.update((cur) => {
        if (!isSystemAdmin(cur, me)) throw new Reject(403, 'Yetkiniz yok.');
        if (!isObject(cur.organizations) || !isObject(cur.organizations[orgId])) throw new Reject(404, 'Organizasyon bulunamadı.');
        if (Object.keys(cur.organizations).length <= 1) throw new Reject(400, 'Son organizasyon silinemez.');
        const orgBoardIds = Object.values(isObject(cur.boards) ? cur.boards : {})
          .filter((x) => isObject(x) && x.orgId === orgId)
          .map((x) => x.id);
        const used = countTasksInBoards(cur, orgBoardIds);
        if (used.tasks > 0 || used.timesheets > 0) {
          throw new Reject(409, `Bu organizasyonda ${used.tasks} görev ve ${used.timesheets} zaman girişi var; içinde veri bulunan organizasyon silinemez.`);
        }
        for (const bid of orgBoardIds) delete cur.boards[bid];
        for (const ws of Object.values(isObject(cur.workspaces) ? cur.workspaces : {})) {
          if (isObject(ws) && ws.orgId === orgId) delete cur.workspaces[ws.id];
        }
        delete cur.organizations[orgId];
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // PUT / DELETE /structure/orgs/:orgId/members/:email
    if ((method === 'PUT' || method === 'DELETE') && segs.length === 4 && segs[0] === 'orgs' && segs[2] === 'members') {
      const orgId = segs[1];
      const targetEmail = segs[3].toLowerCase();
      if (!isOrgAdmin(member.root, me, orgId)) return bad('Organizasyon üyelerini yalnızca organizasyon yöneticileri yönetebilir.', 403);
      const uk = userKey(targetEmail);
      await db.doc.update((cur) => {
        const org = isObject(cur.organizations) && cur.organizations[orgId];
        if (!isObject(org)) throw new Reject(404, 'Organizasyon bulunamadı.');
        if (!isOrgAdmin(cur, me, orgId)) throw new Reject(403, 'Yetkiniz yok.');
        if (!isObject(cur.users) || !isObject(cur.users[uk])) throw new Reject(404, 'Kullanıcı bulunamadı.');
        org.members = isObject(org.members) ? org.members : {};
        if (method === 'DELETE') {
          if (targetEmail === me && !isSystemAdmin(cur, me)) throw new Reject(400, 'Kendinizi organizasyondan çıkaramazsınız.');
          delete org.members[uk];
          // Clean up workspace & board permissions in this org for the removed member.
          for (const ws of Object.values(isObject(cur.workspaces) ? cur.workspaces : {})) {
            if (isObject(ws) && ws.orgId === orgId && isObject(ws.permissions)) delete ws.permissions[uk];
          }
          for (const board of Object.values(isObject(cur.boards) ? cur.boards : {})) {
            if (isObject(board) && board.orgId === orgId && isObject(board.permissions)) delete board.permissions[uk];
          }
          org.updatedAt = ts;
          return cur;
        }
        const role = b.role === 'admin' ? 'admin' : b.role === 'member' ? 'member' : null;
        if (!role) throw new Reject(400, 'Rol "admin" veya "member" olmalıdır.');
        if (targetEmail === me && role !== 'admin' && !isSystemAdmin(cur, me)) {
          throw new Reject(400, 'Kendi organizasyon yöneticiliğinizi kaldıramazsınız.');
        }
        const existing = isObject(org.members[uk]) ? org.members[uk] : {};
        const nextMember = { role };
        if (typeof b.atanabilir === 'boolean') nextMember.atanabilir = b.atanabilir;
        else if (typeof existing.atanabilir === 'boolean') nextMember.atanabilir = existing.atanabilir;
        org.members[uk] = nextMember;
        org.updatedAt = ts;
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // PUT /structure/orgs/:orgId/parametric/:field
    if (method === 'PUT' && segs.length === 4 && segs[0] === 'orgs' && segs[2] === 'parametric') {
      const orgId = segs[1];
      const field = segs[3];
      if (!PARAMETRIC_FIELDS.includes(field)) return bad('Geçersiz parametrik alan.');
      if (!isOrgAdmin(member.root, me, orgId)) return bad('Organizasyon parametrik alanlarını yalnızca organizasyon yöneticileri yönetebilir.', 403);
      await db.doc.update((cur) => {
        const org = isObject(cur.organizations) && cur.organizations[orgId];
        if (!isObject(org)) throw new Reject(404, 'Organizasyon bulunamadı.');
        if (!isOrgAdmin(cur, me, orgId)) throw new Reject(403, 'Yetkiniz yok.');
        org.parametric = isObject(org.parametric) ? org.parametric : defaultParametric(null, false);
        const curCfg = normalizeParametricConfig(field, org.parametric[field]);
        const nextCfg = { ...curCfg };

        if (b.enabledMode !== undefined) {
          if (field === 'durum') {
            nextCfg.enabledMode = 'org';
          } else {
            if (!ENABLED_MODES.includes(b.enabledMode)) throw new Reject(400, 'Geçersiz geçerlilik kapsamı.');
            nextCfg.enabledMode = b.enabledMode;
          }
        }
        if (b.workspaceIds !== undefined) {
          if (!Array.isArray(b.workspaceIds)) throw new Reject(400, 'workspaceIds dizi olmalı.');
          const validWs = new Set(Object.values(isObject(cur.workspaces) ? cur.workspaces : {})
            .filter((w) => isObject(w) && w.orgId === orgId).map((w) => w.id));
          nextCfg.workspaceIds = [...new Set(b.workspaceIds.map(text).filter((id) => validWs.has(id)))];
        }
        if (b.boardIds !== undefined) {
          if (!Array.isArray(b.boardIds)) throw new Reject(400, 'boardIds dizi olmalı.');
          const validBoards = new Set(Object.values(isObject(cur.boards) ? cur.boards : {})
            .filter((x) => isObject(x) && x.orgId === orgId).map((x) => x.id));
          nextCfg.boardIds = [...new Set(b.boardIds.map(text).filter((id) => validBoards.has(id)))];
        }
        if (b.valueScope !== undefined) {
          if (!VALUE_SCOPES.includes(b.valueScope)) throw new Reject(400, 'Geçersiz liste yönetim seviyesi.');
          nextCfg.valueScope = b.valueScope;
        }
        if (b.values !== undefined || b.rename !== undefined) {
          nextCfg.values = applyListUpdate(cur, orgId, 'org', orgId, field, curCfg.values, b, ts);
        }
        org.parametric[field] = nextCfg;
        org.updatedAt = ts;
        syncLegacyLists(cur);
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // ---------- Workspaces ----------
    // POST /structure/workspaces
    if (method === 'POST' && segs.length === 1 && segs[0] === 'workspaces') {
      const orgId = text(b.orgId);
      const ad = text(b.ad);
      const aciklama = text(b.aciklama);
      if (!orgId) return bad('Organizasyon gerekli.');
      if (!isOrgAdmin(member.root, me, orgId)) return bad('Yeni çalışma alanı yalnızca organizasyon yöneticileri tarafından oluşturulabilir.', 403);
      if (!ad || ad.length > MAX_NAME) return bad(`Çalışma alanı adı 1–${MAX_NAME} karakter olmalı.`);
      if (aciklama.length > MAX_DESC) return bad(`Açıklama en fazla ${MAX_DESC} karakter olabilir.`);
      let wsId;
      let boardId = null;
      await db.doc.update((cur) => {
        if (!isObject(cur.organizations) || !isObject(cur.organizations[orgId])) throw new Reject(404, 'Organizasyon bulunamadı.');
        if (!isOrgAdmin(cur, me, orgId)) throw new Reject(403, 'Yetkiniz yok.');
        cur.workspaces = isObject(cur.workspaces) ? cur.workspaces : {};
        const siblings = Object.values(cur.workspaces).filter((w) => isObject(w) && w.orgId === orgId);
        if (siblings.some((w) => sameText(w.ad, ad))) throw new Reject(409, `"${ad}" adında bir çalışma alanı zaten var.`);
        wsId = shortId('ws');
        const sira = Math.max(0, ...siblings.map((w) => Number(w.sira) || 0)) + 1;
        cur.workspaces[wsId] = { id: wsId, orgId, ad, aciklama, sira, createdAt: ts, updatedAt: ts, permissions: {} };
        // Optionally create a starter board when requested (default true if initialBoardAd provided).
        const firstBoard = text(b.initialBoardAd);
        if (firstBoard) {
          if (firstBoard.length > MAX_NAME) throw new Reject(400, `Board adı en fazla ${MAX_NAME} karakter olabilir.`);
          cur.boards = isObject(cur.boards) ? cur.boards : {};
          boardId = shortId('board');
          cur.boards[boardId] = {
            id: boardId,
            orgId,
            workspaceId: wsId,
            ad: firstBoard,
            aciklama: '',
            varsayilan: true,
            sira: 1,
            createdAt: ts,
            updatedAt: ts,
            permissions: {},
          };
        }
        return cur;
      });
      return { status: 201, body: { id: wsId, boardId, structure: buildStructureView(await db.root(), me) } };
    }

    // PATCH /structure/workspaces/:wsId
    if (method === 'PATCH' && segs.length === 2 && segs[0] === 'workspaces') {
      const wsId = segs[1];
      const wp = resolveWorkspacePermissions(member.root, me, wsId);
      if (!wp.canManageWorkspace) return bad('Bu çalışma alanını düzenleme yetkiniz yok.', 403);
      await db.doc.update((cur) => {
        const ws = isObject(cur.workspaces) && cur.workspaces[wsId];
        if (!isObject(ws)) throw new Reject(404, 'Çalışma alanı bulunamadı.');
        if (!resolveWorkspacePermissions(cur, me, wsId).canManageWorkspace) throw new Reject(403, 'Yetkiniz yok.');
        if (b.ad !== undefined) {
          const ad = text(b.ad);
          if (!ad || ad.length > MAX_NAME) throw new Reject(400, `Çalışma alanı adı 1–${MAX_NAME} karakter olmalı.`);
          const dup = Object.values(cur.workspaces).some((w) => isObject(w) && w.orgId === ws.orgId && w.id !== wsId && sameText(w.ad, ad));
          if (dup) throw new Reject(409, `"${ad}" adında bir çalışma alanı zaten var.`);
          ws.ad = ad;
        }
        if (b.aciklama !== undefined) {
          const aciklama = text(b.aciklama);
          if (aciklama.length > MAX_DESC) throw new Reject(400, `Açıklama en fazla ${MAX_DESC} karakter olabilir.`);
          ws.aciklama = aciklama;
        }
        if (typeof b.sira === 'number' && Number.isFinite(b.sira)) ws.sira = b.sira;
        ws.updatedAt = ts;
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // DELETE /structure/workspaces/:wsId
    if (method === 'DELETE' && segs.length === 2 && segs[0] === 'workspaces') {
      const wsId = segs[1];
      const ws0 = isObject(member.root.workspaces) && member.root.workspaces[wsId];
      if (!isObject(ws0)) return bad('Çalışma alanı bulunamadı.', 404);
      if (!isOrgAdmin(member.root, me, ws0.orgId)) return bad('Çalışma alanını yalnızca organizasyon yöneticileri silebilir.', 403);
      await db.doc.update((cur) => {
        const ws = isObject(cur.workspaces) && cur.workspaces[wsId];
        if (!isObject(ws)) throw new Reject(404, 'Çalışma alanı bulunamadı.');
        if (!isOrgAdmin(cur, me, ws.orgId)) throw new Reject(403, 'Yetkiniz yok.');
        const orgWorkspaces = Object.values(cur.workspaces).filter((w) => isObject(w) && w.orgId === ws.orgId);
        if (orgWorkspaces.length <= 1) throw new Reject(400, 'Organizasyondaki son çalışma alanı silinemez.');
        const wsBoards = Object.values(isObject(cur.boards) ? cur.boards : {}).filter((x) => isObject(x) && x.workspaceId === wsId);
        const used = countTasksInBoards(cur, wsBoards.map((x) => x.id));
        if (used.tasks > 0 || used.timesheets > 0) {
          throw new Reject(409, `Bu çalışma alanındaki board'larda ${used.tasks} görev ve ${used.timesheets} zaman girişi var; veri içeren çalışma alanı silinemez.`);
        }
        for (const x of wsBoards) delete cur.boards[x.id];
        delete cur.workspaces[wsId];
        // Clean up parametric workspaceIds/boardIds references.
        const org = cur.organizations && cur.organizations[ws.orgId];
        if (isObject(org) && isObject(org.parametric)) {
          const removedBoardIds = new Set(wsBoards.map((x) => x.id));
          for (const f of PARAMETRIC_FIELDS) {
            if (!isObject(org.parametric[f])) continue;
            if (Array.isArray(org.parametric[f].workspaceIds)) {
              org.parametric[f].workspaceIds = org.parametric[f].workspaceIds.filter((id) => id !== wsId);
            }
            if (Array.isArray(org.parametric[f].boardIds)) {
              org.parametric[f].boardIds = org.parametric[f].boardIds.filter((id) => !removedBoardIds.has(id));
            }
          }
        }
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // PUT /structure/workspaces/:wsId/permissions/:email
    if (method === 'PUT' && segs.length === 4 && segs[0] === 'workspaces' && segs[2] === 'permissions') {
      const wsId = segs[1];
      const targetEmail = segs[3].toLowerCase();
      if (!resolveWorkspacePermissions(member.root, me, wsId).canManageWorkspace) {
        return bad('Bu çalışma alanının yetkilerini düzenleme yetkiniz yok.', 403);
      }
      const uk = userKey(targetEmail);
      await db.doc.update((cur) => {
        const ws = isObject(cur.workspaces) && cur.workspaces[wsId];
        if (!isObject(ws)) throw new Reject(404, 'Çalışma alanı bulunamadı.');
        const callerWp = resolveWorkspacePermissions(cur, me, wsId);
        if (!callerWp.canManageWorkspace) throw new Reject(403, 'Yetkiniz yok.');
        if (!isOrgMember(cur, targetEmail, ws.orgId)) throw new Reject(400, 'Kullanıcı bu organizasyonun üyesi değil.');
        if (isOrgAdmin(cur, targetEmail, ws.orgId)) throw new Reject(400, 'Organizasyon yöneticileri tüm çalışma alanlarında tam yetkiye sahiptir.');
        const clean = sanitizePermInput(b.perms === undefined ? b : b.perms, 'workspace');
        if (targetEmail === me && !callerWp.orgAdmin && (!clean || clean.wsAdmin !== true)) {
          throw new Reject(400, 'Kendi çalışma alanı yöneticiliğinizi kaldıramazsınız.');
        }
        ws.permissions = isObject(ws.permissions) ? ws.permissions : {};
        if (clean === null) delete ws.permissions[uk];
        else ws.permissions[uk] = clean;
        ws.updatedAt = ts;
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // PUT /structure/workspaces/:wsId/lists/:field
    if (method === 'PUT' && segs.length === 4 && segs[0] === 'workspaces' && segs[2] === 'lists') {
      const wsId = segs[1];
      const field = segs[3];
      if (!PARAMETRIC_FIELDS.includes(field)) return bad('Geçersiz parametrik alan.');
      if (!resolveWorkspacePermissions(member.root, me, wsId).canManageWorkspace) {
        return bad('Bu çalışma alanının listelerini düzenleme yetkiniz yok.', 403);
      }
      await db.doc.update((cur) => {
        const ws = isObject(cur.workspaces) && cur.workspaces[wsId];
        if (!isObject(ws)) throw new Reject(404, 'Çalışma alanı bulunamadı.');
        if (!resolveWorkspacePermissions(cur, me, wsId).canManageWorkspace) throw new Reject(403, 'Yetkiniz yok.');
        const org = cur.organizations && cur.organizations[ws.orgId];
        if (!isObject(org)) throw new Reject(404, 'Organizasyon bulunamadı.');
        const cfg = normalizeParametricConfig(field, isObject(org.parametric) ? org.parametric[field] : null);
        if (cfg.valueScope !== 'workspace' && cfg.valueScope !== 'custom') {
          throw new Reject(403, 'Bu alan organizasyon ayarında workspace bazında düzenlemeye kapalı.');
        }
        const currentValues = isObject(ws.lists) && Array.isArray(ws.lists[field])
          ? normalizeListValues(field, ws.lists[field], cfg.values)
          : cfg.values;
        const nextValues = applyListUpdate(cur, ws.orgId, 'workspace', wsId, field, currentValues, b, ts);
        ws.lists = isObject(ws.lists) ? ws.lists : {};
        if (nextValues === null) delete ws.lists[field];
        else ws.lists[field] = nextValues;
        if (!Object.keys(ws.lists).length) delete ws.lists;
        ws.updatedAt = ts;
        syncLegacyLists(cur);
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // ---------- Boards ----------
    // POST /structure/boards
    if (method === 'POST' && segs.length === 1 && segs[0] === 'boards') {
      const wsId = text(b.workspaceId);
      const ad = text(b.ad);
      const aciklama = text(b.aciklama);
      if (!wsId) return bad('Çalışma alanı gerekli.');
      if (!resolveWorkspacePermissions(member.root, me, wsId).canManageWorkspace) {
        return bad('Bu çalışma alanında yeni board oluşturma yetkiniz yok.', 403);
      }
      if (!ad || ad.length > MAX_NAME) return bad(`Board adı 1–${MAX_NAME} karakter olmalı.`);
      if (aciklama.length > MAX_DESC) return bad(`Açıklama en fazla ${MAX_DESC} karakter olabilir.`);
      let boardId;
      await db.doc.update((cur) => {
        const ws = isObject(cur.workspaces) && cur.workspaces[wsId];
        if (!isObject(ws)) throw new Reject(404, 'Çalışma alanı bulunamadı.');
        if (!resolveWorkspacePermissions(cur, me, wsId).canManageWorkspace) throw new Reject(403, 'Yetkiniz yok.');
        cur.boards = isObject(cur.boards) ? cur.boards : {};
        const siblings = Object.values(cur.boards).filter((x) => isObject(x) && x.workspaceId === wsId);
        if (siblings.some((x) => sameText(x.ad, ad))) throw new Reject(409, `"${ad}" adında bir board zaten var.`);
        boardId = shortId('board');
        const sira = Math.max(0, ...siblings.map((x) => Number(x.sira) || 0)) + 1;
        cur.boards[boardId] = {
          id: boardId,
          orgId: ws.orgId,
          workspaceId: wsId,
          ad,
          aciklama,
          varsayilan: siblings.length === 0,
          sira,
          createdAt: ts,
          updatedAt: ts,
          permissions: {},
        };
        return cur;
      });
      return { status: 201, body: { id: boardId, structure: buildStructureView(await db.root(), me) } };
    }

    // PATCH /structure/boards/:boardId
    if (method === 'PATCH' && segs.length === 2 && segs[0] === 'boards') {
      const boardId = segs[1];
      if (!resolveBoardPermissions(member.root, me, boardId).canManageBoard) {
        return bad('Bu board\'u düzenleme yetkiniz yok.', 403);
      }
      await db.doc.update((cur) => {
        const board = isObject(cur.boards) && cur.boards[boardId];
        if (!isObject(board)) throw new Reject(404, 'Board bulunamadı.');
        if (!resolveBoardPermissions(cur, me, boardId).canManageBoard) throw new Reject(403, 'Yetkiniz yok.');
        if (b.ad !== undefined) {
          const ad = text(b.ad);
          if (!ad || ad.length > MAX_NAME) throw new Reject(400, `Board adı 1–${MAX_NAME} karakter olmalı.`);
          const dup = Object.values(cur.boards).some((x) => isObject(x) && x.workspaceId === board.workspaceId && x.id !== boardId && sameText(x.ad, ad));
          if (dup) throw new Reject(409, `"${ad}" adında bir board zaten var.`);
          board.ad = ad;
        }
        if (b.aciklama !== undefined) {
          const aciklama = text(b.aciklama);
          if (aciklama.length > MAX_DESC) throw new Reject(400, `Açıklama en fazla ${MAX_DESC} karakter olabilir.`);
          board.aciklama = aciklama;
        }
        if (typeof b.sira === 'number' && Number.isFinite(b.sira)) board.sira = b.sira;
        if (b.varsayilan === true) {
          for (const x of Object.values(cur.boards)) {
            if (isObject(x) && x.workspaceId === board.workspaceId) x.varsayilan = x.id === boardId;
          }
        }
        board.updatedAt = ts;
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // DELETE /structure/boards/:boardId
    if (method === 'DELETE' && segs.length === 2 && segs[0] === 'boards') {
      const boardId = segs[1];
      const b0 = isObject(member.root.boards) && member.root.boards[boardId];
      if (!isObject(b0)) return bad('Board bulunamadı.', 404);
      if (!resolveWorkspacePermissions(member.root, me, b0.workspaceId).canManageWorkspace) {
        return bad('Board\'u yalnızca çalışma alanı veya organizasyon yöneticileri silebilir.', 403);
      }
      await db.doc.update((cur) => {
        const board = isObject(cur.boards) && cur.boards[boardId];
        if (!isObject(board)) throw new Reject(404, 'Board bulunamadı.');
        if (!resolveWorkspacePermissions(cur, me, board.workspaceId).canManageWorkspace) throw new Reject(403, 'Yetkiniz yok.');
        const orgBoards = Object.values(cur.boards).filter((x) => isObject(x) && x.orgId === board.orgId);
        if (orgBoards.length <= 1) throw new Reject(400, 'Organizasyondaki son board silinemez.');
        const used = countTasksInBoards(cur, [boardId]);
        if (used.tasks > 0 || used.timesheets > 0) {
          throw new Reject(409, `Bu board'da ${used.tasks} görev ve ${used.timesheets} zaman girişi var; içinde veri bulunan board silinemez.`);
        }
        delete cur.boards[boardId];
        // Clean up parametric boardIds references.
        const org = cur.organizations && cur.organizations[board.orgId];
        if (isObject(org) && isObject(org.parametric)) {
          for (const f of PARAMETRIC_FIELDS) {
            if (isObject(org.parametric[f]) && Array.isArray(org.parametric[f].boardIds)) {
              org.parametric[f].boardIds = org.parametric[f].boardIds.filter((id) => id !== boardId);
            }
          }
        }
        // Promote another sibling as default if deleted board was default.
        if (board.varsayilan) {
          const next = Object.values(cur.boards).find((x) => isObject(x) && x.workspaceId === board.workspaceId);
          if (next) next.varsayilan = true;
        }
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // PUT /structure/boards/:boardId/permissions/:email
    if (method === 'PUT' && segs.length === 4 && segs[0] === 'boards' && segs[2] === 'permissions') {
      const boardId = segs[1];
      const targetEmail = segs[3].toLowerCase();
      if (!resolveBoardPermissions(member.root, me, boardId).canManageBoard) {
        return bad('Bu board\'un yetkilerini düzenleme yetkiniz yok.', 403);
      }
      const uk = userKey(targetEmail);
      await db.doc.update((cur) => {
        const board = isObject(cur.boards) && cur.boards[boardId];
        if (!isObject(board)) throw new Reject(404, 'Board bulunamadı.');
        const callerBp = resolveBoardPermissions(cur, me, boardId);
        if (!callerBp.canManageBoard) throw new Reject(403, 'Yetkiniz yok.');
        if (!isOrgMember(cur, targetEmail, board.orgId)) throw new Reject(400, 'Kullanıcı bu organizasyonun üyesi değil.');
        if (isOrgAdmin(cur, targetEmail, board.orgId)) throw new Reject(400, 'Organizasyon yöneticileri tüm board\'larda tam yetkiye sahiptir.');
        const targetWp = resolveWorkspacePermissions(cur, targetEmail, board.workspaceId);
        if (targetWp.wsAdmin) throw new Reject(400, 'Çalışma alanı yöneticileri altındaki tüm board\'larda tam yetkiye sahiptir.');
        const clean = sanitizePermInput(b.perms === undefined ? b : b.perms, 'board');
        if (targetEmail === me && !callerBp.orgAdmin && !callerBp.wsAdmin && (!clean || clean.boardAdmin !== true)) {
          throw new Reject(400, 'Kendi board yöneticiliğinizi kaldıramazsınız.');
        }
        board.permissions = isObject(board.permissions) ? board.permissions : {};
        if (clean === null) delete board.permissions[uk];
        else board.permissions[uk] = clean;
        board.updatedAt = ts;
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    // PUT /structure/boards/:boardId/lists/:field
    if (method === 'PUT' && segs.length === 4 && segs[0] === 'boards' && segs[2] === 'lists') {
      const boardId = segs[1];
      const field = segs[3];
      if (!PARAMETRIC_FIELDS.includes(field)) return bad('Geçersiz parametrik alan.');
      const bp0 = resolveBoardPermissions(member.root, me, boardId);
      if (!bp0.canManageBoard && !bp0.manageLists) {
        return bad('Bu board\'un listelerini düzenleme yetkiniz yok.', 403);
      }
      await db.doc.update((cur) => {
        const board = isObject(cur.boards) && cur.boards[boardId];
        if (!isObject(board)) throw new Reject(404, 'Board bulunamadı.');
        const bp = resolveBoardPermissions(cur, me, boardId);
        if (!bp.canManageBoard && !bp.manageLists) throw new Reject(403, 'Yetkiniz yok.');
        const org = cur.organizations && cur.organizations[board.orgId];
        const ws = cur.workspaces && cur.workspaces[board.workspaceId];
        if (!isObject(org) || !isObject(ws)) throw new Reject(404, 'Board hiyerarşisi eksik.');
        const cfg = normalizeParametricConfig(field, isObject(org.parametric) ? org.parametric[field] : null);
        if (cfg.valueScope !== 'board' && cfg.valueScope !== 'custom') {
          throw new Reject(403, 'Bu alan organizasyon ayarında board bazında düzenlemeye kapalı.');
        }
        const baseValues = isObject(ws.lists) && Array.isArray(ws.lists[field])
          ? normalizeListValues(field, ws.lists[field], cfg.values)
          : cfg.values;
        const currentValues = isObject(board.lists) && Array.isArray(board.lists[field])
          ? normalizeListValues(field, board.lists[field], baseValues)
          : baseValues;
        const nextValues = applyListUpdate(cur, board.orgId, 'board', boardId, field, currentValues, b, ts);
        board.lists = isObject(board.lists) ? board.lists : {};
        if (nextValues === null) delete board.lists[field];
        else board.lists[field] = nextValues;
        if (!Object.keys(board.lists).length) delete board.lists;
        board.updatedAt = ts;
        syncLegacyLists(cur);
        return cur;
      });
      return { status: 200, body: { structure: buildStructureView(await db.root(), me) } };
    }

    return bad('Bulunamadı.', 404);
  } catch (err) {
    if (err instanceof Reject) return bad(err.message, err.status);
    throw err;
  }
}

module.exports = { handleStructure, buildStructureView };
