'use strict';

// Organization -> Workspace -> Board hierarchy, lossless v1 -> v2 migration,
// granular permission resolution, and scoped parametric field/list resolution.

const { userKey, encodeKey, isObject } = require('./tree');

const SCHEMA_VERSION = 2;
const DEFAULT_ORG_ID = 'org-logosoft';
const DEFAULT_ORG_NAME = 'Logosoft';
const DEFAULT_WS_ID = 'ws-default';
const DEFAULT_WS_NAME = 'AI & Digital Solutions';
const DEFAULT_BOARD_ID = 'board-default';
const DEFAULT_BOARD_NAME = 'Ana Board';

const DONE = 'Tamamlandı';
const DEFAULT_ORTAM = 'N/A';

const BOARD_FLAG_KEYS = ['view', 'createTask', 'editTask', 'deleteTask', 'comment', 'timesheet', 'manageLists'];
const WS_PERM_KEYS = ['wsAdmin', ...BOARD_FLAG_KEYS];
const BOARD_PERM_KEYS = ['boardAdmin', ...BOARD_FLAG_KEYS];
const PARAMETRIC_FIELDS = ['durum', 'alan', 'ortam'];
const ENABLED_MODES = ['org', 'workspaces', 'boards', 'none'];
const VALUE_SCOPES = ['org', 'workspace', 'board', 'custom'];

const DEFAULT_VALUES = {
  durum: ['Başlanmadı', 'Devam Ediyor', 'Beklemede', DONE],
  alan: ['Skymate', 'SkyBee', 'Copilot Specialization', 'Fabric Specialization', 'Bulut360 - CRM', 'İş Ortağı Portalı', 'Sertifikasyon', 'Copilot Engage'],
  ortam: [DEFAULT_ORTAM, 'Test', 'Pre-Prod', 'Prod'],
};

const NEW_ORG_DEFAULT_VALUES = {
  durum: ['Başlanmadı', 'Devam Ediyor', 'Beklemede', DONE],
  alan: ['Genel'],
  ortam: [DEFAULT_ORTAM, 'Test', 'Pre-Prod', 'Prod'],
};

const trLower = (s) => String(s || '').trim().toLocaleLowerCase('tr');
const sameText = (a, b) => trLower(a) === trLower(b);
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

function uniqueValues(values) {
  const out = [];
  for (const raw of values || []) {
    const v = str(raw);
    if (v && !out.some((x) => sameText(x, v))) out.push(v);
  }
  return out;
}

function normalizeListValues(field, rawValues, fallback) {
  const arr = Array.isArray(rawValues)
    ? rawValues
    : typeof rawValues === 'string'
      ? rawValues.split(/\r?\n/)
      : (fallback || DEFAULT_VALUES[field] || []);
  let values = uniqueValues(arr);
  if (field === 'durum') {
    values = values.filter((v) => !sameText(v, DONE));
    if (!values.length) values = ['Başlanmadı', 'Devam Ediyor', 'Beklemede'];
    values.push(DONE);
  } else if (field === 'ortam') {
    values = [DEFAULT_ORTAM, ...values.filter((v) => !sameText(v, DEFAULT_ORTAM))];
  }
  return values;
}

function defaultParametric(seedLists, forNewOrg = false) {
  const defaults = forNewOrg ? NEW_ORG_DEFAULT_VALUES : DEFAULT_VALUES;
  const src = isObject(seedLists) ? seedLists : {};
  return {
    durum: {
      enabledMode: 'org',
      workspaceIds: [],
      boardIds: [],
      valueScope: 'custom',
      values: normalizeListValues('durum', src.durum, defaults.durum),
    },
    alan: {
      enabledMode: 'org',
      workspaceIds: [],
      boardIds: [],
      valueScope: 'custom',
      values: normalizeListValues('alan', src.alan, defaults.alan),
    },
    ortam: {
      enabledMode: 'org',
      workspaceIds: [],
      boardIds: [],
      valueScope: 'custom',
      values: normalizeListValues('ortam', src.ortam, defaults.ortam),
    },
  };
}

