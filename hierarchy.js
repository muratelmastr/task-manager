// Organization -> Workspace -> Board hierarchy state, sidebar switcher,
// granular permission matrix UI, and scoped parametric field/list editor.
(() => {
  'use strict';

  const CONTEXT_KEY = 'taskManager.context.v1';
  const DEFAULT_ORG_ID = 'org-logosoft';
  const DEFAULT_WS_ID = 'ws-default';
  const DEFAULT_BOARD_ID = 'board-default';
  const DONE = 'Tamamlandı';
  const DEFAULT_ORTAM = 'N/A';

  const BOARD_FLAGS = [
    { key: 'view', label: 'Görüntüle', hint: 'Board ve görevleri görebilir' },
    { key: 'createTask', label: 'Oluştur', hint: 'Yeni görev ekleyebilir ve kopyalayabilir' },
    { key: 'editTask', label: 'Düzenle', hint: 'Görev alanlarını, açıklamayı ve ekleri düzenleyebilir' },
    { key: 'deleteTask', label: 'Sil', hint: 'Açık görevleri silebilir' },
    { key: 'comment', label: 'Yorum', hint: 'Yorum yazabilir, kendi yorumunu düzenleyip silebilir' },
    { key: 'timesheet', label: 'Zaman', hint: 'Görevlere zaman girişi (aktivite) yapabilir' },
    { key: 'manageLists', label: 'Listeler', hint: 'Board parametrik listelerini düzenleyebilir' },
  ];

  const PARAM_LABELS = { durum: 'Durum', alan: 'Alan', ortam: 'Ortam' };
  const ENABLED_MODE_LABELS = {
    org: 'Tüm şirket',
    workspaces: 'Seçili çalışma alanları',
    boards: 'Seçili board\'lar',
    none: 'Kapalı',
  };
  const VALUE_SCOPE_LABELS = {
    org: 'Tüm şirket ortak (tek liste)',
    workspace: 'Workspace bazlı',
    board: 'Board bazlı',
    custom: 'Esnek (şirket + workspace/board özelleştirme)',
  };

  const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
  const sameText = (a, b) => str(a).toLocaleLowerCase('tr') === str(b).toLocaleLowerCase('tr');

  function emptyPerms() {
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

  function fullLocalPerms() {
    return {
      orgAdmin: true,
      wsAdmin: true,
      boardAdmin: true,
      view: true,
      createTask: true,
      editTask: true,
      deleteTask: true,
      comment: true,
      timesheet: true,
      manageLists: true,
      canManageBoard: true,
    };
  }

  function normalizeListValues(field, rawValues, fallback) {
    const arr = Array.isArray(rawValues) ? rawValues : (fallback || []);
    const out = [];
    for (const raw of arr) {
      const v = str(raw);
      if (v && !out.some((x) => sameText(x, v))) out.push(v);
    }
    if (field === 'durum') {
      const open = out.filter((v) => !sameText(v, DONE));
      if (!open.length) open.push('Başlanmadı', 'Devam Ediyor', 'Beklemede');
      return [...open, DONE];
    }
    if (field === 'ortam') {
      return [DEFAULT_ORTAM, ...out.filter((v) => !sameText(v, DEFAULT_ORTAM))];
    }
    return out;
  }

  function seedLocalStructure(lists) {
    const src = lists || {};
    const parametric = {
      durum: { enabledMode: 'org', workspaceIds: [], boardIds: [], valueScope: 'custom', values: normalizeListValues('durum', src.durum, ['Başlanmadı', 'Devam Ediyor', 'Beklemede', DONE]) },
      alan: { enabledMode: 'org', workspaceIds: [], boardIds: [], valueScope: 'custom', values: normalizeListValues('alan', src.alan, ['Genel']) },
      ortam: { enabledMode: 'org', workspaceIds: [], boardIds: [], valueScope: 'custom', values: normalizeListValues('ortam', src.ortam, [DEFAULT_ORTAM, 'Test', 'Pre-Prod', 'Prod']) },
    };
    const org = { id: DEFAULT_ORG_ID, ad: 'Logosoft', sira: 1, myRole: 'admin', canManageOrg: true, parametric, members: [] };
    const ws = { id: DEFAULT_WS_ID, orgId: DEFAULT_ORG_ID, ad: 'AI & Digital Solutions', aciklama: '', sira: 1, myPerms: { ...fullLocalPerms(), canManageWorkspace: true }, lists: {} };
    const board = {
      id: DEFAULT_BOARD_ID,
      orgId: DEFAULT_ORG_ID,
      workspaceId: DEFAULT_WS_ID,
      ad: 'Ana Board',
      aciklama: '',
      varsayilan: true,
      sira: 1,
      myPerms: fullLocalPerms(),
      lists: {},
      assignableUsers: Array.isArray(src.sahip) ? [...src.sahip] : [],
      fields: null,
    };
    const st = {
      me: { email: 'local', kullaniciAdi: '', ad: 'Yerel', soyad: '', sistemYoneticisi: true, yonetici: true },
      organizations: [org],
      workspaces: [ws],
      boards: [board],
    };
    recomputeLocalFields(st);
    return st;
  }

  function recomputeLocalFields(st) {
    if (!st) return;
    for (const b of st.boards || []) {
      const org = (st.organizations || []).find((o) => o.id === b.orgId);
      const ws = (st.workspaces || []).find((w) => w.id === b.workspaceId);
      if (!org || !ws) continue;
      b.myPerms = fullLocalPerms();
      const fields = {};
      for (const f of ['durum', 'alan', 'ortam']) {
        const cfg = (org.parametric && org.parametric[f]) || { enabledMode: 'org', workspaceIds: [], boardIds: [], valueScope: 'custom', values: [] };
        const enabled = f === 'durum'
          || cfg.enabledMode === 'org'
          || (cfg.enabledMode === 'workspaces' && (cfg.workspaceIds || []).includes(b.workspaceId))
          || (cfg.enabledMode === 'boards' && (cfg.boardIds || []).includes(b.id));
        const orgVals = normalizeListValues(f, cfg.values);
        const wsVals = ws.lists && Array.isArray(ws.lists[f]) ? normalizeListValues(f, ws.lists[f], orgVals) : null;
        const bVals = b.lists && Array.isArray(b.lists[f]) ? normalizeListValues(f, b.lists[f], wsVals || orgVals) : null;
        let values = orgVals;
        let source = 'org';
        let customized = false;
        if (cfg.valueScope === 'workspace') {
          values = wsVals || orgVals;
          source = 'workspace';
          customized = !!wsVals;
        } else if (cfg.valueScope === 'board') {
          values = bVals || wsVals || orgVals;
          source = 'board';
          customized = !!bVals;
        } else if (cfg.valueScope === 'custom') {
          if (bVals) { values = bVals; source = 'board'; customized = true; }
          else if (wsVals) { values = wsVals; source = 'workspace'; customized = true; }
        }
        fields[f] = {
          enabled,
          values,
          source,
          valueScope: cfg.valueScope || 'custom',
          customized,
          canEdit: true,
          canEditOrg: true,
          canEditWorkspace: cfg.valueScope === 'workspace' || cfg.valueScope === 'custom',
          canEditBoard: cfg.valueScope === 'board' || cfg.valueScope === 'custom',
        };
      }
      b.fields = fields;
    }
  }

  // app: { $, el, icon, iconButton, toast, uid, apiFetch, structureUrl, isCloud,
  //        tasks(), lists(), saveLocal(), onContextChanged(), onStructureUpdated(),
  //        openSettings(key), openTasksWithFilter(key, value), buildAvatar, toneFor, fullNameOf,
  //        openUserDialog(u), flashRow, usageControl }
  function create(app) {
    const { $, el, icon, iconButton, toast } = app;

    const S = {
      structure: null,
      orgId: null,
      workspaceId: null,
      boardId: null,
      popoverOpen: false,
      search: '',
      permTarget: null, // 'ws:<id>' | 'board:<id>'
      permSearch: '',
      paramTab: {}, // field -> 'org' | 'workspace' | 'board'
      busy: false,
      inlineForm: null, // { kind: 'org'|'ws'|'board', parentId?, editId?, value?, desc? }
    };

    function loadSavedContext() {
      try {
        const raw = JSON.parse(localStorage.getItem(CONTEXT_KEY));
        if (raw && typeof raw === 'object') return raw;
      } catch (e) { /* ignore */ }
      return {};
    }

    function persistContext() {
      try {
        localStorage.setItem(CONTEXT_KEY, JSON.stringify({ orgId: S.orgId, workspaceId: S.workspaceId, boardId: S.boardId }));
      } catch (e) { /* ignore */ }
    }

    const orgs = () => (S.structure && Array.isArray(S.structure.organizations) ? S.structure.organizations : []);
    const workspaces = () => (S.structure && Array.isArray(S.structure.workspaces) ? S.structure.workspaces : []);
    const boards = () => (S.structure && Array.isArray(S.structure.boards) ? S.structure.boards : []);

    const orgById = (id) => orgs().find((o) => o.id === id) || null;
    const workspaceById = (id) => workspaces().find((w) => w.id === id) || null;
    const boardById = (id) => boards().find((b) => b.id === id) || null;

    const activeOrg = () => orgById(S.orgId) || orgs()[0] || null;
    const activeWorkspace = () => workspaceById(S.workspaceId) || workspaces().find((w) => w.orgId === (activeOrg() && activeOrg().id)) || null;
    const activeBoard = () => boardById(S.boardId) || null;

    function resolveSelection(preferred = {}) {
      const saved = loadSavedContext();
      const wantBoard = preferred.boardId || S.boardId || saved.boardId;
      const wantWs = preferred.workspaceId || S.workspaceId || saved.workspaceId;
      const wantOrg = preferred.orgId || S.orgId || saved.orgId;

      const allOrgs = orgs();
      const allWs = workspaces();
      const allBoards = boards();

      if (!allOrgs.length) {
        S.orgId = null; S.workspaceId = null; S.boardId = null;
        return;
      }

      // If preferred board exists (and belongs to preferred org if an org was explicitly chosen), use it.
      if (wantBoard && !preferred.orgId && !preferred.workspaceId) {
        const b = allBoards.find((x) => x.id === wantBoard);
        if (b) {
          S.orgId = b.orgId;
          S.workspaceId = b.workspaceId;
          S.boardId = b.id;
          persistContext();
          return;
        }
      }

      const chosenOrg = allOrgs.find((o) => o.id === wantOrg) || allOrgs[0];
      S.orgId = chosenOrg.id;

      const orgWorkspaces = allWs.filter((w) => w.orgId === chosenOrg.id);
      const chosenWs = (preferred.workspaceId ? orgWorkspaces.find((w) => w.id === preferred.workspaceId) : null)
        || orgWorkspaces.find((w) => w.id === wantWs)
        || orgWorkspaces[0]
        || null;
      S.workspaceId = chosenWs ? chosenWs.id : null;

      const wsBoards = chosenWs ? allBoards.filter((b) => b.workspaceId === chosenWs.id) : [];
      const orgBoards = allBoards.filter((b) => b.orgId === chosenOrg.id);
      const chosenBoard = (preferred.boardId ? orgBoards.find((b) => b.id === preferred.boardId) : null)
        || wsBoards.find((b) => b.id === wantBoard)
        || wsBoards.find((b) => b.varsayilan)
        || wsBoards[0]
        || orgBoards.find((b) => b.varsayilan)
        || orgBoards[0]
        || null;

      if (chosenBoard) {
        S.workspaceId = chosenBoard.workspaceId;
        S.boardId = chosenBoard.id;
      } else {
        S.boardId = null;
      }
      persistContext();
    }

    function setStructure(structure, preferred) {
      if (!structure || typeof structure !== 'object') return;
      S.structure = structure;
      if (!app.isCloud()) recomputeLocalFields(S.structure);
      resolveSelection(preferred);
      renderSwitcher();
    }

    async function request(method, path, body) {
      let res;
      try {
        res = await app.apiFetch(method, `${app.structureUrl}${path}`, body);
      } catch (err) {
        throw new Error(err instanceof TypeError ? 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.' : err.message);
      }
      let json = null;
      try { json = await res.json(); } catch (e) { /* ignore */ }
      if (res.ok) return json || {};
      throw new Error((json && json.error) || `İstek tamamlanamadı (${res.status}).`);
    }

    async function fetchStructure() {
      if (!app.structureUrl) return S.structure;
      const data = await request('GET', '');
      setStructure(data);
      return data;
    }

    function selectOrg(orgId) {
      if (!orgById(orgId)) return;
      resolveSelection({ orgId });
      closePopover();
      renderSwitcher();
      app.onContextChanged();
    }

    function selectBoard(boardId, opts = {}) {
      const b = boardById(boardId);
      if (!b) return false;
      const changed = S.boardId !== b.id || S.workspaceId !== b.workspaceId || S.orgId !== b.orgId;
      S.orgId = b.orgId;
      S.workspaceId = b.workspaceId;
      S.boardId = b.id;
      persistContext();
      closePopover();
      renderSwitcher();
      if (changed || opts.openView) app.onContextChanged(opts);
      return true;
    }

    // ---------- Permissions & Fields ----------

    const isSystemAdmin = () => !!(S.structure && S.structure.me && S.structure.me.sistemYoneticisi);
    const isOrgAdmin = (orgId) => {
      const o = orgId ? orgById(orgId) : activeOrg();
      return !!(o && o.canManageOrg);
    };
    const workspacePerms = (wsId) => {
      const w = wsId ? workspaceById(wsId) : activeWorkspace();
      return (w && w.myPerms) || { orgAdmin: false, wsAdmin: false, canManageWorkspace: false, view: false };
    };
    const boardPerms = (boardId) => {
      if (!S.structure) return app.isCloud() ? emptyPerms() : fullLocalPerms();
      const b = boardId ? boardById(boardId) : activeBoard();
      return (b && b.myPerms) || emptyPerms();
    };

    const manageableTargets = () => {
      const org = activeOrg();
      if (!org) return [];
      const out = [];
      for (const ws of workspaces().filter((w) => w.orgId === org.id)) {
        if (ws.myPerms && ws.myPerms.canManageWorkspace) {
          out.push({ key: `ws:${ws.id}`, kind: 'workspace', id: ws.id, label: `Çalışma Alanı: ${ws.ad}`, ws });
        }
        for (const b of boards().filter((x) => x.workspaceId === ws.id)) {
          if (b.myPerms && b.myPerms.canManageBoard) {
            out.push({ key: `board:${b.id}`, kind: 'board', id: b.id, label: `Board: ${ws.ad} / ${b.ad}`, board: b, ws });
          }
        }
      }
      return out;
    };

    const canManageAnyPermissions = () => app.isCloud() && manageableTargets().length > 0;
    const canManageStructure = () => isSystemAdmin() || isOrgAdmin() || manageableTargets().length > 0;

    function fieldInfo(field, boardId) {
      const b = boardId ? boardById(boardId) : activeBoard();
      if (b && b.fields && b.fields[field]) return b.fields[field];
      const lists = app.lists();
      return {
        enabled: true,
        values: (lists && lists[field]) || [],
        source: 'org',
        valueScope: 'custom',
        customized: false,
        canEdit: !app.isCloud(),
        canEditOrg: !app.isCloud(),
        canEditWorkspace: !app.isCloud(),
        canEditBoard: !app.isCloud(),
      };
    }

    function isFieldEnabled(field, boardId) {
      if (field === 'durum') return true;
      return !!fieldInfo(field, boardId).enabled;
    }

    function resolvedLists(boardId) {
      const b = boardId ? boardById(boardId) : activeBoard();
      const base = app.lists();
      if (!b || !b.fields) return base;
      return {
        durum: [...b.fields.durum.values],
        alan: [...b.fields.alan.values],
        ortam: [...b.fields.ortam.values],
        sahip: Array.isArray(b.assignableUsers) ? [...b.assignableUsers] : [...(base.sahip || [])],
      };
    }

    function scopeBoardIds(scope) {
      const out = new Set();
      if (!S.structure) return out;
      const org = activeOrg();
      const ws = activeWorkspace();
      const b = activeBoard();
      if (scope === 'org' && org) {
        for (const x of boards()) if (x.orgId === org.id) out.add(x.id);
      } else if (scope === 'workspace' && ws) {
        for (const x of boards()) if (x.workspaceId === ws.id) out.add(x.id);
      } else if (b) {
        out.add(b.id);
      }
      return out;
    }

    function boardLabel(boardId, { includeWorkspace = true } = {}) {
      const b = boardById(boardId);
      if (!b) return '';
      if (!includeWorkspace) return b.ad;
      const ws = workspaceById(b.workspaceId);
      return ws ? `${ws.ad} / ${b.ad}` : b.ad;
    }

    function breadcrumbText() {
      const org = activeOrg();
      const ws = activeWorkspace();
      const b = activeBoard();
      if (!b) return org ? org.ad : 'Görevler';
      const multiOrg = orgs().length > 1;
      return [multiOrg && org ? org.ad : '', ws ? ws.ad : '', b.ad].filter(Boolean).join(' / ');
    }

    // ---------- Local-mode mutations (when running without backend apiUrl) ----------

    function mutateLocal(fn) {
      fn(S.structure);
      recomputeLocalFields(S.structure);
      resolveSelection();
      app.saveLocal();
      renderSwitcher();
      app.onStructureUpdated();
    }

    function localBoardUsageCount(boardIds, field, value) {
      const set = new Set(boardIds);
      return app.tasks().filter((t) => set.has(t.boardId || DEFAULT_BOARD_ID) && (field === 'ortam' ? (t.ortam || DEFAULT_ORTAM) : t[field]) === value).length;
    }

    function localRenameTasks(boardIds, field, from, to) {
      const set = new Set(boardIds);
      for (const t of app.tasks()) {
        if (set.has(t.boardId || DEFAULT_BOARD_ID) && t[field] === from) t[field] = to;
      }
    }

    // ---------- Sidebar Switcher UI ----------

    function renderSwitcher() {
      const wrap = $('#context-switcher');
      const btn = $('#btn-ctx-switcher');
      if (!wrap || !btn) return;
      const org = activeOrg();
      const ws = activeWorkspace();
      const b = activeBoard();
      const multiOrg = orgs().length > 1;

      const subParts = [multiOrg && org ? org.ad : (!ws && org ? org.ad : ''), ws ? ws.ad : ''].filter(Boolean);
      $('#ctx-org-ws').textContent = subParts.join(' · ') || (org ? org.ad : 'Organizasyon');
      $('#ctx-board').textContent = b ? b.ad : (ws ? 'Board yok' : 'Erişilebilir board yok');
      btn.title = [org ? org.ad : '', ws ? ws.ad : '', b ? b.ad : ''].filter(Boolean).join(' / ') || 'Board seç';

      if (S.popoverOpen) renderPopover();
    }

    function openPopover() {
      const pop = $('#ctx-popover');
      const btn = $('#btn-ctx-switcher');
      if (!pop || !btn) return;
      S.popoverOpen = true;
      S.search = '';
      btn.setAttribute('aria-expanded', 'true');
      pop.hidden = false;
      renderPopover();
      positionPopover();
      const search = pop.querySelector('.ctx-search');
      if (search) search.focus();
    }

    function closePopover(restoreFocus = false) {
      const pop = $('#ctx-popover');
      const btn = $('#btn-ctx-switcher');
      if (!pop || !S.popoverOpen) return;
      S.popoverOpen = false;
      pop.hidden = true;
      if (btn) {
        btn.setAttribute('aria-expanded', 'false');
        if (restoreFocus) btn.focus();
      }
    }

    function positionPopover() {
      const pop = $('#ctx-popover');
      const btn = $('#btn-ctx-switcher');
      if (!pop || !btn || pop.hidden) return;
      const collapsed = document.body.classList.contains('sidebar-collapsed') && window.innerWidth > 900;
      if (collapsed) {
        const rect = btn.getBoundingClientRect();
        pop.classList.add('is-floating');
        pop.style.left = `${rect.right + 8}px`;
        pop.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - 420))}px`;
      } else {
        pop.classList.remove('is-floating');
        pop.style.left = '';
        pop.style.top = '';
      }
    }

    function renderPopover() {
      const pop = $('#ctx-popover');
      if (!pop) return;
      const org = activeOrg();
      const allOrgs = orgs();
      const curBoard = activeBoard();
      const allTasks = app.tasks();
      const taskCounts = new Map();
      for (const t of allTasks) {
        const bid = t.boardId || DEFAULT_BOARD_ID;
        taskCounts.set(bid, (taskCounts.get(bid) || 0) + 1);
      }

      const children = [];

      // Organization switcher bar (visible when >1 org or system admin)
      if (allOrgs.length > 1 || isSystemAdmin()) {
        const sel = el('select', {
          class: 'select select-sm ctx-org-select',
          'aria-label': 'Organizasyon seç',
          onchange: (e) => selectOrg(e.target.value),
        }, ...allOrgs.map((o) => el('option', { value: o.id, textContent: o.ad, selected: org && o.id === org.id })));
        children.push(el('div', { class: 'ctx-org-bar' },
          icon('building', 'icon-sm'),
          sel));
      } else if (org) {
        children.push(el('div', { class: 'ctx-org-title' }, icon('building', 'icon-sm'), el('span', { textContent: org.ad })));
      }

      // Search box
      const searchInput = el('input', {
        type: 'search',
        class: 'input input-sm ctx-search',
        placeholder: 'Workspace veya board ara…',
        'aria-label': 'Workspace veya board ara',
        value: S.search,
        oninput: (e) => {
          S.search = e.target.value;
          updatePopoverList(listWrap, org, curBoard, taskCounts);
        },
      });
      children.push(el('div', { class: 'ctx-search-wrap' }, icon('search', 'icon-sm'), searchInput));

      const listWrap = el('div', { class: 'ctx-list' });
      updatePopoverList(listWrap, org, curBoard, taskCounts);
      children.push(listWrap);

      // Quick actions footer
      const actions = [];
      const curWs = activeWorkspace();
      if (curWs && curWs.myPerms && curWs.myPerms.canManageWorkspace) {
        actions.push(el('button', {
          type: 'button',
          class: 'ctx-foot-btn',
          onclick: () => {
            closePopover();
            S.inlineForm = { kind: 'board', parentId: curWs.id };
            app.openSettings('hierarchy');
          },
        }, icon('plus', 'icon-sm'), 'Yeni Board'));
      }
      if (org && org.canManageOrg) {
        actions.push(el('button', {
          type: 'button',
          class: 'ctx-foot-btn',
          onclick: () => {
            closePopover();
            S.inlineForm = { kind: 'ws', parentId: org.id };
            app.openSettings('hierarchy');
          },
        }, icon('folder', 'icon-sm'), 'Yeni Workspace'));
      }
      if (canManageStructure()) {
        actions.push(el('button', {
          type: 'button',
          class: 'ctx-foot-btn',
          onclick: () => {
            closePopover();
            app.openSettings('hierarchy');
          },
        }, icon('shield', 'icon-sm'), 'Yapı ve Yetkiler'));
      }
      if (actions.length) children.push(el('div', { class: 'ctx-foot' }, ...actions));

      pop.replaceChildren(...children);
    }

    function updatePopoverList(listWrap, org, curBoard, taskCounts) {
      if (!org) {
        listWrap.replaceChildren(el('p', { class: 'ctx-empty', textContent: 'Erişilebilir organizasyon yok.' }));
        return;
      }
      const q = str(S.search).toLocaleLowerCase('tr');
      const orgWs = workspaces().filter((w) => w.orgId === org.id);
      const groups = [];
      for (const ws of orgWs) {
        const wsMatches = !q || ws.ad.toLocaleLowerCase('tr').includes(q);
        const wsBoards = boards().filter((b) => b.workspaceId === ws.id && (wsMatches || b.ad.toLocaleLowerCase('tr').includes(q)));
        if (!wsBoards.length && !(wsMatches && ws.myPerms && ws.myPerms.canManageWorkspace)) continue;
        const boardItems = wsBoards.map((b) => {
          const active = curBoard && curBoard.id === b.id;
          const cnt = taskCounts.get(b.id) || 0;
          const ro = b.myPerms && !b.myPerms.editTask && !b.myPerms.createTask;
            return el('button', {
              type: 'button',
              class: `ctx-board-item${active ? ' is-active' : ''}`,
              onclick: () => selectBoard(b.id, { openView: true }),
            },
          icon('board', 'icon-sm'),
          el('span', { class: 'ctx-board-name', textContent: b.ad }),
          ro ? el('span', { class: 'ctx-ro-icon', title: 'Salt okunur' }, icon('eye', 'icon-sm')) : null,
          cnt ? el('span', { class: 'ctx-count', textContent: String(cnt) }) : null,
          active ? icon('check', 'icon-sm ctx-check') : null);
        });
        if (!boardItems.length) {
          boardItems.push(el('span', { class: 'ctx-ws-empty', textContent: 'Henüz board yok' }));
        }
        groups.push(el('div', { class: 'ctx-ws-group' },
          el('div', { class: 'ctx-ws-label' }, icon('folder', 'icon-sm'), el('span', { textContent: ws.ad })),
          ...boardItems));
      }
      if (!groups.length) {
        listWrap.replaceChildren(el('p', { class: 'ctx-empty', textContent: q ? 'Eşleşen çalışma alanı veya board yok.' : 'Erişiminiz olan bir board yok.' }));
      } else {
        listWrap.replaceChildren(...groups);
      }
    }

    function setupSwitcher() {
      const btn = $('#btn-ctx-switcher');
      const pop = $('#ctx-popover');
      if (!btn || !pop) return;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (S.popoverOpen) closePopover(true);
        else openPopover();
      });
      document.addEventListener('mousedown', (e) => {
        if (S.popoverOpen && !pop.contains(e.target) && !btn.contains(e.target)) closePopover();
      }, true);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && S.popoverOpen) { e.preventDefault(); closePopover(true); }
      });
      window.addEventListener('resize', positionPopover);
    }

    // ---------- Settings: Structure (Orgs / Workspaces / Boards) ----------

    function openPermissionsFor(targetKey) {
      S.permTarget = targetKey;
      app.openSettings('permissions');
    }

    async function runApi(fn, successMsg, preferred) {
      if (S.busy) return;
      S.busy = true;
      try {
        const res = await fn();
        if (res && res.structure) setStructure(res.structure, preferred);
        if (successMsg) toast(successMsg);
        app.onStructureUpdated();
        return res;
      } catch (err) {
        alert(err.message);
      } finally {
        S.busy = false;
      }
      return null;
    }

    function buildStructureMasterRows(openKey, openDetail) {
      const org = activeOrg();
      const orgWs = org ? workspaces().filter((w) => w.orgId === org.id) : [];
      const orgBoards = org ? boards().filter((b) => b.orgId === org.id) : [];
      const rows = [];

      // Row 1: Organizasyon, Çalışma Alanları ve Board'lar
      const hierOpen = openKey === 'hierarchy';
      rows.push(el('li', {}, el('button', {
        type: 'button',
        class: `settings-row${hierOpen ? ' is-open' : ''}`,
        'aria-expanded': String(hierOpen),
        'aria-controls': 'settings-detail',
        onclick: () => openDetail(hierOpen ? null : 'hierarchy'),
      },
      el('span', { class: 'settings-icon', 'aria-hidden': 'true' }, icon('building')),
      el('span', { class: 'settings-row-main' },
        el('span', { class: 'settings-row-title', textContent: 'Organizasyon, Çalışma Alanları ve Board\'lar' }),
        el('span', { class: 'settings-row-desc', textContent: 'Şirket, çalışma alanı (workspace) ve board hiyerarşisini yönetin.' })),
      el('span', { class: 'settings-row-preview', 'aria-hidden': 'true' },
        org ? el('span', { class: 'tag tone-blue', textContent: org.ad }) : null,
        ...orgWs.slice(0, 3).map((w) => el('span', { class: 'tag tone-teal', textContent: w.ad })),
        orgWs.length > 3 ? el('span', { class: 'settings-more', textContent: `+${orgWs.length - 3}` }) : null),
      el('span', { class: 'settings-row-count', textContent: `${orgWs.length} alan · ${orgBoards.length} board` }),
      icon('chevron-right', 'settings-row-chevron'))));

      // Row 2: Yetki Matrisi (when cloud mode and user can manage at least one workspace or board)
      if (canManageAnyPermissions()) {
        const permOpen = openKey === 'permissions';
        const targets = manageableTargets();
        rows.push(el('li', {}, el('button', {
          type: 'button',
          class: `settings-row${permOpen ? ' is-open' : ''}`,
          'aria-expanded': String(permOpen),
          'aria-controls': 'settings-detail',
          onclick: () => openDetail(permOpen ? null : 'permissions'),
        },
        el('span', { class: 'settings-icon', 'aria-hidden': 'true' }, icon('shield')),
        el('span', { class: 'settings-row-main' },
          el('span', { class: 'settings-row-title', textContent: 'Workspace ve Board Yetkileri' }),
          el('span', { class: 'settings-row-desc', textContent: 'Çalışma alanı ve board seviyesinde ince taneli kullanıcı yetkilerini atayın.' })),
        el('span', { class: 'settings-row-preview', 'aria-hidden': 'true' },
          el('span', { class: 'badge', textContent: 'İnce taneli izinler' })),
        el('span', { class: 'settings-row-count', textContent: `${targets.length} kapsam` }),
        icon('chevron-right', 'settings-row-chevron'))));
      }

      return el('div', { class: 'settings-card' },
        el('div', { class: 'settings-section-head', textContent: 'Organizasyon ve Yetki Yönetimi' }),
        el('ul', { class: 'settings-rows', 'aria-label': 'Organizasyon ve Yetki Yönetimi' }, ...rows));
    }

    function renderHierarchyDetail(panel, closeFn) {
      const org = activeOrg();
      const allOrgs = orgs();
      const sysAdmin = isSystemAdmin();
      const orgAdmin = isOrgAdmin();
      const children = [];

      // Organization header & multi-org controls
      const orgActions = [];
      if (org && orgAdmin) {
        orgActions.push(el('button', {
          type: 'button',
          class: 'btn btn-sm',
          onclick: () => { S.inlineForm = { kind: 'org-rename', editId: org.id, value: org.ad }; renderHierarchyDetail(panel, closeFn); },
        }, icon('pencil', 'icon-sm'), 'Adı değiştir'));
      }
      if (sysAdmin) {
        orgActions.push(el('button', {
          type: 'button',
          class: 'btn btn-sm btn-primary',
          onclick: () => { S.inlineForm = { kind: 'org-add' }; renderHierarchyDetail(panel, closeFn); },
        }, icon('plus', 'icon-sm'), 'Yeni organizasyon'));
      }

      const orgSwitchRow = allOrgs.length > 1
        ? el('div', { class: 'hier-org-pills' }, ...allOrgs.map((o) => el('button', {
          type: 'button',
          class: `chip-btn${org && o.id === org.id ? ' is-active' : ''}`,
          onclick: () => { selectOrg(o.id); renderHierarchyDetail(panel, closeFn); },
        }, o.ad)))
        : null;

      children.push(el('div', { class: 'hier-section' },
        el('div', { class: 'hier-section-head' },
          el('div', { class: 'hier-section-title' },
            icon('building', 'icon-sm'),
            el('strong', { textContent: org ? org.ad : 'Organizasyon yok' }),
            org ? el('span', { class: 'badge', textContent: org.canManageOrg ? 'Org Yöneticisi' : 'Üye' }) : null),
          el('div', { class: 'hier-actions' }, ...orgActions)),
        orgSwitchRow));

      // Inline form for creating/renaming Org, Workspace, or Board
      if (S.inlineForm) {
        children.push(buildInlineHierarchyForm(panel, closeFn));
      }

      // Workspaces & Boards tree
      if (org) {
        const orgWs = workspaces().filter((w) => w.orgId === org.id);
        const wsHeader = el('div', { class: 'hier-section-head' },
          el('h3', { class: 'hier-subhead', textContent: `Çalışma Alanları (${orgWs.length})` }),
          orgAdmin ? el('button', {
            type: 'button',
            class: 'btn btn-sm btn-primary',
            onclick: () => { S.inlineForm = { kind: 'ws', parentId: org.id }; renderHierarchyDetail(panel, closeFn); },
          }, icon('plus', 'icon-sm'), 'Yeni Çalışma Alanı') : null);

        const wsCards = orgWs.map((ws) => {
          const canWs = !!(ws.myPerms && ws.myPerms.canManageWorkspace);
          const wsBoards = boards().filter((b) => b.workspaceId === ws.id);
          const wsBtns = [];
          if (canWs) {
            wsBtns.push(el('button', {
              type: 'button',
              class: 'btn btn-sm',
              onclick: () => { S.inlineForm = { kind: 'board', parentId: ws.id }; renderHierarchyDetail(panel, closeFn); },
            }, icon('plus', 'icon-sm'), 'Board ekle'));
            if (app.isCloud()) {
              wsBtns.push(el('button', {
                type: 'button',
                class: 'btn btn-sm',
                onclick: () => openPermissionsFor(`ws:${ws.id}`),
              }, icon('shield', 'icon-sm'), 'Yetkiler'));
            }
            wsBtns.push(iconButton('pencil', 'Çalışma alanını düzenle', {
              onclick: () => { S.inlineForm = { kind: 'ws-rename', editId: ws.id, value: ws.ad, desc: ws.aciklama || '' }; renderHierarchyDetail(panel, closeFn); },
            }));
          }
          if (orgAdmin && orgWs.length > 1) {
            wsBtns.push(iconButton('trash', 'Çalışma alanını sil', {
              class: 'btn btn-ghost btn-icon btn-sm btn-danger',
              onclick: () => deleteWorkspace(ws),
            }));
          }

          const boardRows = wsBoards.map((b) => {
            const active = activeBoard() && activeBoard().id === b.id;
            const canB = !!(b.myPerms && b.myPerms.canManageBoard);
            const taskCount = app.tasks().filter((t) => (t.boardId || DEFAULT_BOARD_ID) === b.id).length;
            const bBtns = [
              !active ? el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => selectBoard(b.id, { openView: true }) }, 'Aç') : el('span', { class: 'badge badge-me', textContent: 'Aktif' }),
            ];
            if (canB && app.isCloud()) {
              bBtns.push(el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => openPermissionsFor(`board:${b.id}`) }, icon('shield', 'icon-sm'), 'Yetkiler'));
            }
            if (canB) {
              bBtns.push(iconButton('pencil', 'Board\'u düzenle', {
                onclick: () => { S.inlineForm = { kind: 'board-rename', editId: b.id, value: b.ad, desc: b.aciklama || '' }; renderHierarchyDetail(panel, closeFn); },
              }));
            }
            if (canWs) {
              bBtns.push(iconButton('trash', 'Board\'u sil', {
                class: `btn btn-ghost btn-icon btn-sm btn-danger${taskCount ? ' is-blocked' : ''}`,
                title: taskCount ? `${taskCount} görev olduğu için silinemez` : 'Board\'u sil',
                onclick: () => deleteBoard(b),
              }));
            }
            return el('li', { class: `hier-board-row${active ? ' is-active' : ''}` },
              icon('board', 'icon-sm'),
              el('span', { class: 'hier-board-info' },
                el('span', { class: 'hier-board-title' },
                  el('strong', { textContent: b.ad }),
                  b.varsayilan ? el('span', { class: 'badge', textContent: 'Varsayılan' }) : null,
                  el('span', { class: 'badge usage', textContent: `${taskCount} görev` })),
                b.aciklama ? el('span', { class: 'hier-board-desc', textContent: b.aciklama }) : null),
              el('span', { class: 'hier-actions' }, ...bBtns));
          });

          return el('div', { class: 'hier-ws-card' },
            el('div', { class: 'hier-ws-head' },
              el('div', { class: 'hier-ws-title' },
                icon('folder', 'icon-sm'),
                el('div', {},
                  el('strong', { textContent: ws.ad }),
                  ws.aciklama ? el('span', { class: 'hier-ws-desc', textContent: ws.aciklama }) : null)),
              el('div', { class: 'hier-actions' }, ...wsBtns)),
            boardRows.length
              ? el('ul', { class: 'hier-board-list' }, ...boardRows)
              : el('p', { class: 'hier-empty-boards', textContent: 'Bu çalışma alanında henüz board yok.' }));
        });

        children.push(el('div', { class: 'hier-section' }, wsHeader, ...wsCards));

        // System admin: add existing global user into active org, or delete empty org
        if (sysAdmin && app.isCloud()) {
          const allU = S.structure.allUsers || [];
          const memberEmails = new Set((org.members || []).map((m) => m.email));
          const outside = allU.filter((u) => !memberEmails.has(u.email));
          if (outside.length) {
            const userSel = el('select', { class: 'select select-sm', 'aria-label': 'Kullanıcı seç' },
              ...outside.map((u) => el('option', { value: u.email, textContent: `${u.kullaniciAdi} (${u.email})` })));
            const roleSel = el('select', { class: 'select select-sm', 'aria-label': 'Organizasyon rolü' },
              el('option', { value: 'member', textContent: 'Üye' }),
              el('option', { value: 'admin', textContent: 'Org Yöneticisi' }));
            children.push(el('div', { class: 'hier-section hier-member-add' },
              el('h3', { class: 'hier-subhead', textContent: 'Mevcut Kullanıcıyı Bu Organizasyona Ekle' }),
              el('div', { class: 'hier-inline-row' },
                userSel,
                roleSel,
                el('button', {
                  type: 'button',
                  class: 'btn btn-sm btn-primary',
                  onclick: async () => {
                    await runApi(() => request('PUT', `/orgs/${encodeURIComponent(org.id)}/members/${encodeURIComponent(userSel.value)}`, { role: roleSel.value }), 'Kullanıcı organizasyona eklendi.');
                  },
                }, icon('plus', 'icon-sm'), 'Ekle'))));
          }
          if (allOrgs.length > 1) {
            children.push(el('div', { class: 'hier-danger-zone' },
              el('button', {
                type: 'button',
                class: 'btn btn-sm btn-danger',
                onclick: () => deleteOrg(org),
              }, icon('trash', 'icon-sm'), `"${org.ad}" organizasyonunu sil`)));
          }
        }
      }

      panel.replaceChildren(
        el('div', { class: 'settings-detail-head' },
          el('span', { class: 'settings-icon', 'aria-hidden': 'true' }, icon('building')),
          el('div', { class: 'settings-detail-heading' },
            el('h2', { id: 'settings-detail-title', tabIndex: -1, textContent: 'Organizasyon, Çalışma Alanları ve Board\'lar' }),
            el('p', { class: 'settings-detail-desc', textContent: 'Şirket, çalışma alanı (workspace) ve board yapısını oluşturun ve yönetin.' })),
          iconButton('x', 'Kapat', { class: 'btn btn-ghost btn-icon settings-detail-close', onclick: closeFn })),
        el('div', { class: 'settings-detail-body' }, ...children));
    }

    function buildInlineHierarchyForm(panel, closeFn) {
      const f = S.inlineForm;
      const titles = {
        'org-add': 'Yeni Organizasyon Oluştur',
        'org-rename': 'Organizasyon Adını Değiştir',
        ws: 'Yeni Çalışma Alanı Oluştur',
        'ws-rename': 'Çalışma Alanını Düzenle',
        board: 'Yeni Board Oluştur',
        'board-rename': 'Board\'u Düzenle',
      };
      const nameInput = el('input', { type: 'text', class: 'input input-sm', maxlength: 80, value: f.value || '', placeholder: 'Ad…', required: true });
      const descInput = (f.kind === 'ws' || f.kind === 'ws-rename' || f.kind === 'board' || f.kind === 'board-rename')
        ? el('input', { type: 'text', class: 'input input-sm', maxlength: 300, value: f.desc || '', placeholder: 'Açıklama (isteğe bağlı)' })
        : null;
      const initBoardInput = f.kind === 'ws'
        ? el('input', { type: 'text', class: 'input input-sm', maxlength: 80, value: 'Ana Board', placeholder: 'İlk board adı (isteğe bağlı)' })
        : null;

      const submit = async (e) => {
        e.preventDefault();
        const ad = str(nameInput.value);
        if (!ad) { nameInput.focus(); return; }
        const aciklama = descInput ? str(descInput.value) : '';
        S.inlineForm = null;

        if (!app.isCloud()) {
          mutateLocal((st) => {
            if (f.kind === 'org-add') {
              const oid = `org-${app.uid().slice(0, 8)}`;
              const wid = `ws-${app.uid().slice(0, 8)}`;
              const bid = `board-${app.uid().slice(0, 8)}`;
              const seed = seedLocalStructure({});
              st.organizations.push({ ...seed.organizations[0], id: oid, ad, sira: st.organizations.length + 1 });
              st.workspaces.push({ ...seed.workspaces[0], id: wid, orgId: oid, ad: 'Genel', sira: 1 });
              st.boards.push({ ...seed.boards[0], id: bid, orgId: oid, workspaceId: wid, ad: 'Ana Board', sira: 1 });
              S.orgId = oid; S.workspaceId = wid; S.boardId = bid;
            } else if (f.kind === 'org-rename') {
              const o = st.organizations.find((x) => x.id === f.editId);
              if (o) o.ad = ad;
            } else if (f.kind === 'ws') {
              const wid = `ws-${app.uid().slice(0, 8)}`;
              st.workspaces.push({ id: wid, orgId: f.parentId, ad, aciklama, sira: st.workspaces.length + 1, myPerms: { ...fullLocalPerms(), canManageWorkspace: true }, lists: {} });
              const firstB = initBoardInput ? str(initBoardInput.value) : '';
              if (firstB) {
                const bid = `board-${app.uid().slice(0, 8)}`;
                st.boards.push({ id: bid, orgId: f.parentId, workspaceId: wid, ad: firstB, aciklama: '', varsayilan: true, sira: 1, myPerms: fullLocalPerms(), lists: {}, assignableUsers: [...(app.lists().sahip || [])] });
                S.workspaceId = wid; S.boardId = bid;
              }
            } else if (f.kind === 'ws-rename') {
              const w = st.workspaces.find((x) => x.id === f.editId);
              if (w) { w.ad = ad; w.aciklama = aciklama; }
            } else if (f.kind === 'board') {
              const ws = st.workspaces.find((x) => x.id === f.parentId);
              const bid = `board-${app.uid().slice(0, 8)}`;
              st.boards.push({ id: bid, orgId: ws.orgId, workspaceId: ws.id, ad, aciklama, varsayilan: false, sira: st.boards.length + 1, myPerms: fullLocalPerms(), lists: {}, assignableUsers: [...(app.lists().sahip || [])] });
              S.workspaceId = ws.id; S.boardId = bid;
            } else if (f.kind === 'board-rename') {
              const b = st.boards.find((x) => x.id === f.editId);
              if (b) { b.ad = ad; b.aciklama = aciklama; }
            }
          });
          toast('Kaydedildi.');
          return;
        }

        if (f.kind === 'org-add') {
          const res = await runApi(() => request('POST', '/orgs', { ad }), `"${ad}" organizasyonu oluşturuldu.`);
          if (res && res.id) selectOrg(res.id);
        } else if (f.kind === 'org-rename') {
          await runApi(() => request('PATCH', `/orgs/${encodeURIComponent(f.editId)}`, { ad }), 'Organizasyon güncellendi.');
        } else if (f.kind === 'ws') {
          const initialBoardAd = initBoardInput ? str(initBoardInput.value) : '';
          const res = await runApi(() => request('POST', '/workspaces', { orgId: f.parentId, ad, aciklama, initialBoardAd }), `"${ad}" çalışma alanı oluşturuldu.`);
          if (res && res.boardId) selectBoard(res.boardId);
        } else if (f.kind === 'ws-rename') {
          await runApi(() => request('PATCH', `/workspaces/${encodeURIComponent(f.editId)}`, { ad, aciklama }), 'Çalışma alanı güncellendi.');
        } else if (f.kind === 'board') {
          const res = await runApi(() => request('POST', '/boards', { workspaceId: f.parentId, ad, aciklama }), `"${ad}" board'u oluşturuldu.`);
          if (res && res.id) selectBoard(res.id);
        } else if (f.kind === 'board-rename') {
          await runApi(() => request('PATCH', `/boards/${encodeURIComponent(f.editId)}`, { ad, aciklama }), 'Board güncellendi.');
        }
      };

      const form = el('form', { class: 'hier-inline-form', onsubmit: submit },
        el('div', { class: 'hier-inline-title', textContent: titles[f.kind] || 'Düzenle' }),
        el('div', { class: 'hier-inline-fields' },
          el('label', { class: 'field' }, el('span', { class: 'field-label', textContent: 'Ad *' }), nameInput),
          descInput ? el('label', { class: 'field' }, el('span', { class: 'field-label', textContent: 'Açıklama' }), descInput) : null,
          initBoardInput ? el('label', { class: 'field' }, el('span', { class: 'field-label', textContent: 'Başlangıç Board Adı' }), initBoardInput) : null),
        el('div', { class: 'hier-inline-actions' },
          el('button', { type: 'button', class: 'btn btn-sm', onclick: () => { S.inlineForm = null; renderHierarchyDetail(panel, closeFn); } }, 'Vazgeç'),
          el('button', { type: 'submit', class: 'btn btn-sm btn-primary' }, 'Kaydet')));
      setTimeout(() => nameInput.focus(), 0);
      return form;
    }

    async function deleteOrg(org) {
      if (!confirm(`"${org.ad}" organizasyonu silinsin mi?\n\nİçinde görev veya zaman girişi bulunan organizasyonlar silinemez.`)) return;
      if (!app.isCloud()) {
        mutateLocal((st) => {
          st.boards = st.boards.filter((b) => b.orgId !== org.id);
          st.workspaces = st.workspaces.filter((w) => w.orgId !== org.id);
          st.organizations = st.organizations.filter((o) => o.id !== org.id);
        });
        toast('Organizasyon silindi.');
        return;
      }
      await runApi(() => request('DELETE', `/orgs/${encodeURIComponent(org.id)}`), `"${org.ad}" silindi.`);
    }

    async function deleteWorkspace(ws) {
      if (!confirm(`"${ws.ad}" çalışma alanı ve içindeki boş board'lar silinsin mi?`)) return;
      if (!app.isCloud()) {
        const wsBoardIds = new Set(boards().filter((b) => b.workspaceId === ws.id).map((b) => b.id));
        if (app.tasks().some((t) => wsBoardIds.has(t.boardId || DEFAULT_BOARD_ID))) {
          alert('İçinde görev bulunan çalışma alanı silinemez.');
          return;
        }
        mutateLocal((st) => {
          st.boards = st.boards.filter((b) => b.workspaceId !== ws.id);
          st.workspaces = st.workspaces.filter((w) => w.id !== ws.id);
        });
        toast('Çalışma alanı silindi.');
        return;
      }
      await runApi(() => request('DELETE', `/workspaces/${encodeURIComponent(ws.id)}`), `"${ws.ad}" silindi.`);
    }

    async function deleteBoard(b) {
      if (!confirm(`"${b.ad}" board'u silinsin mi?\n\nİçinde görev veya zaman girişi olan board'lar silinemez.`)) return;
      if (!app.isCloud()) {
        if (app.tasks().some((t) => (t.boardId || DEFAULT_BOARD_ID) === b.id)) {
          alert('İçinde görev bulunan board silinemez.');
          return;
        }
        mutateLocal((st) => { st.boards = st.boards.filter((x) => x.id !== b.id); });
        toast('Board silindi.');
        return;
      }
      await runApi(() => request('DELETE', `/boards/${encodeURIComponent(b.id)}`), `"${b.ad}" silindi.`);
    }

    // ---------- Settings: Granular Permission Matrix ----------

    function detectPreset(kind, raw, effective) {
      if (kind === 'workspace') {
        if (!raw) return 'none';
        if (raw.wsAdmin) return 'admin';
        if (raw.view && raw.createTask && raw.editTask && raw.deleteTask && raw.comment && raw.timesheet && !raw.manageLists) return 'editor';
        if (raw.view && !raw.createTask && !raw.editTask && !raw.deleteTask && raw.comment && raw.timesheet && !raw.manageLists) return 'contributor';
        if (raw.view && !raw.createTask && !raw.editTask && !raw.deleteTask && !raw.comment && !raw.timesheet && !raw.manageLists) return 'viewer';
        return 'custom';
      }
      if (!raw) return 'inherit';
      if (raw.boardAdmin) return 'admin';
      if (raw.view === false) return 'deny';
      if (effective.view && effective.createTask && effective.editTask && effective.deleteTask && effective.comment && effective.timesheet && !effective.manageLists) return 'editor';
      if (effective.view && !effective.createTask && !effective.editTask && !effective.deleteTask && effective.comment && effective.timesheet && !effective.manageLists) return 'contributor';
      if (effective.view && !effective.createTask && !effective.editTask && !effective.deleteTask && !effective.comment && !effective.timesheet && !effective.manageLists) return 'viewer';
      return 'custom';
    }

    function presetPayload(kind, preset) {
      if (preset === 'none' || preset === 'inherit') return null;
      if (preset === 'deny') return { view: false };
      if (preset === 'admin') return kind === 'workspace' ? { wsAdmin: true } : { boardAdmin: true };
      if (preset === 'viewer') return { view: true, createTask: false, editTask: false, deleteTask: false, comment: false, timesheet: false, manageLists: false };
      if (preset === 'contributor') return { view: true, createTask: false, editTask: false, deleteTask: false, comment: true, timesheet: true, manageLists: false };
      if (preset === 'editor') return { view: true, createTask: true, editTask: true, deleteTask: true, comment: true, timesheet: true, manageLists: false };
      return null;
    }

    function effectiveForRow(kind, wp, bp) {
      const out = {};
      if (kind === 'workspace') {
        if (wp && wp.wsAdmin) {
          for (const f of BOARD_FLAGS) out[f.key] = true;
          return { admin: true, ...out };
        }
        for (const f of BOARD_FLAGS) out[f.key] = !!(wp && wp[f.key]);
        return { admin: false, ...out };
      }
      if ((wp && wp.wsAdmin) || (bp && bp.boardAdmin)) {
        for (const f of BOARD_FLAGS) out[f.key] = true;
        return { admin: true, ...out };
      }
      for (const f of BOARD_FLAGS) {
        if (bp && typeof bp[f.key] === 'boolean') out[f.key] = bp[f.key];
        else if (wp && typeof wp[f.key] === 'boolean') out[f.key] = wp[f.key];
        else out[f.key] = false;
      }
      if (!out.view) for (const f of BOARD_FLAGS) out[f.key] = false;
      return { admin: false, ...out };
    }

    function renderPermissionsDetail(panel, closeFn) {
      const org = activeOrg();
      const targets = manageableTargets();
      if (!org || !targets.length) {
        panel.replaceChildren(el('p', { class: 'settings-note', textContent: 'Yetki yönetebileceğiniz bir çalışma alanı veya board bulunamadı.' }));
        return;
      }
      if (!S.permTarget || !targets.some((t) => t.key === S.permTarget)) {
        const curB = activeBoard();
        const defTarget = (curB && targets.find((t) => t.key === `board:${curB.id}`)) || targets[0];
        S.permTarget = defTarget.key;
      }
      const target = targets.find((t) => t.key === S.permTarget);
      const isWs = target.kind === 'workspace';
      const wsObj = isWs ? target.ws : target.ws;
      const boardObj = isWs ? null : target.board;
      const wsPermsMap = (wsObj && wsObj.permissions) || {};
      const boardPermsMap = (boardObj && boardObj.permissions) || {};

      const targetSelect = el('select', {
        class: 'select select-sm perm-target-select',
        'aria-label': 'Yetki kapsamı seçin',
        onchange: (e) => { S.permTarget = e.target.value; renderPermissionsDetail(panel, closeFn); },
      }, ...targets.map((t) => el('option', { value: t.key, textContent: t.label, selected: t.key === S.permTarget })));

      const searchInput = el('input', {
        type: 'search',
        class: 'input input-sm perm-search',
        placeholder: 'Üye ara…',
        value: S.permSearch,
        oninput: (e) => { S.permSearch = e.target.value; renderPermissionsDetail(panel, closeFn); },
      });

      const q = str(S.permSearch).toLocaleLowerCase('tr');
      const members = (org.members || []).filter((m) => !q || m.kullaniciAdi.toLocaleLowerCase('tr').includes(q) || m.email.includes(q) || `${m.ad} ${m.soyad}`.toLocaleLowerCase('tr').includes(q));

      const saveUserPerm = async (memberEmail, nextPerms) => {
        const url = isWs
          ? `/workspaces/${encodeURIComponent(wsObj.id)}/permissions/${encodeURIComponent(memberEmail)}`
          : `/boards/${encodeURIComponent(boardObj.id)}/permissions/${encodeURIComponent(memberEmail)}`;
        await runApi(() => request('PUT', url, { perms: nextPerms }), 'Yetkiler kaydedildi.');
      };

      const rows = members.map((m) => {
        const isMe = S.structure.me && S.structure.me.email === m.email;
        const memberOrgAdmin = m.orgRole === 'admin' || m.sistemYoneticisi === true;
        const wp = wsPermsMap[m.email] || null;
        const bp = boardPermsMap[m.email] || null;
        const memberWsAdmin = !!(wp && wp.wsAdmin);
        const lockedByHigher = memberOrgAdmin || (!isWs && memberWsAdmin);
        const eff = effectiveForRow(target.kind, wp, bp);
        const raw = isWs ? wp : bp;
        const presetVal = lockedByHigher ? 'admin' : detectPreset(target.kind, raw, eff);

        const headLine = el('div', { class: 'perm-member-head' },
          app.buildAvatar(m.kullaniciAdi, 'avatar-sm'),
          el('div', { class: 'perm-member-info' },
            el('span', { class: 'perm-member-name' },
              el('strong', { textContent: m.kullaniciAdi }),
              isMe ? el('span', { class: 'badge badge-me', textContent: 'Siz' }) : null,
              memberOrgAdmin ? el('span', { class: 'badge badge-admin' }, icon('shield', 'icon-sm'), 'Org Yöneticisi') : null,
              !memberOrgAdmin && memberWsAdmin ? el('span', { class: 'badge badge-admin' }, icon('shield', 'icon-sm'), 'Workspace Yöneticisi') : null),
            el('span', { class: 'perm-member-meta', textContent: `${[m.ad, m.soyad].filter(Boolean).join(' ') || m.kullaniciAdi} · ${m.email}` })));

        if (lockedByHigher) {
          return el('div', { class: 'perm-card is-locked' },
            headLine,
            el('p', { class: 'perm-locked-note', textContent: memberOrgAdmin ? 'Organizasyon yöneticisi bu kapsamdaki tüm yetkilerle tam erişime sahiptir.' : 'Çalışma alanı yöneticisi bu çalışma alanındaki tüm board\'larda tam yetkiye sahiptir.' }));
        }

        const presetOptions = isWs
          ? [['none', 'Erişim Yok'], ['viewer', 'Salt Okunur'], ['contributor', 'Yorumcu + Zaman'], ['editor', 'Düzenleyici'], ['admin', 'Workspace Yöneticisi'], ['custom', 'Özel Kombinasyon']]
          : [['inherit', 'Workspace\'ten Miras Al'], ['deny', 'Board\'u Gizle (Engelle)'], ['viewer', 'Salt Okunur'], ['contributor', 'Yorumcu + Zaman'], ['editor', 'Düzenleyici'], ['admin', 'Board Yöneticisi'], ['custom', 'Özel Kombinasyon']];

        const presetSel = el('select', {
          class: 'select select-sm perm-preset',
          'aria-label': `${m.kullaniciAdi} hızlı yetki şablonu`,
          onchange: async (e) => {
            const val = e.target.value;
            if (val === 'custom') return;
            await saveUserPerm(m.email, presetPayload(target.kind, val));
          },
        }, ...presetOptions.map(([v, label]) => el('option', { value: v, textContent: label, selected: v === presetVal, disabled: v === 'custom' })));

        const adminKey = isWs ? 'wsAdmin' : 'boardAdmin';
        const adminChecked = !!(raw && raw[adminKey]);
        const adminBox = el('label', { class: `perm-flag is-admin${adminChecked ? ' is-checked' : ''}`, title: isWs ? 'Board oluşturma, silme ve workspace yetkileri dahil tam yetki' : 'Board ayarları, listeler ve board yetkileri dahil tam yetki' },
          el('input', {
            type: 'checkbox',
            checked: adminChecked,
            onchange: async (e) => {
              if (e.target.checked) {
                await saveUserPerm(m.email, { [adminKey]: true });
              } else {
                await saveUserPerm(m.email, { view: true, createTask: true, editTask: true, deleteTask: true, comment: true, timesheet: true, manageLists: false });
              }
            },
          }),
          el('span', { textContent: isWs ? 'WS Yöneticisi' : 'Board Yöneticisi' }));

        const flagBoxes = BOARD_FLAGS.map((fl) => {
          const checked = eff[fl.key];
          const isExplicit = !isWs && bp && typeof bp[fl.key] === 'boolean';
          const isInherited = !isWs && !isExplicit && wp && wp[fl.key] === true && !(bp && bp.view === false);
          return el('label', {
            class: `perm-flag${checked ? ' is-checked' : ''}${isInherited ? ' is-inherited' : ''}${isExplicit && !checked ? ' is-denied' : ''}`,
            title: `${fl.hint}${isInherited ? ' (Workspace\'ten miras)' : isExplicit ? ' (Board istisnası)' : ''}`,
          },
          el('input', {
            type: 'checkbox',
            checked,
            disabled: adminChecked,
            onchange: async (e) => {
              const on = e.target.checked;
              const next = {};
              if (isWs) {
                for (const x of BOARD_FLAGS) next[x.key] = x.key === fl.key ? on : eff[x.key];
                if (fl.key === 'view' && !on) {
                  await saveUserPerm(m.email, null);
                  return;
                }
                if (fl.key !== 'view' && on) next.view = true;
                await saveUserPerm(m.email, next);
              } else {
                // Board level: build explicit override relative to workspace
                if (fl.key === 'view' && !on) {
                  // If user inherits view from workspace, must explicitly store { view: false } to hide this board.
                  await saveUserPerm(m.email, (wp && wp.view) ? { view: false } : null);
                  return;
                }
                for (const x of BOARD_FLAGS) {
                  let val = x.key === fl.key ? on : eff[x.key];
                  if (fl.key !== 'view' && on && x.key === 'view') val = true;
                  const wsVal = !!(wp && wp[x.key]);
                  if (val !== wsVal || (bp && typeof bp[x.key] === 'boolean')) next[x.key] = val;
                }
                if (!Object.keys(next).length) await saveUserPerm(m.email, null);
                else await saveUserPerm(m.email, next);
              }
            },
          }),
          el('span', { textContent: fl.label }));
        });

        const inheritTag = !isWs && !bp && wp && wp.view
          ? el('span', { class: 'badge badge-muted', textContent: 'Workspace\'ten miras' })
          : !isWs && bp && bp.view === false
            ? el('span', { class: 'badge badge-danger', textContent: 'Bu board gizli' })
            : null;

        return el('div', { class: 'perm-card' },
          el('div', { class: 'perm-card-top' }, headLine, el('div', { class: 'perm-card-controls' }, inheritTag, presetSel)),
          el('div', { class: 'perm-flags' }, adminBox, ...flagBoxes));
      });

      const explain = isWs
        ? 'Workspace seviyesinde verilen yetkiler bu çalışma alanındaki tüm board\'lara miras geçer. İstenen board\'da kullanıcıya özel istisna (kısıtlama veya gizleme) tanımlanabilir.'
        : 'Board seviyesinde verilen yetkiler workspace mirasından önceliklidir. "Workspace\'ten Miras Al" özel istisnayı kaldırır; "Board\'u Gizle" workspace yetkisi olsa bile bu board\'u kullanıcıdan gizler.';

      panel.replaceChildren(
        el('div', { class: 'settings-detail-head' },
          el('span', { class: 'settings-icon', 'aria-hidden': 'true' }, icon('shield')),
          el('div', { class: 'settings-detail-heading' },
            el('h2', { id: 'settings-detail-title', tabIndex: -1, textContent: 'Workspace ve Board Yetkileri' }),
            el('p', { class: 'settings-detail-desc', textContent: 'Her kullanıcı için çalışma alanı ve board bazında ince taneli yetki kombinasyonları tanımlayın.' })),
          iconButton('x', 'Kapat', { class: 'btn btn-ghost btn-icon settings-detail-close', onclick: closeFn })),
        el('div', { class: 'settings-detail-body' },
          el('div', { class: 'perm-toolbar' }, targetSelect, searchInput),
          el('p', { class: 'settings-note' }, icon('info', 'icon-sm'), el('span', { textContent: explain })),
          rows.length ? el('div', { class: 'perm-list' }, ...rows) : el('p', { class: 'ctx-empty', textContent: 'Eşleşen üye yok.' })));
    }

    // ---------- Settings: Scoped Parametric Field & List Editor ----------

    function parametricSummaryBadge(field) {
      const org = activeOrg();
      if (!org || !org.parametric || !org.parametric[field]) return '';
      const cfg = org.parametric[field];
      if (field === 'durum') return VALUE_SCOPE_LABELS[cfg.valueScope] || '';
      if (cfg.enabledMode === 'org') return 'Tüm şirket';
      if (cfg.enabledMode === 'workspaces') return `${(cfg.workspaceIds || []).length} workspace`;
      if (cfg.enabledMode === 'boards') return `${(cfg.boardIds || []).length} board`;
      return 'Kapalı';
    }

    function renderParametricDetail(panel, field, closeFn) {
      const org = activeOrg();
      const ws = activeWorkspace();
      const board = activeBoard();
      if (!org) return;
      const cfg = (org.parametric && org.parametric[field]) || { enabledMode: 'org', workspaceIds: [], boardIds: [], valueScope: 'custom', values: [] };
      const info = fieldInfo(field);
      const label = PARAM_LABELS[field];
      const orgAdmin = org.canManageOrg;

      const bodyParts = [];

      // 1. Scope & Applicability Config Card
      if (orgAdmin) {
        const draft = {
          enabledMode: field === 'durum' ? 'org' : cfg.enabledMode,
          workspaceIds: [...(cfg.workspaceIds || [])],
          boardIds: [...(cfg.boardIds || [])],
          valueScope: cfg.valueScope || 'custom',
        };
        const orgWs = workspaces().filter((w) => w.orgId === org.id);
        const orgBoards = boards().filter((b) => b.orgId === org.id);
        const targetPickWrap = el('div', { class: 'param-targets' });

        const renderTargetPickers = () => {
          targetPickWrap.replaceChildren();
          if (field === 'durum' || draft.enabledMode === 'org' || draft.enabledMode === 'none') {
            targetPickWrap.hidden = true;
            return;
          }
          targetPickWrap.hidden = false;
          if (draft.enabledMode === 'workspaces') {
            targetPickWrap.append(
              el('span', { class: 'field-hint', textContent: 'Bu alanın geçerli olacağı çalışma alanlarını seçin:' }),
              el('div', { class: 'param-checks' }, ...orgWs.map((w) => el('label', { class: 'checkbox' },
                el('input', {
                  type: 'checkbox',
                  checked: draft.workspaceIds.includes(w.id),
                  onchange: (e) => {
                    if (e.target.checked) { if (!draft.workspaceIds.includes(w.id)) draft.workspaceIds.push(w.id); }
                    else draft.workspaceIds = draft.workspaceIds.filter((id) => id !== w.id);
                  },
                }),
                el('span', { textContent: w.ad })))));
          } else if (draft.enabledMode === 'boards') {
            targetPickWrap.append(el('span', { class: 'field-hint', textContent: 'Bu alanın geçerli olacağı board\'ları seçin:' }));
            for (const w of orgWs) {
              const wBoards = orgBoards.filter((b) => b.workspaceId === w.id);
              if (!wBoards.length) continue;
              targetPickWrap.append(
                el('div', { class: 'param-board-group' },
                  el('span', { class: 'param-board-ws', textContent: w.ad }),
                  el('div', { class: 'param-checks' }, ...wBoards.map((b) => el('label', { class: 'checkbox' },
                    el('input', {
                      type: 'checkbox',
                      checked: draft.boardIds.includes(b.id),
                      onchange: (e) => {
                        if (e.target.checked) { if (!draft.boardIds.includes(b.id)) draft.boardIds.push(b.id); }
                        else draft.boardIds = draft.boardIds.filter((id) => id !== b.id);
                      },
                    }),
                    el('span', { textContent: b.ad }))))));
            }
          }
        };

        const modeSel = field === 'durum' ? null : el('select', {
          class: 'select select-sm',
          onchange: (e) => { draft.enabledMode = e.target.value; renderTargetPickers(); },
        }, ...Object.entries(ENABLED_MODE_LABELS).map(([v, t]) => el('option', { value: v, textContent: t, selected: v === draft.enabledMode })));

        const scopeSel = el('select', {
          class: 'select select-sm',
          onchange: (e) => { draft.valueScope = e.target.value; },
        }, ...Object.entries(VALUE_SCOPE_LABELS).map(([v, t]) => el('option', { value: v, textContent: t, selected: v === draft.valueScope })));

        const saveScopeBtn = el('button', {
          type: 'button',
          class: 'btn btn-sm btn-primary',
          onclick: async () => {
            if (!app.isCloud()) {
              mutateLocal((st) => {
                const o = st.organizations.find((x) => x.id === org.id);
                if (o) o.parametric[field] = { ...o.parametric[field], ...draft };
              });
              toast('Alan kapsamı güncellendi.');
              return;
            }
            await runApi(() => request('PUT', `/orgs/${encodeURIComponent(org.id)}/parametric/${field}`, draft), `${label} kapsam ayarı kaydedildi.`);
          },
        }, 'Kapsam ayarını kaydet');

        renderTargetPickers();
        bodyParts.push(el('div', { class: 'param-config-card' },
          el('div', { class: 'param-config-title' }, icon('settings', 'icon-sm'), el('strong', { textContent: 'Geçerlilik ve Seviye Ayarı' })),
          el('div', { class: 'param-config-grid' },
            modeSel ? el('label', { class: 'field' }, el('span', { class: 'field-label', textContent: 'Hangi alanlarda geçerli?' }), modeSel) : null,
            el('label', { class: 'field' }, el('span', { class: 'field-label', textContent: 'Liste yönetim seviyesi' }), scopeSel)),
          targetPickWrap,
          el('div', { class: 'param-config-foot' }, saveScopeBtn)));
      } else {
        const desc = `${field === 'durum' ? 'Tüm şirkette aktif' : `Geçerlilik: ${ENABLED_MODE_LABELS[cfg.enabledMode] || cfg.enabledMode}`} · Liste seviyesi: ${VALUE_SCOPE_LABELS[cfg.valueScope] || cfg.valueScope}`;
        bodyParts.push(el('p', { class: 'settings-note' }, icon('info', 'icon-sm'), el('span', { textContent: desc })));
      }

      // 2. Determine editable level tabs (org / workspace / board)
      const tabs = [];
      if (info.canEditOrg || cfg.valueScope === 'org') tabs.push({ id: 'org', label: `Şirket (${org.ad})`, canEdit: info.canEditOrg });
      if (ws && (cfg.valueScope === 'workspace' || cfg.valueScope === 'custom')) {
        tabs.push({ id: 'workspace', label: `Workspace (${ws.ad})`, canEdit: info.canEditWorkspace });
      }
      if (board && (cfg.valueScope === 'board' || cfg.valueScope === 'custom')) {
        tabs.push({ id: 'board', label: `Board (${board.ad})`, canEdit: info.canEditBoard });
      }
      if (!tabs.length) tabs.push({ id: info.source || 'org', label: 'Aktif Liste', canEdit: false });

      let selectedLevel = S.paramTab[field];
      if (!tabs.some((t) => t.id === selectedLevel)) {
        const preferred = tabs.find((t) => t.id === info.source && t.canEdit) || tabs.find((t) => t.canEdit) || tabs[0];
        selectedLevel = preferred.id;
      }
      S.paramTab[field] = selectedLevel;
      const curTab = tabs.find((t) => t.id === selectedLevel) || tabs[0];

      if (tabs.length > 1) {
        bodyParts.push(el('div', { class: 'param-level-tabs', role: 'tablist' },
          ...tabs.map((t) => el('button', {
            type: 'button',
            role: 'tab',
            class: `chip-btn${t.id === selectedLevel ? ' is-active' : ''}`,
            'aria-selected': String(t.id === selectedLevel),
            onclick: () => { S.paramTab[field] = t.id; renderParametricDetail(panel, field, closeFn); },
          }, t.label))));
      }

      // Determine values & custom status for selectedLevel
      let levelValues = cfg.values || [];
      let isCustomized = false;
      let targetBoardsForUsage = [];
      if (selectedLevel === 'org') {
        levelValues = normalizeListValues(field, cfg.values);
        targetBoardsForUsage = boards().filter((b) => b.orgId === org.id).map((b) => b.id);
      } else if (selectedLevel === 'workspace' && ws) {
        isCustomized = !!(ws.lists && Array.isArray(ws.lists[field]));
        levelValues = isCustomized ? normalizeListValues(field, ws.lists[field], cfg.values) : normalizeListValues(field, cfg.values);
        targetBoardsForUsage = boards().filter((b) => b.workspaceId === ws.id).map((b) => b.id);
      } else if (selectedLevel === 'board' && board) {
        isCustomized = !!(board.lists && Array.isArray(board.lists[field]));
        const wsVals = ws && ws.lists && Array.isArray(ws.lists[field]) ? ws.lists[field] : cfg.values;
        levelValues = isCustomized ? normalizeListValues(field, board.lists[field], wsVals) : normalizeListValues(field, wsVals);
        targetBoardsForUsage = [board.id];
      }

      const sendListMutation = async (payload, msg) => {
        if (!app.isCloud()) {
          mutateLocal((st) => {
            const o = st.organizations.find((x) => x.id === org.id);
            const w = ws ? st.workspaces.find((x) => x.id === ws.id) : null;
            const b = board ? st.boards.find((x) => x.id === board.id) : null;
            if (payload.rename) {
              const { from, to } = payload.rename;
              const next = levelValues.map((v) => (v === from ? to : v));
              localRenameTasks(targetBoardsForUsage, field, from, to);
              if (selectedLevel === 'org') o.parametric[field].values = next;
              else if (selectedLevel === 'workspace' && w) { w.lists = w.lists || {}; w.lists[field] = next; }
              else if (selectedLevel === 'board' && b) { b.lists = b.lists || {}; b.lists[field] = next; }
            } else if (payload.values === null) {
              if (selectedLevel === 'workspace' && w && w.lists) delete w.lists[field];
              if (selectedLevel === 'board' && b && b.lists) delete b.lists[field];
            } else {
              const next = normalizeListValues(field, payload.values);
              if (selectedLevel === 'org') o.parametric[field].values = next;
              else if (selectedLevel === 'workspace' && w) { w.lists = w.lists || {}; w.lists[field] = next; }
              else if (selectedLevel === 'board' && b) { b.lists = b.lists || {}; b.lists[field] = next; }
            }
          });
          if (msg) toast(msg);
          return true;
        }
        const endpoint = selectedLevel === 'org'
          ? `/orgs/${encodeURIComponent(org.id)}/parametric/${field}`
          : selectedLevel === 'workspace'
            ? `/workspaces/${encodeURIComponent(ws.id)}/lists/${field}`
            : `/boards/${encodeURIComponent(board.id)}/lists/${field}`;
        const res = await runApi(() => request('PUT', endpoint, payload), msg);
        return !!res;
      };

      if (selectedLevel !== 'org') {
        bodyParts.push(el('div', { class: 'param-inherit-bar' },
          el('span', { class: 'field-hint', textContent: isCustomized ? 'Bu seviyede özelleştirilmiş liste kullanılıyor.' : 'Şu an üst seviyeden miras alınıyor; değişiklik yapıldığında bu seviyeye özel liste oluşturulur.' }),
          isCustomized && curTab.canEdit ? el('button', {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            onclick: async () => {
              if (!confirm('Özel liste kaldırılıp üst seviyeden miras alınsın mı?')) return;
              await sendListMutation({ values: null }, 'Üst seviye listesi geri yüklendi.');
            },
          }, 'Mirasa dön') : null));
      }

      if (!curTab.canEdit) {
        bodyParts.push(el('p', { class: 'settings-note' }, icon('lock', 'icon-sm'), el('span', { textContent: 'Bu seviyedeki listeyi düzenleme yetkiniz yok.' })));
      }
      if (field === 'durum') {
        bodyParts.push(el('p', { class: 'settings-note' }, icon('lock', 'icon-sm'), el('span', { textContent: `"${DONE}" durumu sabittir ve her zaman en sonda yer alır.` })));
      }
      if (field === 'ortam') {
        bodyParts.push(el('p', { class: 'settings-note' }, icon('lock', 'icon-sm'), el('span', { textContent: `Varsayılan "${DEFAULT_ORTAM}" değeri sabittir; değiştirilemez ve silinemez.` })));
      }

      const firstMovable = field === 'ortam' ? 1 : 0;
      const lastMovable = field === 'durum' ? levelValues.length - 2 : levelValues.length - 1;
      const isFixed = (v) => (field === 'durum' && v === DONE) || (field === 'ortam' && v === DEFAULT_ORTAM);

      const listEl = el('ul', { class: 'settings-values', 'aria-label': `${label} değerleri` }, ...levelValues.map((value, i) => {
        const fixed = isFixed(value);
        const used = localBoardUsageCount(targetBoardsForUsage, field, value);
        const marker = el('span', { class: `status-dot tone-${app.toneFor(field, value)}`, 'aria-hidden': 'true' });
        const input = el('input', {
          type: 'text',
          class: 'input input-sm settings-value-input',
          value,
          disabled: fixed || !curTab.canEdit,
          'aria-label': `${label} değeri`,
          onkeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
            else if (e.key === 'Escape') { e.preventDefault(); input.value = value; }
          },
          onchange: async () => {
            const next = str(input.value);
            if (!next || next === value) { input.value = value; return; }
            if (levelValues.some((v) => v !== value && sameText(v, next))) {
              alert(`"${next}" zaten listede var.`);
              input.value = value;
              return;
            }
            const ok = await sendListMutation({ rename: { from: value, to: next } }, 'Değer yeniden adlandırıldı.');
            if (!ok) input.value = value;
          },
        });
        const move = async (delta) => {
          const target = i + delta;
          if (target < firstMovable || target > lastMovable) return;
          const next = [...levelValues];
          [next[i], next[target]] = [next[target], next[i]];
          await sendListMutation({ values: next });
        };
        const remove = async () => {
          if (used > 0) { alert(`"${value}" ${used} görevde kullanılıyor. Önce bu görevlerin değerini değiştirin.`); return; }
          if (field === 'durum' && levelValues.filter((d) => d !== DONE).length <= 1) {
            alert('"Tamamlandı" dışında en az bir durum değeri bulunmalıdır.');
            return;
          }
          if (!confirm(`"${value}" ${label} listesinden silinsin mi?`)) return;
          await sendListMutation({ values: levelValues.filter((v) => v !== value) }, `"${value}" silindi.`);
        };
        const usageNode = used
          ? (field !== 'ortam' && selectedLevel === 'board'
            ? el('button', { type: 'button', class: 'badge usage usage-link', onclick: () => app.openTasksWithFilter(field, value) }, `${used} görev`, icon('chevron-right', 'icon-sm'))
            : el('span', { class: 'badge usage', textContent: `${used} görev` }))
          : el('span', { class: 'badge usage is-zero', textContent: 'Kullanılmıyor' });

        return el('li', { class: 'settings-value' },
          marker,
          el('span', { class: 'settings-value-field' }, input),
          usageNode,
          curTab.canEdit ? el('span', { class: 'settings-actions' },
            iconButton('arrow-up', 'Yukarı taşı', { disabled: fixed || i <= firstMovable, onclick: () => move(-1) }),
            iconButton('arrow-down', 'Aşağı taşı', { disabled: fixed || i >= lastMovable, onclick: () => move(1) }),
            fixed
              ? el('span', { class: 'settings-lock', title: 'Sabit değer silinemez' }, icon('lock', 'icon-sm'))
              : iconButton('trash', 'Sil', { class: `btn btn-ghost btn-icon btn-sm btn-danger${used ? ' is-blocked' : ''}`, onclick: remove })) : null);
      }));

      bodyParts.push(listEl);

      const foot = [];
      if (curTab.canEdit) {
        const addInput = el('input', {
          type: 'text',
          class: 'input input-sm',
          placeholder: `Yeni ${label.toLocaleLowerCase('tr')}…`,
          'aria-label': `Yeni ${label} ekle`,
          onkeydown: async (e) => {
            if (e.key === 'Enter') { e.preventDefault(); await doAdd(); }
            else if (e.key === 'Escape') { addInput.value = ''; }
          },
        });
        const doAdd = async () => {
          const val = str(addInput.value);
          if (!val) return;
          if (levelValues.some((v) => sameText(v, val))) { alert(`"${val}" zaten listede var.`); return; }
          const next = field === 'durum'
            ? [...levelValues.slice(0, -1), val, DONE]
            : [...levelValues, val];
          if (await sendListMutation({ values: next }, `"${val}" eklendi.`)) addInput.value = '';
        };
        foot.push(el('div', { class: 'settings-detail-foot' },
          addInput,
          el('button', { type: 'button', class: 'btn btn-sm', onclick: doAdd }, icon('plus', 'icon-sm'), 'Ekle')));
      }

      const iconName = field === 'alan' ? 'tag' : field === 'ortam' ? 'server' : 'status';
      panel.replaceChildren(
        el('div', { class: 'settings-detail-head' },
          el('span', { class: 'settings-icon', 'aria-hidden': 'true' }, icon(iconName)),
          el('div', { class: 'settings-detail-heading' },
            el('h2', { id: 'settings-detail-title', tabIndex: -1 },
              label,
              el('span', { class: 'count-badge', textContent: String(levelValues.length) })),
            el('p', { class: 'settings-detail-desc', textContent: `${label} değerlerini ve hangi workspace/board'larda geçerli olduğunu yönetin.` })),
          iconButton('x', 'Kapat', { class: 'btn btn-ghost btn-icon settings-detail-close', onclick: closeFn })),
        el('div', { class: 'settings-detail-body' }, ...bodyParts),
        ...foot);
    }

    setupSwitcher();

    return {
      DEFAULT_ORG_ID,
      DEFAULT_WS_ID,
      DEFAULT_BOARD_ID,
      seedLocalStructure,
      recomputeLocalFields,
      get structure() { return S.structure; },
      setStructure,
      fetchStructure,
      orgs,
      workspaces,
      boards,
      orgById,
      workspaceById,
      boardById,
      activeOrg,
      activeWorkspace,
      activeBoard,
      activeOrgId: () => S.orgId,
      activeWorkspaceId: () => S.workspaceId,
      activeBoardId: () => S.boardId,
      selectOrg,
      selectBoard,
      isSystemAdmin,
      isOrgAdmin,
      workspacePerms,
      boardPerms,
      canManageAnyPermissions,
      canManageStructure,
      hasAnyBoard: () => boards().length > 0,
      fieldInfo,
      isFieldEnabled,
      resolvedLists,
      scopeBoardIds,
      boardLabel,
      breadcrumbText,
      parametricSummaryBadge,
      renderSwitcher,
      buildStructureMasterRows,
      renderHierarchyDetail,
      renderPermissionsDetail,
      renderParametricDetail,
      openPermissionsFor,
    };
  }

  window.TaskHierarchy = { create, seedLocalStructure, recomputeLocalFields, DEFAULT_ORG_ID, DEFAULT_WS_ID, DEFAULT_BOARD_ID };
})();