function normalizeParametricConfig(field, raw, fallbackValues) {
  const r = isObject(raw) ? raw : {};
  const enabledMode = field === 'durum'
    ? 'org'
    : (ENABLED_MODES.includes(r.enabledMode) ? r.enabledMode : 'org');
  const valueScope = VALUE_SCOPES.includes(r.valueScope) ? r.valueScope : 'custom';
  const workspaceIds = Array.isArray(r.workspaceIds) ? [...new Set(r.workspaceIds.map(str).filter(Boolean))] : [];
  const boardIds = Array.isArray(r.boardIds) ? [...new Set(r.boardIds.map(str).filter(Boolean))] : [];
  const values = normalizeListValues(field, r.values, fallbackValues || DEFAULT_VALUES[field]);
  return { enabledMode, workspaceIds, boardIds, valueScope, values };
}

function emptyBoardPerms() {
  return {
    orgAdmin: false,
    wsAdmin: false,
    boardAdmin: false,
    view: false,
    createTask: false,
    editTask: false,
    deleteTask: false,
    comment: false,
    timesheet: false,
    manageLists: false,
    canManageBoard: false,
  };
}

function fullBoardPerms({ orgAdmin = false, wsAdmin = false, boardAdmin = false } = {}) {
  return {
    orgAdmin,
    wsAdmin,
    boardAdmin,
    view: true,
    createTask: true,
    editTask: true,
    deleteTask: true,
    comment: true,
    timesheet: true,
    manageLists: true,
    canManageBoard: orgAdmin || wsAdmin || boardAdmin,
  };
}

function fullLegacyMemberPerms() {
  return {
    view: true,
    createTask: true,
    editTask: true,
    deleteTask: true,
    comment: true,
    timesheet: true,
    manageLists: true,
  };
}

// Sanitizes a permission object for storage on a workspace or board.
// Returns null when no explicit flags are set (meaning "no grant / inherit").
function sanitizePermInput(input, level) {
  if (input === null || input === undefined) return null;
  if (!isObject(input)) return null;
  const keys = level === 'workspace' ? WS_PERM_KEYS : BOARD_PERM_KEYS;
  const adminKey = level === 'workspace' ? 'wsAdmin' : 'boardAdmin';
  const out = {};
  for (const k of keys) {
    if (typeof input[k] === 'boolean') {
      if (k === adminKey) {
        if (input[k] === true) out[k] = true;
      } else if (level === 'workspace') {
        // Workspace grants only store true flags (false is equivalent to not granting at workspace level).
        if (input[k] === true) out[k] = true;
      } else {
        // Board permissions store both true (grant) and false (explicit override/deny of workspace inheritance).
        out[k] = input[k];
      }
    }
  }
  if (out[adminKey] === true) {
    return { [adminKey]: true };
  }
  // If any action flag is explicitly granted and view wasn't explicitly set to false, ensure view: true on workspace grants.
  if (level === 'workspace') {
    const anyAction = BOARD_FLAG_KEYS.some((f) => f !== 'view' && out[f] === true);
    if (anyAction) out.view = true;
    if (out.view !== true) return null;
  } else if (out.view === false) {
    // Explicit hide on board overrides all action flags to false.
    return { view: false };
  }
  return Object.keys(out).length ? out : null;
}

function isMigrated(root) {
  return isObject(root)
    && root.schemaVersion === SCHEMA_VERSION
    && isObject(root.organizations)
    && Object.keys(root.organizations).length > 0
    && isObject(root.workspaces)
    && isObject(root.boards);
}

// Losslessly migrates a legacy v1 db.json tree into v2 in place.
// Returns true if root was modified.
function migrateRoot(root, nowMs = Date.now()) {
  if (!isObject(root)) return false;
  let changed = false;
  const ts = new Date(nowMs).toISOString();

  const needsInitial = !isObject(root.organizations) || !Object.keys(root.organizations).length;
  if (needsInitial) {
    changed = true;
    const legacyLists = isObject(root.lists) ? root.lists : {};
    const members = {};
    const boardPerms = {};

    const users = isObject(root.users) ? root.users : {};
    for (const [uk, u] of Object.entries(users)) {
      if (!isObject(u) || !u.kullaniciAdi) continue;
      if (u.yonetici === true || u.sistemYoneticisi === true) {
        if (u.sistemYoneticisi !== true) u.sistemYoneticisi = true;
        members[uk] = { role: 'admin' };
      } else {
        members[uk] = { role: 'member' };
        boardPerms[uk] = fullLegacyMemberPerms();
      }
    }

    root.organizations = {
      [DEFAULT_ORG_ID]: {
        id: DEFAULT_ORG_ID,
        ad: DEFAULT_ORG_NAME,
        sira: 1,
        createdAt: ts,
        updatedAt: ts,
        members,
        parametric: defaultParametric(legacyLists, false),
      },
    };
    root.workspaces = {
      [DEFAULT_WS_ID]: {
        id: DEFAULT_WS_ID,
        orgId: DEFAULT_ORG_ID,
        ad: DEFAULT_WS_NAME,
        aciklama: '',
        sira: 1,
        createdAt: ts,
        updatedAt: ts,
        permissions: {},
      },
    };
    root.boards = {
      [DEFAULT_BOARD_ID]: {
        id: DEFAULT_BOARD_ID,
        orgId: DEFAULT_ORG_ID,
        workspaceId: DEFAULT_WS_ID,
        ad: DEFAULT_BOARD_NAME,
        aciklama: '',
        varsayilan: true,
        sira: 1,
        createdAt: ts,
        updatedAt: ts,
        permissions: boardPerms,
      },
    };
    root.schemaVersion = SCHEMA_VERSION;
  }

  if (root.schemaVersion !== SCHEMA_VERSION) {
    root.schemaVersion = SCHEMA_VERSION;
    changed = true;
  }
  if (!isObject(root.workspaces)) { root.workspaces = {}; changed = true; }
  if (!isObject(root.boards)) { root.boards = {}; changed = true; }

  // Ensure every org has normalized parametric configs.
  for (const org of Object.values(root.organizations)) {
    if (!isObject(org)) continue;
    if (!isObject(org.members)) { org.members = {}; changed = true; }
    if (!isObject(org.parametric)) {
      org.parametric = defaultParametric(org.id === DEFAULT_ORG_ID ? root.lists : null, org.id !== DEFAULT_ORG_ID);
      changed = true;
    } else {
      for (const f of PARAMETRIC_FIELDS) {
        if (!isObject(org.parametric[f])) {
          org.parametric[f] = normalizeParametricConfig(f, null, DEFAULT_VALUES[f]);
          changed = true;
        }
      }
    }
  }

  // Pick a fallback board for any task/timesheet missing boardId.
  const fallbackBoardId = root.boards[DEFAULT_BOARD_ID]
    ? DEFAULT_BOARD_ID
    : Object.keys(root.boards)[0] || DEFAULT_BOARD_ID;

  if (isObject(root.tasks)) {
    for (const task of Object.values(root.tasks)) {
      if (isObject(task) && !task.boardId) {
        task.boardId = fallbackBoardId;
        changed = true;
      }
    }
  }

  if (isObject(root.timesheets)) {
    for (const entry of Object.values(root.timesheets)) {
      if (isObject(entry) && !entry.boardId) {
        const t = entry.gorevId && isObject(root.tasks) ? root.tasks[encodeKey(entry.gorevId)] : null;
        entry.boardId = (isObject(t) && t.boardId) || fallbackBoardId;
        changed = true;
      }
    }
  }

  return changed;
}

function getUser(root, email) {
  if (!isObject(root) || !isObject(root.users) || !email) return null;
  const u = root.users[userKey(email)];
  return isObject(u) && u.kullaniciAdi ? u : null;
}

function isSystemAdmin(root, email) {
  const u = getUser(root, email);
  return !!(u && (u.sistemYoneticisi === true || (!isMigrated(root) && u.yonetici === true)));
}

function getOrgRole(root, email, orgId) {
  if (!isObject(root) || !email || !orgId) return null;
  const org = isObject(root.organizations) ? root.organizations[orgId] : null;
  if (!isObject(org)) return null;
  const uk = userKey(email);
  const m = isObject(org.members) ? org.members[uk] : null;
  if (isObject(m) && (m.role === 'admin' || m.role === 'member')) return m.role;
  return null;
}

function isOrgAdmin(root, email, orgId) {
  if (!getUser(root, email)) return false;
  if (isSystemAdmin(root, email)) return !!(isObject(root.organizations) && isObject(root.organizations[orgId]));
  return getOrgRole(root, email, orgId) === 'admin';
}

function isOrgMember(root, email, orgId) {
  if (!getUser(root, email)) return false;
  if (isSystemAdmin(root, email)) return !!(isObject(root.organizations) && isObject(root.organizations[orgId]));
  return getOrgRole(root, email, orgId) !== null;
}

function getUserOrgIds(root, email) {
  if (!isObject(root) || !isObject(root.organizations) || !getUser(root, email)) return [];
  const sys = isSystemAdmin(root, email);
  return Object.values(root.organizations)
    .filter((o) => isObject(o) && o.id && (sys || getOrgRole(root, email, o.id) !== null))
    .sort((a, b) => (a.sira || 0) - (b.sira || 0) || str(a.ad).localeCompare(str(b.ad), 'tr'))
    .map((o) => o.id);
}

function resolveWorkspacePermissions(root, email, wsId) {
  const empty = { orgAdmin: false, wsAdmin: false, view: false, createTask: false, editTask: false, deleteTask: false, comment: false, timesheet: false, manageLists: false, canManageWorkspace: false };
  if (!isObject(root) || !isObject(root.workspaces) || !wsId) return empty;
  const ws = root.workspaces[wsId];
  if (!isObject(ws) || !ws.orgId) return empty;
  if (!isOrgMember(root, email, ws.orgId)) return empty;
  if (isOrgAdmin(root, email, ws.orgId)) {
    return { orgAdmin: true, wsAdmin: true, view: true, createTask: true, editTask: true, deleteTask: true, comment: true, timesheet: true, manageLists: true, canManageWorkspace: true };
  }
  const uk = userKey(email);
  const wp = isObject(ws.permissions) && isObject(ws.permissions[uk]) ? ws.permissions[uk] : null;
  if (!wp) return empty;
  if (wp.wsAdmin === true) {
    return { orgAdmin: false, wsAdmin: true, view: true, createTask: true, editTask: true, deleteTask: true, comment: true, timesheet: true, manageLists: true, canManageWorkspace: true };
  }
  const out = { ...empty };
  for (const f of BOARD_FLAG_KEYS) out[f] = wp[f] === true;
  if (!out.view) {
    for (const f of BOARD_FLAG_KEYS) out[f] = false;
  }
  return out;
}

function resolveBoardPermissions(root, email, boardId) {
  if (!isObject(root) || !email) return emptyBoardPerms();
  // Pre-migration compatibility fallback
  if (!isMigrated(root)) {
    const u = getUser(root, email);
    if (!u) return emptyBoardPerms();
    return fullBoardPerms({ orgAdmin: u.yonetici === true, wsAdmin: u.yonetici === true, boardAdmin: u.yonetici === true });
  }
  const board = isObject(root.boards) ? root.boards[boardId] : null;
  if (!isObject(board) || !board.orgId || !board.workspaceId) return emptyBoardPerms();
  const ws = isObject(root.workspaces) ? root.workspaces[board.workspaceId] : null;
  if (!isObject(ws) || ws.orgId !== board.orgId) return emptyBoardPerms();
  if (!isOrgMember(root, email, board.orgId)) return emptyBoardPerms();

  if (isOrgAdmin(root, email, board.orgId)) {
    return fullBoardPerms({ orgAdmin: true, wsAdmin: true, boardAdmin: true });
  }

  const uk = userKey(email);
  const wp = isObject(ws.permissions) && isObject(ws.permissions[uk]) ? ws.permissions[uk] : null;
  if (wp && wp.wsAdmin === true) {
    return fullBoardPerms({ orgAdmin: false, wsAdmin: true, boardAdmin: true });
  }

  const bp = isObject(board.permissions) && isObject(board.permissions[uk]) ? board.permissions[uk] : null;
  if (bp && bp.boardAdmin === true) {
    return fullBoardPerms({ orgAdmin: false, wsAdmin: false, boardAdmin: true });
  }

  const out = emptyBoardPerms();
  for (const f of BOARD_FLAG_KEYS) {
    if (bp && typeof bp[f] === 'boolean') out[f] = bp[f];
    else if (wp && typeof wp[f] === 'boolean') out[f] = wp[f];
    else out[f] = false;
  }

  // If view was not explicitly denied (bp?.view !== false) and an explicit board action was granted,
  // treat view as true so granting e.g. { comment: true } works intuitively.
  if (out.view === false && (!bp || bp.view !== false)) {
    if (BOARD_FLAG_KEYS.some((f) => f !== 'view' && bp && bp[f] === true)) out.view = true;
  }

  // Explicit or effective view === false disables every action flag.
  if (!out.view) {
    for (const f of BOARD_FLAG_KEYS) out[f] = false;
  }

  return out;
}

function accessibleBoardIds(root, email) {
  const out = new Set();
  if (!isObject(root) || !isObject(root.boards)) return out;
  for (const b of Object.values(root.boards)) {
    if (!isObject(b) || !b.id) continue;
    if (resolveBoardPermissions(root, email, b.id).view) out.add(b.id);
  }
  return out;
}

function accessibleWorkspaceIds(root, email) {
  const out = new Set();
  if (!isObject(root) || !isObject(root.workspaces)) return out;
  const boards = accessibleBoardIds(root, email);
  for (const ws of Object.values(root.workspaces)) {
    if (!isObject(ws) || !ws.id) continue;
    const wp = resolveWorkspacePermissions(root, email, ws.id);
    if (wp.orgAdmin || wp.wsAdmin || wp.view) {
      out.add(ws.id);
      continue;
    }
    // Also visible if user has direct access to at least one board inside this workspace.
    if (isObject(root.boards)) {
      for (const bid of boards) {
        const b = root.boards[bid];
        if (isObject(b) && b.workspaceId === ws.id) { out.add(ws.id); break; }
      }
    }
  }
  return out;
}

function visibleUserKeys(root, email) {
  const out = new Set();
  if (!isObject(root) || !isObject(root.users) || !getUser(root, email)) return out;
  if (!isMigrated(root) || isSystemAdmin(root, email)) {
    for (const uk of Object.keys(root.users)) out.add(uk);
    return out;
  }
  const myOrgs = getUserOrgIds(root, email);
  for (const oid of myOrgs) {
    const org = root.organizations[oid];
    if (!isObject(org) || !isObject(org.members)) continue;
    for (const uk of Object.keys(org.members)) {
      if (isObject(root.users[uk])) out.add(uk);
    }
  }
  out.add(userKey(email));
  return out;
}

function fallbackBoardIdOf(root) {
  if (isObject(root) && isObject(root.boards)) {
    if (isObject(root.boards[DEFAULT_BOARD_ID])) return DEFAULT_BOARD_ID;
    const def = Object.values(root.boards).find((b) => isObject(b) && b.varsayilan === true);
    if (def) return def.id;
    const first = Object.keys(root.boards)[0];
    if (first) return first;
  }
  return DEFAULT_BOARD_ID;
}

function taskBoardId(root, taskOrKey) {
  if (isObject(taskOrKey)) return str(taskOrKey.boardId) || fallbackBoardIdOf(root);
  if (typeof taskOrKey === 'string' && isObject(root) && isObject(root.tasks)) {
    const t = root.tasks[taskOrKey] || root.tasks[encodeKey(taskOrKey)];
    if (isObject(t) && t.boardId) return str(t.boardId);
  }
  return fallbackBoardIdOf(root);
}

function timesheetBoardId(root, entry) {
  if (!isObject(entry)) return fallbackBoardIdOf(root);
  if (entry.boardId) return str(entry.boardId);
  if (entry.gorevId && isObject(root) && isObject(root.tasks)) {
    const t = root.tasks[encodeKey(entry.gorevId)];
    if (isObject(t) && t.boardId) return str(t.boardId);
  }
  return fallbackBoardIdOf(root);
}

// ---------- Scoped parametric fields & lists ----------

function isFieldEnabledForBoard(org, board, field) {
  if (field === 'durum') return true;
  const cfg = normalizeParametricConfig(field, isObject(org.parametric) ? org.parametric[field] : null);
  if (cfg.enabledMode === 'org') return true;
  if (cfg.enabledMode === 'workspaces') return cfg.workspaceIds.includes(board.workspaceId);
  if (cfg.enabledMode === 'boards') return cfg.boardIds.includes(board.id);
  return false;
}

function resolveFieldValues(org, ws, board, field) {
  const cfg = normalizeParametricConfig(field, isObject(org.parametric) ? org.parametric[field] : null);
  const orgVals = cfg.values;
  const wsRaw = isObject(ws && ws.lists) && Array.isArray(ws.lists[field]) ? ws.lists[field] : null;
  const boardRaw = isObject(board && board.lists) && Array.isArray(board.lists[field]) ? board.lists[field] : null;
  const wsVals = wsRaw ? normalizeListValues(field, wsRaw, orgVals) : null;
  const boardVals = boardRaw ? normalizeListValues(field, boardRaw, wsVals || orgVals) : null;

  if (cfg.valueScope === 'org') {
    return { values: orgVals, source: 'org', valueScope: 'org', customized: false };
  }
  if (cfg.valueScope === 'workspace') {
    return { values: wsVals || orgVals, source: 'workspace', valueScope: 'workspace', customized: !!wsVals };
  }
  if (cfg.valueScope === 'board') {
    return { values: boardVals || wsVals || orgVals, source: 'board', valueScope: 'board', customized: !!boardVals };
  }
  // 'custom': board override > workspace override > org base
  if (boardVals) return { values: boardVals, source: 'board', valueScope: 'custom', customized: true };
  if (wsVals) return { values: wsVals, source: 'workspace', valueScope: 'custom', customized: true };
  return { values: orgVals, source: 'org', valueScope: 'custom', customized: false };
}

function resolveBoardFields(root, boardId, email) {
  const board = isObject(root.boards) ? root.boards[boardId] : null;
  const ws = board && isObject(root.workspaces) ? root.workspaces[board.workspaceId] : null;
  const org = board && isObject(root.organizations) ? root.organizations[board.orgId] : null;
  if (!board || !ws || !org) return null;

  const perms = email ? resolveBoardPermissions(root, email, boardId) : emptyBoardPerms();
  const out = {};
  for (const field of PARAMETRIC_FIELDS) {
    const enabled = isFieldEnabledForBoard(org, board, field);
    const resolved = resolveFieldValues(org, ws, board, field);
    const canEditOrg = perms.orgAdmin;
    const canEditWs = (perms.orgAdmin || perms.wsAdmin) && (resolved.valueScope === 'workspace' || resolved.valueScope === 'custom');
    const canEditBoard = (perms.orgAdmin || perms.wsAdmin || perms.boardAdmin || perms.manageLists) && (resolved.valueScope === 'board' || resolved.valueScope === 'custom');
    out[field] = {
      enabled,
      values: resolved.values,
      source: resolved.source,
      valueScope: resolved.valueScope,
      customized: resolved.customized,
      canEdit: canEditBoard || canEditWs || canEditOrg,
      canEditOrg,
      canEditWorkspace: canEditWs,
      canEditBoard,
    };
  }
  return out;
}

// Returns the list of board IDs whose resolved list for `field` comes from `(level, targetId)`.
function boardsUsingList(root, orgId, level, targetId, field) {
  const org = isObject(root.organizations) ? root.organizations[orgId] : null;
  if (!org || !isObject(root.boards)) return [];
  const cfg = normalizeParametricConfig(field, isObject(org.parametric) ? org.parametric[field] : null);
  const out = [];
  for (const board of Object.values(root.boards)) {
    if (!isObject(board) || board.orgId !== orgId) continue;
    const ws = isObject(root.workspaces) ? root.workspaces[board.workspaceId] : null;
    if (!ws) continue;
    const resolved = resolveFieldValues(org, ws, board, field);
    if (level === 'org') {
      if (resolved.source === 'org' || (cfg.valueScope === 'workspace' && !resolved.customized) || (cfg.valueScope === 'board' && !resolved.customized && !(isObject(ws.lists) && Array.isArray(ws.lists[field])))) {
        out.push(board.id);
      }
    } else if (level === 'workspace') {
      if (board.workspaceId === targetId && (resolved.source === 'workspace' || (cfg.valueScope === 'board' && !resolved.customized))) {
        out.push(board.id);
      }
    } else if (level === 'board') {
      if (board.id === targetId) out.push(board.id);
    }
  }
  return out;
}

function assignableUsersForBoard(root, boardId) {
  const board = isObject(root.boards) ? root.boards[boardId] : null;
  if (!board) return [];
  const org = isObject(root.organizations) ? root.organizations[board.orgId] : null;
  if (!org || !isObject(root.users)) return [];
  const list = [];
  for (const [uk, u] of Object.entries(root.users)) {
    if (!isObject(u) || !u.kullaniciAdi || !u.email) continue;
    const m = isObject(org.members) ? org.members[uk] : null;
    if (!m && u.sistemYoneticisi !== true) continue;
    const assignable = m && typeof m.atanabilir === 'boolean' ? m.atanabilir : (u.atanabilir !== false);
    if (!assignable) continue;
    if (resolveBoardPermissions(root, u.email, boardId).view) list.push(u);
  }
  return list
    .sort((a, b) => (a.sira || 0) - (b.sira || 0) || str(a.kullaniciAdi).localeCompare(str(b.kullaniciAdi), 'tr'))
    .map((u) => u.kullaniciAdi);
}

function boardContextLabel(root, boardId) {
  if (!isObject(root) || !isObject(root.boards)) return '';
  const b = root.boards[boardId];
  if (!isObject(b)) return '';
  const ws = isObject(root.workspaces) ? root.workspaces[b.workspaceId] : null;
  const org = isObject(root.organizations) ? root.organizations[b.orgId] : null;
  const orgCount = isObject(root.organizations) ? Object.keys(root.organizations).length : 0;
  return [orgCount > 1 && org ? org.ad : '', ws ? ws.ad : '', b.ad].filter(Boolean).join(' / ');
}

module.exports = {
  SCHEMA_VERSION,
  DEFAULT_ORG_ID,
  DEFAULT_ORG_NAME,
  DEFAULT_WS_ID,
  DEFAULT_WS_NAME,
  DEFAULT_BOARD_ID,
  DEFAULT_BOARD_NAME,
  DONE,
  DEFAULT_ORTAM,
  BOARD_FLAG_KEYS,
  WS_PERM_KEYS,
  BOARD_PERM_KEYS,
  PARAMETRIC_FIELDS,
  ENABLED_MODES,
  VALUE_SCOPES,
  DEFAULT_VALUES,
  NEW_ORG_DEFAULT_VALUES,
  sameText,
  uniqueValues,
  normalizeListValues,
  defaultParametric,
  normalizeParametricConfig,
  emptyBoardPerms,
  fullBoardPerms,
  fullLegacyMemberPerms,
  sanitizePermInput,
  isMigrated,
  migrateRoot,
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
  visibleUserKeys,
  fallbackBoardIdOf,
  taskBoardId,
  timesheetBoardId,
  isFieldEnabledForBoard,
  resolveFieldValues,
  resolveBoardFields,
  boardsUsingList,
  assignableUsersForBoard,
  boardContextLabel,
};
