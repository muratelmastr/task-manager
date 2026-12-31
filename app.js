(() => {
  'use strict';

  const STORAGE_KEY = 'taskManager.v1';
  const CLOUD_CACHE_KEY = 'taskManager.cloud.v2';
  const MIGRATED_KEY = 'taskManager.v1.migratedAt';
  const VIEW_KEY = 'taskManager.view';
  const TS_TAB_KEY = 'taskManager.tsTab';
  const NOTIFY_KEY = 'taskManager.notifyPending';
  const POLL_MS = 30000;
  const config = window.TASK_MANAGER_CONFIG || {};
  // Shared database: the Azure API (apiUrl, always with sign-in) or Firebase (databaseUrl [+ apiKey]).
  const cloudEnabled = !!((config.apiUrl || config.databaseUrl) && window.TaskCloud);
  // With an apiUrl/apiKey every team member signs in with their own e-mail and password.
  const auth = cloudEnabled && (config.apiUrl || config.apiKey) && window.TaskAuth ? window.TaskAuth.createAuth(config) : null;
  // Task numbers and descriptions work in local mode and in the signed-in shared database;
  // attachments need the shared database. The legacy no-login mode keeps the old record format.
  const richTasks = !cloudEnabled || !!auth;
  const attachmentsEnabled = !!auth;
  const timesheetEnabled = !!auth && !!window.TaskTimesheet;
  // Assignment mails are sent by the API (see api/).
  const notifyUrl = auth ? String(config.notifyUrl || (config.apiUrl ? `${String(config.apiUrl).replace(/\/+$/, '')}/assignment-notify` : '')).trim() : '';
  // Task comments live in the Azure API (they need its comment-notify mail function).
  const commentsEnabled = !!auth && !!config.apiUrl;
  const commentNotifyUrl = commentsEnabled ? `${String(config.apiUrl).replace(/\/+$/, '')}/comment-notify` : '';
  // Task reminders are stored and mailed by the Azure API.
  const remindersUrl = commentsEnabled ? `${String(config.apiUrl).replace(/\/+$/, '')}/reminders` : '';
  // User management (managers only) is done by the Azure API.
  const usersUrl = commentsEnabled ? `${String(config.apiUrl).replace(/\/+$/, '')}/users` : '';
  // Organization / Workspace / Board hierarchy, permissions, and scoped parametric lists.
  const structureUrl = commentsEnabled ? `${String(config.apiUrl).replace(/\/+$/, '')}/structure` : '';
  const DEFAULT_BOARD_ID = 'board-default';
  // Login notification (saved-session app open; password sign-in notifies server-side).
  const loginNotifyUrl = commentsEnabled ? `${String(config.apiUrl).replace(/\/+$/, '')}/login-notify` : '';
  const COMMENT_NOTIFY_KEY = 'taskManager.commentNotifyPending';
  const MAX_COMMENT = 600;
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const CHUNK_BYTES = 384 * 1024; // 512 KB once base64-encoded
  const LOGIN_MESSAGE_KEY = 'taskManager.loginMessage';
  const LOGIN_NOTIFIED_KEY = 'taskManager.loginNotified';
  const DONE = 'Tamamlandı';
  const RED_DAYS = 3;
  const YELLOW_DAYS = 7;
  const BACKUP_WARN_DAYS = 7;
  const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';

  const LIST_LABELS = { alan: 'Alan', sahip: 'Sahip', durum: 'Durum', ortam: 'Ortam' };
  const LIST_KEYS = Object.keys(LIST_LABELS);
  // Lists with a filter in the toolbar.
  const FILTER_KEYS = ['alan', 'sahip', 'durum'];

  // Ortam values come from the settings. The default is fixed: it is always first in the list,
  // can't be renamed or removed, and is stored as a missing field (like the default priority).
  const DEFAULT_ORTAM = 'N/A';

  // Fixed priority levels (not editable in settings). Ordered from highest to lowest.
  const PRIORITIES = ['Yüksek', 'Orta', 'Düşük'];
  const DEFAULT_PRIORITY = 'Orta';
  const PRIORITY_STYLE = {
    'Yüksek': { cls: 'prio-high', icon: 'prio-high' },
    'Orta': { cls: 'prio-medium', icon: 'prio-medium' },
    'Düşük': { cls: 'prio-low', icon: 'prio-low' },
  };
  const PRIORITY_ALIASES = { high: 'Yüksek', medium: 'Orta', low: 'Düşük' };
  const NO_PRIORITY_LABEL = 'Belirtilmemiş';

  const DEFAULT_LISTS = {
    alan: ['Skymate', 'SkyBee', 'Copilot Specialization', 'Fabric Specialization', 'Bulut360 - CRM', 'İş Ortağı Portalı', 'Sertifikasyon', 'Copilot Engage'],
    sahip: ['Murat', 'Serhat', 'Kaan', 'FurkanC', 'FurkanS', 'Erdem'],
    durum: ['Başlanmadı', 'Devam Ediyor', 'Beklemede', DONE],
    ortam: [DEFAULT_ORTAM, 'Test', 'Pre-Prod', 'Prod'],
  };

  const collator = new Intl.Collator('tr', { sensitivity: 'base', numeric: true });
  const $ = (sel) => document.querySelector(sel);

  // ---------- Helpers ----------

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  const nowIso = () => new Date().toISOString();
  const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
  const isIsoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(parseLocalDate(v).getTime());
  const sameText = (a, b) => collator.compare(a, b) === 0;

  function parseLocalDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function daysUntil(iso) {
    const today = parseLocalDate(todayIso());
    return Math.round((parseLocalDate(iso) - today) / 86400000);
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
  }

  const formatDate = (iso) => parseLocalDate(iso).toLocaleDateString('tr-TR');

  function uniqueValues(values) {
    const out = [];
    for (const v of values) if (v && !out.some((x) => sameText(x, v))) out.push(v);
    return out;
  }

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if ((k.startsWith('aria-') || k === 'role') && v !== undefined && v !== null && v !== false) node.setAttribute(k, v);
      else if (v !== undefined && v !== null && v !== false) node[k] = v;
    }
    for (const c of children) if (c !== null && c !== undefined) node.append(c);
    return node;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function icon(name, cls = '') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', `icon ${cls}`.trim());
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  // ---------- Visual tones (derived from values, not stored) ----------

  const TONES = ['blue', 'violet', 'teal', 'pink', 'indigo', 'cyan', 'orange', 'moss', 'amber', 'green'];
  const EXTRA_STATUS_TONES = ['violet', 'teal', 'pink', 'indigo', 'cyan', 'orange', 'moss'];
  const STATUS_TONES = { 'başlanmadı': 'gray', 'devam ediyor': 'blue', 'beklemede': 'amber', 'tamamlandı': 'green' };
  const ORTAM_TONES = { 'n/a': 'gray', test: 'teal', 'pre-prod': 'amber', prod: 'red' };

  function hashText(text) {
    let h = 0;
    for (const ch of text.toLocaleLowerCase('tr')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return h;
  }

  function toneFor(key, value) {
    if (!value) return 'gray';
    if (key === 'durum') {
      return STATUS_TONES[value.toLocaleLowerCase('tr')] || EXTRA_STATUS_TONES[hashText(value) % EXTRA_STATUS_TONES.length];
    }
    if (key === 'ortam' && ORTAM_TONES[value.toLocaleLowerCase('tr')]) return ORTAM_TONES[value.toLocaleLowerCase('tr')];
    return TONES[hashText(value) % TONES.length];
  }

  function setTone(node, tone) {
    [...node.classList].filter((c) => c.startsWith('tone-')).forEach((c) => node.classList.remove(c));
    node.classList.add(`tone-${tone}`);
  }

  function initials(name) {
    const words = name.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '';
    if (words.length > 1) return (words[0][0] + words[1][0]).toLocaleUpperCase('tr');
    const w = words[0];
    const cap = [...w.slice(1)].find((c) => c !== c.toLocaleLowerCase('tr'));
    return (w[0] + (cap || '')).toLocaleUpperCase('tr');
  }

  function updateAvatar(avatar, name) {
    avatar.classList.toggle('avatar-empty', !name);
    if (name) {
      setTone(avatar, toneFor('sahip', name));
      avatar.textContent = initials(name);
    } else {
      setTone(avatar, 'gray');
      avatar.replaceChildren(icon('user'));
    }
  }

  function buildAvatar(name, cls = '') {
    const avatar = el('span', { class: `avatar ${cls}`.trim(), 'aria-hidden': 'true' });
    updateAvatar(avatar, name);
    return avatar;
  }

  // ---------- Rich text (task descriptions) ----------

  // Descriptions may embed images as data URIs: the whole HTML is capped at MAX_DESCRIPTION_CHARS,
  // the part outside the images at MAX_DESCRIPTION_TEXT_CHARS.
  const MAX_DESCRIPTION_CHARS = 3000000;
  const MAX_DESCRIPTION_TEXT_CHARS = 100000;
  const MAX_IMAGE_BYTES = 1024 * 1024;
  const MAX_IMAGE_SIDE = 1920;
  // Allowed tags (others are unwrapped, keeping their text) and tag aliases.
  const RICH_TAGS = new Set(['P', 'BR', 'STRONG', 'EM', 'U', 'S', 'H2', 'H3', 'UL', 'OL', 'LI', 'A', 'BLOCKQUOTE', 'CODE', 'PRE', 'IMG']);
  const RICH_ALIASES = { B: 'STRONG', I: 'EM', STRIKE: 'S', DEL: 'S', H1: 'H2', H4: 'H3', H5: 'H3', H6: 'H3', DIV: 'P' };
  // Dropped together with their content.
  const RICH_DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'HEAD', 'META', 'LINK', 'TEMPLATE', 'SVG', 'MATH', 'VIDEO', 'AUDIO', 'CANVAS', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'NOSCRIPT', 'TITLE', 'XML']);
  const safeHref = (href) => {
    const h = str(href);
    return /^(https?:|mailto:)/i.test(h) ? h : '';
  };
  // Only embedded raster images: remote/blob sources would leak reads or break after reload.
  const IMAGE_SRC_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
  const safeImageSrc = (src) => {
    const s = String(src || '').replace(/\s+/g, '');
    return IMAGE_SRC_RE.test(s) ? s : '';
  };
  // Plain-text web addresses become links; trailing punctuation and an unbalanced ")" stay outside.
  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
  function linkifyText(text) {
    const parts = [];
    let last = 0;
    for (const m of text.matchAll(URL_RE)) {
      let url = m[0].replace(/[.,;:!?'"]+$/, '');
      while (url.endsWith(')') && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) url = url.slice(0, -1);
      url = url.replace(/[.,;:!?'"]+$/, '');
      const href = safeHref(/^www\./i.test(url) ? `https://${url}` : url);
      if (!href || /^(https?:\/\/|www\.)$/i.test(url)) continue;
      if (m.index > last) parts.push(text.slice(last, m.index));
      const a = document.createElement('a');
      a.setAttribute('href', href);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
      a.textContent = url;
      parts.push(a);
      last = m.index + url.length;
    }
    if (last < text.length) parts.push(text.slice(last));
    return parts;
  }
  const hasContent = (node) => !!(node.textContent.trim() || node.querySelector('img'));
  const descriptionTextLength = (html) => html.replace(/src="data:[^"]*"/g, 'src=""').length;

  // Whitelist sanitizer: parses in an inert document, rebuilds only allowed elements without attributes
  // (links keep a checked href; bare URLs outside links/code become links). Used on paste, before
  // saving and before rendering.
  function sanitizeHtml(html) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    const out = document.createElement('div');
    const copy = (src, dest, plain = false) => {
      for (const node of src.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          if (plain) dest.append(node.nodeValue);
          else dest.append(...linkifyText(node.nodeValue));
          continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = RICH_ALIASES[node.tagName] || node.tagName;
        if (RICH_DROP.has(tag)) continue;
        if (!RICH_TAGS.has(tag)) { copy(node, dest, plain); continue; }
        const elx = document.createElement(tag);
        if (tag === 'IMG') {
          const src = safeImageSrc(node.getAttribute('src'));
          if (!src) continue;
          elx.setAttribute('src', src);
          elx.setAttribute('alt', '');
          dest.append(elx);
          continue;
        }
        if (tag === 'A') {
          const href = safeHref(node.getAttribute('href'));
          if (!href) { copy(node, dest, plain); continue; }
          elx.setAttribute('href', href);
          elx.setAttribute('target', '_blank');
          elx.setAttribute('rel', 'noopener noreferrer');
        }
        copy(node, elx, plain || tag === 'A' || tag === 'CODE' || tag === 'PRE');
        dest.append(elx);
      }
    };
    copy(doc.body, out);
    // Loose inline content at the top level goes into paragraphs; empty paragraphs are dropped.
    const BLOCKS = new Set(['P', 'H2', 'H3', 'UL', 'OL', 'BLOCKQUOTE', 'PRE']);
    const normalized = document.createElement('div');
    let para = null;
    for (const node of [...out.childNodes]) {
      if (node.nodeType === Node.ELEMENT_NODE && BLOCKS.has(node.nodeName)) {
        para = null;
        if (node.nodeName === 'P' && !hasContent(node)) continue;
        normalized.append(node);
      } else if (node.nodeName === 'BR' && para) {
        para = null; // a line break between loose runs starts a new paragraph
      } else if (node.nodeName !== 'BR' && !(node.nodeType === Node.TEXT_NODE && !para && !node.nodeValue.trim())) {
        if (!para) { para = document.createElement('p'); normalized.append(para); }
        para.append(node);
      }
    }
    normalized.querySelectorAll('li').forEach((li) => { if (!hasContent(li)) li.remove(); });
    normalized.querySelectorAll('ul, ol').forEach((list) => { if (!list.children.length) list.remove(); });
    normalized.querySelectorAll('p').forEach((p) => { if (!hasContent(p)) p.remove(); });
    return hasContent(normalized) ? normalized.innerHTML : '';
  }

  // Plain text for Excel export.
  function htmlToText(html) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    doc.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
    doc.querySelectorAll('img').forEach((img) => img.replaceWith(' [Resim] '));
    doc.querySelectorAll('li').forEach((li) => li.prepend('• '));
    doc.querySelectorAll('p, h2, h3, li, blockquote, pre').forEach((b) => b.append('\n'));
    return doc.body.textContent.replace(/\n{3,}/g, '\n\n').trim();
  }

  let toastTimer;
  function toast(message) {
    const t = $('#toast');
    t.textContent = message;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
  }

  // ---------- Data layer ----------

  function seedData() {
    return { version: 1, lists: structuredCloneSafe(DEFAULT_LISTS), tasks: [], meta: { lastBackupAt: null } };
  }

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // A missing value means the default; an explicit empty string means "no priority".
  function normalizePriority(value) {
    if (value === undefined || value === null) return DEFAULT_PRIORITY;
    const s = str(value);
    if (!s) return '';
    return PRIORITIES.find((p) => sameText(p, s)) || PRIORITY_ALIASES[s.toLowerCase()] || DEFAULT_PRIORITY;
  }

  // A missing or empty value means the default (N/A).
  function normalizeOrtam(value) {
    const s = str(value);
    return !s || sameText(s, DEFAULT_ORTAM) ? DEFAULT_ORTAM : s;
  }

  // Values that can't be moved, renamed or removed in the settings.
  const isFixedValue = (key, value) => (key === 'durum' && value === DONE) || (key === 'ortam' && value === DEFAULT_ORTAM);

  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || !raw.lists || typeof raw.lists !== 'object' || !Array.isArray(raw.tasks)) {
      throw new Error('Geçersiz dosya biçimi: "lists" ve "tasks" alanları bulunamadı.');
    }
    const lists = {};
    for (const key of LIST_KEYS) {
      // Data saved before the Ortam list existed gets its default values.
      const arr = Array.isArray(raw.lists[key]) ? raw.lists[key] : key === 'ortam' ? DEFAULT_LISTS.ortam : [];
      lists[key] = uniqueValues(arr.map(str));
    }
    lists.durum = lists.durum.filter((v) => !sameText(v, DONE));
    lists.durum.push(DONE);
    lists.ortam = [DEFAULT_ORTAM, ...lists.ortam.filter((v) => !sameText(v, DEFAULT_ORTAM))];

    const seenIds = new Set();
    const tasks = raw.tasks.filter((t) => t && typeof t === 'object').map((t) => {
      let id = str(t.id);
      if (!id || seenIds.has(id)) id = uid();
      seenIds.add(id);
      const created = str(t.createdAt) || nowIso();
      let durum = str(t.durum);
      if (sameText(durum, DONE)) durum = DONE;
      if (!durum) durum = firstOpenStatus(lists);
      return {
        id,
        boardId: str(t.boardId) || DEFAULT_BOARD_ID,
        alan: str(t.alan),
        gorev: str(t.gorev),
        sahip: str(t.sahip),
        durum,
        oncelik: normalizePriority(t.oncelik),
        ortam: normalizeOrtam(t.ortam),
        tamamlanmaTarihi: isIsoDate(t.tamamlanmaTarihi) ? t.tamamlanmaTarihi : '',
        createdAt: created,
        updatedAt: str(t.updatedAt) || created,
        completedAt: durum === DONE ? (str(t.completedAt) || null) : null,
        createdBy: str(t.createdBy),
        no: normalizeNo(t.no),
        // Description: kept in the task only in local mode; the shared database stores it in /details.
        aciklama: typeof t.aciklama === 'string' ? sanitizeHtml(t.aciklama) : '',
        aciklamaVar: t.aciklamaVar === true,
        ekSayisi: normalizeCount(t.ekSayisi),
        yorumSayisi: normalizeCount(t.yorumSayisi),
      };
    });

    // Values referenced by tasks must exist in the lists so they remain selectable.
    for (const key of LIST_KEYS) {
      for (const t of tasks) {
        if (t[key] && !lists[key].includes(t[key])) {
          if (key === 'durum') lists.durum.splice(lists.durum.length - 1, 0, t[key]);
          else lists[key].push(t[key]);
        }
      }
    }

    const meta = raw.meta && typeof raw.meta === 'object' ? raw.meta : {};
    const out = { version: 1, lists, tasks, meta: { lastBackupAt: str(meta.lastBackupAt) || null, nextNo: normalizeNo(meta.nextNo) } };
    if (raw.hierarchy && typeof raw.hierarchy === 'object') out.hierarchy = raw.hierarchy;
    return out;
  }

  function normalizeNo(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 9999999 ? n : null;
  }

  function normalizeCount(v) {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 && n <= 1000 ? n : 0;
  }

  const taskNoLabel = (t) => (t.no ? `#${t.no}` : '');
  const hasDescription = (t) => !!(t.aciklama || t.aciklamaVar);

  // Local mode: tasks get the next free number when they are saved (existing ones by creation date).
  function numberLocalTasks() {
    const pending = data.tasks.filter((t) => !t.no).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    let next = Math.max(data.meta.nextNo || 1, ...data.tasks.map((t) => (t.no || 0) + 1));
    for (const t of pending) t.no = next++;
    data.meta.nextNo = next;
  }

  function load() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return seedData();
    try {
      return normalize(JSON.parse(raw));
    } catch (err) {
      const backupKey = `${STORAGE_KEY}.corrupt-${Date.now()}`;
      localStorage.setItem(backupKey, raw);
      alert(`Kayıtlı veriler okunamadı (${err.message}). Eski veri "${backupKey}" anahtarıyla saklandı; boş liste ile başlanıyor.`);
      return seedData();
    }
  }

  // Cloud mode: localStorage only caches the last known data plus the server snapshot,
  // so unsaved changes survive a reload and are pushed on the next sync.
  function loadCloudCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(CLOUD_CACHE_KEY));
      if (raw && raw.data) {
        const remote = raw.remote && raw.remote.tasks && raw.remote.lists ? raw.remote : { tasks: {}, lists: {} };
        return { data: normalize(raw.data), remote, lastSyncAt: raw.lastSyncAt || null, users: Array.isArray(raw.users) ? raw.users : null, structure: raw.structure || null };
      }
    } catch (err) {
      console.warn('Önbellek okunamadı', err);
    }
    return { data: seedData(), remote: { tasks: {}, lists: {} }, lastSyncAt: null, users: null, structure: null };
  }

  function persistCloudCache() {
    try {
      localStorage.setItem(CLOUD_CACHE_KEY, JSON.stringify({
        data,
        remote: cloud.remote,
        lastSyncAt: cloud.lastSyncAt,
        users: directory,
        structure: hierarchy ? hierarchy.structure : null,
      }));
    } catch (err) {
      console.warn('Önbellek yazılamadı', err);
    }
  }

  function save() {
    if (cloud) {
      persistCloudCache();
      scheduleSync();
      return;
    }
    try {
      numberLocalTasks();
      if (hierarchy && hierarchy.structure) data.hierarchy = hierarchy.structure;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      alert(`Veriler kaydedilemedi: ${err.message}`);
    }
  }

  function firstOpenStatus(lists = data.lists) {
    return lists.durum.find((d) => d !== DONE) || DONE;
  }

  // status: loading | saving | saved | error | offline
  const cloud = cloudEnabled ? {
    store: null, remote: { tasks: {}, lists: {} }, ready: false,
    status: 'loading', error: null, lastSyncAt: null, timer: null, queue: Promise.resolve(), renderPending: false,
  } : null;

  let data;
  let hierarchy = null;
  let cachedStructure = null;
  // Team members from /users (signed-in mode only): [{ ad, soyad, kullaniciAdi, email, sira, yonetici, atanabilir }]
  let directory = null;
  let currentUser = null;
  // The signed-in user's pending reminders (see Reminders): taskId -> [{ id, gorevId, zaman, not? }].
  const myReminders = { byTask: new Map(), loaded: false, error: '', loading: null, again: false };
  if (cloud) {
    const cache = loadCloudCache();
    data = cache.data;
    cachedStructure = cache.structure;
    Object.assign(cloud, { remote: cache.remote, lastSyncAt: cache.lastSyncAt });
    if (auth) setDirectory(cache.users);
  } else {
    data = load();
    save();
  }

  // Hierarchy accessors (fallback cleanly when hierarchy hasn't loaded yet).
  const activeBoardId = () => (hierarchy && hierarchy.activeBoardId()) || DEFAULT_BOARD_ID;
  const hasActiveBoard = () => (!hierarchy ? true : !!hierarchy.activeBoard());
  const boardTasks = () => {
    if (hierarchy && !hierarchy.hasAnyBoard()) return [];
    const bid = activeBoardId();
    return data.tasks.filter((t) => (t.boardId || DEFAULT_BOARD_ID) === bid);
  };
  const myPerms = (bid) => (hierarchy
    ? hierarchy.boardPerms(bid)
    : { orgAdmin: !cloud, wsAdmin: !cloud, boardAdmin: !cloud, view: true, createTask: true, editTask: true, deleteTask: true, comment: true, timesheet: true, manageLists: true, canManageBoard: !cloud });
  const fieldEnabled = (field, bid) => (!hierarchy || hierarchy.isFieldEnabled(field, bid));

  function syncActiveBoardLists() {
    if (!hierarchy || !hierarchy.activeBoard()) return;
    const resolved = hierarchy.resolvedLists();
    for (const k of ['durum', 'alan', 'ortam']) {
      if (Array.isArray(resolved[k]) && resolved[k].length) data.lists[k] = [...resolved[k]];
      else if (k === 'alan') data.lists.alan = [];
    }
    if (Array.isArray(resolved.sahip)) data.lists.sahip = [...resolved.sahip];
  }

  function scopeLabelsForReports() {
    if (!hierarchy || !hierarchy.structure) return { multi: false, board: 'Aktif Board', workspace: 'Aktif Workspace', org: 'Tüm Board\'lar' };
    const org = hierarchy.activeOrg();
    const ws = hierarchy.activeWorkspace();
    const b = hierarchy.activeBoard();
    const orgBoards = org ? hierarchy.boards().filter((x) => x.orgId === org.id) : [];
    const wsBoards = ws ? orgBoards.filter((x) => x.workspaceId === ws.id) : [];
    return {
      multi: orgBoards.length > 1,
      board: b ? `Board: ${b.ad}` : 'Aktif Board',
      workspace: ws ? `Workspace: ${ws.ad} (${wsBoards.length} board)` : 'Aktif Workspace',
      org: org ? `Tümü: ${org.ad} (${orgBoards.length} board)` : 'Tüm Erişilebilir Board\'lar',
    };
  }

  // ---------- Users (signed-in mode) ----------

  function setDirectory(users) {
    const list = (Array.isArray(users) ? users : [])
      .filter((u) => u && typeof u === 'object')
      .map((u) => ({
        ad: str(u.ad),
        soyad: str(u.soyad),
        kullaniciAdi: str(u.kullaniciAdi),
        email: str(u.email).toLowerCase(),
        sira: Number(u.sira) || 0,
        yonetici: u.yonetici === true || u.sistemYoneticisi === true || u.orgRole === 'admin',
        sistemYoneticisi: u.sistemYoneticisi === true,
        orgRole: u.orgRole || null,
        atanabilir: u.atanabilir !== false,
      }))
      .filter((u) => u.kullaniciAdi && u.email)
      .sort((a, b) => a.sira - b.sira || collator.compare(a.kullaniciAdi, b.kullaniciAdi));
    directory = list.length ? list : null;
    currentUser = directory && auth ? directory.find((u) => u.email === auth.email) || null : null;
  }

  const fullName = (u) => [u.ad, u.soyad].filter(Boolean).join(' ') || u.kullaniciAdi;
  const userByName = (name) => (directory && name ? directory.find((u) => u.kullaniciAdi === name) : null);

  // Names that were used for a person before accounts existed ("Murat E.", "Murat Elmas", "Murat").
  function ownerAliases(u) {
    const aliases = [u.kullaniciAdi, u.ad];
    if (u.ad && u.soyad) aliases.push(`${u.ad} ${u.soyad}`, `${u.ad} ${u.soyad[0]}.`, `${u.ad} ${u.soyad[0]}`);
    return aliases.filter(Boolean);
  }

  // The Sahip list mirrors assignable users for the active board; owner names that unambiguously
  // belong to a user are rewritten to their user name (only on boards the caller can edit).
  function applyDirectory() {
    if (!directory) return false;
    let changed = false;
    const names = hierarchy && hierarchy.activeBoard()
      ? hierarchy.resolvedLists().sahip
      : directory.filter((u) => u.atanabilir).map((u) => u.kullaniciAdi);
    if (data.lists.sahip.join('\n') !== names.join('\n')) {
      data.lists.sahip = names;
      if (!structureUrl) changed = true;
    }
    const allNames = directory.map((u) => u.kullaniciAdi);
    for (const t of data.tasks) {
      if (!t.sahip || allNames.includes(t.sahip)) continue;
      if (!myPerms(t.boardId).editTask) continue;
      const matches = directory.filter((u) => ownerAliases(u).some((a) => sameText(a, t.sahip)));
      if (matches.length === 1 && applyChange(t, 'sahip', matches[0].kullaniciAdi)) changed = true;
    }
    return changed;
  }

  const ui = {
    view: (() => {
      const v = localStorage.getItem(VIEW_KEY);
      return v === 'board' || v === 'report' || v === 'settings' || (v === 'timesheet' && timesheetEnabled) ? v : 'list';
    })(),
    shownCount: 0,
    showCompleted: true,
    search: '',
    filters: emptyFilters(), // selected values per list; empty = all
    due: null, // 'red' (kritik) | 'yellow' (yaklaşan) | null
    sort: { key: 'no', dir: -1 }, // newest task (highest number) first
    pinned: new Set(), // newly added rows stay visible and on top until filters/sorting change
    loadingShown: false,
  };

  // ---------- Due date logic ----------

  function dueInfo(task) {
    if (!task.tamamlanmaTarihi) return { level: null, label: '' };
    if (task.durum === DONE) return { level: null, label: '✓' };
    const days = daysUntil(task.tamamlanmaTarihi);
    let label;
    if (days < 0) label = `${-days} gün gecikti`;
    else if (days === 0) label = 'Bugün';
    else label = `${days} gün`;
    let level = null;
    if (days < RED_DAYS) level = 'red';
    else if (days < YELLOW_DAYS) level = 'yellow';
    return { level, label };
  }

  // ---------- Filtering & sorting ----------

  // NFC normalizes macOS decomposed file names (e.g. "S\u0327ema") before Turkish lowercasing.
  const searchNorm = (s) => str(s).normalize('NFC').toLocaleLowerCase('tr');

  // In-memory search index for attachment file names (/attachments) and comment texts (/comments).
  // Kept out of localStorage so large comment histories never threaten the task cache quota.
  // Each bucket maps taskKey(task.id) -> Map(itemId -> text).
  const makeSearchBucket = (enabled, path, field) => ({
    enabled,
    path,
    field,
    byTask: new Map(),
    loaded: false,
    loading: null,
    again: false,
    fetchedAt: 0,
    gen: 0,
  });
  const searchIndex = {
    attachments: makeSearchBucket(attachmentsEnabled, 'attachments', 'ad'),
    comments: makeSearchBucket(commentsEnabled, 'comments', 'metin'),
  };

  function parseSearchCollection(raw, field) {
    const byTask = new Map();
    if (!raw || typeof raw !== 'object') return byTask;
    for (const [key, items] of Object.entries(raw)) {
      if (!items || typeof items !== 'object') continue;
      const map = new Map();
      for (const [id, v] of Object.entries(items)) {
        if (!v || typeof v !== 'object') continue;
        const text = str(v[field]);
        if (text) map.set(id, text);
      }
      if (map.size) byTask.set(key, map);
    }
    return byTask;
  }

  function sameTaskMap(a, b) {
    if (!a && !b) return true;
    if (!a || !b || a.size !== b.size) return false;
    for (const [id, val] of a) if (b.get(id) !== val) return false;
    return true;
  }

  function sameSearchMap(a, b) {
    if (a.size !== b.size) return false;
    for (const [k, am] of a) if (!sameTaskMap(am, b.get(k))) return false;
    return true;
  }

  function rerenderForSearch() {
    if (cloud && isEditing()) {
      cloud.renderPending = true;
      return;
    }
    if (ui.view === 'list' || ui.view === 'board') {
      renderView();
      renderSummary();
    }
  }

  function refreshSearchBucket(bucket) {
    if (!bucket.enabled || !cloud || !cloud.store) return Promise.resolve();
    bucket.again = true;
    if (!bucket.loading) {
      bucket.loading = (async () => {
        let changed = false;
        const wasLoaded = bucket.loaded;
        let genRetries = 0;
        try {
          while (bucket.again) {
            bucket.again = false;
            const startGen = bucket.gen;
            try {
              const raw = await cloud.store.get(bucket.path);
              if (bucket.gen !== startGen) {
                // Local attachment/comment mutation occurred while fetching; re-fetch so an older
                // snapshot can't overwrite the local change.
                if (++genRetries < 3) bucket.again = true;
                continue;
              }
              const next = parseSearchCollection(raw, bucket.field);
              if (!sameSearchMap(bucket.byTask, next)) {
                bucket.byTask = next;
                changed = true;
              }
              bucket.loaded = true;
              bucket.fetchedAt = Date.now();
            } catch (err) {
              // Transient network or rule error: keep existing entries and let the next search retry.
              break;
            }
          }
        } finally {
          bucket.loading = null;
        }
        if ((changed || !wasLoaded) && ui.search.trim()) rerenderForSearch();
      })();
    }
    return bucket.loading;
  }

  function refreshSearchIndex({ attachments = true, comments = true } = {}) {
    const jobs = [];
    if (attachments) jobs.push(refreshSearchBucket(searchIndex.attachments));
    if (comments) jobs.push(refreshSearchBucket(searchIndex.comments));
    return Promise.all(jobs);
  }

  function ensureSearchIndex() {
    if (!cloud || !cloud.store || !cloud.ready) return;
    const stale = (b) => b.enabled && (!b.loaded || Date.now() - b.fetchedAt >= POLL_MS);
    const a = stale(searchIndex.attachments);
    const c = stale(searchIndex.comments);
    if (a || c) refreshSearchIndex({ attachments: a, comments: c });
  }

  const isSearchIndexLoading = () =>
    (searchIndex.attachments.enabled && !searchIndex.attachments.loaded && !!searchIndex.attachments.loading)
    || (searchIndex.comments.enabled && !searchIndex.comments.loaded && !!searchIndex.comments.loading);

  function setSearchBucketTask(bucket, taskId, entries) {
    if (!bucket.enabled || !taskId) return;
    const key = taskKey(taskId);
    const map = new Map();
    for (const [id, text] of entries) {
      const clean = str(text);
      if (clean) map.set(id, clean);
    }
    const next = map.size ? map : undefined;
    if (sameTaskMap(bucket.byTask.get(key), next)) return;
    bucket.gen += 1;
    if (next) bucket.byTask.set(key, next);
    else bucket.byTask.delete(key);
    if (ui.search.trim()) rerenderForSearch();
  }

  function upsertSearchBucketItem(bucket, taskId, id, text) {
    if (!bucket.enabled || !taskId || !id) return;
    const key = taskKey(taskId);
    const clean = str(text);
    const prev = bucket.byTask.get(key);
    if (!clean) {
      if (!prev || !prev.has(id)) return;
      bucket.gen += 1;
      prev.delete(id);
      if (!prev.size) bucket.byTask.delete(key);
    } else {
      if (prev && prev.get(id) === clean) return;
      bucket.gen += 1;
      const map = prev || new Map();
      if (!prev) bucket.byTask.set(key, map);
      map.set(id, clean);
    }
    if (ui.search.trim()) rerenderForSearch();
  }

  function removeSearchBucketItem(bucket, taskId, id) {
    if (!bucket.enabled || !taskId || !id) return;
    const key = taskKey(taskId);
    const map = bucket.byTask.get(key);
    if (!map || !map.has(id)) return;
    bucket.gen += 1;
    map.delete(id);
    if (!map.size) bucket.byTask.delete(key);
    if (ui.search.trim()) rerenderForSearch();
  }

  function clearSearchTask(taskId) {
    if (!taskId) return;
    const key = taskKey(taskId);
    for (const bucket of [searchIndex.attachments, searchIndex.comments]) {
      if (!bucket.enabled) continue;
      if (!bucket.byTask.has(key)) continue;
      bucket.gen += 1;
      bucket.byTask.delete(key);
    }
  }

  function refreshDirtySearchBuckets(prevCounts) {
    const searching = !!ui.search.trim();
    const ids = new Set(data.tasks.map((t) => t.id));
    let attachDirty = searchIndex.attachments.enabled && (searching || !searchIndex.attachments.loaded);
    let commDirty = searchIndex.comments.enabled && (searching || !searchIndex.comments.loaded);
    if ((searchIndex.attachments.enabled && !attachDirty) || (searchIndex.comments.enabled && !commDirty)) {
      for (const t of data.tasks) {
        const prev = prevCounts.get(t.id);
        if (!prev) {
          if (t.ekSayisi) attachDirty = true;
          if (t.yorumSayisi) commDirty = true;
        } else {
          if (prev[0] !== t.ekSayisi) attachDirty = true;
          if (prev[1] !== t.yorumSayisi) commDirty = true;
        }
      }
      for (const [id, [ek, yorum]] of prevCounts) {
        if (!ids.has(id)) {
          if (ek) attachDirty = true;
          if (yorum) commDirty = true;
        }
      }
    }
    if (attachDirty || commDirty) refreshSearchIndex({ attachments: attachDirty, comments: commDirty });
  }

  function matchingBucketValues(bucket, task, q) {
    if (!q || !bucket.enabled) return [];
    const map = bucket.byTask.get(taskKey(task.id));
    if (!map) return [];
    const hits = [];
    for (const value of map.values()) if (searchNorm(value).includes(q)) hits.push(value);
    return hits;
  }

  const matchingAttachments = (task, q) => matchingBucketValues(searchIndex.attachments, task, q);
  const matchingComments = (task, q) => matchingBucketValues(searchIndex.comments, task, q);

  function matchSnippet(text, q, max = 80) {
    const clean = text.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (clean.length <= max) return clean;
    const idx = searchNorm(clean).indexOf(q);
    if (idx < 0 || idx < max - 20) return `${clean.slice(0, max - 1)}…`;
    const start = Math.max(0, idx - 20);
    const slice = clean.slice(start, start + max - 2);
    return `${start > 0 ? '…' : ''}${slice}${start + max - 2 < clean.length ? '…' : ''}`;
  }

  function emptyFilters() {
    return { alan: [], sahip: [], durum: [] };
  }

  // Board columns are the statuses, so the Durum filter is hidden and ignored there; so are the kritik/yaklaşan chips.
  const activeFilterKeys = () => FILTER_KEYS.filter((k) => !(ui.view === 'board' && k === 'durum') && !(k === 'alan' && !fieldEnabled('alan')));
  const statusFilter = () => (ui.view === 'board' ? [] : ui.filters.durum);
  const doneFiltered = () => statusFilter().includes(DONE);
  const dueFilter = () => (ui.view === 'board' ? null : ui.due);

  function matchesFilters(t, { includeDone = false } = {}) {
    const showDone = includeDone || ui.showCompleted || doneFiltered();
    if (t.durum === DONE && !showDone) return false;
    for (const key of activeFilterKeys()) {
      if (ui.filters[key].length && !ui.filters[key].includes(t[key] || '')) return false;
    }
    const due = dueFilter();
    if (due && dueInfo(t).level !== due) return false;
    const q = searchNorm(ui.search);
    if (q) {
      const hay = searchNorm([t.alan, t.gorev, t.sahip, t.durum, t.oncelik, t.ortam, taskNoLabel(t)].join(' '));
      if (!hay.includes(q) && !matchingAttachments(t, q).length && !matchingComments(t, q).length) return false;
    }
    return true;
  }

  function compareTasks(a, b) {
    const { key, dir } = ui.sort;
    let res;
    if (key === 'tamamlanmaTarihi') {
      const av = a.tamamlanmaTarihi;
      const bv = b.tamamlanmaTarihi;
      if (!av && !bv) res = 0;
      else if (!av) return 1; // empty dates always last
      else if (!bv) return -1;
      else res = av < bv ? -1 : av > bv ? 1 : 0;
    } else if (key === 'durum') {
      res = data.lists.durum.indexOf(a.durum) - data.lists.durum.indexOf(b.durum);
    } else if (key === 'oncelik') {
      if (!a.oncelik && b.oncelik) return 1; // no priority always last
      if (a.oncelik && !b.oncelik) return -1;
      res = PRIORITIES.indexOf(a.oncelik) - PRIORITIES.indexOf(b.oncelik);
    } else if (key === 'no') {
      if (!a.no && b.no) return 1;
      if (a.no && !b.no) return -1;
      res = (a.no || 0) - (b.no || 0);
    } else {
      const av = a[key] || '';
      const bv = b[key] || '';
      if (!av && bv) return 1;
      if (av && !bv) return -1;
      res = collator.compare(av, bv);
    }
    if (res === 0) res = (a.createdAt || '').localeCompare(b.createdAt || '');
    return res * dir;
  }

  function visibleTasks() {
    const scope = boardTasks();
    const pinned = scope.filter((t) => ui.pinned.has(t.id));
    const rest = scope.filter((t) => !ui.pinned.has(t.id) && matchesFilters(t)).sort(compareTasks);
    return [...pinned.reverse(), ...rest];
  }

  function resetPinned() {
    ui.pinned.clear();
  }

  // ---------- Rendering ----------

  function render() {
    renderFilterOptions();
    renderView();
    renderSummary();
    renderSortIndicators();
    renderBackupInfo();
    updateFilterUi();
  }

  function renderView() {
    closeTaskMenu();
    closeCardPicker();
    const view = ui.view;
    $('#list-view').hidden = view !== 'list';
    $('#board-view').hidden = view !== 'board';
    $('#timesheet-view').hidden = view !== 'timesheet';
    $('#report-view').hidden = view !== 'report';
    $('#settings-view').hidden = view !== 'settings';
    document.body.classList.toggle('view-timesheet', view === 'timesheet');
    document.body.classList.toggle('view-report', view === 'report');
    document.body.classList.toggle('view-board', view === 'board');
    document.body.classList.toggle('view-settings', view === 'settings');
    renderNav();
    if (view === 'board') renderBoard();
    else if (view === 'timesheet') { if (timesheet) timesheet.render(); }
    else if (view === 'report') { ui.loadingShown = isInitialLoading(); report.render(); }
    else if (view === 'settings') renderSettings();
    else renderTable();
  }

  const EMPTY_LABELS = { alan: '— Seçiniz —', sahip: 'Atanmamış', durum: '— Seçiniz —' };
  const UNASSIGNED = '';
  const filterOptionLabel = (key, value) => (key === 'sahip' && value === UNASSIGNED ? EMPTY_LABELS.sahip : value);

  function renderFilterOptions() {
    const alanOn = fieldEnabled('alan');
    const alanCtrl = $('[data-filter="alan"]');
    if (alanCtrl) alanCtrl.hidden = !alanOn;
    if (!alanOn) ui.filters.alan = [];
    for (const key of FILTER_KEYS) {
      if (key === 'alan' && !alanOn) continue;
      const base = key === 'sahip' ? [UNASSIGNED, ...data.lists[key]] : data.lists[key];
      const extra = key === 'sahip'
        ? ui.filters[key].filter((v) => !base.includes(v) && ((currentUser && v === currentUser.kullaniciAdi) || usageCount('sahip', v) > 0))
        : [];
      const values = [...base, ...extra];
      ui.filters[key] = values.filter((v) => ui.filters[key].includes(v)); // list order, drop removed values
      const panel = $(`#filter-${key}-panel`);
      const active = document.activeElement;
      const focusedAll = panel.contains(active) && active.tagName === 'INPUT' && Boolean(active.dataset.all);
      const focused = panel.contains(active) && active.tagName === 'INPUT' && !focusedAll ? active.value : null;
      const option = (value, label, extraProps = {}) => el('label', { class: 'filter-option' },
        el('input', { type: 'checkbox', value, ...extraProps }),
        el('span', { textContent: label }));
      const items = [
        option('', 'Tümü', { dataset: { all: '1' } }),
        el('div', { class: 'menu-separator', role: 'separator' }),
      ];
      if (key === 'sahip') {
        items.push(option(UNASSIGNED, EMPTY_LABELS.sahip));
        if (values.length > 1) items.push(el('div', { class: 'menu-separator', role: 'separator' }));
        items.push(...values.slice(1).map((v) => option(v, v)));
      } else {
        items.push(...values.map((v) => option(v, v)));
      }
      panel.replaceChildren(...items);
      syncFilterControl(key);
      if (focusedAll) panel.querySelector('input[data-all]')?.focus();
      else if (focused !== null) [...panel.querySelectorAll('input:not([data-all])')].find((b) => b.value === focused)?.focus();
    }
    $('#show-completed').checked = ui.showCompleted;
    $('#search').value = ui.search;
  }

  function syncFilterControl(key) {
    const selected = ui.filters[key];
    for (const box of $(`#filter-${key}-panel`).querySelectorAll('input')) {
      box.checked = box.dataset.all ? selected.length === 0 : selected.includes(box.value);
    }
    const trigger = $(`#filter-${key}`);
    trigger.querySelector('.filter-value').textContent =
      selected.length === 0 ? 'Tümü' : selected.length === 1 ? filterOptionLabel(key, selected[0]) : `${selected.length} seçili`;
    trigger.title = selected.length > 1 ? selected.map((v) => filterOptionLabel(key, v)).join(', ') : '';
  }

  function fillOptions(select, key, value, emptyLabel = '— Seçiniz —') {
    select.replaceChildren();
    // Durum and Ortam always have a value, so they get no empty choice.
    if ((key !== 'durum' && key !== 'ortam') || !value) select.append(el('option', { value: '', textContent: emptyLabel }));
    for (const v of data.lists[key]) select.append(el('option', { value: v, textContent: v }));
    if (value && !data.lists[key].includes(value)) {
      const label = key === 'sahip' && userByName(value) ? value : `${value} (listede yok)`;
      select.append(el('option', { value, textContent: label }));
    }
    select.value = value || '';
  }

  function buildSelect(key, task, onChange) {
    const select = el('select', {
      class: `cell-${key} cell-select`,
      'aria-label': LIST_LABELS[key],
      onchange: (e) => onChange(e.target.value),
    });
    fillOptions(select, key, task[key], EMPTY_LABELS[key]);
    return select;
  }

  function fillPriorityOptions(select, value) {
    select.replaceChildren(
      el('option', { value: '', textContent: NO_PRIORITY_LABEL }),
      ...PRIORITIES.map((p) => el('option', { value: p, textContent: p })),
    );
    select.value = value || '';
  }

  function priorityIcon(value) {
    const style = PRIORITY_STYLE[value];
    return style ? icon(style.icon, 'icon-sm') : icon('prio-none', 'icon-sm');
  }

  function updatePriorityCell(cell, value) {
    for (const s of Object.values(PRIORITY_STYLE)) cell.classList.remove(s.cls);
    if (PRIORITY_STYLE[value]) cell.classList.add(PRIORITY_STYLE[value].cls);
    cell.classList.toggle('is-empty', !value);
    cell.querySelector('.prio-icon').replaceChildren(priorityIcon(value));
  }

  function buildRow(task) {
    const tr = el('tr', { dataset: { id: task.id } });
    const perms = myPerms(task.boardId);
    const canEdit = !!perms.editTask;
    const canDelete = !!perms.deleteTask;
    const alanOn = fieldEnabled('alan', task.boardId);
    const update = (field) => (value) => onFieldChange(task, field, value, tr);

    const gorevInput = el('input', {
      type: 'text',
      class: 'gorev-input',
      maxLength: 255,
      value: task.gorev,
      readOnly: !canEdit,
      placeholder: 'Görev açıklaması…',
      title: task.gorev,
      'aria-label': 'Görev',
      onchange: (e) => { if (!canEdit) return; e.target.title = e.target.value; update('gorev')(e.target.value.trim()); },
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    });

    const dateInput = el('input', {
      type: 'date',
      class: 'cell-tarih',
      value: task.tamamlanmaTarihi,
      disabled: !canEdit,
      'aria-label': 'Tamamlanma Tarihi',
      onclick: (e) => { if (!canEdit) return; try { e.target.showPicker(); } catch { /* not supported or not allowed */ } },
      onchange: (e) => { if (!canEdit) return; update('tamamlanmaTarihi')(isIsoDate(e.target.value) ? e.target.value : ''); },
    });

    const deleteBtn = el('button', {
      type: 'button',
      class: 'btn btn-ghost btn-icon btn-delete',
      hidden: !canDelete,
      'aria-label': 'Görevi sil',
      onclick: () => deleteTask(task),
    }, icon('trash'));

    const detailBtn = el('button', {
      type: 'button',
      class: 'btn btn-ghost btn-icon btn-detail',
      'aria-label': 'Detayı aç',
      title: 'Detayı aç (açıklama, ekler)',
      onclick: () => openTaskDialog(task),
    }, icon('open'));

    const alanSel = buildSelect('alan', task, update('alan'));
    const sahipSel = buildSelect('sahip', task, update('sahip'));
    const durumSel = buildSelect('durum', task, update('durum'));
    const prioCell = buildPriorityCell(task, update('oncelik'));
    if (!canEdit) {
      alanSel.disabled = true;
      sahipSel.disabled = true;
      durumSel.disabled = true;
      prioCell.querySelector('select').disabled = true;
    }

    tr.append(
      el('td', { class: 'cell-no' }, el('button', { type: 'button', class: 'task-no', title: 'Detayı aç', onclick: () => openTaskDialog(task) })),
      el('td', { class: 'cell-alan-td', hidden: !alanOn }, alanSel),
      el('td', { class: 'cell-gorev-td' }, el('div', { class: 'gorev-cell' }, gorevInput, el('span', { class: 'row-indicators' }))),
      el('td', {}, el('div', { class: 'owner-cell' }, buildAvatar(task.sahip, 'avatar-sm'), sahipSel)),
      el('td', {}, durumSel),
      el('td', {}, prioCell),
      el('td', {}, el('div', { class: 'date-cell' }, dateInput, el('span', { class: 'date-empty', 'aria-hidden': 'true', textContent: '—' }))),
      el('td', { class: 'kalan' }),
      el('td', { class: 'actions' }, detailBtn, deleteBtn),
    );
    applyRowState(tr, task);
    return tr;
  }

  // Small icons showing that a task has a description, attachments, comments and/or reminders.
  function buildIndicators(task) {
    const items = [];
    const q = searchNorm(ui.search);
    if (hasDescription(task)) items.push(el('span', { class: 'indicator', title: 'Açıklaması var' }, icon('text', 'icon-sm')));
    const attachHits = matchingAttachments(task, q);
    const attachIndexed = attachHits.length ? searchIndex.attachments.byTask.get(taskKey(task.id)) : null;
    const attachCount = attachHits.length ? Math.max(task.ekSayisi, attachIndexed ? attachIndexed.size : attachHits.length) : task.ekSayisi;
    if (attachCount) {
      const title = attachHits.length
        ? [`${attachCount} ek · aramada eşleşen:`, ...attachHits.slice(0, 5).map((n) => `• ${n}`), ...(attachHits.length > 5 ? [`… ve ${attachHits.length - 5} dosya daha`] : [])].join('\n')
        : `${attachCount} ek`;
      items.push(el('span', { class: `indicator${attachHits.length ? ' indicator-match' : ''}`, title }, icon('paperclip', 'icon-sm'), String(attachCount)));
    }
    const commentHits = matchingComments(task, q);
    const commentIndexed = commentHits.length ? searchIndex.comments.byTask.get(taskKey(task.id)) : null;
    const commentCount = commentHits.length ? Math.max(task.yorumSayisi, commentIndexed ? commentIndexed.size : commentHits.length) : task.yorumSayisi;
    if (commentCount) {
      const title = commentHits.length
        ? [`${commentCount} yorum · aramada eşleşen:`, ...commentHits.slice(0, 5).map((c) => `• "${matchSnippet(c, q)}"`), ...(commentHits.length > 5 ? [`… ve ${commentHits.length - 5} yorum daha`] : [])].join('\n')
        : `${commentCount} yorum`;
      items.push(el('span', { class: `indicator${commentHits.length ? ' indicator-match' : ''}`, title }, icon('message', 'icon-sm'), String(commentCount)));
    }
    // The signed-in user's own pending reminders; hovering lists them.
    const reminders = reminderTooltip(task.id);
    if (reminders) items.push(el('span', { class: 'indicator indicator-reminder', title: reminders }, icon('bell', 'icon-sm'), String(upcomingReminders(task.id).length)));
    return items;
  }

  function buildPriorityCell(task, onChange) {
    const select = el('select', {
      class: 'cell-oncelik cell-select',
      'aria-label': 'Öncelik',
      onchange: (e) => onChange(e.target.value),
    });
    fillPriorityOptions(select, task.oncelik);
    return el('div', { class: 'prio-cell' }, el('span', { class: 'prio-icon', 'aria-hidden': 'true' }), select);
  }

  function applyRowState(tr, task) {
    const { level, label } = dueInfo(task);
    const done = task.durum === DONE;
    tr.classList.toggle('due-red', level === 'red');
    tr.classList.toggle('due-yellow', level === 'yellow');
    tr.classList.toggle('is-done', done);
    tr.classList.toggle('is-new', ui.pinned.has(task.id));

    const alan = tr.querySelector('select.cell-alan');
    alan.classList.toggle('is-empty', !task.alan);
    setTone(alan, toneFor('alan', task.alan));
    const durum = tr.querySelector('select.cell-durum');
    setTone(durum, toneFor('durum', task.durum));
    tr.querySelector('select.cell-sahip').classList.toggle('is-empty', !task.sahip);
    updateAvatar(tr.querySelector('.owner-cell .avatar'), task.sahip);
    updatePriorityCell(tr.querySelector('.prio-cell'), task.oncelik);
    tr.querySelector('.date-cell').classList.toggle('is-empty', !task.tamamlanmaTarihi);
    const noBtn = tr.querySelector('.task-no');
    noBtn.textContent = taskNoLabel(task) || '#…';
    noBtn.classList.toggle('is-pending', !task.no);
    noBtn.setAttribute('aria-label', task.no ? `Görev ${task.no} detayını aç` : 'Detayı aç');
    tr.querySelector('.row-indicators').replaceChildren(...buildIndicators(task));

    const kalan = tr.querySelector('td.kalan');
    const badgeCls = done ? 'badge-success' : level === 'red' ? 'badge-danger' : level === 'yellow' ? 'badge-warning' : '';
    kalan.replaceChildren(label ? el('span', { class: `badge ${badgeCls}`.trim(), textContent: label }) : '');
    kalan.title = done && task.completedAt ? `Tamamlandı: ${formatDateTime(task.completedAt)}` : '';

    const btn = tr.querySelector('.btn-delete');
    const canDelete = myPerms(task.boardId).deleteTask;
    btn.hidden = !canDelete;
    btn.disabled = !canDelete || done;
    btn.title = done ? 'Tamamlanan görevler silinemez' : 'Görevi sil';
  }

  const isInitialLoading = () => !!cloud && !cloud.ready && cloud.status === 'loading' && data.tasks.length === 0;

  function renderLoadingState() {
    const box = $('#loading-state');
    if (!box.childElementCount) {
      for (let i = 0; i < 5; i++) {
        box.append(el('div', { class: 'skeleton-row' },
          ...['5%', '14%', '30%', '12%', '12%', '8%', '10%', '8%'].map((w) => el('span', { class: 'skeleton', style: `width:${w}` }))));
      }
    }
  }

  function renderEmptyState(empty) {
    if (hierarchy && !hierarchy.hasAnyBoard()) {
      empty.replaceChildren(
        el('span', { class: 'empty-icon', 'aria-hidden': 'true' }, icon('lock', 'icon-lg')),
        el('p', { class: 'empty-title', textContent: 'Erişiminiz olan bir board yok' }),
        el('p', { class: 'empty-text', textContent: 'Organizasyonun bir üyesisiniz ancak henüz hiçbir çalışma alanı veya board için görüntüleme yetkiniz tanımlanmamış. Yöneticinizle iletişime geçin.' }),
      );
      return;
    }
    const noTasks = boardTasks().length === 0;
    const canCreate = myPerms().createTask;
    const searchingIndex = !noTasks && !!ui.search.trim() && isSearchIndexLoading();
    empty.replaceChildren(
      el('span', { class: 'empty-icon', 'aria-hidden': 'true' }, icon(noTasks ? 'inbox' : 'search', 'icon-lg')),
      el('p', { class: 'empty-title', textContent: noTasks ? 'Bu board\'da henüz görev yok' : searchingIndex ? (commentsEnabled ? 'Ekler ve yorumlarda aranıyor…' : 'Eklerde aranıyor…') : 'Filtrelere uyan görev bulunamadı' }),
      el('p', { class: 'empty-text', textContent: noTasks ? (canCreate ? '"Yeni Görev" ile ilk görevi ekleyebilirsiniz.' : 'Bu board\'da görev oluşturma yetkiniz bulunmuyor.') : searchingIndex ? 'Lütfen bekleyin, eşleşen görevler yükleniyor.' : 'Aramayı veya filtreleri değiştirmeyi deneyin.' }),
      noTasks && canCreate
        ? el('button', { type: 'button', class: 'btn btn-primary', onclick: () => addTask() }, icon('plus'), 'Yeni Görev')
        : (!noTasks && !searchingIndex && hasActiveFilters() ? el('button', { type: 'button', class: 'btn', onclick: () => $('#btn-clear-filters').click() }, icon('x', 'icon-sm'), 'Filtreleri temizle') : null),
    );
  }

  function renderTable() {
    const loading = isInitialLoading();
    ui.loadingShown = loading;
    $('#loading-state').hidden = !loading;
    $('#list-view').setAttribute('aria-busy', String(loading));
    const alanTh = $('#task-table th.col-alan');
    if (alanTh) alanTh.hidden = !fieldEnabled('alan');
    if (loading) renderLoadingState();
    const rows = loading ? [] : visibleTasks();
    ui.shownCount = rows.length;
    $('#task-body').replaceChildren(...rows.map(buildRow));
    const empty = $('#empty-state');
    empty.hidden = loading || rows.length > 0;
    if (!empty.hidden) renderEmptyState(empty);
  }
  // ---------- Board view ----------

  // Quick edits on cards: Sahip, Öncelik, Alan and Ortam open a picker, the date opens the browser's
  // calendar and the title turns into a text box. Clicks elsewhere on the card open the dialog.
  const FIELD_LABELS = { sahip: 'Sahip', oncelik: 'Öncelik', alan: 'Alan', ortam: 'Ortam', tamamlanmaTarihi: 'Tamamlanma Tarihi', gorev: 'Görev' };
  const PICKER_FIELDS = ['sahip', 'oncelik', 'alan', 'ortam'];

  function cardField(field, cls, label, onActivate, ...children) {
    const picker = PICKER_FIELDS.includes(field);
    const editable = typeof onActivate === 'function';
    if (!editable) {
      return el('span', {
        class: `card-field is-readonly ${cls}`.trim(),
        dataset: { field },
      }, ...children);
    }
    return el('button', {
      type: 'button',
      class: `card-field ${cls}`.trim(),
      dataset: { field },
      title: `${FIELD_LABELS[field]} değiştir`,
      'aria-label': `${FIELD_LABELS[field]}: ${label}. Değiştir`,
      'aria-haspopup': picker ? 'listbox' : null,
      'aria-expanded': picker ? 'false' : null,
      onclick: (e) => { e.stopPropagation(); onActivate(e.currentTarget); },
    }, ...children);
  }

  function buildCard(task) {
    const { level, label } = dueInfo(task);
    const done = task.durum === DONE;
    const canEdit = myPerms(task.boardId).editTask;
    const alanOn = fieldEnabled('alan', task.boardId);
    const ortamOn = fieldEnabled('ortam', task.boardId);
    const classes = ['card'];
    if (level) classes.push(`due-${level}`);
    if (done) classes.push('is-done');
    if (ui.pinned.has(task.id)) classes.push('is-new');
    const pick = (field) => (canEdit ? (trigger) => openCardPicker(task.id, field, trigger) : null);

    const sahip = cardField('sahip', `card-sahip${task.sahip ? '' : ' is-empty'}`, task.sahip || 'Atanmamış', pick('sahip'),
      buildAvatar(task.sahip, 'avatar-sm'), el('span', { class: 'card-field-text', textContent: task.sahip || 'Atanmamış' }));
    const prioStyle = PRIORITY_STYLE[task.oncelik];
    const oncelik = prioStyle
      ? cardField('oncelik', `prio-chip ${prioStyle.cls}`, task.oncelik, pick('oncelik'), priorityIcon(task.oncelik), task.oncelik)
      : (canEdit ? cardField('oncelik', 'card-placeholder', NO_PRIORITY_LABEL, pick('oncelik'), icon('plus', 'icon-sm'), 'Öncelik') : null);
    const alan = alanOn
      ? (task.alan
        ? cardField('alan', `tag card-alan tone-${toneFor('alan', task.alan)}`, task.alan, pick('alan'), task.alan)
        : (canEdit ? cardField('alan', 'card-placeholder', 'Seçilmemiş', pick('alan'), icon('plus', 'icon-sm'), 'Alan') : null))
      : null;
    const ortam = ortamOn
      ? cardField('ortam', `env-chip tone-${toneFor('ortam', task.ortam)}${task.ortam === DEFAULT_ORTAM ? ' is-default' : ''}`,
        task.ortam, pick('ortam'), icon('server', 'icon-sm'), el('span', { class: 'card-field-text', textContent: task.ortam }))
      : null;

    const dateInput = el('input', {
      type: 'date',
      class: 'card-date-input',
      tabIndex: -1,
      'aria-hidden': 'true',
      disabled: !canEdit,
      value: task.tamamlanmaTarihi,
      onclick: (e) => e.stopPropagation(),
      onkeydown: (e) => {
        if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Tab') {
          e.stopPropagation();
          if (e.key !== 'Tab') e.preventDefault();
          dateBtn.focus();
        }
      },
      onchange: (e) => onCardFieldChange(task.id, 'tamamlanmaTarihi', isIsoDate(e.target.value) ? e.target.value : ''),
    });
    const days = task.tamamlanmaTarihi && !done ? daysUntil(task.tamamlanmaTarihi) : null;
    const dateTone = days === null ? '' : days < 0 ? ' is-overdue' : days < YELLOW_DAYS ? ' is-due-soon' : '';
    const dateBtn = task.tamamlanmaTarihi
      ? cardField('tamamlanmaTarihi', `card-date${dateTone}`, formatDate(task.tamamlanmaTarihi), canEdit ? () => openDateInput(dateInput) : null,
        icon('calendar', 'icon-sm'), formatDate(task.tamamlanmaTarihi))
      : (canEdit ? cardField('tamamlanmaTarihi', 'card-date card-placeholder', 'Belirtilmemiş', () => openDateInput(dateInput),
        icon('plus', 'icon-sm'), 'Tarih') : null);

    const indicators = buildIndicators(task);
    const meta = el('div', { class: 'card-meta' },
      sahip,
      indicators.length ? el('span', { class: 'card-indicators' }, ...indicators) : null,
      el('span', { class: 'card-due' },
        dateBtn ? el('span', { class: 'card-date-wrap' }, dateBtn, canEdit ? dateInput : null) : null),
    );

    const title = cardField('gorev', `card-title${task.gorev ? '' : ' is-empty'}`, task.gorev || 'İsimsiz görev',
      canEdit ? (trigger) => editCardTitle(task.id, trigger) : null, task.gorev || '(İsimsiz görev)');
    if (canEdit) title.title = 'İsmi düzenle';

    const card = el('article', {
      class: classes.join(' '),
      draggable: canEdit,
      tabIndex: 0,
      title: canEdit
        ? 'Detayı açmak için tıklayın, durumunu değiştirmek için sürükleyin. Sahip, öncelik, ortam, tarih, alan ve isim üzerlerine tıklanarak değiştirilebilir.'
        : 'Detayı açmak için tıklayın (salt okunur).',
      'aria-label': `${task.no ? `Görev ${task.no}: ` : ''}${task.gorev || 'İsimsiz görev'}${task.oncelik ? `, ${task.oncelik} öncelik` : ''}${ortamOn && task.ortam !== DEFAULT_ORTAM ? `, ortam ${task.ortam}` : ''}${task.sahip ? `, ${task.sahip}` : ''}${label && !done ? `, ${label}` : ''}${upcomingReminders(task.id).length ? ', hatırlatıcınız var' : ''}`,
      dataset: { id: task.id },
      onclick: () => openTaskDialog(task),
      onkeydown: (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTaskDialog(task); }
      },
      ondragstart: (e) => {
        if (!canEdit) { e.preventDefault(); return; }
        e.dataTransfer.setData('text/plain', task.id);
        e.dataTransfer.effectAllowed = 'move';
        card.classList.add('dragging');
        document.body.classList.add('is-dragging');
      },
      ondragend: () => { card.classList.remove('dragging'); document.body.classList.remove('is-dragging'); },
    },
    el('div', { class: 'card-top' },
      richTasks ? el('span', { class: `card-no${task.no ? '' : ' is-pending'}`, textContent: taskNoLabel(task) || '#…' }) : null,
      alan,
      el('span', { class: 'card-chips' }, ortam, oncelik)),
    title,
    meta);
    return card;
  }

  const cardElement = (id) => $('#board-view').querySelector(`.card[data-id="${CSS.escape(id)}"]`);

  function focusCardField(id, field) {
    const card = cardElement(id);
    const target = card && (card.querySelector(`.card-field[data-field="${field}"]`) || card);
    if (target) target.focus();
  }

  // Saves a quick edit and redraws only that card, so the board keeps its order until the next render.
  function onCardFieldChange(id, field, value) {
    const task = data.tasks.find((t) => t.id === id);
    if (!task || !myPerms(task.boardId).editTask) return;
    const previousSahip = task.sahip;
    if (applyChange(task, field, value)) {
      if (field === 'sahip') markAssignment(task, previousSahip);
      save();
      const card = cardElement(id);
      if (card) card.replaceWith(buildCard(task));
      renderSummary();
      renderBackupInfo();
    }
    focusCardField(id, field);
  }

  // The date input sits invisibly under its button; showPicker opens the browser's calendar there.
  function openDateInput(input) {
    input.focus({ preventScroll: true });
    try {
      input.showPicker();
    } catch {
      input.click();
    }
  }

  function editCardTitle(id, titleBtn) {
    const task = data.tasks.find((t) => t.id === id);
    const card = titleBtn.closest('.card');
    if (!task || !card) return;
    let finished = false;
    const input = el('input', {
      type: 'text',
      class: 'card-title-input',
      maxLength: 255,
      value: task.gorev,
      placeholder: 'Görev açıklaması…',
      'aria-label': 'Görev',
      onclick: (e) => e.stopPropagation(),
      ondblclick: (e) => e.stopPropagation(),
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      },
      onblur: () => finish(true),
    });
    function finish(commit) {
      if (finished) return;
      finished = true;
      const value = input.value.trim();
      if (commit && value !== task.gorev) {
        onCardFieldChange(id, 'gorev', value);
        return;
      }
      card.draggable = true;
      if (input.isConnected) {
        input.replaceWith(titleBtn);
        titleBtn.focus();
      }
      if (cloud && cloud.renderPending) renderWhenIdle();
    }
    // A draggable ancestor would turn text selection with the mouse into a card drag.
    card.draggable = false;
    titleBtn.replaceWith(input);
    input.focus();
    input.select();
  }

  // Shared picker for Sahip, Öncelik, Alan and Ortam on board cards.
  const cardPicker = { taskId: null, field: null, trigger: null, anchorTop: 0 };
  const cardPickerItems = () => [...$('#card-picker').querySelectorAll('[role="option"]')];

  function cardPickerOptions(task, field) {
    if (field === 'oncelik') {
      return [
        ...PRIORITIES.map((p) => ({ value: p, label: p, lead: el('span', { class: `card-picker-prio ${PRIORITY_STYLE[p].cls}` }, priorityIcon(p)) })),
        { value: '', label: NO_PRIORITY_LABEL, lead: el('span', { class: 'card-picker-prio' }, priorityIcon('')) },
      ];
    }
    const lead = field === 'sahip'
      ? (v) => buildAvatar(v, 'avatar-sm')
      : (v) => el('span', { class: `status-dot tone-${toneFor(field, v)}`, 'aria-hidden': 'true' });
    const options = data.lists[field].map((v) => ({ value: v, label: v, lead: lead(v) }));
    // Alan is required and Ortam always has a value, so they have no empty choice (same as the details dialog).
    if (field === 'sahip') options.unshift({ value: '', label: 'Atanmamış', lead: lead('') });
    const current = task[field];
    if (current && !data.lists[field].includes(current)) {
      const label = field === 'sahip' && userByName(current) ? `${current} (atama dışı)` : `${current} (listede yok)`;
      options.push({ value: current, label, lead: lead(current) });
    }
    return options;
  }

  function openCardPicker(id, field, trigger) {
    const toggle = cardPicker.trigger === trigger;
    closeCardPicker();
    const task = data.tasks.find((t) => t.id === id);
    if (toggle || !task) return;
    closeTaskMenu();
    const menu = $('#card-picker');
    const current = task[field] || '';
    menu.setAttribute('aria-label', FIELD_LABELS[field]);
    menu.replaceChildren(...cardPickerOptions(task, field).map((o) => el('button', {
      type: 'button',
      role: 'option',
      class: 'menu-item',
      tabIndex: -1,
      'aria-selected': String(o.value === current),
      onclick: () => {
        closeCardPicker();
        onCardFieldChange(id, field, o.value);
      },
    }, o.lead, el('span', { class: 'menu-item-label', textContent: o.label }), o.value === current ? icon('check', 'icon-sm menu-item-check') : null)));
    const rect = trigger.getBoundingClientRect();
    Object.assign(cardPicker, { taskId: id, field, trigger, anchorTop: rect.top });
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.add('is-open');
    menu.hidden = false;
    // Layout size: the opening animation scales the box, so getBoundingClientRect would be too small.
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const below = rect.bottom + 4;
    const top = below + height > window.innerHeight - 8 && rect.top - height - 4 >= 8 ? rect.top - height - 4 : below;
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, top)}px`;
    const items = cardPickerItems();
    const selected = items.find((b) => b.getAttribute('aria-selected') === 'true') || items[0];
    if (selected) selected.focus();
  }

  function closeCardPicker(restoreFocus = false) {
    const menu = $('#card-picker');
    if (menu.hidden) return;
    menu.hidden = true;
    const { trigger } = cardPicker;
    Object.assign(cardPicker, { taskId: null, field: null, trigger: null });
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      trigger.classList.remove('is-open');
      if (restoreFocus && trigger.isConnected) trigger.focus();
    }
    if (cloud && cloud.renderPending) renderWhenIdle();
  }

  function setupCardPicker() {
    const menu = $('#card-picker');
    menu.addEventListener('contextmenu', (e) => e.preventDefault());
    menu.addEventListener('keydown', (e) => {
      const all = cardPickerItems();
      const idx = all.indexOf(document.activeElement);
      const moves = { ArrowDown: idx + 1, ArrowUp: idx - 1, Home: 0, End: all.length - 1 };
      if (e.key in moves) {
        e.preventDefault();
        if (all.length) all[(moves[e.key] + all.length) % all.length].focus();
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        closeCardPicker(true);
      }
    });
    // Clicks on the trigger are left to its own handler, which closes the open picker (toggle).
    document.addEventListener('mousedown', (e) => {
      if (!menu.contains(e.target) && !(cardPicker.trigger && cardPicker.trigger.contains(e.target))) closeCardPicker();
    }, true);
    window.addEventListener('scroll', () => {
      if (cardPicker.trigger && Math.abs(cardPicker.trigger.getBoundingClientRect().top - cardPicker.anchorTop) > 2) closeCardPicker();
    }, true);
    window.addEventListener('resize', () => closeCardPicker());
    window.addEventListener('blur', () => closeCardPicker());
  }

  function buildColumnHeader(status, count, toggle = null) {
    return el('h3', { class: 'board-column-header' },
      el('span', { class: `status-dot tone-${toneFor('durum', status)}`, 'aria-hidden': 'true' }),
      el('span', { class: 'board-column-title', textContent: status }),
      el('span', { class: 'count-badge', textContent: String(count) }),
      toggle);
  }

  function doneToggleButton(label, ariaLabel, onclick) {
    return el('button', { type: 'button', class: 'btn btn-link board-column-toggle', textContent: label, 'aria-label': ariaLabel, onclick });
  }

  function buildColumn(status, tasks) {
    const showDone = ui.showCompleted || doneFiltered();
    const doneHidden = status === DONE && !showDone;
    const cards = el('div', { class: 'board-cards' });
    let count = tasks.length;
    let toggle = null;

    cards.append(...tasks.map(buildCard));
    if (status === DONE && showDone && ui.showCompleted && tasks.length > 0) {
      toggle = doneToggleButton('Gizle', 'Tamamlanan görevleri gizle',
        () => { ui.showCompleted = false; resetPinned(); render(); });
    }
    if (doneHidden) {
      const hiddenTasks = boardTasks().filter((t) => t.durum === DONE && !ui.pinned.has(t.id) && matchesFilters(t, { includeDone: true }));
      count += hiddenTasks.length;
      if (hiddenTasks.length > 0) {
        toggle = doneToggleButton('Göster', `${hiddenTasks.length} tamamlanan görevi göster`,
          () => { ui.showCompleted = true; render(); });
      }
    }
    if (count === 0) cards.append(el('p', { class: 'board-note board-empty' }, icon('inbox', 'icon-sm'), 'Görev yok'));

    const column = el('section', { class: 'board-column', dataset: { status }, 'aria-label': status },
      buildColumnHeader(status, count, toggle),
      cards);

    if (myPerms().editTask) {
      column.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        column.classList.add('drag-over');
      });
      column.addEventListener('dragleave', (e) => {
        if (!column.contains(e.relatedTarget)) column.classList.remove('drag-over');
      });
      column.addEventListener('drop', (e) => {
        e.preventDefault();
        column.classList.remove('drag-over');
        moveTaskToStatus(e.dataTransfer.getData('text/plain'), status);
      });
    }
    return column;
  }

  function buildLoadingColumn(status, i) {
    const cards = el('div', { class: 'board-cards' });
    for (let n = 0; n < 3 - (i % 2); n++) {
      cards.append(el('div', { class: 'card card-skeleton', 'aria-hidden': 'true' },
        el('span', { class: 'skeleton', style: 'width:40%' }),
        el('span', { class: 'skeleton', style: 'width:85%' }),
        el('span', { class: 'skeleton', style: 'width:60%' })));
    }
    const header = buildColumnHeader(status, 0);
    header.querySelector('.count-badge').textContent = '–';
    return el('section', { class: 'board-column', 'aria-hidden': 'true' }, header, cards);
  }

  function renderBoard() {
    const board = $('#board-view');
    const loading = isInitialLoading();
    ui.loadingShown = loading;
    board.setAttribute('aria-busy', String(loading));
    if (loading) {
      ui.shownCount = 0;
      board.replaceChildren(...data.lists.durum.map(buildLoadingColumn));
      return;
    }
    if (hierarchy && !hierarchy.hasAnyBoard()) {
      ui.shownCount = 0;
      const box = el('div', { class: 'empty-state' });
      renderEmptyState(box);
      board.replaceChildren(box);
      return;
    }
    const tasks = visibleTasks();
    ui.shownCount = tasks.length;
    board.replaceChildren(...data.lists.durum.map((s) => buildColumn(s, boardColumnTasks(tasks, s))));
  }

  // Board columns ignore the list sort: lowest task number first, except Tamamlandı shows the
  // highest (most recent) first. Tasks still waiting for a number are the newest. Pinned stay on top.
  function boardColumnTasks(tasks, status) {
    const dir = status === DONE ? -1 : 1;
    const num = (t) => t.no || Infinity;
    const inColumn = tasks.filter((t) => t.durum === status);
    const rest = inColumn.filter((t) => !ui.pinned.has(t.id)).sort((a, b) => {
      const res = num(a) === num(b) ? (a.createdAt || '').localeCompare(b.createdAt || '') : num(a) < num(b) ? -1 : 1;
      return res * dir;
    });
    return [...inColumn.filter((t) => ui.pinned.has(t.id)), ...rest];
  }
  function isHiddenWhenDone() {
    return !ui.showCompleted && !doneFiltered();
  }

  function moveTaskToStatus(id, status) {
    const task = data.tasks.find((t) => t.id === id);
    if (!task || !myPerms(task.boardId).editTask || !applyChange(task, 'durum', status)) return;
    save();
    if (status === DONE && isHiddenWhenDone()) {
      ui.pinned.delete(task.id);
      toast('Görev tamamlandı ve gizlendi. Görmek için "Tamamlananları göster" seçeneğini işaretleyin.');
    }
    renderView();
    renderSummary();
    renderBackupInfo();
  }

  // ---------- Task dialog (details) ----------

  let editingTask = null;
  let savingTask = false;
  let timesheet = null; // Aktiviteler module (signed-in mode)
  let report = null; // Görev raporu module
  let taskTimeToken = 0;
  let taskTimeShown = null; // task id whose entries the Süre Girişleri tab currently shows

  const setTabCount = (sel, n) => { const b = $(sel); b.hidden = !n; b.textContent = n ? String(n) : ''; };

  // Task details → Süre Girişleri tab: every time entry of the task; own recent ones can be edited/deleted.
  async function loadTaskTime(task) {
    const token = ++taskTimeToken;
    if (!timesheet || !task) { taskTimeShown = null; return; }
    const btn = $('#btn-task-time');
    const canTs = myPerms(task.boardId).timesheet;
    btn.hidden = !canTs;
    btn.disabled = !canTs || !timesheet.isSelectable(task);
    btn.title = !canTs ? 'Bu board\'da zaman girişi yetkiniz yok' : (btn.disabled ? '30 günden önce tamamlanan görevlere zaman girilemez' : 'Bu göreve zaman girişi yap');
    const summary = $('#task-time-summary');
    const list = $('#task-time-list');
    // A reload of the same task (after an entry changed) keeps the current list until the new one arrives.
    if (taskTimeShown !== task.id) {
      taskTimeShown = task.id;
      setTabCount('#task-time-count', 0);
      summary.replaceChildren();
      list.replaceChildren(el('div', { class: 'ts-card ts-loading', 'aria-label': 'Yükleniyor' },
        ...[60, 85, 70].map((w) => el('span', { class: 'skeleton', style: `width:${w}%` }))));
    }
    if (!cloud || !cloud.store) return;
    try {
      const entries = await timesheet.taskEntries(task.id);
      if (token !== taskTimeToken) return;
      const view = timesheet.buildTaskEntries(entries);
      summary.replaceChildren(...view.summary);
      list.replaceChildren(view.list);
      setTabCount('#task-time-count', entries.length);
    } catch (err) {
      if (token !== taskTimeToken) return;
      list.replaceChildren(el('p', { class: 'cloud-error', role: 'alert', textContent: `Zaman girişleri yüklenemedi: ${err.message}` }));
    }
  }

  // ---------- Task dialog tabs: Genel / Süre Girişleri / Yorumlar / Log ----------

  let taskTab = 'general';
  const taskTabs = () => [...document.querySelectorAll('#task-tabs [role=tab]')];

  // Süre Girişleri, Yorumlar and Log exist only for saved tasks in signed-in mode; without them there is no tab bar.
  function prepareTaskTabs(task) {
    $('#task-tab-time').hidden = !(timesheet && task);
    $('#task-tab-comments').hidden = !(commentsEnabled && task);
    $('#task-tab-log').hidden = !(logsEnabled && task);
    const any = richTasks && taskTabs().some((b) => b.dataset.tab !== 'general' && !b.hidden);
    $('#task-tabs').hidden = !any;
    $('#task-dialog').classList.toggle('has-tabs', any);
    setTabCount('#comment-count', task ? task.yorumSayisi : 0);
  }

  function selectTaskTab(name, focus = false) {
    const visible = taskTabs().filter((b) => !b.hidden);
    const target = visible.find((b) => b.dataset.tab === name) || visible[0];
    const changed = taskTab !== target.dataset.tab;
    taskTab = target.dataset.tab;
    for (const b of taskTabs()) {
      const on = b === target;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      $(`#${b.getAttribute('aria-controls')}`).hidden = !on;
    }
    if (changed) $('#task-dialog .task-body').scrollTop = 0;
    if (taskTab === 'log' && changed) loadLogs(editingTask);
    if (focus) target.focus();
  }

  function setupTaskTabs() {
    const bar = $('#task-tabs');
    bar.addEventListener('click', (e) => {
      const tab = e.target.closest('[role=tab]');
      if (tab) selectTaskTab(tab.dataset.tab);
    });
    bar.addEventListener('keydown', (e) => {
      const tabs = taskTabs().filter((b) => !b.hidden);
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      const next = { ArrowRight: tabs[(i + 1) % tabs.length], ArrowLeft: tabs[(i - 1 + tabs.length) % tabs.length], Home: tabs[0], End: tabs[tabs.length - 1] }[e.key];
      if (!next) return;
      e.preventDefault();
      selectTaskTab(next.dataset.tab, true);
    });
  }

  // Description editor state: the HTML it was loaded with and the server version it is based on.
  const desc = { original: '', updatedAt: null, loaded: false, token: 0, busy: 0 };

  const taskKey = (id) => window.TaskCloud.encodeKey(id);
  const displayName = (username) => { const u = userByName(username); return u ? fullName(u) : username; };

  function openTaskDialog(task, preset) {
    editingTask = task || null;
    const draft = task || Object.assign(newTaskDraft(), preset);
    const bid = (task && task.boardId) || draft.boardId || activeBoardId();
    const perms = myPerms(bid);
    const canEdit = task ? !!perms.editTask : !!perms.createTask;
    const alanOn = fieldEnabled('alan', bid);
    const ortamOn = fieldEnabled('ortam', bid);
    const form = $('#task-form');
    $('#task-dialog').classList.toggle('is-simple', !richTasks);
    $('#task-dialog').classList.toggle('is-readonly', !canEdit);
    $('#task-dialog-title').textContent = task ? (canEdit ? 'Görevi Düzenle' : 'Görev Detayı') : 'Yeni Görev';
    const badge = $('#task-no-badge');
    badge.hidden = !task || !richTasks;
    badge.textContent = task ? (taskNoLabel(task) || '#…') : '';
    badge.title = task && !task.no ? 'Numara kaydedildikten sonra atanır' : '';
    form.elements.gorev.value = draft.gorev;
    form.elements.gorev.readOnly = !canEdit;
    for (const key of LIST_KEYS) {
      fillOptions(form.elements[key], key, draft[key], key === 'alan' && !task ? 'Alan seçin…' : EMPTY_LABELS[key]);
      form.elements[key].disabled = !canEdit;
    }
    $('#task-alan-field').hidden = !alanOn;
    const ortamField = form.elements.ortam.closest('.field');
    if (ortamField) ortamField.hidden = !ortamOn;
    // A new task can't be created without an Alan when Alan is enabled for this board.
    $('#alan-required').hidden = !!task || !alanOn;
    showAlanError(false);
    fillPriorityOptions(form.elements.oncelik, draft.oncelik);
    form.elements.oncelik.disabled = !canEdit;
    form.elements.tamamlanmaTarihi.value = draft.tamamlanmaTarihi;
    form.elements.tamamlanmaTarihi.disabled = !canEdit;
    form.querySelector('button[type=submit]').hidden = !canEdit;
    // createdAt is set automatically on creation; new tasks don't have one yet.
    $('#task-created-field').hidden = !task;
    $('#task-created').value = task ? (formatDateTime(task.createdAt) || '—') : '';
    const creator = task ? userByName(task.createdBy) : null;
    $('#task-created-by-field').hidden = !task || !(auth || task.createdBy);
    $('#task-created-by').value = task ? (creator ? fullName(creator) : task.createdBy || '—') : '';
    const del = $('#task-delete');
    del.hidden = !task || !perms.deleteTask;
    del.disabled = !!task && (!perms.deleteTask || task.durum === DONE);
    del.title = del.disabled ? 'Tamamlanan görevler silinemez' : 'Görevi sil';
    showGorevError(false);
    updateTaskFormState();
    setTaskSaving(false);
    prepareTaskTabs(task);
    resetLogs();
    // Opened from a comment mail: start on the comments.
    selectTaskTab(comm.focusId ? 'comments' : 'general');
    loadDescription(task, canEdit);
    loadAttachments(task, canEdit);
    loadComments(task);
    loadTaskTime(task);
    renderTaskReminders();
    $('#task-dialog').showModal();
    // Only a new task starts in the title; an existing one opens without the title focused (showModal would pick it as the first input).
    if (task || !canEdit) $('#task-dialog').focus(); else form.elements.gorev.focus();
    if (task) refreshMyReminders();
  }

  function showGorevError(show) {
    $('#task-form').elements.gorev.setAttribute('aria-invalid', String(show));
    $('#gorev-error').hidden = !show;
  }

  function showAlanError(show) {
    $('#task-form').elements.alan.setAttribute('aria-invalid', String(show));
    $('#alan-error').hidden = !show;
  }

  function updateTaskFormState() {
    const form = $('#task-form');
    const empty = !form.elements.gorev.value.trim();
    form.querySelector('button[type=submit]').disabled = empty || savingTask;
    if (!empty) showGorevError(false);
  }

  function setTaskSaving(busy) {
    savingTask = busy;
    const submit = $('#task-form button[type=submit]');
    submit.querySelector('.spinner').hidden = !busy;
    submit.querySelector('.submit-label').textContent = busy ? 'Kaydediliyor…' : 'Kaydet';
    document.querySelectorAll('#task-dialog [data-close], #task-delete').forEach((b) => { b.disabled = busy || (b.id === 'task-delete' && !!editingTask && editingTask.durum === DONE); });
    updateTaskFormState();
  }

  const descriptionDirty = () => richTasks && desc.loaded && sanitizeHtml($('#desc-editor').innerHTML) !== desc.original;

  // Asks before throwing away an edited description.
  function closeTaskDialog() {
    if (savingTask) return;
    if (descriptionDirty()) {
      selectTaskTab('general');
      if (!confirm('Açıklamada kaydedilmemiş değişiklikler var. Kaydetmeden kapatılsın mı?')) return;
    }
    if (commentDraftPending()) {
      selectTaskTab('comments');
      if (!confirm('Gönderilmemiş bir yorumunuz var. Gönderilmeden kapatılsın mı?')) return;
    }
    $('#task-dialog').close();
  }

  async function saveTaskDialog(e) {
    e.preventDefault();
    if (savingTask) return;
    const bid = (editingTask && editingTask.boardId) || activeBoardId();
    const perms = myPerms(bid);
    if (editingTask ? !perms.editTask : !perms.createTask) return;
    const form = $('#task-form');
    const gorev = form.elements.gorev.value.trim();
    if (!gorev) {
      showGorevError(true);
      alert('Görev açıklaması boş olamaz.');
      form.elements.gorev.focus();
      return;
    }
    const alanOn = fieldEnabled('alan', bid);
    if (!editingTask && alanOn && !form.elements.alan.value) {
      showAlanError(true);
      form.elements.alan.focus();
      return;
    }
    const tarih = form.elements.tamamlanmaTarihi.value;
    const values = {
      gorev,
      alan: alanOn ? form.elements.alan.value : (editingTask ? editingTask.alan : ''),
      sahip: form.elements.sahip.value,
      durum: form.elements.durum.value,
      oncelik: normalizePriority(form.elements.oncelik.value),
      ortam: fieldEnabled('ortam', bid) ? normalizeOrtam(form.elements.ortam.value) : (editingTask ? editingTask.ortam : DEFAULT_ORTAM),
      tamamlanmaTarihi: isIsoDate(tarih) ? tarih : '',
    };
    let task = editingTask;
    const draft = task || { ...newTaskDraft(), ...values };

    // Description: saved first (shared database) so a failed save keeps the dialog open.
    if (richTasks && desc.loaded) {
      if (desc.busy) {
        alert('Resimler hâlâ işleniyor. Birkaç saniye sonra tekrar kaydedin.');
        return;
      }
      const html = sanitizeHtml($('#desc-editor').innerHTML);
      const textLength = descriptionTextLength(html);
      if (textLength > MAX_DESCRIPTION_TEXT_CHARS) {
        alert(`Açıklama çok uzun (${Math.round(textLength / 1000)} bin karakter). En fazla ${MAX_DESCRIPTION_TEXT_CHARS / 1000} bin karakter olabilir.`);
        return;
      }
      if (html.length > MAX_DESCRIPTION_CHARS) {
        alert(`Açıklamadaki resimler toplamda çok büyük (${formatSize(html.length)}). En fazla ${formatSize(MAX_DESCRIPTION_CHARS)} olabilir; bazı resimleri kaldırın veya ek olarak yükleyin.`);
        return;
      }
      if (html !== desc.original) {
        if (cloud) {
          setTaskSaving(true);
          let ok;
          try {
            ok = await saveDescription(draft.id, html);
          } catch (err) {
            setTaskSaving(false);
            alert(`Açıklama kaydedilemedi: ${err.message}\n\nDeğişiklikleriniz pencerede duruyor; bağlantınızı kontrol edip tekrar deneyin.`);
            return;
          }
          setTaskSaving(false);
          if (!ok) return;
          values.aciklamaVar = !!html;
        } else {
          values.aciklama = html;
        }
      }
    }

    const previousSahip = task ? task.sahip : '';
    if (task) {
      for (const [field, value] of Object.entries(values)) applyChange(task, field, value);
    } else {
      task = Object.assign(draft, values);
      if (task.durum === DONE) task.completedAt = nowIso();
      data.tasks.push(task);
      if (task.durum !== DONE || !isHiddenWhenDone()) ui.pinned.add(task.id);
    }
    markAssignment(task, previousSahip);
    save();
    desc.loaded = false;
    $('#task-dialog').close();
    if (task.durum === DONE && isHiddenWhenDone()) {
      ui.pinned.delete(task.id);
      toast('Görev tamamlandı ve gizlendi. Görmek için "Tamamlananları göster" seçeneğini işaretleyin.');
    }
    render();
  }

  // ---------- Description (rich text) ----------

  function setDescStatus(text, kind = 'muted') {
    const s = $('#desc-status');
    s.hidden = !text;
    s.textContent = text || '';
    s.className = `rte-status is-${kind}`;
  }

  function setEditorEnabled(on) {
    const editor = $('#desc-editor');
    editor.contentEditable = on ? 'true' : 'false';
    editor.setAttribute('aria-disabled', String(!on));
    $('#desc-editor-wrap').classList.toggle('is-disabled', !on);
    document.querySelectorAll('#desc-editor-wrap .rte-btn').forEach((b) => { b.disabled = !on; });
  }

  function lastEditedText(d) {
    return d && d.updatedBy ? `Son düzenleyen: ${displayName(d.updatedBy)} · ${formatDateTime(d.updatedAt)}` : '';
  }

  async function loadDescription(task, canEdit = true) {
    const token = ++desc.token;
    const editor = $('#desc-editor');
    Object.assign(desc, { original: '', updatedAt: null, loaded: false });
    editor.innerHTML = '';
    setDescStatus('');
    if (!richTasks) return;
    if (!cloud || !task || !task.aciklamaVar) {
      // Local mode keeps the description in the task; tasks without one start empty.
      const html = !cloud && task ? sanitizeHtml(task.aciklama) : '';
      editor.innerHTML = html;
      Object.assign(desc, { original: html, loaded: true });
      setEditorEnabled(canEdit);
      return;
    }
    setEditorEnabled(false);
    setDescStatus('Açıklama yükleniyor…');
    try {
      const d = await cloud.store.get(`details/${taskKey(task.id)}`);
      if (token !== desc.token) return;
      const html = sanitizeHtml(d && d.aciklama);
      editor.innerHTML = html;
      Object.assign(desc, { original: html, updatedAt: (d && d.updatedAt) || null, loaded: true });
      setEditorEnabled(canEdit);
      setDescStatus(lastEditedText(d));
    } catch (err) {
      if (token !== desc.token) return;
      // Stays read-only so an unloaded description can't be overwritten.
      setDescStatus(`Açıklama yüklenemedi: ${err.message}`, 'error');
    }
  }

  // Returns false when the user chose to load a newer version written by someone else.
  async function saveDescription(id, html) {
    const path = `details/${taskKey(id)}`;
    const current = await cloud.store.get(path);
    const currentAt = (current && current.updatedAt) || null;
    if (currentAt !== desc.updatedAt && sanitizeHtml(current && current.aciklama) !== desc.original) {
      const who = current && current.updatedBy ? displayName(current.updatedBy) : 'başka bir kullanıcı';
      if (!confirm(`Bu görevin açıklaması siz düzenlerken ${who} tarafından değiştirildi.\n\nTamam: sizin açıklamanız kaydedilsin (diğer değişiklik kaybolur).\nİptal: güncel açıklama yüklensin.`)) {
        const fresh = sanitizeHtml(current && current.aciklama);
        $('#desc-editor').innerHTML = fresh;
        Object.assign(desc, { original: fresh, updatedAt: currentAt });
        setDescStatus('Güncel açıklama yüklendi. Kontrol edip tekrar kaydedebilirsiniz.', 'info');
        return false;
      }
    }
    if (html) {
      const at = nowIso();
      await cloud.store.put(path, { aciklama: html, updatedAt: at, updatedBy: currentUser ? currentUser.kullaniciAdi : auth.email });
      desc.updatedAt = at;
    } else {
      await cloud.store.remove(path);
      desc.updatedAt = null;
    }
    desc.original = html;
    return true;
  }

  // ---------- Description images (embedded as data URIs) ----------

  // Images need the signed-in shared database (local mode would fill up localStorage).
  const imagesEnabled = attachmentsEnabled;
  const EMBED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const isImageFile = (f) => f && /^image\//.test(f.type);

  function loadImageElement(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Resim okunamadı (desteklenmeyen biçim).')); };
      img.src = url;
    });
  }

  const canvasToBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

  // Downscales to MAX_IMAGE_SIDE and picks the smallest encoding; returns a data URI.
  async function imageFileToDataUrl(file) {
    const img = await loadImageElement(file);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error('Resim okunamadı.');
    const fits = Math.max(w, h) <= MAX_IMAGE_SIDE;
    // Small GIFs stay untouched so animations survive.
    if (file.type === 'image/gif' && fits && file.size <= MAX_IMAGE_BYTES) return `data:image/gif;base64,${await blobToBase64(file)}`;
    const keepOriginal = fits && EMBED_TYPES.includes(file.type) && file.type !== 'image/gif';
    for (const side of [MAX_IMAGE_SIDE, 1280]) {
      const scale = Math.min(1, side / Math.max(w, h));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      // JPEG has no transparency: flatten onto white.
      const flat = document.createElement('canvas');
      flat.width = canvas.width;
      flat.height = canvas.height;
      const fctx = flat.getContext('2d');
      fctx.fillStyle = '#fff';
      fctx.fillRect(0, 0, flat.width, flat.height);
      fctx.drawImage(canvas, 0, 0);
      // Lossless versions (the original or PNG) keep screenshots sharp; lossy ones are fallbacks.
      const lossless = [await canvasToBlob(canvas, 'image/png')];
      if (keepOriginal && side === MAX_IMAGE_SIDE) lossless.push(file);
      const lossy = [];
      for (const q of [0.85, 0.7, 0.55]) {
        lossy.push(await canvasToBlob(canvas, 'image/webp', q), await canvasToBlob(flat, 'image/jpeg', q));
        if (lossy.some((c) => c && c.size <= MAX_IMAGE_BYTES)) break;
      }
      const usable = (list) => list.filter((c) => c && c.size <= MAX_IMAGE_BYTES && EMBED_TYPES.includes(c.type));
      const smallest = (list) => list.reduce((a, b) => (b.size < a.size ? b : a));
      const ok = usable([...lossless, ...lossy]);
      if (!ok.length) continue;
      const best = smallest(ok);
      const okLossless = usable(lossless);
      const sharp = okLossless.length ? smallest(okLossless) : null;
      const pick = sharp && sharp.size <= Math.max(300 * 1024, best.size * 1.5) ? sharp : best;
      return `data:${pick.type};base64,${await blobToBase64(pick)}`;
    }
    throw new Error(`küçültüldükten sonra da ${formatSize(MAX_IMAGE_BYTES)} sınırını aşıyor. Daha küçük bir resim seçin veya dosyayı Ekler'e yükleyin.`);
  }

  const editorEditable = () => $('#desc-editor').isContentEditable;

  function rangeInEditor() {
    const editor = $('#desc-editor');
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    return editor.contains(r.commonAncestorContainer) ? r.cloneRange() : null;
  }

  function rangeFromPoint(x, y) {
    let r = null;
    if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) {
        r = document.createRange();
        r.setStart(pos.offsetNode, pos.offset);
        r.collapse(true);
      }
    }
    return r && $('#desc-editor').contains(r.commonAncestorContainer) ? r : null;
  }

  function placeCaret(range) {
    const editor = $('#desc-editor');
    editor.focus();
    const sel = window.getSelection();
    sel.removeAllRanges();
    if (range && editor.contains(range.commonAncestorContainer)) sel.addRange(range);
    else {
      const end = document.createRange();
      end.selectNodeContents(editor);
      end.collapse(false);
      sel.addRange(end);
    }
  }

  // Processes image files and inserts them where the caret was when they were pasted/dropped/chosen.
  async function insertImages(files, range) {
    const images = [...files].filter(isImageFile);
    if (!images.length) return;
    if (!imagesEnabled) { toast('Açıklamaya resim yalnızca kullanıcı girişli ortak veritabanı modunda eklenebilir.'); return; }
    if (!editorEditable()) return;
    const token = desc.token;
    const previousStatus = { text: $('#desc-status').textContent, hidden: $('#desc-status').hidden, cls: $('#desc-status').className };
    setDescStatus(images.length > 1 ? `${images.length} resim işleniyor…` : 'Resim işleniyor…', 'info');
    desc.busy += 1;
    const urls = [];
    const errors = [];
    for (const f of images) {
      try {
        urls.push(await imageFileToDataUrl(f));
      } catch (err) {
        errors.push(`• ${f.name || 'Resim'}: ${err.message}`);
      }
    }
    desc.busy -= 1;
    if (token !== desc.token) return; // the dialog was closed meanwhile
    const status = $('#desc-status');
    status.textContent = previousStatus.text;
    status.hidden = previousStatus.hidden;
    status.className = previousStatus.cls;
    if (urls.length && editorEditable()) {
      placeCaret(range);
      const html = urls.map((u) => `<img src="${u}" alt="">`).join('');
      if (!document.execCommand('insertHTML', false, html)) {
        const sel = window.getSelection();
        const r = sel.getRangeAt(0);
        r.deleteContents();
        const frag = r.createContextualFragment(html);
        const last = frag.lastChild;
        r.insertNode(frag);
        r.setStartAfter(last);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      $('#desc-editor').dispatchEvent(new Event('input'));
    }
    if (errors.length) alert(`Şu resimler eklenemedi:\n${errors.join('\n')}`);
  }

  const imageView = { img: null };

  function openImageDialog(img) {
    imageView.img = img;
    const dlg = $('#image-dialog');
    $('#image-dialog-img').src = img.src;
    const m = /^data:([^;]+);base64,/.exec(img.src);
    const bytes = Math.floor(((img.src.length - (m ? m[0].length : 0)) * 3) / 4);
    $('#image-dialog-info').textContent = `${img.naturalWidth} × ${img.naturalHeight} px · ${formatSize(bytes)}`;
    $('#image-dialog-remove').hidden = !editorEditable();
    dlg.showModal();
    $('#image-dialog-close').focus();
  }

  function setupImageDialog() {
    const dlg = $('#image-dialog');
    const close = () => dlg.close();
    $('#image-dialog-close').addEventListener('click', close);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); }); // backdrop
    dlg.addEventListener('close', () => { $('#image-dialog-img').removeAttribute('src'); imageView.img = null; });
    $('#image-dialog-download').addEventListener('click', () => {
      const m = /^data:(image\/([a-z]+));base64,(.*)$/.exec($('#image-dialog-img').src);
      if (!m) return;
      const no = editingTask && editingTask.no ? `gorev-${editingTask.no}-` : '';
      download(`${no}resim.${m[2] === 'jpeg' ? 'jpg' : m[2]}`, new Blob([base64ToBytes(m[3])], { type: m[1] }));
    });
    $('#image-dialog-remove').addEventListener('click', () => {
      const editor = $('#desc-editor');
      const img = imageView.img;
      if (img && editor.contains(img) && editorEditable()) {
        const parent = img.parentElement;
        img.remove();
        if (parent && parent !== editor && !hasContent(parent) && parent.tagName === 'P') parent.remove();
        editor.dispatchEvent(new Event('input'));
      }
      close();
    });
  }

  function setupEditor() {
    const editor = $('#desc-editor');
    const toolbar = $('#desc-editor-wrap .rte-toolbar');
    const imageInput = $('#desc-image-input');
    let imageRange = null;
    $('#desc-image-btn').hidden = !imagesEnabled;
    const exec = (cmd, value = null) => { editor.focus(); document.execCommand(cmd, false, value); updateToolbarState(); };
    const currentBlock = () => String(document.queryCommandValue('formatBlock') || '').toUpperCase();

    function insertLink() {
      const sel = window.getSelection();
      const text = sel && editor.contains(sel.anchorNode) ? sel.toString() : '';
      const url = prompt('Bağlantı adresi (https://…, mailto:…)', 'https://');
      if (url === null) return;
      const href = safeHref(url);
      if (!href || href === 'https://') { alert('Geçerli bir bağlantı girin (https://, http:// veya mailto: ile başlamalı).'); return; }
      if (text) exec('createLink', href);
      else {
        const a = document.createElement('a');
        a.href = href;
        a.textContent = href;
        exec('insertHTML', a.outerHTML);
      }
    }

    function updateToolbarState() {
      if (!editor.contains(document.activeElement) && document.activeElement !== editor) return;
      const block = currentBlock();
      toolbar.querySelectorAll('.rte-btn').forEach((b) => {
        let on = false;
        if (b.dataset.cmd) { try { on = document.queryCommandState(b.dataset.cmd); } catch (e) { on = false; } }
        if (b.dataset.block) on = block === b.dataset.block;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
    }

    toolbar.addEventListener('mousedown', (e) => { if (e.target.closest('.rte-btn')) e.preventDefault(); }); // keep the selection
    toolbar.addEventListener('click', (e) => {
      const b = e.target.closest('.rte-btn');
      if (!b || b.disabled) return;
      if (b.dataset.cmd) exec(b.dataset.cmd);
      else if (b.dataset.block) exec('formatBlock', currentBlock() === b.dataset.block ? '<p>' : `<${b.dataset.block.toLowerCase()}>`);
      else if (b.dataset.action === 'link') insertLink();
      else if (b.dataset.action === 'image') { imageRange = rangeInEditor(); imageInput.click(); }
      else if (b.dataset.action === 'clear') { exec('removeFormat'); exec('unlink'); exec('formatBlock', '<p>'); }
    });
    editor.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); insertLink(); }
    });
    imageInput.addEventListener('change', () => {
      const files = [...imageInput.files];
      imageInput.value = '';
      insertImages(files, imageRange);
    });
    editor.addEventListener('paste', (e) => {
      e.preventDefault();
      const cd = e.clipboardData;
      const plain = cd.getData('text/plain');
      // A copied picture/screenshot has no text; Word/Excel copies carry an image of the text too.
      const images = [...cd.files].filter(isImageFile);
      if (images.length && !plain.trim()) { insertImages(images, rangeInEditor()); return; }
      const html = cd.getData('text/html');
      const pastedLink = /^\S+$/.test(plain.trim()) ? linkifyText(plain.trim()) : [];
      if (html) {
        let clean = sanitizeHtml(html) || '';
        if (!imagesEnabled) clean = clean.replace(/<img [^>]*>/g, '');
        document.execCommand('insertHTML', false, clean);
      } else if (pastedLink.length === 1 && pastedLink[0].nodeName === 'A') {
        document.execCommand('insertHTML', false, pastedLink[0].outerHTML);
      } else document.execCommand('insertText', false, plain);
    });
    editor.addEventListener('dragover', (e) => {
      if (e.dataTransfer && [...e.dataTransfer.types].includes('Files') && editorEditable()) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    editor.addEventListener('drop', (e) => {
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault();
      const files = [...e.dataTransfer.files];
      const images = files.filter(isImageFile);
      if (images.length < files.length) toast('Resim olmayan dosyaları Ekler bölümüne bırakın.');
      if (images.length) insertImages(images, rangeFromPoint(e.clientX, e.clientY));
    });
    editor.addEventListener('input', () => editor.classList.toggle('is-empty', !hasContent(editor) && !editor.querySelector('li')));
    // Links open in a new tab on click (dragging over them still selects text); images open large.
    editor.addEventListener('click', (e) => {
      if (e.target.tagName === 'IMG') { openImageDialog(e.target); return; }
      const a = e.target.closest('a');
      if (!a || !editor.contains(a) || e.button !== 0) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const href = safeHref(a.getAttribute('href'));
      if (href) window.open(href, '_blank', 'noopener');
    });
    document.addEventListener('selectionchange', updateToolbarState);
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* not supported */ }
  }

  // ---------- Attachments (signed-in shared database) ----------

  // In-progress uploads per task id (they keep running when the dialog is closed).
  const uploads = new Map();
  const attach = { taskId: null, items: [], token: 0, downloads: new Map() };

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 0 })} KB`;
    return `${(bytes / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
      r.onerror = () => reject(new Error('Dosya okunamadı.'));
      r.readAsDataURL(blob);
    });
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  const myUsername = () => (currentUser ? currentUser.kullaniciAdi : '');
  const attachTask = () => data.tasks.find((t) => t.id === attach.taskId) || null;

  function setAttachNote(text) {
    const n = $('#attach-note');
    n.hidden = !text;
    n.textContent = text || '';
  }

  function setAttachControls(enabled) {
    $('#btn-attach').disabled = !enabled;
    $('#btn-attach-link').disabled = !enabled;
    $('#attach-drop').hidden = !enabled;
  }

  async function loadAttachments(task, canEdit = true) {
    const token = ++attach.token;
    attach.taskId = task ? task.id : null;
    attach.items = [];
    $('#attachments').hidden = !richTasks;
    setAttachNote('');
    if (!richTasks) return;
    if (!attachmentsEnabled) {
      setAttachControls(false);
      setAttachNote('Ekler yalnızca kullanıcı girişli ortak veritabanı modunda kullanılabilir.');
      renderAttachments();
      return;
    }
    if (!task) {
      setAttachControls(false);
      setAttachNote('Dosya eklemek için önce görevi kaydedin.');
      renderAttachments();
      return;
    }
    setAttachControls(canEdit);
    renderAttachments();
    if (task.ekSayisi) setAttachNote('Ekler yükleniyor…');
    try {
      const list = await cloud.store.get(`attachments/${taskKey(task.id)}`);
      if (token !== attach.token) return;
      attach.items = Object.entries(list || {})
        .filter(([, v]) => v && typeof v === 'object')
        .map(([id, v]) => ({ id, ad: str(v.ad) || 'dosya', boyut: Number(v.boyut) || 0, tur: str(v.tur), yukleyen: str(v.yukleyen), yuklenmeTarihi: str(v.yuklenmeTarihi), parca: Number(v.parca) || 1 }))
        .sort((a, b) => a.yuklenmeTarihi.localeCompare(b.yuklenmeTarihi));
      setSearchBucketTask(searchIndex.attachments, task.id, attach.items.map((x) => [x.id, x.ad]));
      setAttachNote('');
      renderAttachments();
      if (canEdit) setAttachmentCount(task, attach.items.length, task.ekSayisi !== attach.items.length);
    } catch (err) {
      if (token !== attach.token) return;
      setAttachNote(`Ekler yüklenemedi: ${err.message}`);
    }
  }

  // The attachment counter on the task record (for the card/list icon) is recounted from the
  // server after every change and written directly, so concurrent uploads can't leave it stale.
  async function refreshAttachmentCount(task) {
    let keys;
    try {
      keys = await cloud.store.get(`attachments/${taskKey(task.id)}`, 'shallow=true');
    } catch (err) {
      return;
    }
    setAttachmentCount(task, Object.keys(keys || {}).length, true);
  }

  function setAttachmentCount(task, count, direct = false) {
    setTaskCount(task, 'ekSayisi', count, direct);
  }

  // Counters on the task record (ekSayisi, yorumSayisi) shown as card/list icons.
  function setTaskCount(task, field, count, direct = false) {
    if (!data.tasks.includes(task)) return;
    const id = task.id;
    const known = cloud.remote.tasks[id];
    const inSync = known !== undefined && known === taskSig(task);
    if (task[field] !== count) applyChange(task, field, count);
    else if (!direct) return;
    if (direct && inSync) {
      cloud.store.patch({ [`${taskPath(id)}/${field}`]: count || null, [`${taskPath(id)}/updatedAt`]: task.updatedAt })
        .then(() => {
          if (cloud.remote.tasks[id] === known) cloud.remote.tasks[id] = taskSig(task);
          persistCloudCache();
        })
        .catch(() => { /* the regular sync pushes the task */ });
    }
    save();
    renderWhenIdle();
  }

  function renderAttachments() {
    const list = $('#attach-list');
    const pending = (attach.taskId && uploads.get(attach.taskId)) || [];
    const count = attach.items.length;
    const badge = $('#attach-count');
    badge.hidden = !count;
    badge.textContent = String(count);
    list.replaceChildren(
      ...attach.items.map(buildAttachmentItem),
      ...pending.map(buildUploadItem),
    );
  }

  function buildAttachmentItem(item) {
    const t = attachTask();
    const canDel = item.yukleyen && item.yukleyen === myUsername() && (!t || myPerms(t.boardId).editTask);
    const dl = attach.downloads.get(item.id);
    const isImage = item.tur.startsWith('image/');
    const meta = dl
      ? (dl.error ? `İndirilemedi: ${dl.error}` : `İndiriliyor… %${Math.round(dl.progress * 100)}`)
      : [formatSize(item.boyut), item.yukleyen ? displayName(item.yukleyen) : '', formatDateTime(item.yuklenmeTarihi)].filter(Boolean).join(' · ');
    return el('li', { class: `attach-item${dl && dl.error ? ' is-error' : ''}`, dataset: { id: item.id } },
      el('span', { class: 'attach-icon', 'aria-hidden': 'true' }, icon(isImage ? 'image' : 'file')),
      el('span', { class: 'attach-info' },
        el('button', { type: 'button', class: 'attach-name', title: `${item.ad} – indirmek için tıklayın`, textContent: item.ad, onclick: () => downloadAttachment(item) }),
        el('span', { class: 'attach-meta', textContent: meta })),
      el('span', { class: 'attach-actions' },
        iconButton('download', 'İndir', { 'aria-label': `${item.ad} indir`, disabled: !!(dl && !dl.error), onclick: () => downloadAttachment(item) }),
        canDel ? iconButton('trash', 'Sil', { class: 'btn btn-ghost btn-icon btn-sm btn-danger', 'aria-label': `${item.ad} sil`, onclick: () => deleteAttachment(item) }) : null));
  }

  function buildUploadItem(up) {
    const pct = up.file.size ? Math.round((up.loaded / up.file.size) * 100) : 0;
    return el('li', { class: `attach-item is-uploading${up.error ? ' is-error' : ''}` },
      el('span', { class: 'attach-icon', 'aria-hidden': 'true' }, icon('upload')),
      el('span', { class: 'attach-info' },
        el('span', { class: 'attach-name is-static', textContent: up.file.name }),
        up.error
          ? el('span', { class: 'attach-meta', textContent: `Yüklenemedi: ${up.error}` })
          : el('span', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': `${up.file.name} yükleniyor` },
            el('span', { class: 'progress-bar', style: `width:${pct}%` }))),
      el('span', { class: 'attach-actions' },
        up.error ? iconButton('refresh', 'Tekrar dene', { onclick: () => runUpload(up) }) : el('span', { class: 'attach-pct', textContent: `%${pct}` }),
        up.error ? iconButton('x', 'Kaldır', { onclick: () => { removeUpload(up); renderAttachments(); } }) : null));
  }

  function removeUpload(up) {
    const list = uploads.get(up.taskId) || [];
    uploads.set(up.taskId, list.filter((u) => u !== up));
  }

  function addFiles(fileList) {
    const task = attachTask();
    if (!task || !attachmentsEnabled) return;
    const files = [...fileList];
    const tooBig = files.filter((f) => f.size > MAX_FILE_BYTES);
    const empty = files.filter((f) => f.size === 0);
    if (tooBig.length) alert(`Şu dosyalar 10 MB sınırını aşıyor ve eklenmedi:\n${tooBig.map((f) => `• ${f.name} (${formatSize(f.size)})`).join('\n')}`);
    if (empty.length) toast(`Boş dosyalar eklenmedi: ${empty.map((f) => f.name).join(', ')}`);
    const ok = files.filter((f) => f.size > 0 && f.size <= MAX_FILE_BYTES);
    if (!ok.length) return;
    const list = uploads.get(task.id) || [];
    const added = ok.map((file) => ({ id: uid(), taskId: task.id, file, loaded: 0, error: null }));
    uploads.set(task.id, [...list, ...added]);
    renderAttachments();
    (async () => { for (const up of added) await runUpload(up); })();
  }

  async function runUpload(up) {
    up.error = null;
    up.loaded = 0;
    if (attach.taskId === up.taskId) renderAttachments();
    const key = taskKey(up.taskId);
    const base = `files/${key}/${up.id}`;
    const parts = Math.max(1, Math.ceil(up.file.size / CHUNK_BYTES));
    try {
      if (cloud && cloud.remote.tasks[up.taskId] === undefined) await sync();
      for (let i = 0; i < parts; i += 1) {
        const b64 = await blobToBase64(up.file.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES));
        if (i === 0) await cloud.store.put(base, { yukleyen: myUsername(), p: { 0: b64 } });
        else await cloud.store.put(`${base}/p/${i}`, b64);
        up.loaded = Math.min(up.file.size, (i + 1) * CHUNK_BYTES);
        if (attach.taskId === up.taskId) renderAttachments();
      }
      const item = { ad: up.file.name.slice(0, 255), boyut: up.file.size, tur: (up.file.type || '').slice(0, 200), yukleyen: myUsername(), yuklenmeTarihi: nowIso(), parca: parts };
      // The metadata is written last, so others only see complete files.
      await cloud.store.put(`attachments/${key}/${up.id}`, item);
      upsertSearchBucketItem(searchIndex.attachments, up.taskId, up.id, item.ad);
      removeUpload(up);
      const task = data.tasks.find((t) => t.id === up.taskId);
      if (attach.taskId === up.taskId) {
        attach.items.push({ id: up.id, ...item });
        renderAttachments();
      } else {
        toast(`"${item.ad}" yüklendi.`);
      }
      if (task) refreshAttachmentCount(task);
    } catch (err) {
      up.error = err.message;
      if (attach.taskId === up.taskId) renderAttachments();
      else toast(`"${up.file.name}" yüklenemedi: ${err.message}`);
      cloud.store.remove(base).catch(() => {});
    }
  }

  async function downloadAttachment(item) {
    if (attach.downloads.has(item.id) && !attach.downloads.get(item.id).error) return;
    const state = { progress: 0, error: null };
    attach.downloads.set(item.id, state);
    renderAttachments();
    const base = `files/${taskKey(attach.taskId)}/${item.id}/p`;
    try {
      const chunks = [];
      for (let i = 0; i < item.parca; i += 1) {
        const b64 = await cloud.store.get(`${base}/${i}`);
        if (typeof b64 !== 'string') throw new Error('Dosya eksik veya bozuk.');
        chunks.push(base64ToBytes(b64));
        state.progress = (i + 1) / item.parca;
        renderAttachments();
      }
      download(item.ad, new Blob(chunks, { type: item.tur || 'application/octet-stream' }));
      attach.downloads.delete(item.id);
    } catch (err) {
      state.error = err.message;
    }
    renderAttachments();
  }

  async function deleteAttachment(item) {
    if (!confirm(`"${item.ad}" eki silinsin mi? Bu işlem geri alınamaz.`)) return;
    const key = taskKey(attach.taskId);
    try {
      await cloud.store.patch({ [`attachments/${key}/${item.id}`]: null, [`files/${key}/${item.id}`]: null });
    } catch (err) {
      alert(`Ek silinemedi: ${err.message}`);
      return;
    }
    removeSearchBucketItem(searchIndex.attachments, attach.taskId, item.id);
    attach.items = attach.items.filter((x) => x !== item);
    renderAttachments();
    const task = attachTask();
    if (task) refreshAttachmentCount(task);
  }

  function setupAttachments() {
    const input = $('#attach-input');
    $('#btn-attach').addEventListener('click', () => input.click());
    $('#btn-attach-link').addEventListener('click', () => input.click());
    input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
    const zone = $('#attachments');
    const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    zone.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (!$('#attach-drop').hidden) zone.classList.add('is-dragover');
    });
    zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('is-dragover'); });
    zone.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      zone.classList.remove('is-dragover');
      if (!$('#attach-drop').hidden) addFiles(e.dataTransfer.files);
    });
    // Files dropped elsewhere in the dialog must not make the browser open them.
    const dialog = $('#task-dialog');
    dialog.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    dialog.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
  }

  // ---------- Comments (signed-in Azure mode) ----------
  // /comments/{task}/{id} = { yazan, metin (≤ 600), tarih, duzenlenme? }. Everyone writes only their
  // own comments. People tagged with @KullaniciAdi and the task owner are mailed by comment-notify.

  const comm = { taskId: null, items: [], loaded: false, token: 0, editing: null, editDraft: '', focusEdit: false, busy: false, focusId: null };
  const commentPath = (taskId, id) => `comments/${taskKey(taskId)}${id ? `/${taskKey(id)}` : ''}`;
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // "@name" for known user names, not inside a word or an e-mail address (same as the API).
  function mentionRegex() {
    const names = [...new Set((directory || []).map((u) => u.kullaniciAdi))].sort((a, b) => b.length - a.length).map(escapeRe);
    return names.length ? new RegExp(`(^|[^\\p{L}\\p{N}_@.])@(${names.join('|')})(?![\\p{L}\\p{N}_])`, 'giu') : null;
  }

  // Comment text as text nodes with highlighted @mentions (never parsed as HTML).
  function commentNodes(text) {
    const re = mentionRegex();
    const out = [];
    let last = 0;
    if (re) {
      for (const m of text.matchAll(re)) {
        const at = m.index + m[1].length;
        if (at > last) out.push(text.slice(last, at));
        const u = directory.find((x) => x.kullaniciAdi.toLocaleLowerCase('tr') === m[2].toLocaleLowerCase('tr'));
        out.push(el('span', { class: 'mention', textContent: `@${m[2]}`, title: u ? fullName(u) : '' }));
        last = at + m[2].length + 1;
      }
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  const commentFromServer = (id, v) => ({ id, yazan: str(v.yazan), metin: str(v.metin), tarih: str(v.tarih), duzenlenme: str(v.duzenlenme) });

  function setCommentNote(text) {
    const n = $('#comment-note');
    n.hidden = !text;
    n.textContent = text || '';
  }

  function updateChars(node, value) {
    node.textContent = `${value.length}/${MAX_COMMENT}`;
    node.classList.toggle('is-near', value.length >= MAX_COMMENT - 20);
  }

  function updateCommentCompose() {
    const value = $('#comment-input').value;
    updateChars($('#comment-chars'), value);
    const btn = $('#btn-comment');
    btn.disabled = comm.busy || !value.trim();
    btn.textContent = comm.busy && !comm.editing ? 'Gönderiliyor…' : 'Yorum yap';
  }

  function setCommentBusy(busy) {
    comm.busy = busy;
    updateCommentCompose();
    document.querySelectorAll('#comment-list .comment-edit .btn-primary').forEach((b) => { b.disabled = busy; });
  }

  async function loadComments(task) {
    const token = ++comm.token;
    comm.taskId = task ? task.id : null;
    comm.items = [];
    comm.loaded = false;
    comm.editing = null;
    closeMentions();
    if (!commentsEnabled) return;
    $('#comment-input').value = '';
    setCommentBusy(false);
    const canComment = !!task && myPerms(task.boardId).comment;
    $('#comment-compose').hidden = !canComment;
    if (!task) {
      setCommentNote('Yorum yapmak için önce görevi kaydedin.');
      renderComments();
      return;
    }
    setCommentNote(task.yorumSayisi ? 'Yorumlar yükleniyor…' : (!canComment ? 'Bu board\'da yorum yapma yetkiniz bulunmuyor.' : ''));
    renderComments();
    try {
      const list = await cloud.store.get(commentPath(task.id));
      if (token !== comm.token) return;
      comm.items = Object.entries(list || {}).filter(([, v]) => v && typeof v === 'object').map(([id, v]) => commentFromServer(id, v));
      comm.loaded = true;
      setSearchBucketTask(searchIndex.comments, task.id, comm.items.map((c) => [c.id, c.metin]));
      setCommentNote(!canComment ? 'Bu board\'da yorum yapma yetkiniz bulunmuyor.' : '');
      renderComments();
      if (canComment) setTaskCount(task, 'yorumSayisi', comm.items.length, task.yorumSayisi !== comm.items.length);
      focusDeepLinkedComment();
    } catch (err) {
      if (token !== comm.token) return;
      setCommentNote(`Yorumlar yüklenemedi: ${err.message}`);
    }
  }

  function renderComments() {
    const items = [...comm.items].sort((a, b) => b.tarih.localeCompare(a.tarih));
    // Until the comments are loaded the tab shows the task's stored count.
    if (comm.loaded) setTabCount('#comment-count', items.length);
    const me = myUsername();
    const canComment = !editingTask || myPerms(editingTask.boardId).comment;
    $('#comment-list').replaceChildren(...items.map((c) => {
      const editing = comm.editing === c.id;
      const head = el('div', { class: 'comment-head' },
        buildAvatar(c.yazan, 'avatar-sm'),
        el('strong', { class: 'comment-author', textContent: displayName(c.yazan) || '—' }),
        el('span', { class: 'comment-meta', textContent: formatDateTime(c.tarih) }),
        c.duzenlenme ? el('span', { class: 'comment-meta comment-edited', textContent: '· düzenlendi', title: `Düzenlenme: ${formatDateTime(c.duzenlenme)}` }) : null);
      if (canComment && me && c.yazan === me && !editing) {
        head.append(el('span', { class: 'comment-actions' },
          iconButton('pencil', 'Yorumu düzenle', { onclick: () => startEditComment(c) }),
          iconButton('trash', 'Yorumu sil', { class: 'btn btn-ghost btn-icon btn-sm btn-danger', onclick: () => deleteComment(c) })));
      }
      const li = el('li', { class: 'comment', dataset: { id: c.id } }, head);
      li.append(editing ? buildCommentEditor(c) : el('p', { class: 'comment-text' }, ...commentNodes(c.metin)));
      return li;
    }));
  }

  function buildCommentEditor(c) {
    const ta = el('textarea', { class: 'input comment-input', rows: 2, maxLength: MAX_COMMENT, value: comm.editDraft, 'aria-label': 'Yorumu düzenle' });
    const chars = el('span', { class: 'comment-chars' });
    const save = el('button', { type: 'button', class: 'btn btn-sm btn-primary', textContent: 'Kaydet', onclick: () => saveEditedComment(c, ta.value) });
    const cancel = el('button', { type: 'button', class: 'btn btn-sm', textContent: 'Vazgeç', onclick: () => cancelEditComment() });
    const sync = () => {
      comm.editDraft = ta.value;
      updateChars(chars, ta.value);
      save.disabled = comm.busy || !ta.value.trim() || ta.value.trim() === c.metin;
    };
    attachMentions(ta);
    ta.addEventListener('input', sync);
    ta.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return; // handled by the @ suggestion list
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (!save.disabled) saveEditedComment(c, ta.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelEditComment();
      }
    });
    sync();
    if (comm.focusEdit) {
      comm.focusEdit = false;
      requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
    }
    return el('div', { class: 'comment-edit' },
      el('div', { class: 'mention-wrap' }, ta),
      el('div', { class: 'comment-compose-foot' }, chars, el('span', { class: 'spacer' }), cancel, save));
  }

  function startEditComment(c) {
    comm.editing = c.id;
    comm.editDraft = c.metin;
    comm.focusEdit = true;
    renderComments();
  }

  function cancelEditComment() {
    comm.editing = null;
    closeMentions();
    renderComments();
  }

  const commentDraftPending = () => !!(commentsEnabled && (($('#comment-input').value.trim() && !$('#comment-compose').hidden)
    || (comm.editing && comm.items.some((c) => c.id === comm.editing && c.metin !== comm.editDraft.trim()))));

  async function postComment() {
    const task = editingTask;
    const input = $('#comment-input');
    const text = input.value.trim();
    if (!task || !text || comm.busy || comm.taskId !== task.id || text.length > MAX_COMMENT) return;
    if (cloud.remote.tasks[task.id] === undefined) {
      toast('Görev henüz ortak veritabanına kaydedilmedi; birkaç saniye sonra tekrar deneyin.');
      return;
    }
    const id = uid();
    const item = { yazan: myUsername(), metin: text, tarih: nowIso() };
    setCommentBusy(true);
    try {
      await cloud.store.put(commentPath(task.id, id), item);
    } catch (err) {
      setCommentBusy(false);
      toast(`Yorum kaydedilemedi: ${err.message}`);
      return;
    }
    setCommentBusy(false);
    upsertSearchBucketItem(searchIndex.comments, task.id, id, item.metin);
    if (comm.taskId === task.id) {
      comm.items.push(commentFromServer(id, item));
      input.value = '';
      updateCommentCompose();
      renderComments();
    }
    refreshCommentCount(task);
    queueCommentNotify(task.id, id);
  }

  async function saveEditedComment(c, value) {
    const task = editingTask;
    const text = value.trim();
    if (!task || !text || comm.busy || text.length > MAX_COMMENT) return;
    const item = { yazan: c.yazan, metin: text, tarih: c.tarih, duzenlenme: nowIso() };
    setCommentBusy(true);
    try {
      await cloud.store.put(commentPath(task.id, c.id), item);
    } catch (err) {
      setCommentBusy(false);
      toast(`Yorum kaydedilemedi: ${err.message}`);
      return;
    }
    setCommentBusy(false);
    Object.assign(c, item);
    upsertSearchBucketItem(searchIndex.comments, task.id, c.id, item.metin);
    comm.editing = null;
    closeMentions();
    renderComments();
    queueCommentNotify(task.id, c.id);
  }

  async function deleteComment(c) {
    const task = editingTask;
    if (!task || comm.busy || !confirm('Yorum silinsin mi? Bu işlem geri alınamaz.')) return;
    setCommentBusy(true);
    try {
      await cloud.store.remove(commentPath(task.id, c.id));
    } catch (err) {
      setCommentBusy(false);
      toast(`Yorum silinemedi: ${err.message}`);
      return;
    }
    setCommentBusy(false);
    removeSearchBucketItem(searchIndex.comments, task.id, c.id);
    comm.items = comm.items.filter((x) => x !== c);
    if (comm.editing === c.id) comm.editing = null;
    renderComments();
    refreshCommentCount(task);
  }

  // The comment counter on the task is recounted from the server (concurrent comments).
  async function refreshCommentCount(task) {
    let keys;
    try {
      keys = await cloud.store.get(commentPath(task.id), 'shallow=true');
    } catch (err) {
      return;
    }
    setTaskCount(task, 'yorumSayisi', Object.keys(keys || {}).length, true);
  }

  // Opened from a comment mail (?gorev=12&yorum=<id>): scroll to and highlight the comment.
  function focusDeepLinkedComment() {
    const id = comm.focusId;
    if (!id) return;
    comm.focusId = null;
    const li = [...document.querySelectorAll('#comment-list .comment')].find((x) => x.dataset.id === id);
    if (!li) return;
    li.classList.add('is-focus');
    li.scrollIntoView({ block: 'nearest' });
    setTimeout(() => li.classList.remove('is-focus'), 4000);
  }

  // @ suggestions: typing "@" (optionally followed by the start of a name) lists teammates;
  // ↑/↓ move, Enter/Tab pick, Esc closes. One shared list, moved under the active textarea.
  const mention = { input: null, start: 0, items: [], active: 0, list: null };
  const mentionsOpen = () => !!(mention.list && !mention.list.hidden);

  function closeMentions() {
    if (mention.list) mention.list.hidden = true;
    if (mention.input) mention.input.setAttribute('aria-expanded', 'false');
    mention.input = null;
    mention.items = [];
  }

  function attachMentions(ta) {
    ta.setAttribute('aria-autocomplete', 'list');
    ta.setAttribute('aria-expanded', 'false');
    ta.addEventListener('input', () => updateMentions(ta));
    ta.addEventListener('click', () => updateMentions(ta));
    ta.addEventListener('keydown', (e) => onMentionKey(e, ta));
    ta.addEventListener('blur', () => setTimeout(() => { if (mention.input === ta && document.activeElement !== ta) closeMentions(); }, 150));
  }

  function updateMentions(ta) {
    const caret = ta.selectionStart;
    const m = caret === ta.selectionEnd ? /(^|[^\p{L}\p{N}_@.])@([\p{L}\p{N}_.-]{0,30})$/u.exec(ta.value.slice(0, caret)) : null;
    const q = m ? m[2].toLocaleLowerCase('tr') : '';
    const me = myUsername();
    const candidates = activeOrgMembers();
    const matches = m && candidates.length ? candidates.filter((u) => u.kullaniciAdi !== me
      && (!q || [u.kullaniciAdi, u.ad, u.soyad, fullName(u)].some((s) => s && s.toLocaleLowerCase('tr').startsWith(q)))).slice(0, 6) : [];
    if (!matches.length || (matches.length === 1 && matches[0].kullaniciAdi.toLocaleLowerCase('tr') === q)) { closeMentions(); return; }
    if (!mention.list) {
      mention.list = el('ul', { class: 'combo-list mention-list', role: 'listbox', 'aria-label': 'Kişiler', id: 'mention-list' });
      mention.list.addEventListener('mousedown', (e) => e.preventDefault()); // keep the textarea focused
    }
    if (mention.list.parentElement !== ta.parentElement) ta.parentElement.append(mention.list);
    const sameQuery = mention.input === ta && mention.start === caret - m[2].length - 1 && mention.items.length === matches.length;
    mention.input = ta;
    mention.start = caret - m[2].length - 1;
    mention.items = matches;
    if (!sameQuery) mention.active = 0;
    ta.setAttribute('aria-controls', 'mention-list');
    ta.setAttribute('aria-expanded', 'true');
    renderMentionItems();
    mention.list.hidden = false;
  }

  function renderMentionItems() {
    mention.list.replaceChildren(...mention.items.map((u, i) => el('li', {
      class: `combo-option mention-option${i === mention.active ? ' is-active' : ''}`,
      role: 'option',
      'aria-selected': String(i === mention.active),
      onclick: () => pickMention(i),
    }, buildAvatar(u.kullaniciAdi, 'avatar-sm'), el('span', { class: 'mention-name', textContent: fullName(u) }), el('span', { class: 'mention-user', textContent: `@${u.kullaniciAdi}` }))));
  }

  function onMentionKey(e, ta) {
    if (!mentionsOpen() || mention.input !== ta) return;
    const n = mention.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      mention.active = (mention.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderMentionItems();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      e.stopImmediatePropagation();
      pickMention(mention.active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeMentions();
    }
  }

  function pickMention(i) {
    const u = mention.items[i];
    const ta = mention.input;
    if (!u || !ta) return;
    const before = ta.value.slice(0, mention.start);
    const after = ta.value.slice(ta.selectionStart).replace(/^\s+/, '');
    const insert = `@${u.kullaniciAdi} `;
    closeMentions();
    if ((before + insert + after).length > MAX_COMMENT) {
      toast(`Yorum en fazla ${MAX_COMMENT} karakter olabilir.`);
      return;
    }
    ta.value = before + insert + after;
    const pos = before.length + insert.length;
    ta.focus();
    ta.setSelectionRange(pos, pos);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function setupComments() {
    const input = $('#comment-input');
    attachMentions(input);
    input.addEventListener('input', updateCommentCompose);
    input.addEventListener('keydown', (e) => {
      if (!e.defaultPrevented && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        postComment();
      }
    });
    $('#btn-comment').addEventListener('click', postComment);
  }

  // ---------- Task log (Log tab) ----------
  // Written by the Azure API on every change of the task, its description, comments, attachments
  // and time entries (api/src/lib/logs.js); read-only here. Loaded each time the tab is opened.

  const logsEnabled = commentsEnabled;
  const logState = { token: 0 };
  const LOG_FIELDS = {
    gorev: { label: 'Başlık', icon: 'pencil' },
    alan: { label: 'Alan', icon: 'tag' },
    sahip: { label: 'Sahip', icon: 'user' },
    durum: { label: 'Durum', icon: 'status' },
    oncelik: { label: 'Öncelik', icon: 'prio-medium' },
    ortam: { label: 'Ortam', icon: 'server' },
    tamamlanmaTarihi: { label: 'Tamamlanma Tarihi', icon: 'calendar' },
    boardId: { label: 'Board', icon: 'layers' },
  };
  const LOG_ACTIONS = {
    aciklama: { icon: 'text', ekle: 'açıklama ekledi', guncelle: 'açıklamayı güncelledi', sil: 'açıklamayı kaldırdı' },
    yorum: { icon: 'message', ekle: 'yorum ekledi', guncelle: 'yorumunu düzenledi', sil: 'yorumunu sildi' },
    ek: { icon: 'paperclip', ekle: 'dosya ekledi', sil: 'dosya sildi' },
    zaman: { icon: 'clock', ekle: 'zaman girişi ekledi', guncelle: 'zaman girişini güncelledi', sil: 'zaman girişini sildi' },
  };

  function setLogNote(text) {
    const n = $('#log-note');
    n.hidden = !text;
    n.textContent = text || '';
  }

  function logFieldValue(field, v) {
    const s = str(v);
    if (field === 'oncelik') return s || NO_PRIORITY_LABEL;
    if (!s) return field === 'sahip' ? EMPTY_LABELS.sahip : '—';
    if (field === 'sahip') return displayName(s);
    if (field === 'tamamlanmaTarihi' && isIsoDate(s)) return formatDate(s);
    return s;
  }

  function logTimeText(e) {
    if (!e || typeof e !== 'object') return '';
    const hours = Number(e.saat) || 0;
    const parts = [timesheet ? timesheet.formatHours(hours) : `${hours} sa`];
    if (isIsoDate(str(e.tarih))) parts.push(formatDate(str(e.tarih)));
    if (str(e.not)) parts.push(str(e.not));
    return parts.join(' · ');
  }

  // { icon, action, eski?, yeni?, quote? } for one log entry.
  function describeLog(e) {
    if (e.tur === 'olustur') return { icon: 'plus', action: 'görevi oluşturdu' };
    if (e.tur === 'alan') {
      const f = LOG_FIELDS[e.alan] || { label: e.alan, icon: 'pencil' };
      return { icon: f.icon, action: e.alan === 'gorev' ? 'başlığı değiştirdi' : `${f.label} alanını değiştirdi`, eski: logFieldValue(e.alan, e.eski), yeni: logFieldValue(e.alan, e.yeni) };
    }
    const a = LOG_ACTIONS[e.tur];
    if (!a) return { icon: 'info', action: 'görevi değiştirdi' };
    const out = { icon: a.icon, action: a[e.islem] || a.guncelle || 'değiştirdi' };
    if (e.tur === 'zaman') {
      if (e.islem === 'guncelle') Object.assign(out, { eski: logTimeText(e.eski), yeni: logTimeText(e.yeni) });
      else out.quote = logTimeText(e.yeni || e.eski);
    } else if (e.tur === 'yorum') {
      if (e.islem === 'guncelle') Object.assign(out, { eski: str(e.eski), yeni: str(e.yeni) });
      else out.quote = str(e.yeni || e.eski);
    } else if (e.tur === 'ek') {
      out.quote = str(e.yeni || e.eski);
    }
    return out;
  }

  function buildLogItem(e) {
    const d = describeLog(e);
    const li = el('li', { class: `log-item log-${e.tur}` },
      el('span', { class: 'log-icon', 'aria-hidden': 'true' }, icon(d.icon, 'icon-sm')),
      el('div', { class: 'log-body' },
        el('div', { class: 'log-head' },
          el('strong', { class: 'log-author', textContent: displayName(e.kim) || '—' }),
          el('span', { class: 'log-action', textContent: d.action }),
          el('time', { class: 'log-time', dateTime: e.tarih, textContent: formatDateTime(e.tarih), title: new Date(e.tarih).toLocaleString('tr-TR') }))));
    const body = li.querySelector('.log-body');
    if (d.eski !== undefined || d.yeni !== undefined) {
      body.append(el('div', { class: 'log-change' },
        el('span', { class: 'log-old', textContent: d.eski || '—', title: 'Önceki değer' }),
        el('span', { class: 'log-arrow', 'aria-label': 'yeni değer', textContent: '→' }),
        el('span', { class: 'log-new', textContent: d.yeni || '—', title: 'Yeni değer' })));
    } else if (d.quote) {
      body.append(el('p', { class: 'log-quote', textContent: d.quote }));
    }
    return li;
  }

  // Called when the dialog opens: forgets the previous task's log (it is loaded with the tab).
  function resetLogs() {
    logState.token += 1;
    setLogNote('');
    $('#log-list').replaceChildren();
  }

  async function loadLogs(task) {
    if (!logsEnabled || !task || !cloud || !cloud.store) return;
    const token = ++logState.token;
    const list = $('#log-list');
    if (!list.children.length) {
      list.replaceChildren(...[70, 55, 80].map((w) => el('li', { class: 'log-item log-loading', 'aria-hidden': 'true' }, el('span', { class: 'skeleton', style: `width:${w}%` }))));
    }
    let raw;
    try {
      raw = await cloud.store.get(`logs/${taskKey(task.id)}`);
    } catch (err) {
      if (token !== logState.token) return;
      list.replaceChildren();
      setLogNote(`Log yüklenemedi: ${err.message}`);
      return;
    }
    if (token !== logState.token) return;
    const items = Object.entries(raw || {})
      .filter(([, v]) => v && typeof v === 'object' && v.tur)
      .map(([id, v]) => ({ ...v, id, tarih: str(v.tarih), kim: str(v.kim) }))
      .sort((a, b) => b.tarih.localeCompare(a.tarih) || b.id.localeCompare(a.id));
    const recorded = items.length;
    // Tasks created before the log existed: their creation is known from the task itself.
    if (!items.some((x) => x.tur === 'olustur') && task.createdAt && task.createdBy) {
      items.push({ id: '', tur: 'olustur', kim: task.createdBy, tarih: task.createdAt });
    }
    setLogNote(recorded ? '' : 'Bu görevde henüz kayıtlı bir değişiklik yok.');
    list.replaceChildren(...items.map(buildLogItem));
  }

  function renderSummary() {
    const scope = boardTasks();
    const open = scope.filter((t) => t.durum !== DONE);
    const done = scope.length - open.length;
    let red = 0;
    let yellow = 0;
    for (const t of open) {
      const { level } = dueInfo(t);
      if (level === 'red') red += 1;
      else if (level === 'yellow') yellow += 1;
    }
    const shown = ui.shownCount;
    const stat = (value, label, extra = {}) => el(extra.due ? 'button' : 'span', {
      class: `stat ${extra.class || ''}`.trim(),
      title: extra.title || '',
      ...(extra.due ? {
        type: 'button',
        dataset: { due: extra.due },
        'aria-pressed': String(ui.due === extra.due),
        disabled: value === 0 && ui.due !== extra.due,
        onclick: () => toggleDueFilter(extra.due),
      } : {}),
    },
      extra.dot ? el('span', { class: 'status-dot', 'aria-hidden': 'true' }) : null,
      el('span', { class: 'stat-value', textContent: String(value) }),
      el('span', { class: 'stat-label', textContent: label }),
      extra.hint ? el('span', { class: 'stat-hint', textContent: extra.hint }) : null);
    const dueTitle = (text, level) => `${text}${ui.due === level ? ' — filtreyi kaldırmak için tıklayın' : ' — yalnızca bunları göstermek için tıklayın'}`;
    $('#summary').replaceChildren(
      stat(shown, 'gösterilen'),
      stat(open.length, 'açık'),
      stat(done, 'tamamlanan'),
      stat(red, 'kritik', { due: 'red', class: `count-red${red ? '' : ' is-zero'}`, dot: true, hint: '3 günden az / gecikmiş', title: dueTitle('Tamamlanma tarihine 3 günden az kalan veya geciken açık görevler (kırmızı)', 'red') }),
      stat(yellow, 'yaklaşan', { due: 'yellow', class: `count-yellow${yellow ? '' : ' is-zero'}`, dot: true, hint: '1 haftadan az', title: dueTitle('Tamamlanma tarihine 1 haftadan az kalan açık görevler (sarı)', 'yellow') }),
    );
  }

  function toggleDueFilter(level) {
    ui.due = ui.due === level ? null : level;
    resetPinned();
    renderView();
    renderSummary();
    updateFilterUi();
    $(`#summary [data-due="${level}"]`)?.focus();
  }

  function hasActiveFilters() {
    return !!(ui.search.trim() || !ui.showCompleted || dueFilter() || activeFilterKeys().some((k) => ui.filters[k].length));
  }

  const isMyTasks = () => !!currentUser && ui.filters.sahip.length === 1 && ui.filters.sahip[0] === currentUser.kullaniciAdi;

  function toggleMyTasks() {
    if (!currentUser) return;
    ui.filters.sahip = isMyTasks() ? [] : [currentUser.kullaniciAdi];
    renderFilterOptions();
    resetPinned();
    renderView();
    renderSummary();
    updateFilterUi();
  }

  function updateFilterUi() {
    for (const key of FILTER_KEYS) {
      $(`#filter-${key}`).closest('.filter-control').classList.toggle('is-active', ui.filters[key].length > 0);
    }
    $('#btn-my-tasks').setAttribute('aria-pressed', String(isMyTasks()));
    $('#btn-clear-filters').hidden = !hasActiveFilters();
  }

  function renderSortIndicators() {
    document.querySelectorAll('th[data-sort]').forEach((th) => {
      const active = th.dataset.sort === ui.sort.key && !th.classList.contains('col-kalan');
      th.classList.toggle('is-sorted', active);
      if (th.classList.contains('col-kalan')) return;
      th.setAttribute('aria-sort', active ? (ui.sort.dir === 1 ? 'ascending' : 'descending') : 'none');
      const use = th.querySelector('.sort-icon use');
      if (use) use.setAttribute('href', active ? (ui.sort.dir === 1 ? '#i-arrow-up' : '#i-arrow-down') : '#i-sort');
    });
  }

  function renderBackupInfo() {
    const info = $('#backup-info');
    if (cloud) {
      info.textContent = cloud.lastSyncAt ? `Son eşitleme: ${formatDateTime(cloud.lastSyncAt)}` : '';
      info.classList.remove('warn');
      return;
    }
    const last = data.meta.lastBackupAt;
    let warn = false;
    if (last) {
      info.textContent = `Son yedek: ${formatDateTime(last)}`;
      warn = (Date.now() - new Date(last).getTime()) / 86400000 > BACKUP_WARN_DAYS && data.tasks.length > 0;
    } else {
      info.textContent = 'Henüz yedek alınmadı.';
      warn = data.tasks.length > 0;
    }
    info.classList.toggle('warn', warn);
  }

  // ---------- Task actions ----------

  function applyChange(task, field, value) {
    const prev = task[field];
    if (prev === value) return false;
    task[field] = value;
    task.updatedAt = nowIso();
    if (field === 'durum') {
      if (value === DONE && prev !== DONE) task.completedAt = nowIso();
      else if (value !== DONE) task.completedAt = null;
    }
    return true;
  }

  function onFieldChange(task, field, value, tr) {
    if (!myPerms(task.boardId).editTask) return;
    const previousSahip = task.sahip;
    if (!applyChange(task, field, value)) return;
    if (field === 'sahip') {
      markAssignment(task, previousSahip);
      fillOptions(tr.querySelector('select.cell-sahip'), 'sahip', task.sahip, EMPTY_LABELS.sahip);
    }
    save();

    if (field === 'durum' && value === DONE && isHiddenWhenDone()) {
      ui.pinned.delete(task.id);
      renderTable();
      renderSummary();
      toast('Görev tamamlandı ve listeden gizlendi. Görmek için "Tamamlananları göster" seçeneğini işaretleyin.');
      return;
    }
    applyRowState(tr, task);
    renderSummary();
    renderBackupInfo();
  }

  function newTaskDraft() {
    const ts = nowIso();
    return {
      id: uid(),
      boardId: activeBoardId(),
      alan: fieldEnabled('alan') ? (ui.filters.alan[0] || '') : '',
      gorev: '',
      sahip: data.lists.sahip.includes(ui.filters.sahip[0]) ? ui.filters.sahip[0] : '',
      durum: statusFilter().find((s) => s !== DONE) || firstOpenStatus(),
      oncelik: DEFAULT_PRIORITY,
      ortam: DEFAULT_ORTAM,
      tamamlanmaTarihi: '',
      createdAt: ts,
      updatedAt: ts,
      completedAt: null,
      createdBy: currentUser ? currentUser.kullaniciAdi : '',
    };
  }

  // New tasks are created in the details dialog (Alan is required there when enabled). preset overrides draft
  // defaults, e.g. { durum } when created from a board column.
  function addTask(preset) {
    if (!hasActiveBoard() || !myPerms().createTask) return;
    openTaskDialog(null, preset);
  }

  async function deleteTask(task) {
    if (!myPerms(task.boardId).deleteTask) {
      alert('Bu board\'da görev silme yetkiniz yok.');
      return false;
    }
    if (task.durum === DONE) {
      alert('Tamamlanan görevler silinemez.');
      return false;
    }
    if (timesheet && cloud && cloud.store) {
      // Tasks with time entries are kept so reports stay complete.
      let entries;
      try {
        entries = await timesheet.taskEntries(task.id);
      } catch (err) {
        if (err.code !== 'denied') {
          alert(`Görevin zaman girişleri kontrol edilemedi, görev silinmedi: ${err.message}`);
          return false;
        }
        entries = [];
      }
      if (entries.length) {
        alert(`Bu göreve toplam ${timesheet.formatHours(timesheet.sum(entries))} zaman girişi yapılmış (${entries.length} giriş). Zaman girişi olan görevler silinemez; bunun yerine durumunu değiştirebilirsiniz.`);
        return false;
      }
    }
    const name = task.gorev ? `"${task.gorev}"` : 'Bu (isimsiz)';
    if (!confirm(`${name} görevi silinsin mi?${commentsEnabled ? ' Açıklaması, ekleri ve yorumları da silinir.' : attachmentsEnabled ? ' Açıklaması ve ekleri de silinir.' : ''} Bu işlem geri alınamaz.`)) return false;
    data.tasks = data.tasks.filter((t) => t.id !== task.id);
    clearSearchTask(task.id);
    ui.pinned.delete(task.id);
    save();
    render();
    return true;
  }

  // ---------- Duplicate task ----------
  // The copy gets every field and detail of the source except the owner (Sahip). The number, the
  // creator and the timestamps are new, and a completed source becomes an open task. In the shared
  // database attachments and comments are re-created as the current user (the rules allow nothing
  // else); copied comments send no mails. Time entries are not copied.

  let duplicating = false;

  async function duplicateTask(source) {
    if (duplicating || !myPerms(source.boardId).createTask) return;
    const copy = Object.assign(newTaskDraft(), {
      boardId: source.boardId || activeBoardId(),
      alan: source.alan,
      gorev: source.gorev,
      sahip: '',
      durum: source.durum === DONE ? firstOpenStatus() : source.durum,
      oncelik: source.oncelik,
      ortam: source.ortam,
      tamamlanmaTarihi: source.tamamlanmaTarihi,
      no: null,
      aciklama: '',
      aciklamaVar: false,
      ekSayisi: 0,
      yorumSayisi: 0,
    });
    if (richTasks && !cloud) copy.aciklama = source.aciklama || '';
    if (richTasks && cloud && source.aciklamaVar) {
      // The description is copied first, so a failure leaves nothing half-created.
      duplicating = true;
      toast('Görev kopyalanıyor…');
      try {
        const d = await cloud.store.get(`details/${taskKey(source.id)}`);
        const html = sanitizeHtml(d && d.aciklama);
        if (html) {
          await cloud.store.put(`details/${taskKey(copy.id)}`, { aciklama: html, updatedAt: nowIso(), updatedBy: myUsername() || auth.email });
          copy.aciklamaVar = true;
        }
      } catch (err) {
        alert(`Görev kopyalanamadı: açıklaması okunamadı veya yazılamadı (${err.message}).`);
        return;
      } finally {
        duplicating = false;
      }
    }

    data.tasks.push(copy);
    ui.pinned.add(copy.id);
    save();
    render();
    const extras = !!cloud && (attachmentsEnabled || commentsEnabled) && !!(source.ekSayisi || source.yorumSayisi);
    toast(extras ? 'Görev kopyalandı. Ekler ve yorumlar kopyalanıyor…' : 'Görev kopyalandı.');
    if (!$('#task-dialog').open && !$('#ts-dialog').open) openTaskDialog(copy);
    if (cloud && (attachmentsEnabled || commentsEnabled)) copyTaskExtras(source, copy, extras);
  }

  // Attachments and comments of the source, copied in the background into the new task.
  async function copyTaskExtras(source, copy, announced) {
    const problems = [];
    let copied = 0;
    const current = () => data.tasks.find((t) => t.id === copy.id) || null;

    if (commentsEnabled) {
      try {
        const list = await cloud.store.get(commentPath(source.id));
        const items = Object.values(list || {}).filter((c) => c && typeof c === 'object' && str(c.metin))
          .sort((a, b) => str(a.tarih).localeCompare(str(b.tarih)));
        if (items.length) {
          // The rules only accept comments on a task that is already on the server.
          await sync();
          if (!current()) return;
          if (cloud.remote.tasks[copy.id] === undefined) throw new Error('görev henüz ortak veritabanına kaydedilemedi');
          const patch = {};
          const copiedComments = [];
          for (const c of items) {
            const cid = uid();
            const item = { yazan: myUsername(), metin: str(c.metin).slice(0, MAX_COMMENT), tarih: str(c.tarih) || nowIso() };
            if (str(c.duzenlenme)) item.duzenlenme = str(c.duzenlenme);
            patch[commentPath(copy.id, cid)] = item;
            copiedComments.push([cid, item.metin]);
          }
          await cloud.store.patch(patch);
          setSearchBucketTask(searchIndex.comments, copy.id, copiedComments);
          copied += items.length;
          const task = current();
          if (task) {
            await refreshCommentCount(task);
            if ($('#task-dialog').open && comm.taskId === task.id && !comm.busy && !commentDraftPending()) loadComments(task);
          }
        }
      } catch (err) {
        problems.push(`yorumlar (${err.message})`);
      }
    }

    if (attachmentsEnabled) {
      const srcKey = taskKey(source.id);
      let items = [];
      try {
        const list = await cloud.store.get(`attachments/${srcKey}`);
        items = Object.entries(list || {})
          .filter(([, v]) => v && typeof v === 'object')
          .map(([id, v]) => ({ id, ad: str(v.ad) || 'dosya', tur: str(v.tur), parca: Number(v.parca) || 1, yuklenmeTarihi: str(v.yuklenmeTarihi) }))
          .sort((a, b) => a.yuklenmeTarihi.localeCompare(b.yuklenmeTarihi));
      } catch (err) {
        problems.push(`ekler (${err.message})`);
      }
      for (const item of items) {
        if (!current()) return;
        let file;
        try {
          const chunks = [];
          for (let i = 0; i < item.parca; i += 1) {
            const b64 = await cloud.store.get(`files/${srcKey}/${item.id}/p/${i}`);
            if (typeof b64 !== 'string') throw new Error('Dosya eksik veya bozuk.');
            chunks.push(base64ToBytes(b64));
          }
          file = new File(chunks, item.ad, { type: item.tur });
        } catch (err) {
          problems.push(`"${item.ad}" (${err.message})`);
          continue;
        }
        if (!file.size || !current()) continue;
        // Uploaded like a file added in the dialog: progress is shown there and a failed upload
        // stays in the list with "Tekrar dene" (runUpload reports the error itself).
        const up = { id: uid(), taskId: copy.id, file, loaded: 0, error: null };
        uploads.set(copy.id, [...(uploads.get(copy.id) || []), up]);
        await runUpload(up);
        if (!up.error) copied += 1;
      }
    }

    if (problems.length) toast(`Kopyadaki bazı detaylar kopyalanamadı: ${problems.join(', ')}`);
    else if (announced && copied) toast('Görevin ekleri ve yorumları kopyalandı.');
  }

  // ---------- Settings page (parametric lists) ----------
  // The page lists the settings on the left; the selected one opens in a details panel on the right.

  const SETTINGS_INFO = {
    alan: { icon: 'tag', text: 'Görevin ait olduğu proje veya çalışma alanı.' },
    sahip: { icon: 'user', text: 'Görevden sorumlu kişi.' },
    durum: { icon: 'status', text: 'Görevin ilerleme durumu. Board sütunları bu sırayla gösterilir.' },
    ortam: { icon: 'server', text: 'Görevin ilgili olduğu ortam.' },
    kullanicilar: { icon: 'users', text: 'Uygulamaya giriş yapabilen ekip üyeleri; atama yapılabilir olanlar görevlerde sahip olarak seçilebilir.' },
  };
  // Signed-in mode with the Azure API: the user accounts are a setting too (managed by managers).
  // They replace the Sahip row: the Sahip list is the user names and still backs task owners.
  const USERS_KEY = 'kullanicilar';
  const usersOn = () => !!usersUrl && !!directory;
  const isManager = () => (hierarchy ? (hierarchy.isSystemAdmin() || hierarchy.isOrgAdmin()) : (!!currentUser && currentUser.yonetici));
  const settingsKeys = () => (usersOn() ? LIST_KEYS.map((k) => (k === 'sahip' ? USERS_KEY : k)) : LIST_KEYS);
  const settingsLabel = (key) => (key === USERS_KEY ? 'Kullanıcılar' : LIST_LABELS[key]);
  const SETTINGS_PREVIEW = 5;
  // key: setting open in the details panel. flash: { key, value, text } row to highlight after the
  // next render. focus: data-focus id of the control to focus after the next render.
  const settingsUi = { key: null, flash: null, focus: null };
  const focusId = (...parts) => JSON.stringify(parts);

  function usageCount(key, value) {
    return boardTasks().filter((t) => t[key] === value).length;
  }

  function renameValue(key, oldValue, newValueRaw) {
    const newValue = str(newValueRaw);
    if (newValue === oldValue) return true;
    if (!newValue) { alert('Değer boş olamaz.'); return false; }
    if (data.lists[key].some((v) => v !== oldValue && sameText(v, newValue))) {
      alert(`"${newValue}" zaten listede var.`);
      return false;
    }
    const idx = data.lists[key].indexOf(oldValue);
    if (idx < 0) return false;
    data.lists[key][idx] = newValue;
    for (const t of data.tasks) if (t[key] === oldValue) t[key] = newValue;
    if (ui.filters[key]) ui.filters[key] = ui.filters[key].map((v) => (v === oldValue ? newValue : v));
    save();
    return true;
  }

  function removeValue(key, value) {
    const used = usageCount(key, value);
    if (used > 0) {
      alert(`"${value}" ${used} görevde kullanılıyor. Önce bu görevlerin ${LIST_LABELS[key]} değerini değiştirin.`);
      return;
    }
    if (key === 'durum' && data.lists.durum.filter((d) => d !== DONE).length <= 1) {
      alert('"Tamamlandı" dışında en az bir durum değeri bulunmalıdır.');
      return;
    }
    if (!confirm(`"${value}" ${LIST_LABELS[key]} listesinden silinsin mi?`)) return;
    const index = data.lists[key].indexOf(value);
    if (index < 0) return;
    data.lists[key] = data.lists[key].filter((v) => v !== value);
    const next = data.lists[key][index] !== undefined ? data.lists[key][index] : data.lists[key][index - 1];
    settingsUi.focus = next !== undefined ? focusId(key, next, 'del') : focusId(key, 'add');
    save();
    render();
  }

  function moveValue(key, value, delta) {
    const list = data.lists[key];
    const index = list.indexOf(value);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= list.length) return;
    if (isFixedValue(key, list[index]) || isFixedValue(key, list[target])) return;
    [list[index], list[target]] = [list[target], list[index]];
    settingsUi.focus = focusId(key, value, delta < 0 ? 'up' : 'down');
    save();
    render();
  }

  function addValue(key, raw) {
    const value = str(raw);
    if (!value) return false;
    if (data.lists[key].some((v) => sameText(v, value))) {
      alert(`"${value}" zaten listede var.`);
      return false;
    }
    if (key === 'durum') data.lists.durum.splice(data.lists.durum.length - 1, 0, value);
    else data.lists[key].push(value);
    settingsUi.flash = { key, value, text: 'Eklendi' };
    settingsUi.focus = focusId(key, 'add');
    save();
    render();
    return true;
  }

  // Opens the task list filtered to the tasks that use a value (completed ones included).
  function showTasksWith(key, value) {
    ui.search = '';
    ui.filters = emptyFilters();
    ui.filters[key] = [value];
    ui.due = null;
    ui.showCompleted = true;
    ui.view = 'list';
    localStorage.setItem(VIEW_KEY, ui.view);
    resetPinned();
    render();
    window.scrollTo(0, 0);
  }

  function iconButton(name, title, props = {}) {
    return el('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', title, 'aria-label': props['aria-label'] || title, ...props }, icon(name, 'icon-sm'));
  }

  const activeOrgMembers = () => {
    const org = hierarchy && hierarchy.activeOrg();
    if (org && Array.isArray(org.members) && org.members.length) return org.members;
    return directory || [];
  };
  const settingsValues = (key) => ((key === 'sahip' || key === USERS_KEY) && directory ? activeOrgMembers().map((u) => u.kullaniciAdi) : data.lists[key]);

  // How a value looks on tasks (used as a preview in the settings list).
  function valueChip(key, value) {
    const tone = toneFor(key, value);
    if (key === 'sahip' || key === USERS_KEY) return el('span', { class: 'settings-chip' }, buildAvatar(value, 'avatar-sm'), el('span', { textContent: value }));
    if (key === 'alan') return el('span', { class: `tag tone-${tone}`, textContent: value });
    if (key === 'ortam') return el('span', { class: `env-chip tone-${tone}${value === DEFAULT_ORTAM ? ' is-default' : ''}` }, icon('server', 'icon-sm'), value);
    return el('span', { class: `pill tone-${tone}` }, el('span', { class: `status-dot tone-${tone}`, 'aria-hidden': 'true' }), value);
  }

  function renderSettings() {
    const view = $('#settings-view');
    const active = document.activeElement;
    const focus = settingsUi.focus || (active && view.contains(active) && active.dataset ? active.dataset.focus : null);
    settingsUi.focus = null;
    const loading = isInitialLoading();
    ui.loadingShown = loading;
    view.setAttribute('aria-busy', String(loading));
    renderSettingsMaster(loading);
    renderSettingsDetail(loading ? null : settingsUi.key);
    settingsUi.flash = null;
    if (focus) restoreSettingsFocus(focus);
  }

  function restoreSettingsFocus(id) {
    const nodes = [...$('#settings-view').querySelectorAll('[data-focus]')];
    const parts = JSON.parse(id);
    const candidates = [id];
    // A control that disappeared or got disabled (e.g. "Yukarı taşı" on the first row) hands focus to its row.
    if (parts.length === 3) candidates.push(...['up', 'down', 'input', 'usage', 'edit', 'del'].map((role) => focusId(parts[0], parts[1], role)), focusId(parts[0], 'add'));
    for (const c of candidates) {
      const node = nodes.find((n) => n.dataset.focus === c && !n.disabled && n.offsetParent !== null);
      if (node) { node.focus(); return; }
    }
  }

  function renderSettingsMaster(loading) {
    const head = el('div', { class: 'settings-head', 'aria-hidden': 'true' },
      el('span', { class: 'settings-head-name', textContent: 'Ayar' }),
      el('span', { class: 'settings-head-preview', textContent: 'Değerler' }),
      el('span', { class: 'settings-head-count', textContent: 'Adet' }));
    const rows = settingsKeys().map((key) => {
      if (loading) {
        return el('li', {}, el('div', { class: 'settings-row is-loading' },
          el('span', { class: 'skeleton settings-icon' }),
          el('span', { class: 'skeleton', style: 'width:60%' }),
          el('span', { class: 'skeleton settings-row-preview', style: 'width:70%' })));
      }
      const values = settingsValues(key);
      const open = settingsUi.key === key;
      const shown = values.slice(0, SETTINGS_PREVIEW);
      const scopeBadge = hierarchy && (key === 'alan' || key === 'durum' || key === 'ortam') ? hierarchy.parametricSummaryBadge(key) : '';
      return el('li', {}, el('button', {
        type: 'button',
        class: `settings-row${open ? ' is-open' : ''}`,
        'aria-expanded': String(open),
        'aria-controls': 'settings-detail',
        dataset: { focus: focusId('row', key) },
        onclick: () => openSettingsDetail(open ? null : key),
      },
        el('span', { class: 'settings-icon', 'aria-hidden': 'true' }, icon(SETTINGS_INFO[key].icon)),
        el('span', { class: 'settings-row-main' },
          el('span', { class: 'settings-row-title' },
            settingsLabel(key),
            scopeBadge ? el('span', { class: 'badge scope-pill', textContent: scopeBadge }) : null),
          el('span', { class: 'settings-row-desc', textContent: SETTINGS_INFO[key].text })),
        el('span', { class: 'settings-row-preview', 'aria-hidden': 'true' },
          ...shown.map((v) => valueChip(key, v)),
          values.length > shown.length ? el('span', { class: 'settings-more', textContent: `+${values.length - shown.length}` }) : null),
        el('span', { class: 'settings-row-count', textContent: `${values.length} ${key === USERS_KEY ? 'kullanıcı' : 'değer'}` }),
        icon('chevron-right', 'settings-row-chevron')));
    });
    const cards = [buildAppearanceCard()];
    if (hierarchy && !loading) cards.push(hierarchy.buildStructureMasterRows(settingsUi.key, openSettingsDetail));
    cards.push(el('div', { class: 'settings-card' },
      el('div', { class: 'settings-section-head', textContent: 'Parametrik Alanlar ve Kullanıcılar' }),
      head,
      el('ul', { class: 'settings-rows', 'aria-label': 'Ayarlar' }, ...rows)));
    $('#settings-master').replaceChildren(...cards);
  }

  // Personal color theme (theme.js); stored in this browser, not in the shared data.
  const THEME_OPTIONS = [
    { value: 'system', label: 'Sistem', icon: 'monitor' },
    { value: 'light', label: 'Açık', icon: 'sun' },
    { value: 'dark', label: 'Koyu', icon: 'moon' },
  ];

  function buildAppearanceCard() {
    const current = window.appTheme ? window.appTheme.choice() : 'system';
    const options = THEME_OPTIONS.map((o) => el('label', { class: 'segmented-option' },
      el('input', {
        type: 'radio',
        name: 'theme-choice',
        value: o.value,
        checked: o.value === current,
        dataset: { focus: focusId('theme', o.value) },
        onchange: () => window.appTheme && window.appTheme.set(o.value),
      }),
      icon(o.icon, 'icon-sm'),
      el('span', { textContent: o.label })));
    return el('div', { class: 'settings-card appearance-card' },
      el('div', { class: 'settings-section-head', textContent: 'Görünüm' }),
      el('div', { class: 'appearance-row' },
        el('span', { class: 'settings-icon', 'aria-hidden': 'true' }, icon('moon')),
        el('span', { class: 'settings-row-main' },
          el('span', { class: 'settings-row-title', id: 'theme-choice-label', textContent: 'Tema' }),
          el('span', { class: 'appearance-desc', textContent: 'Sistem seçeneği cihazınızın açık/koyu ayarını izler. Seçiminiz yalnızca sizin için, bu tarayıcıda geçerlidir.' })),
        el('div', { class: 'segmented', role: 'radiogroup', 'aria-labelledby': 'theme-choice-label' }, ...options)));
  }
  if (window.appTheme) {
    window.appTheme.onChange((theme, choice) => {
      for (const r of document.querySelectorAll('input[name="theme-choice"]')) r.checked = r.value === choice;
    });
  }

  function openSettingsDetail(key) {
    const prev = settingsUi.key;
    settingsUi.key = key;
    settingsUi.focus = focusId('row', key || prev);
    renderSettings();
    // Narrow screens show only the details panel: move focus into it.
    if (key && $('#settings-master').offsetParent === null) $('#settings-detail-title').focus();
  }

  function renderSettingsDetail(key) {
    const panel = $('#settings-detail');
    const extraKeys = hierarchy ? ['hierarchy', ...(hierarchy.canManageAnyPermissions() ? ['permissions'] : [])] : [];
    const allowedKeys = [...settingsKeys(), ...extraKeys];
    if (!allowedKeys.includes(key)) key = settingsUi.key = null;
    $('#settings-view').classList.toggle('has-detail', !!key);
    panel.hidden = !key;
    if (!key) {
      panel.replaceChildren();
      return;
    }
    if (hierarchy && key === 'hierarchy') {
      hierarchy.renderHierarchyDetail(panel, () => openSettingsDetail(null));
      return;
    }
    if (hierarchy && key === 'permissions') {
      hierarchy.renderPermissionsDetail(panel, () => openSettingsDetail(null));
      return;
    }
    if (hierarchy && (key === 'alan' || key === 'durum' || key === 'ortam')) {
      hierarchy.renderParametricDetail(panel, key, () => openSettingsDetail(null));
      return;
    }
    const users = key === USERS_KEY;
    const readOnly = (key === 'sahip' && !!directory) || users;
    const note = (iconName, text) => el('p', { class: 'settings-note' }, icon(iconName, 'icon-sm'), el('span', { textContent: text }));
    let notes;
    if (users) {
      notes = isManager()
        ? [note('info', 'Yeni kullanıcı, davet mailindeki bağlantıyla ya da sizin belirlediğiniz şifreyle giriş yapar. Silinen kullanıcının görevleri, yorumları ve zaman girişleri korunur.')]
        : [note('lock', 'Kullanıcıları yalnızca yöneticiler ekleyebilir, düzenleyebilir ve silebilir.')];
    } else if (readOnly) {
      notes = [note('lock', 'Sahip listesi kullanıcı hesaplarından otomatik oluşur; burada değiştirilemez.')];
    } else {
      notes = [note('info', 'Bir değeri yeniden adlandırdığınızda onu kullanan görevler de güncellenir. Görevlerde kullanılan değerler silinemez.')];
    }
    if (key === 'durum') notes.push(note('lock', `"${DONE}" durumu sabittir ve her zaman en sonda yer alır.`));
    if (key === 'ortam') notes.push(note('lock', `Varsayılan "${DEFAULT_ORTAM}" değeri yeni görevlere atanır; değiştirilemez ve silinemez.`));
    const foot = !readOnly ? [buildAddRow(key)]
      : users && isManager() ? [el('div', { class: 'settings-detail-foot' },
        el('button', { type: 'button', class: 'btn btn-primary btn-sm', dataset: { focus: focusId(USERS_KEY, 'add') }, onclick: () => openUserDialog(null) }, icon('plus', 'icon-sm'), 'Kullanıcı ekle'))]
        : [];
    panel.replaceChildren(
      el('div', { class: 'settings-detail-head' },
        el('span', { class: 'settings-icon', 'aria-hidden': 'true' }, icon(SETTINGS_INFO[key].icon)),
        el('div', { class: 'settings-detail-heading' },
          el('h2', { id: 'settings-detail-title', tabIndex: -1 },
            settingsLabel(key),
            el('span', { class: 'count-badge', textContent: String(settingsValues(key).length) })),
          el('p', { class: 'settings-detail-desc', textContent: SETTINGS_INFO[key].text })),
        iconButton('x', 'Kapat', { class: 'btn btn-ghost btn-icon settings-detail-close', dataset: { focus: focusId('close') }, onclick: () => openSettingsDetail(null) })),
      el('div', { class: 'settings-detail-body' }, ...notes, readOnly ? buildUserList(users && isManager()) : buildValueList(key)),
      ...foot);
    const flashed = panel.querySelector('.settings-value.is-flashed');
    if (flashed) flashed.scrollIntoView({ block: 'nearest' });
  }

  // "12 görev": opens the task list filtered to the value (for lists with a toolbar filter).
  function usageControl(key, item, used) {
    if (!used) return el('span', { class: 'badge usage is-zero', title: 'Bu değer hiçbir görevde kullanılmıyor', textContent: 'Kullanılmıyor' });
    const text = `${used} görev`;
    if (!FILTER_KEYS.includes(key)) return el('span', { class: 'badge usage', title: 'Kullanıldığı görev sayısı', textContent: text });
    return el('button', {
      type: 'button',
      class: 'badge usage usage-link',
      title: 'Bu değeri kullanan görevleri listede göster',
      onclick: () => showTasksWith(key, item.value),
    }, text, icon('chevron-right', 'icon-sm'));
  }

  function flashRow(li, text) {
    li.querySelector('.saved-flash')?.remove();
    li.classList.remove('is-flashed');
    void li.offsetWidth; // restarts the highlight animation
    li.classList.add('is-flashed');
    const badge = el('span', { class: 'saved-flash', role: 'status' }, icon('check', 'icon-sm'), text);
    badge.addEventListener('animationend', () => badge.remove());
    li.querySelector('.settings-value-field').append(badge);
  }

  function buildValueList(key) {
    const list = data.lists[key];
    const label = LIST_LABELS[key];
    const fixedLabel = key === 'ortam' ? 'Varsayılan ortam' : 'Sabit durum';
    const firstMovable = key === 'ortam' ? 1 : 0;
    const lastMovable = key === 'durum' ? list.length - 2 : list.length - 1;
    const flash = settingsUi.flash && settingsUi.flash.key === key ? settingsUi.flash : null;
    return el('ul', { class: 'settings-values', 'aria-label': `${label} değerleri` }, ...list.map((value, i) => {
      // item.value follows renames.
      const item = { value };
      const fixed = isFixedValue(key, value);
      const used = usageCount(key, value);
      const marker = key === 'sahip' ? buildAvatar(value, 'avatar-sm') : el('span', { class: 'status-dot', 'aria-hidden': 'true' });
      const input = el('input', {
        type: 'text',
        class: 'input input-sm settings-value-input',
        value,
        disabled: fixed,
        'aria-label': `${label} değeri`,
        title: fixed ? `${fixedLabel} – değiştirilemez` : 'Yeniden adlandırmak için düzenleyin',
        onkeydown: (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape' && input.value !== item.value) {
            e.preventDefault();
            e.stopPropagation();
            input.value = item.value;
          }
        },
        onchange: () => commit(),
      });
      const up = iconButton('arrow-up', 'Yukarı taşı', { disabled: fixed || i <= firstMovable, onclick: () => moveValue(key, item.value, -1) });
      const down = iconButton('arrow-down', 'Aşağı taşı', { disabled: fixed || i >= lastMovable, onclick: () => moveValue(key, item.value, 1) });
      const del = fixed
        ? el('span', { class: 'settings-lock', title: `${fixedLabel} silinemez` }, icon('lock', 'icon-sm'))
        : iconButton('trash', 'Sil', {
          class: `btn btn-ghost btn-icon btn-sm btn-danger${used ? ' is-blocked' : ''}`,
          title: used ? `${used} görevde kullanıldığı için silinemez` : 'Sil',
          onclick: () => removeValue(key, item.value),
        });
      const usage = usageControl(key, item, used);
      const li = el('li', { class: 'settings-value' },
        marker,
        el('span', { class: 'settings-value-field' }, input),
        usage,
        el('span', { class: 'settings-actions' }, up, down, del));
      // Renames update the row in place, so focus stays where it is (e.g. while tabbing on).
      function commit() {
        const old = item.value;
        const next = str(input.value);
        if (next === old || !renameValue(key, old, next)) {
          input.value = old;
          return;
        }
        item.value = next;
        input.value = next;
        sync();
        flashRow(li, 'Kaydedildi');
        renderSettingsMaster(false);
        renderFilterOptions();
        updateFilterUi();
      }
      // Applies everything that depends on the value's text.
      function sync() {
        if (key === 'sahip') updateAvatar(marker, item.value);
        else setTone(marker, toneFor(key, item.value));
        if (!fixed) del.setAttribute('aria-label', used ? `${item.value} silinemez (${used} görevde kullanılıyor)` : `${item.value} değerini sil`);
        for (const [node, role] of [[input, 'input'], [usage, 'usage'], [up, 'up'], [down, 'down'], [del, 'del']]) {
          if (node.matches('button, input')) node.dataset.focus = focusId(key, item.value, role);
        }
      }
      sync();
      if (flash && flash.value === value) flashRow(li, flash.text);
      return li;
    }));
  }

  function buildAddRow(key) {
    const lower = LIST_LABELS[key].toLocaleLowerCase('tr');
    const input = el('input', {
      type: 'text',
      class: 'input input-sm',
      placeholder: `Yeni ${lower}…`,
      'aria-label': `Yeni ${lower} ekle`,
      dataset: { focus: focusId(key, 'add') },
      onkeydown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addValue(key, input.value);
        } else if (e.key === 'Escape' && input.value) {
          e.preventDefault();
          input.value = '';
        }
      },
    });
    return el('div', { class: 'settings-detail-foot' },
      input,
      el('button', { type: 'button', class: 'btn btn-sm', onclick: () => addValue(key, input.value) }, icon('plus', 'icon-sm'), 'Ekle'));
  }

  // Signed-in mode: owners are the user accounts (/users). manage: edit/delete buttons (managers).
  function buildUserList(manage = false) {
    const key = manage ? USERS_KEY : 'sahip';
    const flash = settingsUi.flash && settingsUi.flash.key === USERS_KEY ? settingsUi.flash : null;
    const list = activeOrgMembers();
    return el('ul', { class: 'settings-values', 'aria-label': 'Kullanıcılar' }, ...list.map((u) => {
      const item = { value: u.kullaniciAdi };
      const me = !!currentUser && u.email === currentUser.email;
      const isOrgAdm = u.orgRole === 'admin' || (!u.orgRole && u.yonetici);
      const isSysAdm = u.sistemYoneticisi === true;
      const usage = usageControl('sahip', item, usageCount('sahip', u.kullaniciAdi));
      if (usage.matches('button')) usage.dataset.focus = focusId(key, u.email, 'usage');
      const li = el('li', { class: 'settings-value settings-user' },
        buildAvatar(u.kullaniciAdi),
        el('span', { class: 'settings-user-name settings-value-field' },
          el('span', { class: 'settings-user-head' },
            el('strong', { textContent: u.kullaniciAdi }),
            isSysAdm ? el('span', { class: 'badge badge-admin', title: 'Tüm organizasyonları yönetebilir' }, icon('shield', 'icon-sm'), 'Sistem Yöneticisi')
              : (isOrgAdm ? el('span', { class: 'badge badge-admin', title: 'Bu organizasyondaki tüm çalışma alanlarını, board\'ları ve kullanıcıları yönetebilir' }, icon('shield', 'icon-sm'), 'Org Yöneticisi') : null),
            me ? el('span', { class: 'badge badge-me', textContent: 'Siz' }) : null,
            !u.atanabilir ? el('span', { class: 'badge badge-muted', title: 'Görevlerde sahip olarak seçilemez', textContent: 'Atama dışı' }) : null),
          el('span', { class: 'settings-user-meta', textContent: `${fullName(u)} · ${u.email}` })),
        usage,
        manage ? el('span', { class: 'settings-actions' },
          iconButton('pencil', 'Düzenle', { 'aria-label': `${u.kullaniciAdi} kullanıcısını düzenle`, dataset: { focus: focusId(key, u.email, 'edit') }, onclick: () => openUserDialog(u) }),
          me
            ? el('span', { class: 'settings-lock', title: 'Kendi hesabınızı silemezsiniz' }, icon('lock', 'icon-sm'))
            : iconButton('trash', 'Sil', { class: 'btn btn-ghost btn-icon btn-sm btn-danger', 'aria-label': `${u.kullaniciAdi} kullanıcısını sil`, dataset: { focus: focusId(key, u.email, 'del') }, onclick: () => deleteUser(u) })) : null);
      if (flash && flash.value === u.email) flashRow(li, flash.text);
      return li;
    }));
  }

  // ---------- User management (managers) ----------

  const USER_INVITE_DAYS = 7;
  const USERNAME_RE = /^[\p{L}\p{N}._-]{2,30}$/u;
  // email: the user being edited (null = new user).
  const userDlg = { email: null, busy: false, deleting: false };

  async function userRequest(method, path, body) {
    let res;
    try {
      res = await apiFetch(method, `${usersUrl}${path}`, body);
    } catch (err) {
      throw new Error(err instanceof TypeError ? 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.' : err.message);
    }
    let json = null;
    try { json = await res.json(); } catch (e) { /* empty or not JSON */ }
    if (res.ok) return json || {};
    const message = json && typeof json.error === 'string' ? json.error : '';
    // The router's own 404: the API hasn't been updated with user management yet.
    if (res.status === 404 && (!message || message === 'Not found')) throw new Error('Kullanıcı yönetimi servisi henüz kullanılamıyor.');
    throw new Error(message || `İstek tamamlanamadı (${res.status}).`);
  }

  // Applies the user list returned by the API (Sahip list, avatars, settings).
  function usersChanged(list, flashEmail, flashText) {
    if (!Array.isArray(list)) return;
    setDirectory(list);
    if (applyDirectory()) save(); else persistCloudCache();
    if (flashEmail) settingsUi.flash = { key: USERS_KEY, value: flashEmail, text: flashText };
    renderUser();
    render();
  }

  const userPwMethod = () => {
    const checked = $('#um-form').querySelector('input[name="um-pw"]:checked');
    return checked ? checked.value : '';
  };

  function updateUserPwField() {
    const show = userPwMethod() === 'belirle';
    $('#um-pw-field').hidden = !show;
    if (!show) $('#um-password').value = '';
  }

  function setUserError(text) {
    const box = $('#um-error');
    box.hidden = !text;
    box.textContent = text || '';
  }

  function setUserBusy(busy) {
    userDlg.busy = busy;
    const submit = $('#um-form').querySelector('button[type=submit]');
    submit.disabled = busy;
    submit.querySelector('.spinner').hidden = !busy;
    submit.querySelector('.submit-label').textContent = busy ? 'Kaydediliyor…' : (userDlg.email ? 'Kaydet' : 'Ekle');
  }

  function openUserDialog(u) {
    if (!usersOn() || !isManager()) return;
    const editing = !!u;
    const me = editing && !!currentUser && u.email === currentUser.email;
    userDlg.email = editing ? u.email : null;
    $('#um-dialog-title').textContent = editing ? 'Kullanıcıyı düzenle' : 'Kullanıcı ekle';
    $('#um-dialog-subtitle').textContent = editing ? `@${u.kullaniciAdi} · ${u.email}` : 'Yeni ekip üyesi e-posta adresi ve şifresiyle giriş yapar.';
    $('#um-email').value = editing ? u.email : '';
    $('#um-email').disabled = editing;
    $('#um-email-hint').textContent = editing ? 'E-posta adresi değiştirilemez.' : 'Kullanıcı bu adresle giriş yapar.';
    $('#um-ad').value = editing ? u.ad : '';
    $('#um-soyad').value = editing ? u.soyad : '';
    $('#um-name').value = editing ? u.kullaniciAdi : '';
    $('#um-name').disabled = editing;
    $('#um-name-hint').textContent = editing
      ? 'Kullanıcı adı görevlerde ve kayıtlarda kullanıldığı için değiştirilemez.'
      : 'Görevlerde sahip olarak ve @etiketlerde görünür. Harf, rakam, nokta, tire ve alt çizgi; sonradan değiştirilemez.';
    $('#um-assignable').checked = !editing || u.atanabilir;
    $('#um-admin').checked = editing && (u.orgRole === 'admin' || (!u.orgRole && u.yonetici));
    $('#um-admin').disabled = me;
    $('#um-admin').closest('label').title = me ? 'Kendi yöneticiliğinizi kaldıramazsınız' : '';
    const sysField = $('#um-sysadmin-field');
    const showSys = !!(hierarchy && hierarchy.isSystemAdmin());
    if (sysField) {
      sysField.hidden = !showSys;
      $('#um-sysadmin').checked = editing && u.sistemYoneticisi === true;
      $('#um-sysadmin').disabled = me;
    }
    $('#um-pw-keep-choice').hidden = !editing;
    $('#um-pw-invite-label').textContent = editing ? 'Şifre belirleme maili gönder' : 'Davet maili gönder';
    $('#um-pw-invite-hint').textContent = `Kullanıcıya şifresini belirleyeceği bir bağlantı gönderilir (${USER_INVITE_DAYS} gün geçerli).`;
    const method = editing ? '' : 'davet';
    $('#um-form').querySelectorAll('input[name="um-pw"]').forEach((r) => { r.checked = r.value === method; });
    updateUserPwField();
    setUserError('');
    setUserBusy(false);
    $('#um-dialog').showModal();
    (editing ? $('#um-ad') : $('#um-email')).focus();
  }

  async function saveUser() {
    if (userDlg.busy) return;
    setUserError('');
    const editing = !!userDlg.email;
    const fail = (text, field) => { setUserError(text); if (field) field.focus(); };
    const email = $('#um-email').value.trim().toLowerCase();
    const ad = $('#um-ad').value.trim();
    const soyad = $('#um-soyad').value.trim();
    const kullaniciAdi = $('#um-name').value.trim();
    const method = userPwMethod();
    const password = $('#um-password').value;
    if (!editing && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Geçerli bir e-posta adresi girin.', $('#um-email'));
    if (!ad) return fail('Ad gerekli.', $('#um-ad'));
    if (!editing && !USERNAME_RE.test(kullaniciAdi)) return fail('Kullanıcı adı 2–30 karakter olmalı; yalnızca harf, rakam, nokta, tire ve alt çizgi içerebilir.', $('#um-name'));
    if (!editing && directory && directory.some((u) => sameText(u.kullaniciAdi, kullaniciAdi))) return fail(`"${kullaniciAdi}" kullanıcı adı kullanımda.`, $('#um-name'));
    if (!editing && !method) return fail('Şifrenin nasıl belirleneceğini seçin.');
    if (method === 'belirle' && password.length < 6) return fail('Şifre en az 6 karakter olmalı.', $('#um-password'));
    const orgId = hierarchy ? hierarchy.activeOrgId() : null;
    const showSys = !!(hierarchy && hierarchy.isSystemAdmin());
    const body = {
      ad,
      soyad,
      atanabilir: $('#um-assignable').checked,
      ...(orgId ? { orgId } : {}),
      ...(editing ? {} : { email, kullaniciAdi }),
      ...($('#um-admin').disabled ? {} : { orgRole: $('#um-admin').checked ? 'admin' : 'member', yonetici: $('#um-admin').checked }),
      ...(showSys && !$('#um-sysadmin').disabled ? { sistemYoneticisi: $('#um-sysadmin').checked } : {}),
      ...(method ? { sifreYontemi: method } : {}),
      ...(method === 'belirle' ? { sifre: password } : {}),
    };
    setUserBusy(true);
    let res;
    try {
      const qs = orgId ? `?orgId=${encodeURIComponent(orgId)}` : '';
      res = await userRequest(editing ? 'PATCH' : 'POST', editing ? `/${encodeURIComponent(userDlg.email)}${qs}` : qs, body);
      if (hierarchy && structureUrl) await hierarchy.fetchStructure();
    } catch (err) {
      setUserBusy(false);
      setUserError(err.message);
      return;
    }
    setUserBusy(false);
    $('#um-dialog').close();
    const user = res.user || { ad, soyad, kullaniciAdi, email: userDlg.email || email };
    const name = fullName(user);
    settingsUi.focus = focusId(USERS_KEY, user.email, 'edit');
    syncActiveBoardLists();
    usersChanged(res.users, user.email, editing ? 'Kaydedildi' : 'Eklendi');
    if (res.mailError) {
      alert(`${name} ${editing ? 'güncellendi' : 'eklendi'}, ancak şifre maili gönderilemedi: ${res.mailError}\n\nKullanıcıyı düzenleyerek maili yeniden gönderebilir ya da şifreyi kendiniz belirleyebilirsiniz.`);
    } else if (method === 'davet') {
      toast(`${name} ${editing ? 'güncellendi' : 'eklendi'}. Şifre belirleme maili ${user.email} adresine gönderildi.`);
    } else if (method === 'belirle') {
      toast(editing ? `${name} güncellendi. Yeni şifre kaydedildi; kullanıcının açık oturumları kapatıldı.` : `${name} eklendi. Şifreyi kullanıcıya iletmeyi unutmayın.`);
    } else {
      toast(`${name} güncellendi.`);
    }
  }

  async function deleteUser(u) {
    if (userDlg.deleting) return;
    const owned = usageCount('sahip', u.kullaniciAdi);
    const kept = `${owned ? `Sahibi olduğu ${owned} görev, ` : 'Görevleri, '}yorumları ve zaman girişleri korunur.`;
    if (!confirm(`${fullName(u)} (${u.email}) silinsin mi?\n\nKullanıcı artık giriş yapamaz. ${kept}`)) return;
    userDlg.deleting = true;
    let res;
    try {
      const orgId = hierarchy ? hierarchy.activeOrgId() : null;
      const qs = orgId ? `?orgId=${encodeURIComponent(orgId)}` : '';
      res = await userRequest('DELETE', `/${encodeURIComponent(u.email)}${qs}`);
      if (hierarchy && structureUrl) await hierarchy.fetchStructure();
    } catch (err) {
      alert(`Kullanıcı silinemedi: ${err.message}`);
      return;
    } finally {
      userDlg.deleting = false;
    }
    settingsUi.focus = focusId(USERS_KEY, 'add');
    syncActiveBoardLists();
    usersChanged(res.users);
    toast(`${fullName(u)} silindi.`);
  }

  function setupUserDialog() {
    const dlg = $('#um-dialog');
    $('#um-form').addEventListener('submit', (e) => { e.preventDefault(); saveUser(); });
    dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { if (!userDlg.busy) dlg.close(); }));
    dlg.addEventListener('cancel', (e) => { if (userDlg.busy) e.preventDefault(); });
    $('#um-form').querySelectorAll('input[name="um-pw"]').forEach((r) => r.addEventListener('change', () => {
      setUserError('');
      updateUserPwField();
      if (r.value === 'belirle') $('#um-password').focus();
    }));
    for (const id of ['#um-email', '#um-ad', '#um-name', '#um-password']) $(id).addEventListener('input', () => setUserError(''));
    // The user name defaults to the first name ("Ayşe Yılmaz" -> "Ayşe") until it is edited.
    let nameEdited = false;
    $('#um-name').addEventListener('input', () => { nameEdited = !!$('#um-name').value; });
    $('#um-ad').addEventListener('input', () => {
      if (userDlg.email || nameEdited) return;
      $('#um-name').value = ($('#um-ad').value.trim().split(/\s+/)[0] || '').replace(/[^\p{L}\p{N}._-]/gu, '').slice(0, 30);
    });
    dlg.addEventListener('close', () => { nameEdited = false; $('#um-password').value = ''; });
  }
  // ---------- Import / Export ----------

  function download(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Shared database: descriptions live in /details; fetched in one request for backups/exports.
  async function fetchDescriptions() {
    if (!cloud || !auth) return new Map(data.tasks.map((t) => [t.id, t.aciklama || '']));
    const all = await cloud.store.get('details');
    const byKey = new Map(Object.entries(all || {}));
    return new Map(data.tasks.map((t) => {
      const d = byKey.get(taskKey(t.id));
      return [t.id, sanitizeHtml(d && d.aciklama)];
    }));
  }

  async function exportJson() {
    let descriptions;
    try {
      descriptions = await fetchDescriptions();
    } catch (err) {
      alert(`Açıklamalar alınamadı, yedek oluşturulmadı: ${err.message}`);
      return;
    }
    data.meta.lastBackupAt = nowIso();
    save();
    const curTasks = boardTasks();
    const out = { ...data, tasks: curTasks.map((t) => ({ ...t, aciklama: descriptions.get(t.id) || '' })) };
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    download(`gorevler-yedek-${todayIso()}.json`, blob);
    renderBackupInfo();
    toast(attachmentsEnabled ? 'Yedek dosyası indirildi (ekler yedeğe dahil değildir).' : 'Yedek dosyası indirildi.');
  }

  // Signed-in import: descriptions from the backup are written to /details.
  async function importDescriptions(tasks) {
    let failed = 0;
    for (const t of tasks) {
      try {
        await cloud.store.put(`details/${taskKey(t.id)}`, { aciklama: t.aciklama, updatedAt: nowIso(), updatedBy: myUsername() || auth.email });
        const local = data.tasks.find((x) => x.id === t.id);
        if (local) applyChange(local, 'aciklamaVar', true);
      } catch (err) {
        failed += 1;
      }
    }
    save();
    if (failed) toast(`${failed} görevin açıklaması yüklenemedi.`);
  }

  function importJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let incoming;
      try {
        incoming = normalize(JSON.parse(reader.result));
      } catch (err) {
        alert(`Dosya içe aktarılamadı: ${err.message}`);
        return;
      }
      if (cloud) {
        if (!cloud.ready) { alert('Önce ortak veritabanı bağlantısının kurulmasını bekleyin.'); return; }
        const msg = `Yedekteki ${incoming.tasks.length} görev ortak listeye eklenecek (aynı görevler güncellenir, mevcut görevler silinmez). Devam edilsin mi?`;
        if (!confirm(msg)) return;
        const withDescriptions = auth ? incoming.tasks.filter((t) => t.aciklama) : [];
        mergeIncoming(incoming);
        save();
        if (withDescriptions.length) importDescriptions(withDescriptions);
        toast('Yedek ortak listeye yükleniyor…');
        return;
      }
      const msg = `Yedekte ${incoming.tasks.length} görev var. Mevcut ${data.tasks.length} görev ve liste ayarları bu yedekle DEĞİŞTİRİLECEK. Devam edilsin mi?`;
      if (!confirm(msg)) return;
      data = incoming;
      resetPinned();
      save();
      render();
      toast('Yedek yüklendi.');
    };
    reader.onerror = () => alert('Dosya okunamadı.');
    reader.readAsText(file, 'utf-8');
  }

  let sheetJsPromise;
  function loadSheetJs() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (!sheetJsPromise) {
      sheetJsPromise = new Promise((resolve, reject) => {
        const s = el('script', { src: SHEETJS_URL });
        s.onload = () => resolve(window.XLSX);
        s.onerror = () => { sheetJsPromise = null; reject(new Error('Excel kütüphanesi yüklenemedi (internet bağlantısını kontrol edin).')); };
        document.head.append(s);
      });
    }
    return sheetJsPromise;
  }

  function excelSerial(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;
  }

  async function exportXlsx() {
    let XLSX;
    try {
      XLSX = await loadSheetJs();
    } catch (err) {
      alert(err.message);
      return;
    }
    let descriptions = new Map();
    if (richTasks) {
      try {
        descriptions = await fetchDescriptions();
      } catch (err) {
        if (!confirm(`Açıklamalar alınamadı (${err.message}). Excel açıklamasız oluşturulsun mu?`)) return;
      }
    }
    const headers = ['No', 'Board', 'Alan', 'Görev', 'Sahip', 'Durum', 'Öncelik', 'Ortam', 'Tamamlanma Tarihi', 'Tamamlandığı Zaman', 'Açıklama'];
    const sorted = [...boardTasks()].sort((a, b) => {
      const ad = a.durum === DONE ? 1 : 0;
      const bd = b.durum === DONE ? 1 : 0;
      if (ad !== bd) return ad - bd;
      const prevSort = ui.sort;
      ui.sort = { key: 'tamamlanmaTarihi', dir: 1 };
      const r = compareTasks(a, b);
      ui.sort = prevSort;
      return r;
    });
    const bName = (t) => (hierarchy ? hierarchy.boardLabel(t.boardId || activeBoardId()) : '');
    const aoa = [headers, ...sorted.map((t) => [t.no || '', bName(t), t.alan, t.gorev, t.sahip, t.durum, t.oncelik, t.ortam, '', t.completedAt ? formatDateTime(t.completedAt) : '', htmlToText(descriptions.get(t.id) || '')])];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    sorted.forEach((t, i) => {
      if (!t.tamamlanmaTarihi) return;
      const ref = XLSX.utils.encode_cell({ r: i + 1, c: headers.indexOf('Tamamlanma Tarihi') });
      ws[ref] = { t: 'n', v: excelSerial(t.tamamlanmaTarihi), z: 'dd.mm.yyyy' };
    });
    ws['!cols'] = [{ wch: 6 }, { wch: 24 }, { wch: 24 }, { wch: 50 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 18 }, { wch: 20 }, { wch: 60 }];
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(sorted.length, 1), c: headers.length - 1 } }) };

    const maxLen = Math.max(...LIST_KEYS.map((k) => data.lists[k].length));
    const listAoa = [['Alanlar', 'Sahip', 'Durum', 'Ortam']];
    for (let i = 0; i < maxLen; i += 1) listAoa.push(LIST_KEYS.map((k) => data.lists[k][i] || ''));
    const wsLists = XLSX.utils.aoa_to_sheet(listAoa);
    wsLists['!cols'] = [{ wch: 26 }, { wch: 16 }, { wch: 16 }, { wch: 14 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Görevler');
    XLSX.utils.book_append_sheet(wb, wsLists, 'Listeler');
    XLSX.writeFile(wb, `gorevler-${todayIso()}.xlsx`);
  }

  // ---------- Cloud sync (Azure API / Firebase Realtime Database) ----------

  const taskValue = (t) => {
    const v = { id: t.id, gorev: t.gorev, alan: t.alan, sahip: t.sahip, durum: t.durum, tamamlanmaTarihi: t.tamamlanmaTarihi, createdAt: t.createdAt, updatedAt: t.updatedAt };
    if (structureUrl) v.boardId = t.boardId || activeBoardId();
    if (t.completedAt) v.completedAt = t.completedAt;
    // The default priority is stored as a missing field, so records written before priorities
    // existed keep their signature and older clients/rules keep accepting default tasks.
    if (t.oncelik !== DEFAULT_PRIORITY) v.oncelik = t.oncelik;
    // Same for the default Ortam (N/A).
    if (t.ortam !== DEFAULT_ORTAM) v.ortam = t.ortam;
    if (t.createdBy) v.createdBy = t.createdBy;
    if (t.no) v.no = t.no;
    if (t.aciklamaVar) v.aciklamaVar = true;
    if (t.ekSayisi) v.ekSayisi = t.ekSayisi;
    if (t.yorumSayisi) v.yorumSayisi = t.yorumSayisi;
    return v;
  };
  const taskSig = (t) => {
    const sig = [t.gorev, t.alan, t.sahip, t.durum, t.tamamlanmaTarihi, t.completedAt || ''];
    // Default board is omitted from the signature so pre-hierarchy cached signatures keep matching.
    if (structureUrl && t.boardId && t.boardId !== DEFAULT_BOARD_ID) sig.push(`b:${t.boardId}`);
    if (t.oncelik !== DEFAULT_PRIORITY) sig.push(t.oncelik);
    if (t.ortam !== DEFAULT_ORTAM) sig.push(`env:${t.ortam}`);
    if (t.createdBy) sig.push(`by:${t.createdBy}`);
    if (t.no) sig.push(`no:${t.no}`);
    if (t.aciklamaVar) sig.push('desc');
    if (t.ekSayisi) sig.push(`files:${t.ekSayisi}`);
    if (t.yorumSayisi) sig.push(`comments:${t.yorumSayisi}`);
    return JSON.stringify(sig);
  };
  const listSig = (values) => values.join('\n');
  const taskPath = (id) => `tasks/${window.TaskCloud.encodeKey(id)}`;

  function taskFromServer(v) {
    const durum = str(v.durum);
    const tarih = str(v.tamamlanmaTarihi);
    return {
      id: str(v.id),
      boardId: str(v.boardId) || DEFAULT_BOARD_ID,
      gorev: str(v.gorev),
      alan: str(v.alan),
      sahip: str(v.sahip),
      durum: sameText(durum, DONE) ? DONE : durum,
      oncelik: normalizePriority(v.oncelik),
      ortam: normalizeOrtam(v.ortam),
      tamamlanmaTarihi: isIsoDate(tarih) ? tarih : '',
      createdAt: str(v.createdAt) || nowIso(),
      updatedAt: str(v.updatedAt) || nowIso(),
      completedAt: str(v.completedAt) || null,
      createdBy: str(v.createdBy),
      no: normalizeNo(v.no),
      aciklama: '',
      aciklamaVar: v.aciklamaVar === true,
      ekSayisi: normalizeCount(v.ekSayisi),
      yorumSayisi: normalizeCount(v.yorumSayisi),
    };
  }

  const isEditing = () => {
    const a = document.activeElement;
    return !!(a && a.closest && ((a.closest('#task-body, #board-view, #settings-view') && a.matches('input, select, textarea')) || a.closest('dialog, .filter-panel'))) || $('#task-dialog').open || $('#ts-dialog').open || $('#reminder-dialog').open || $('#um-dialog').open || !$('#task-context-menu').hidden || !$('#card-picker').hidden;
  };

  function renderWhenIdle() {
    if (isEditing()) {
      cloud.renderPending = true;
      return;
    }
    cloud.renderPending = false;
    render();
  }

  // cloud.remote holds the signature of each record as last seen on the server.
  // Server state wins unless this browser has an unsynced change for the same record.
  function mergeServer(server) {
    const before = JSON.stringify([data.lists, data.tasks]);
    const remote = { tasks: {}, lists: {} };
    const byId = new Map(data.tasks.map((t) => [t.id, t]));
    const merged = [];

    const lists = {};
    for (const key of LIST_KEYS) {
      const values = server.lists[key];
      if (!values) {
        lists[key] = data.lists[key];
        continue;
      }
      const clean = values.map(str).filter(Boolean);
      const known = cloud.remote.lists[key];
      remote.lists[key] = listSig(clean);
      const localPending = known !== undefined && listSig(data.lists[key]) !== known;
      lists[key] = localPending ? data.lists[key] : clean;
    }

    for (const v of server.tasks) {
      const s = taskFromServer(v);
      if (!s.id || remote.tasks[s.id] !== undefined) continue;
      const known = cloud.remote.tasks[s.id];
      const local = byId.get(s.id);
      remote.tasks[s.id] = taskSig(s);
      if (local && known !== undefined && taskSig(local) !== known) {
        // Keep the unsynced local edit, but a number given on the server always wins (it can't change).
        if (s.no && !local.no) local.no = s.no;
        merged.push(local);
      }
      else if (!local && known !== undefined) continue; // deleted here, delete pending
      else if (local) merged.push(Object.assign(local, s)); // keep object identity for open editors
      else merged.push(s);
    }
    for (const t of data.tasks) {
      if (remote.tasks[t.id] === undefined && cloud.remote.tasks[t.id] === undefined) merged.push(t); // created here, not yet pushed
    }

    const normalized = normalize({ lists, tasks: merged, meta: data.meta });
    // normalize() rebuilds task objects; reuse the originals so open editors stay bound.
    const originals = new Map(merged.map((t) => [t.id, t]));
    data.lists = normalized.lists;
    data.tasks = normalized.tasks.map((t) => Object.assign(originals.get(t.id) || t, t));
    cloud.remote = remote;
    return before !== JSON.stringify([data.lists, data.tasks]);
  }

  function buildOps() {
    const ops = [];
    for (const t of data.tasks) {
      const sig = taskSig(t);
      if (cloud.remote.tasks[t.id] !== sig) ops.push({ kind: 'tasks', id: t.id, sig, path: taskPath(t.id), value: taskValue(t) });
    }
    const ids = new Set(data.tasks.map((t) => t.id));
    for (const id of Object.keys(cloud.remote.tasks)) {
      if (ids.has(id)) continue;
      const op = { kind: 'tasks', id, path: taskPath(id), value: null };
      // A deleted task takes its description and attachments with it.
      if (auth) {
        const key = window.TaskCloud.encodeKey(id);
        op.also = { [`details/${key}`]: null, [`attachments/${key}`]: null, [`files/${key}`]: null };
        if (commentsEnabled) Object.assign(op.also, { [`comments/${key}`]: null, [`commentMails/${key}`]: null });
      }
      ops.push(op);
    }
    if (!structureUrl) {
      for (const key of LIST_KEYS) {
        const sig = listSig(data.lists[key]);
        if (cloud.remote.lists[key] !== sig) ops.push({ kind: 'lists', id: key, sig, path: `lists/${key}`, value: sig });
      }
    }
    return ops;
  }

  async function pushOps(ops) {
    const results = await cloud.store.write(ops.map(({ path, value, also }) => ({ path, value, also })));
    let rejected = 0;
    ops.forEach((op, i) => {
      const store = cloud.remote[op.kind];
      if (results[i].ok) {
        if (op.value === null) delete store[op.id];
        else store[op.id] = op.sig;
      } else {
        // Rejected by the database rules (e.g. a teammate completed a task that was deleted here):
        // forget the snapshot so the next pull restores the server copy.
        delete store[op.id];
        rejected += 1;
      }
    });
    persistCloudCache();
    if (rejected) {
      toast(`${rejected} değişiklik veritabanı kurallarınca reddedildi; sunucudaki hâli geri yüklendi.`);
      await runPull();
    }
  }

  function offerMigration() {
    if (localStorage.getItem(MIGRATED_KEY)) return;
    let local;
    try { local = normalize(JSON.parse(localStorage.getItem(STORAGE_KEY))); } catch (e) { return; }
    const ids = new Set(data.tasks.map((t) => t.id));
    const fresh = local.tasks.filter((t) => !ids.has(t.id));
    if (fresh.length && confirm(`Bu tarayıcıda ortak listeye aktarılmamış ${fresh.length} görev var. Ortak listeye yüklensin mi?\n\n(İptal ederseniz görevler bu tarayıcıda kalır, daha sonra Yedek Al / Yedekten Yükle ile aktarabilirsiniz.)`)) {
      mergeIncoming(local);
      if (auth) {
        const withDescriptions = fresh.filter((t) => t.aciklama);
        if (withDescriptions.length) importDescriptions(withDescriptions);
      }
      toast(`${fresh.length} görev ortak listeye yükleniyor…`);
    }
    localStorage.setItem(MIGRATED_KEY, nowIso());
  }

  // Adds tasks/list values from another data set without deleting anything.
  function mergeIncoming(incoming) {
    for (const key of LIST_KEYS) {
      for (const v of incoming.lists[key]) {
        if (data.lists[key].some((x) => sameText(x, v))) continue;
        if (key === 'durum') data.lists.durum.splice(data.lists.durum.length - 1, 0, v);
        else data.lists[key].push(v);
      }
    }
    const targetBid = activeBoardId();
    for (const t of incoming.tasks) {
      // Numbers, attachment counters and descriptions belong to the shared database: keep the
      // server's values for known tasks; new tasks get a fresh number on the active board.
      const existing = data.tasks.find((x) => x.id === t.id);
      const copy = { ...t, boardId: existing ? existing.boardId : targetBid, aciklama: '' };
      if (existing) {
        Object.assign(copy, { no: existing.no, ekSayisi: existing.ekSayisi, yorumSayisi: existing.yorumSayisi, aciklamaVar: existing.aciklamaVar });
        Object.assign(existing, copy);
      } else {
        data.tasks.push(Object.assign(copy, { no: null, ekSayisi: 0, yorumSayisi: 0, aciklamaVar: false }));
      }
    }
    applyDirectory();
    resetPinned();
    persistCloudCache();
    render();
  }

  function setCloudStatus(status, error = null) {
    cloud.status = status;
    cloud.error = error;
    renderCloudStatus();
    if (ui.loadingShown && !isInitialLoading()) renderView();
  }

  function renderCloudStatus() {
    const el2 = $('#cloud-status');
    const time = cloud.lastSyncAt ? new Date(cloud.lastSyncAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : '';
    const states = {
      loading: ['Yükleniyor…', 'busy'],
      saving: ['Kaydediliyor…', 'busy'],
      saved: [`Kaydedildi${time ? ` · ${time}` : ''}`, 'ok'],
      offline: ['Çevrimdışı – bağlantı gelince kaydedilecek', 'warn'],
      error: ['Kaydedilemedi – tekrar denenecek', 'warn'],
    };
    const [text, cls] = states[cloud.status];
    el2.textContent = text;
    el2.className = `cloud-status cloud-${cls}`;
    el2.title = cloud.error || 'Veriler ortak veritabanına otomatik kaydedilir.';
    renderBackupInfo();
  }

  function scheduleSync() {
    if (!cloud.ready) return;
    clearTimeout(cloud.timer);
    setCloudStatus('saving');
    cloud.timer = setTimeout(() => sync(), 500);
  }

  function sync({ pull = false } = {}) {
    cloud.queue = cloud.queue.then(() => runSync(pull));
    return cloud.queue;
  }

  async function runPull() {
    const prevCounts = new Map(data.tasks.map((t) => [t.id, [t.ekSayisi, t.yorumSayisi]]));
    const prevStruct = JSON.stringify(hierarchy ? hierarchy.structure : null);
    const [server] = await Promise.all([
      cloud.store.fetchAll(),
      hierarchy && structureUrl ? hierarchy.fetchStructure() : Promise.resolve(null),
    ]);
    const prevDir = JSON.stringify(directory);
    if (auth) {
      setDirectory(server.users);
      if (!currentUser) throw Object.assign(new Error('Bu hesabın uygulamaya erişimi yok.'), { code: 'noaccess' });
    }
    const firstLoad = !cloud.ready;
    const before = JSON.stringify([data.lists, data.tasks]);
    mergeServer(server);
    syncActiveBoardLists();
    applyDirectory();
    const changed = before !== JSON.stringify([data.lists, data.tasks])
      || prevDir !== JSON.stringify(directory)
      || prevStruct !== JSON.stringify(hierarchy ? hierarchy.structure : null);
    cloud.ready = true;
    persistCloudCache();
    if (auth) renderUser();
    if (hierarchy) hierarchy.renderSwitcher();
    if (firstLoad) {
      render();
      offerMigration();
      openDeepLinkedTask();
      if (!loginNotified) { loginNotified = true; sendLoginNotify(); }
      refreshSearchIndex();
    } else {
      if (changed) renderWhenIdle();
      refreshDirtySearchBuckets(prevCounts);
    }
  }

  async function runSync(pull) {
    if (!cloud.store || (!pull && !cloud.ready)) return;
    clearTimeout(cloud.timer);
    try {
      if (pull) await runPull();
      await claimNumbers();
      const ops = buildOps();
      if (ops.length) {
        setCloudStatus('saving');
        await pushOps(ops);
      }
      cloud.lastSyncAt = nowIso();
      persistCloudCache();
      setCloudStatus('saved');
      sendAssignmentMails();
      sendCommentMails();
    } catch (err) {
      console.warn('Eşitleme hatası', err);
      if (auth && (err.code === 'noaccess' || err.code === 'denied')) {
        // Signed in, but not on the team list (or removed from it).
        endSession('Bu hesabın uygulamaya erişimi yok. Yöneticinizle görüşün.', { clearCache: true });
        return;
      }
      if (auth && err.code === 'auth' && !auth.session) return; // session ended – reloading to the login screen
      const offline = !navigator.onLine || err.code === 'network';
      setCloudStatus(offline ? 'offline' : 'error', err.message);
      if (!cloud.ready) {
        $('#cloud-error').hidden = false;
        $('#cloud-error').textContent = `Ortak veritabanına bağlanılamadı: ${err.message}`;
      }
      return;
    }
    $('#cloud-error').hidden = true;
  }

  const hasPendingChanges = () => !!(cloud && cloud.ready && (cloud.status === 'saving' || buildOps().length));

  // Task numbers (signed-in mode). A number is taken by creating /taskNumbers/{no}, which the
  // rules allow only once, in the same atomic update that writes the task. If another browser
  // took the number first the whole update is rejected and we retry with fresh data, so two
  // tasks never share a number. Existing tasks are numbered by creation date.
  let numbersRetryAt = 0;
  let numbersWarned = false;

  async function claimNumbers() {
    if (!auth || !cloud.ready || Date.now() < numbersRetryAt) return;
    try {
      if (await tryClaimNumbers()) return;
    } catch (err) {
      // A rejected read/write here means the rules don't allow numbering (yet); it must not
      // be mistaken for losing access to the app.
      if (err.code !== 'denied') throw err;
    }
    numbersRetryAt = Date.now() + 60000;
    if (!numbersWarned) {
      numbersWarned = true;
      toast('Görev numaraları atanamadı; veritabanı kurallarının güncel olduğundan emin olun. Daha sonra tekrar denenecek.');
    }
  }

  // Returns true when every task has a number.
  async function tryClaimNumbers() {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const pending = data.tasks
        .filter((t) => !t.no && (myPerms(t.boardId).createTask || myPerms(t.boardId).editTask))
        .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
      if (!pending.length) return true;
      const taken = await cloud.store.get('taskNumbers', 'shallow=true');
      let next = Math.max(0, ...Object.keys(taken || {}).map(Number).filter(Number.isFinite), ...data.tasks.map((t) => t.no || 0)) + 1;
      const patch = {};
      const assigned = pending.map((t) => {
        const no = next++;
        patch[`taskNumbers/${no}`] = t.id;
        patch[taskPath(t.id)] = taskValue({ ...t, no });
        return [t, no];
      });
      try {
        await cloud.store.patch(patch);
      } catch (err) {
        if (err.code !== 'denied') throw err;
        await runPull(); // someone else took a number (or numbered these tasks) – retry with fresh data
        continue;
      }
      for (const [t, no] of assigned) {
        t.no = no;
        cloud.remote.tasks[t.id] = taskSig(t);
      }
      persistCloudCache();
      renderWhenIdle();
      return true;
    }
    return false; // still rejected: most likely the database rules haven't been published yet
  }

  // ---------- Assignment mails ----------
  // When the signed-in user makes a teammate the Sahip of a task, the notify function mails them once
  // the task is saved to the shared database. Marks live in localStorage, so offline edits and reloads
  // still notify; the function itself skips self-assignments and assignments it has already mailed.

  // Retry delays for temporary failures (e.g. the mail service's hourly limit), in minutes.
  const NOTIFY_RETRY_MINUTES = [1, 5, 10, 15, 15, 15, 15, 15];

  function pendingNotify() {
    try {
      const p = JSON.parse(localStorage.getItem(NOTIFY_KEY));
      return p && typeof p === 'object' ? p : {};
    } catch (e) {
      return {};
    }
  }

  function setPendingNotify(p) {
    if (Object.keys(p).length) localStorage.setItem(NOTIFY_KEY, JSON.stringify(p));
    else localStorage.removeItem(NOTIFY_KEY);
  }

  function markAssignment(task, previousSahip) {
    if (!notifyUrl || !task.sahip || task.sahip === previousSahip) return;
    const p = pendingNotify();
    p[task.id] = { n: 0, after: 0 };
    setPendingNotify(p);
  }

  async function apiFetch(method, url, body, force = false) {
    const token = await auth.getToken(force);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401 && !force) return apiFetch(method, url, body, true);
    return res;
  }

  const postJson = (url, body) => apiFetch('POST', url, body);

  let loginNotified = false;

  async function sendLoginNotify() {
    if (!loginNotifyUrl) return;
    try {
      await postJson(loginNotifyUrl, {});
    } catch (err) {
      console.warn('Giriş bildirimi gönderilemedi', err);
    }
  }

  const postNotify = (id) => postJson(notifyUrl, { task: id });

  async function sendAssignmentMails() {
    if (!notifyUrl || !cloud || cloud.notifying) return;
    const p = pendingNotify();
    const ready = [];
    const now = Date.now();
    for (const [id, mark] of Object.entries(p)) {
      const t = data.tasks.find((x) => x.id === id);
      if (!t || !t.sahip || (currentUser && t.sahip === currentUser.kullaniciAdi)) { delete p[id]; continue; }
      if (cloud.remote.tasks[id] !== taskSig(t) || !t.gorev.trim()) continue; // not saved yet / no title yet
      if (mark && mark.after > now) continue; // waiting before a retry
      ready.push([id, (mark && Number(mark.n)) || 0]);
      delete p[id];
    }
    setPendingNotify(p);
    if (!ready.length) return;
    cloud.notifying = true;
    try {
      for (const [id, attempts] of ready) {
        let retry = false;
        try {
          const res = await postNotify(id);
          retry = res.status >= 500;
          if (!res.ok) console.warn('Atama maili gönderilemedi', res.status, await res.text());
        } catch (err) {
          retry = true;
          console.warn('Atama maili gönderilemedi', err);
        }
        if (retry && attempts < NOTIFY_RETRY_MINUTES.length) {
          const again = pendingNotify();
          if (!(id in again)) again[id] = { n: attempts + 1, after: Date.now() + NOTIFY_RETRY_MINUTES[attempts] * 60000 };
          setPendingNotify(again);
        }
      }
    } finally {
      cloud.notifying = false;
    }
  }

  // ---------- Comment mails ----------
  // After a comment is saved (or edited) the comment-notify function mails tagged people and the
  // task owner. Requests wait in localStorage, so a failed or interrupted request is retried; the
  // function records who has been mailed, so repeats never send a mail twice.

  function pendingCommentNotify() {
    try {
      const p = JSON.parse(localStorage.getItem(COMMENT_NOTIFY_KEY));
      return Array.isArray(p) ? p.filter((x) => x && typeof x.task === 'string' && typeof x.comment === 'string') : [];
    } catch (e) {
      return [];
    }
  }

  function setPendingCommentNotify(list) {
    if (list.length) localStorage.setItem(COMMENT_NOTIFY_KEY, JSON.stringify(list));
    else localStorage.removeItem(COMMENT_NOTIFY_KEY);
  }

  function queueCommentNotify(task, comment) {
    if (!commentNotifyUrl) return;
    const p = pendingCommentNotify().filter((x) => !(x.task === task && x.comment === comment));
    p.push({ task, comment, n: 0, after: 0 });
    setPendingCommentNotify(p);
    sendCommentMails();
  }

  async function sendCommentMails() {
    if (!commentNotifyUrl || !cloud || cloud.commentNotifying) return;
    const now = Date.now();
    const all = pendingCommentNotify();
    const ready = all.filter((x) => !(x.after > now));
    if (!ready.length) return;
    setPendingCommentNotify(all.filter((x) => x.after > now));
    cloud.commentNotifying = true;
    try {
      for (const x of ready) {
        let retry = false;
        try {
          const res = await postJson(commentNotifyUrl, { task: x.task, comment: x.comment });
          retry = res.status >= 500;
          if (!res.ok) console.warn('Yorum maili gönderilemedi', res.status, await res.text());
        } catch (err) {
          retry = true;
          console.warn('Yorum maili gönderilemedi', err);
        }
        const n = Number(x.n) || 0;
        if (retry && n < NOTIFY_RETRY_MINUTES.length) {
          const again = pendingCommentNotify();
          if (!again.some((y) => y.task === x.task && y.comment === x.comment)) {
            again.push({ task: x.task, comment: x.comment, n: n + 1, after: Date.now() + NOTIFY_RETRY_MINUTES[n] * 60000 });
            setPendingCommentNotify(again);
          }
        }
      }
    } finally {
      cloud.commentNotifying = false;
    }
    // Comments posted while the requests above were running.
    if (pendingCommentNotify().some((x) => !(x.after > Date.now()))) sendCommentMails();
  }

  // ---------- Reminders ----------
  // "Hatırlatıcı Ekle" (task menu and task details): the user picks a date and time and the API mails
  // them (only them) about the task then. Their pending reminders are cached in myReminders, refreshed
  // with the sync poll, and shown as a bell on cards/rows and in the task details.

  const REMINDER_NOTE_MAX = 200;
  const REMINDER_MAX_DAYS = 365;
  const rem = { taskId: null, busy: false };

  const pad2 = (n) => String(n).padStart(2, '0');
  const localIso = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const remindersOn = () => !!remindersUrl && !!currentUser;

  function reminderWhen(at) {
    return new Date(at).toLocaleString('tr-TR', { dateStyle: 'full', timeStyle: 'short' });
  }

  function upcomingReminders(taskId) {
    return (myReminders.byTask.get(taskId) || []).filter((r) => Date.parse(r.zaman) > Date.now());
  }

  // Hover text of the bell icon ('' = no icon).
  function reminderTooltip(taskId) {
    const list = upcomingReminders(taskId);
    if (!list.length) return '';
    return [`Hatırlatıcılarınız (${list.length}):`, ...list.map((r) => `• ${reminderWhen(r.zaman)}${r.not ? ` – ${r.not}` : ''}`)].join('\n');
  }

  async function reminderRequest(method, path, body) {
    let res;
    try {
      res = await apiFetch(method, `${remindersUrl}${path}`, body);
    } catch (err) {
      throw new Error(err instanceof TypeError ? 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.' : err.message);
    }
    let json = null;
    try { json = await res.json(); } catch (e) { /* empty or not JSON */ }
    if (res.ok) return json || {};
    const message = json && typeof json.error === 'string' ? json.error : '';
    // The router's own 404: the API hasn't been updated with reminders yet.
    if (res.status === 404 && (!message || message === 'Not found')) throw new Error('Hatırlatıcı servisi henüz kullanılamıyor.');
    throw new Error(message || `İstek tamamlanamadı (${res.status}).`);
  }

  function setReminderCache(list) {
    const byTask = new Map();
    for (const r of [...list].sort((a, b) => Date.parse(a.zaman) - Date.parse(b.zaman))) {
      if (!byTask.has(r.gorevId)) byTask.set(r.gorevId, []);
      byTask.get(r.gorevId).push(r);
    }
    myReminders.byTask = byTask;
  }

  const cachedReminders = () => [...myReminders.byTask.values()].flat();

  // Loads the user's pending reminders. A call during a load makes it load once more afterwards.
  function refreshMyReminders() {
    if (!remindersOn()) return Promise.resolve();
    myReminders.again = true;
    if (!myReminders.loading) {
      myReminders.loading = (async () => {
        while (myReminders.again) {
          myReminders.again = false;
          try {
            const res = await reminderRequest('GET', '');
            setReminderCache((Array.isArray(res.reminders) ? res.reminders : [])
              .filter((r) => r && typeof r.id === 'string' && typeof r.gorevId === 'string' && !Number.isNaN(Date.parse(r.zaman))));
            myReminders.loaded = true;
            myReminders.error = '';
          } catch (err) {
            myReminders.error = err.message;
          }
          remindersChanged();
        }
      })().finally(() => { myReminders.loading = null; });
    }
    return myReminders.loading;
  }

  function remindersChanged() {
    renderReminderDialogList();
    renderTaskReminders();
    refreshReminderIndicators();
  }

  // Redraws only the bell icons that changed, in place, so the board keeps its order and focus.
  // While the user is editing, it waits for the next refresh (or a full render picks them up).
  function refreshReminderIndicators() {
    const taskOf = (id) => data.tasks.find((t) => t.id === id);
    const bellOf = (node) => { const b = node.querySelector('.indicator-reminder'); return b ? b.title : ''; };
    const changed = [...document.querySelectorAll('#task-body tr[data-id], #board-view .card[data-id]')]
      .filter((node) => { const task = taskOf(node.dataset.id); return task && bellOf(node) !== reminderTooltip(task.id); });
    if (!changed.length || (cloud && isEditing())) return;
    for (const node of changed) {
      const task = taskOf(node.dataset.id);
      if (node.matches('tr')) {
        node.querySelector('.row-indicators').replaceChildren(...buildIndicators(task));
        continue;
      }
      const active = document.activeElement;
      const field = node.contains(active) ? (active.dataset.field || '') : null;
      const card = buildCard(task);
      node.replaceWith(card);
      if (field !== null) ((field && card.querySelector(`.card-field[data-field="${field}"]`)) || card).focus({ preventScroll: true });
    }
  }

  function reminderItem(r) {
    return el('li', { class: 'attach-item reminder-item' },
      el('span', { class: 'attach-icon' }, icon('bell')),
      el('span', { class: 'attach-info' },
        el('span', { class: 'reminder-when', textContent: reminderWhen(r.zaman) }),
        r.not ? el('span', { class: 'attach-meta', textContent: r.not, title: r.not }) : null),
      iconButton('trash', 'Hatırlatıcıyı sil', { class: 'btn btn-ghost btn-icon btn-sm btn-danger', onclick: () => deleteReminder(r) }));
  }

  function renderReminderDialogList() {
    if (!$('#reminder-dialog').open || !rem.taskId) return;
    const list = upcomingReminders(rem.taskId);
    $('#reminder-existing').hidden = !list.length;
    $('#reminder-list').replaceChildren(...list.map(reminderItem));
  }

  // Task details: the user's reminders for the open task (not for a new, unsaved one).
  function renderTaskReminders() {
    const field = $('#task-reminder-field');
    const task = editingTask;
    field.hidden = !remindersOn() || !task;
    if (field.hidden) return;
    const list = upcomingReminders(task.id);
    $('#task-reminder-list').replaceChildren(...list.map(reminderItem));
    const note = $('#task-reminder-note');
    if (myReminders.error) note.textContent = `Hatırlatıcılar yüklenemedi: ${myReminders.error}`;
    else if (!myReminders.loaded) note.textContent = 'Yükleniyor…';
    else note.textContent = list.length ? '' : 'Bu görev için hatırlatıcınız yok.';
    note.hidden = !note.textContent;
  }

  function setReminderError(text) {
    const box = $('#reminder-error');
    box.hidden = !text;
    box.textContent = text || '';
  }

  function setReminderBusy(busy) {
    rem.busy = busy;
    const submit = $('#reminder-form').querySelector('button[type=submit]');
    submit.disabled = busy;
    submit.querySelector('.spinner').hidden = !busy;
    submit.querySelector('.submit-label').textContent = busy ? 'Kaydediliyor…' : 'Kaydet';
  }

  // kind: hour (an hour from now, rounded up to 5 minutes) | tomorrow | monday (next Monday), 09:00.
  function quickReminderTime(kind) {
    const now = new Date();
    if (kind === 'hour') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
      d.setMinutes(Math.ceil((d.getMinutes() + 60) / 5) * 5);
      return d;
    }
    const days = kind === 'monday' ? ((8 - now.getDay()) % 7 || 7) : 1;
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9, 0);
  }

  function setReminderAt(d) {
    $('#reminder-date').value = localIso(d);
    $('#reminder-time').value = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    setReminderError('');
  }

  function updateReminderCounter() {
    const n = $('#reminder-note').value.length;
    const c = $('#reminder-note-count');
    c.textContent = `${n}/${REMINDER_NOTE_MAX}`;
    c.classList.toggle('is-limit', n >= REMINDER_NOTE_MAX);
  }

  function openReminderDialog(task) {
    if (!remindersOn()) return;
    rem.taskId = task.id;
    $('#reminder-dialog-subtitle').textContent = `${task.no ? `#${task.no} · ` : ''}${task.gorev || '(İsimsiz görev)'}`;
    const date = $('#reminder-date');
    const max = new Date();
    max.setDate(max.getDate() + REMINDER_MAX_DAYS);
    date.min = todayIso();
    date.max = localIso(max);
    setReminderAt(quickReminderTime('tomorrow'));
    $('#reminder-note').value = '';
    updateReminderCounter();
    $('#reminder-hint').textContent = `Hatırlatma, seçtiğiniz zamanda ${currentUser.email} adresinize mail olarak gönderilir.`;
    setReminderError('');
    setReminderBusy(false);
    $('#reminder-dialog').showModal();
    renderReminderDialogList();
    date.focus();
    refreshMyReminders().then(() => {
      if (myReminders.error && $('#reminder-dialog').open && rem.taskId === task.id) setReminderError(`Mevcut hatırlatıcılar yüklenemedi: ${myReminders.error}`);
    });
  }

  // From the reminder dialog, or from the task details when it isn't open.
  async function deleteReminder(r) {
    if (rem.busy || !confirm(`${reminderWhen(r.zaman)} hatırlatıcısı silinsin mi?`)) return;
    const inDialog = $('#reminder-dialog').open;
    if (inDialog) setReminderError('');
    try {
      await reminderRequest('DELETE', `/${encodeURIComponent(r.id)}`);
      setReminderCache(cachedReminders().filter((x) => x.id !== r.id));
      remindersChanged();
      toast('Hatırlatıcı silindi.');
    } catch (err) {
      if (inDialog) setReminderError(err.message);
      else alert(`Hatırlatıcı silinemedi: ${err.message}`);
    }
    refreshMyReminders();
  }

  async function saveReminder() {
    if (rem.busy) return;
    setReminderError('');
    const task = data.tasks.find((t) => t.id === rem.taskId);
    if (!task) { setReminderError('Görev bulunamadı; silinmiş olabilir.'); return; }
    if (cloud && !cloud.remote.tasks[task.id]) { setReminderError('Görev henüz kaydedilmedi. Birkaç saniye sonra tekrar deneyin.'); return; }
    const date = $('#reminder-date').value;
    const time = $('#reminder-time').value;
    if (!isIsoDate(date)) { setReminderError('Geçerli bir tarih seçin.'); $('#reminder-date').focus(); return; }
    if (!/^\d{2}:\d{2}/.test(time)) { setReminderError('Geçerli bir saat seçin.'); $('#reminder-time').focus(); return; }
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = time.split(':').map(Number);
    const at = new Date(y, m - 1, d, hh, mm);
    if (at.getTime() <= Date.now()) { setReminderError('Hatırlatma zamanı gelecekte olmalı.'); $('#reminder-time').focus(); return; }
    if (at.getTime() > Date.now() + REMINDER_MAX_DAYS * 86400000) { setReminderError('Hatırlatıcı en fazla 1 yıl sonrası için kurulabilir.'); $('#reminder-date').focus(); return; }
    const note = $('#reminder-note').value.trim().slice(0, REMINDER_NOTE_MAX);
    setReminderBusy(true);
    let res;
    try {
      res = await reminderRequest('POST', '', { task: task.id, zaman: at.toISOString(), ...(note ? { not: note } : {}) });
    } catch (err) {
      setReminderBusy(false);
      setReminderError(err.message);
      return;
    }
    setReminderBusy(false);
    $('#reminder-dialog').close();
    if (res.reminder && typeof res.reminder.id === 'string') {
      setReminderCache([...cachedReminders().filter((x) => x.id !== res.reminder.id), res.reminder]);
      remindersChanged();
    }
    toast(`Hatırlatıcı kuruldu: ${reminderWhen(at)}`);
    refreshMyReminders();
  }

  function setupReminderDialog() {
    const dlg = $('#reminder-dialog');
    $('#reminder-form').addEventListener('submit', (e) => { e.preventDefault(); saveReminder(); });
    dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { if (!rem.busy) dlg.close(); }));
    dlg.addEventListener('cancel', (e) => { if (rem.busy) e.preventDefault(); });
    dlg.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => setReminderAt(quickReminderTime(b.dataset.quick))));
    $('#reminder-note').addEventListener('input', updateReminderCounter);
    $('#reminder-date').addEventListener('input', () => setReminderError(''));
    $('#reminder-time').addEventListener('input', () => setReminderError(''));
    $('#btn-task-reminder').addEventListener('click', () => { if (editingTask) openReminderDialog(editingTask); });
    // Bells that changed while a dialog was open are drawn once focus is back on the board/list.
    const later = () => setTimeout(refreshReminderIndicators, 0);
    dlg.addEventListener('close', later);
    $('#task-dialog').addEventListener('close', later);
  }

  // ---------- Deep link (?gorev=No) ----------

  function openDeepLinkedTask() {
    const params = new URLSearchParams(location.search);
    if (!params.has('gorev')) return;
    const raw = params.get('gorev');
    const commentId = params.get('yorum');
    params.delete('gorev');
    params.delete('yorum');
    const qs = params.toString();
    history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
    const no = /^[1-9][0-9]{0,6}$/.test(raw) ? Number(raw) : null;
    const task = no ? data.tasks.find((t) => t.no === no) : null;
    comm.focusId = commentId && /^[\w-]{1,64}$/.test(commentId) ? commentId : null;
    if (task) {
      if (ui.view === 'settings') {
        ui.view = 'list';
        localStorage.setItem(VIEW_KEY, ui.view);
      }
      if (hierarchy && task.boardId && task.boardId !== activeBoardId()) {
        hierarchy.selectBoard(task.boardId);
      } else {
        render();
      }
      openTaskDialog(task);
    } else {
      toast(`#${raw} numaralı görev bulunamadı veya erişim yetkiniz yok.`);
    }
  }

  async function startCloud() {
    document.body.classList.add('cloud-mode');
    $('#cloud-bar').hidden = false;
    $('#storage-note').textContent = 'Veriler ekibin ortak bulut veritabanında saklanır ve her değişiklik otomatik kaydedilir.';
    try {
      cloud.store = window.TaskCloud.createStore(auth ? { ...config, getToken: (force) => auth.getToken(force) } : config);
    } catch (err) {
      setCloudStatus('error', err.message);
      $('#cloud-error').hidden = false;
      $('#cloud-error').textContent = err.message;
      return;
    }
    setCloudStatus('loading');
    await sync({ pull: true });
    setInterval(() => { if (document.visibilityState === 'visible') sync({ pull: true }); }, POLL_MS);
    window.addEventListener('focus', () => sync({ pull: true }));
    window.addEventListener('online', () => sync({ pull: true }));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync({ pull: true }); });
    document.addEventListener('focusout', () => setTimeout(() => { if (cloud.renderPending) renderWhenIdle(); }, 0));
    $('#task-dialog').addEventListener('close', () => { if (cloud.renderPending) renderWhenIdle(); });
    // The user's reminders (bell icons) follow the same polling.
    refreshMyReminders();
    setInterval(() => { if (document.visibilityState === 'visible') refreshMyReminders(); }, POLL_MS);
    window.addEventListener('beforeunload', (e) => {
      if (!leaving && hasPendingChanges()) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  // ---------- Sign-in ----------

  let leaving = false;

  // Signs out locally and reloads to the login screen (optionally with a message).
  function endSession(message, { clearCache = false } = {}) {
    if (leaving) return;
    leaving = true;
    auth.signOut();
    localStorage.removeItem(NOTIFY_KEY); // marks belong to this user's session
    if (clearCache) localStorage.removeItem(CLOUD_CACHE_KEY);
    if (message) sessionStorage.setItem(LOGIN_MESSAGE_KEY, message);
    location.reload();
  }

  function logout() {
    if (hasPendingChanges() && !confirm('Henüz kaydedilmemiş değişiklikler var. Çıkış yaparsanız bu değişiklikler kaybolur. Devam edilsin mi?')) return;
    endSession(null, { clearCache: true });
  }

  async function changePassword() {
    try {
      await auth.sendPasswordReset(auth.email);
      toast(`Şifre değiştirme bağlantısı ${auth.email} adresine gönderildi.`);
    } catch (err) {
      alert(`E-posta gönderilemedi: ${err.message}`);
    }
  }

  function renderUser() {
    const menu = $('#user-menu');
    menu.hidden = !auth || !auth.session;
    if (menu.hidden) return;
    const name = currentUser ? fullName(currentUser) : auth.email;
    const avatar = $('#user-avatar');
    setTone(avatar, toneFor('sahip', currentUser ? currentUser.kullaniciAdi : auth.email));
    avatar.textContent = initials(name);
    $('#user-name').textContent = name;
    $('#user-email').textContent = auth.email;
    $('#user-menu-name').textContent = name;
    $('#user-menu-email').textContent = auth.email;
    $('#btn-user-menu').title = `${name} (${auth.email})`;
    $('#btn-my-tasks').hidden = !currentUser;
  }

  function showLoginMessage(text, kind = 'error') {
    const box = $('#login-message');
    box.hidden = !text;
    box.textContent = text || '';
    box.className = `login-message is-${kind}`;
  }

  function setLoginBusy(busy) {
    const form = $('#login-form');
    const submit = form.querySelector('.login-submit');
    submit.disabled = busy;
    submit.querySelector('.spinner').hidden = !busy;
    submit.querySelector('.login-submit-label').textContent = busy ? 'Giriş yapılıyor…' : 'Giriş yap';
    $('#btn-forgot').disabled = busy;
    form.setAttribute('aria-busy', String(busy));
  }

  const looksLikeEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

  function showLogin() {
    document.body.classList.add('auth-locked');
    $('#login-screen').hidden = false;
    const message = sessionStorage.getItem(LOGIN_MESSAGE_KEY);
    sessionStorage.removeItem(LOGIN_MESSAGE_KEY);
    showLoginMessage(message);
    const form = $('#login-form');
    const field = (name) => form.elements[name];

    const toggle = form.querySelector('.password-toggle');
    toggle.addEventListener('click', () => {
      const show = field('password').type === 'password';
      field('password').type = show ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(show));
      const label = show ? 'Şifreyi gizle' : 'Şifreyi göster';
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
      toggle.querySelector('use').setAttribute('href', show ? '#i-eye-off' : '#i-eye');
    });

    $('#btn-forgot').addEventListener('click', async () => {
      const email = field('email').value.trim();
      if (!looksLikeEmail(email)) {
        showLoginMessage('Şifre sıfırlama bağlantısı için önce e-posta adresinizi girin.');
        field('email').focus();
        return;
      }
      setLoginBusy(true);
      try {
        await auth.sendPasswordReset(email);
        showLoginMessage(`Hesap kayıtlıysa ${email} adresine şifre sıfırlama bağlantısı gönderildi. Gelen kutunuzu (ve istenmeyen klasörünü) kontrol edin.`, 'info');
      } catch (err) {
        showLoginMessage(err.message);
      } finally {
        setLoginBusy(false);
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = field('email').value.trim();
      const password = field('password').value;
      field('email').setAttribute('aria-invalid', String(!looksLikeEmail(email)));
      field('password').setAttribute('aria-invalid', String(!password));
      if (!looksLikeEmail(email)) { showLoginMessage('Geçerli bir e-posta adresi girin.'); field('email').focus(); return; }
      if (!password) { showLoginMessage('Şifrenizi girin.'); field('password').focus(); return; }
      setLoginBusy(true);
      showLoginMessage('');
      try {
        await auth.signIn(email, password);
      } catch (err) {
        setLoginBusy(false);
        showLoginMessage(err.message);
        field('password').select();
        return;
      }
      await startApp({ justSignedIn: true });
      if (leaving) return;
      document.body.classList.remove('auth-locked');
      $('#login-screen').hidden = true;
      field('password').value = '';
      setLoginBusy(false);
    });

    field(field('email').value ? 'password' : 'email').focus();
  }

  // ?sifre=<token>: the link from the password e-mail (Azure sign-in).
  function showPasswordReset(token) {
    const params = new URLSearchParams(location.search);
    params.delete('sifre');
    const qs = params.toString();
    history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
    document.body.classList.add('auth-locked');
    $('#login-screen').hidden = false;
    $('#login-form').hidden = true;
    const form = $('#reset-form');
    form.hidden = false;
    const box = $('#reset-message');
    const show = (text, kind = 'error') => { box.hidden = !text; box.textContent = text || ''; box.className = `login-message is-${kind}`; };
    const busy = (on) => {
      const submit = form.querySelector('.login-submit');
      submit.disabled = on;
      submit.querySelector('.spinner').hidden = !on;
      submit.querySelector('.login-submit-label').textContent = on ? 'Kaydediliyor…' : 'Şifreyi kaydet';
    };
    $('#btn-reset-cancel').addEventListener('click', () => location.reload());
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = form.elements.password.value;
      const pw2 = form.elements.password2.value;
      if (pw.length < 6) { show('Şifre en az 6 karakter olmalı.'); form.elements.password.focus(); return; }
      if (pw !== pw2) { show('Şifreler aynı değil.'); form.elements.password2.focus(); return; }
      busy(true);
      show('');
      try {
        await auth.confirmPasswordReset(token, pw);
      } catch (err) {
        busy(false);
        show(err.message);
        return;
      }
      sessionStorage.setItem(LOGIN_NOTIFIED_KEY, '1');
      leaving = true;
      location.reload();
    });
    form.elements.password.focus();
  }

  async function startApp({ justSignedIn = false } = {}) {
    if (justSignedIn) loginNotified = true;
    if (auth) {
      auth.onSessionEnded((reason) => endSession(reason));
      applyDirectory();
      renderUser();
    }
    render();
    if (cloud) await startCloud();
    else openDeepLinkedTask();
  }

  // ---------- Event wiring ----------

  // Right-click menu on list rows and board cards, and on the empty area of a board column (where it
  // offers "Yeni Görev" in that column's status). The Görev text box keeps the browser's own menu
  // (copy/paste). Opens at the pointer, or under the focused element for Shift+F10 / the menu key.
  const taskMenu = { taskId: null, status: null, anchor: null, returnFocus: null, anchorTop: 0 };
  const taskMenuItems = () => [...$('#task-context-menu').querySelectorAll('[role="menuitem"]:not(:disabled):not([hidden])')];

  // target: { task } for a row/card, { status } for a board column.
  function openTaskMenu(target, anchor, x, y) {
    closeTaskMenu();
    closeCardPicker();
    const menu = $('#task-context-menu');
    const { task = null, status = null } = target;
    const scope = task ? 'task' : 'column';
    menu.querySelectorAll('[data-scope]').forEach((n) => { n.hidden = n.dataset.scope !== scope; });
    if (scope === 'column') {
      if (!myPerms().createTask) return;
    }
    if (task) {
      const perms = myPerms(task.boardId);
      const done = task.durum === DONE;
      $('#ctx-duplicate').hidden = !perms.createTask;
      const del = $('#ctx-delete');
      del.hidden = !perms.deleteTask;
      del.disabled = !perms.deleteTask || done;
      del.title = done ? 'Tamamlanan görevler silinemez' : '';
    }
    // Zaman Gir needs Aktiviteler (signed-in mode) and follows the same rule as the task details button.
    const time = $('#ctx-time');
    time.hidden = !task || !timesheet || !myPerms(task.boardId).timesheet;
    if (!time.hidden) {
      time.disabled = !timesheet.isSelectable(task);
      time.title = time.disabled ? '30 günden önce tamamlanan görevlere zaman girilemez' : '';
    }
    // Reminders are mailed by the Azure API to the signed-in team member.
    $('#ctx-reminder').hidden = !task || !remindersUrl || !currentUser;
    if (!taskMenuItems().length) return;
    Object.assign(taskMenu, { taskId: task ? task.id : null, status, anchor, returnFocus: document.activeElement, anchorTop: anchor.getBoundingClientRect().top });
    anchor.classList.add('is-context');
    menu.hidden = false;
    // Layout size: the opening animation scales the box, so getBoundingClientRect would be too small.
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const left = Math.min(x, window.innerWidth - width - 8);
    const top = y + height > window.innerHeight - 8 ? y - height : y;
    menu.style.left = `${Math.max(8, left)}px`;
    menu.style.top = `${Math.max(8, top)}px`;
    const items = taskMenuItems();
    if (items.length) items[0].focus();
  }

  function closeTaskMenu(restoreFocus = false) {
    const menu = $('#task-context-menu');
    if (menu.hidden) return;
    menu.hidden = true;
    if (taskMenu.anchor) taskMenu.anchor.classList.remove('is-context');
    const back = taskMenu.returnFocus;
    Object.assign(taskMenu, { taskId: null, status: null, anchor: null, returnFocus: null });
    if (restoreFocus && back && back.isConnected && typeof back.focus === 'function') back.focus();
    if (cloud && cloud.renderPending) renderWhenIdle();
  }

  function setupTaskContextMenu() {
    const menu = $('#task-context-menu');
    function onContextMenu(e) {
      if (e.target.closest('.gorev-input, .card-title-input')) return;
      let anchor = e.target.closest('tr[data-id], .card[data-id]');
      let target = null;
      if (anchor) {
        const task = data.tasks.find((t) => t.id === anchor.dataset.id);
        if (task) target = { task };
      } else {
        anchor = e.target.closest('.board-column[data-status]');
        if (anchor) target = { status: anchor.dataset.status };
      }
      if (!target) return;
      e.preventDefault();
      let x = e.clientX;
      let y = e.clientY;
      if (!x && !y) {
        const r = (e.target.closest('input, select, button, .card') || anchor).getBoundingClientRect();
        x = r.left + 8;
        y = r.bottom + 4;
      }
      openTaskMenu(target, anchor, x, y);
    }
    $('#task-body').addEventListener('contextmenu', onContextMenu);
    $('#board-view').addEventListener('contextmenu', onContextMenu);

    const run = (action) => () => {
      const task = data.tasks.find((t) => t.id === taskMenu.taskId);
      closeTaskMenu();
      if (task) action(task);
    };
    $('#ctx-duplicate').addEventListener('click', run(duplicateTask));
    $('#ctx-delete').addEventListener('click', run(deleteTask));
    $('#ctx-time').addEventListener('click', () => {
      const task = data.tasks.find((t) => t.id === taskMenu.taskId);
      // Restore focus first so the time dialog hands it back to the card/row when it closes.
      closeTaskMenu(true);
      if (task && timesheet) timesheet.openEntry({ taskId: task.id });
    });
    $('#ctx-reminder').addEventListener('click', () => {
      const task = data.tasks.find((t) => t.id === taskMenu.taskId);
      // Restore focus first so the dialog hands it back to the card/row when it closes.
      closeTaskMenu(true);
      if (task) openReminderDialog(task);
    });
    $('#ctx-new').addEventListener('click', () => {
      const { status } = taskMenu;
      closeTaskMenu();
      addTask(data.lists.durum.includes(status) ? { durum: status } : undefined);
    });
    menu.addEventListener('contextmenu', (e) => e.preventDefault());
    menu.addEventListener('keydown', (e) => {
      const all = taskMenuItems();
      const idx = all.indexOf(document.activeElement);
      const moves = { ArrowDown: idx + 1, ArrowUp: idx - 1, Home: 0, End: all.length - 1 };
      if (e.key in moves) {
        e.preventDefault();
        if (all.length) all[(moves[e.key] + all.length) % all.length].focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeTaskMenu(true);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        closeTaskMenu(true);
      }
    });
    document.addEventListener('mousedown', (e) => { if (!menu.contains(e.target)) closeTaskMenu(); }, true);
    // Scrolling closes the menu once the task has moved away from it (a scroll that was already
    // under way when the menu opened is ignored).
    window.addEventListener('scroll', () => {
      if (taskMenu.anchor && Math.abs(taskMenu.anchor.getBoundingClientRect().top - taskMenu.anchorTop) > 2) closeTaskMenu();
    }, true);
    window.addEventListener('resize', () => closeTaskMenu());
    window.addEventListener('blur', () => closeTaskMenu());
  }

  function setupMenu(menuSel, buttonSel, listSel) {
    const button = $(buttonSel);
    const list = $(listSel);
    const items = () => [...list.querySelectorAll('[role="menuitem"]')];
    const isOpen = () => !list.hidden;

    function open(focusIndex = 0) {
      list.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      const all = items();
      all[(focusIndex + all.length) % all.length].focus();
    }
    function close(returnFocus = false) {
      if (!isOpen()) return;
      list.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (returnFocus) button.focus();
    }

    button.addEventListener('click', () => (isOpen() ? close() : open()));
    button.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); open(0); }
      if (e.key === 'ArrowUp') { e.preventDefault(); open(-1); }
    });
    list.addEventListener('click', (e) => { if (e.target.closest('[role="menuitem"]')) close(true); });
    list.addEventListener('keydown', (e) => {
      const all = items();
      const idx = all.indexOf(document.activeElement);
      const moves = { ArrowDown: idx + 1, ArrowUp: idx - 1, Home: 0, End: all.length - 1 };
      if (e.key in moves) {
        e.preventDefault();
        all[(moves[e.key] + all.length) % all.length].focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        close(true);
      } else if (e.key === 'Tab') {
        close();
      }
    });
    document.addEventListener('click', (e) => { if (!e.target.closest(menuSel)) close(); });
  }

  function setupFilterMenus() {
    const controls = [...document.querySelectorAll('.filter-control[data-filter]')];
    const parts = (control) => ({ trigger: control.querySelector('.filter-trigger'), panel: control.querySelector('.filter-panel') });
    const boxes = (panel) => [...panel.querySelectorAll('input[type=checkbox]')];

    function close(control, returnFocus = false) {
      const { trigger, panel } = parts(control);
      if (panel.hidden) return;
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (control.dataset.filter === 'sahip') renderFilterOptions();
      if (returnFocus) trigger.focus();
    }
    function open(control, focusIndex = 0) {
      controls.forEach((c) => c !== control && close(c));
      const { trigger, panel } = parts(control);
      panel.hidden = false;
      panel.classList.remove('align-right');
      if (panel.getBoundingClientRect().right > document.documentElement.clientWidth - 8) panel.classList.add('align-right');
      trigger.setAttribute('aria-expanded', 'true');
      const all = boxes(panel);
      all[(focusIndex + all.length) % all.length]?.focus();
    }

    for (const control of controls) {
      const key = control.dataset.filter;
      const { trigger, panel } = parts(control);
      trigger.addEventListener('click', () => (panel.hidden ? open(control) : close(control)));
      trigger.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); open(control, 0); }
        if (e.key === 'ArrowUp') { e.preventDefault(); open(control, -1); }
      });
      panel.addEventListener('change', (e) => {
        const box = e.target;
        if (box.dataset.all) {
          ui.filters[key] = [];
        } else {
          ui.filters[key] = boxes(panel).filter((b) => b.checked && !b.dataset.all).map((b) => b.value);
        }
        syncFilterControl(key);
        resetPinned();
        renderView();
        renderSummary();
        updateFilterUi();
      });
      panel.addEventListener('keydown', (e) => {
        const all = boxes(panel);
        const idx = all.indexOf(document.activeElement);
        const moves = { ArrowDown: idx + 1, ArrowUp: idx - 1, Home: 0, End: all.length - 1 };
        if (e.key in moves) {
          e.preventDefault();
          all[(moves[e.key] + all.length) % all.length].focus();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          close(control, true);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          document.activeElement.click();
        }
      });
      control.addEventListener('focusout', (e) => { if (!control.contains(e.relatedTarget)) close(control); });
    }
    document.addEventListener('click', (e) => {
      controls.forEach((c) => { if (!c.contains(e.target)) close(c); });
    });
  }

  function setupHeader() {
    const header = $('#app-header');
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    // Sticky table headers sit right below the page header.
    const setHeight = () => document.documentElement.style.setProperty('--header-h', `${header.offsetHeight}px`);
    if (window.ResizeObserver) new ResizeObserver(setHeight).observe(header);
    setHeight();
  }

  // ---------- Sidebar ----------

  const SIDEBAR_KEY = 'taskManager.sidebar';
  const drawerQuery = window.matchMedia('(max-width: 768px)');
  const isDrawer = () => drawerQuery.matches;

  function setSidebarCollapsed(collapsed, remember = true) {
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    const btn = $('#btn-sidebar-collapse');
    btn.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'Menüyü genişlet' : 'Menüyü daralt';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    if (remember) localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded');
  }

  function openDrawer() {
    document.body.classList.add('sidebar-open');
    $('#sidebar-backdrop').hidden = false;
    $('#btn-nav').setAttribute('aria-expanded', 'true');
    ($('#sidebar .nav-item.active') || $('#sidebar .nav-item')).focus();
  }

  function closeDrawer(returnFocus = false) {
    if (!document.body.classList.contains('sidebar-open')) return;
    document.body.classList.remove('sidebar-open');
    $('#sidebar-backdrop').hidden = true;
    $('#btn-nav').setAttribute('aria-expanded', 'false');
    if (returnFocus) $('#btn-nav').focus();
  }

  function setupSidebar() {
    const stored = localStorage.getItem(SIDEBAR_KEY);
    // Without a saved choice, laptop-sized screens start with the compact rail so the table fits.
    setSidebarCollapsed(stored ? stored === 'collapsed' : window.innerWidth < 1400, false);
    $('#btn-sidebar-collapse').addEventListener('click', () => setSidebarCollapsed(!document.body.classList.contains('sidebar-collapsed')));
    $('#btn-nav').addEventListener('click', openDrawer);
    $('#btn-sidebar-close').addEventListener('click', () => closeDrawer(true));
    $('#sidebar-backdrop').addEventListener('click', () => closeDrawer(true));
    const sidebar = $('#sidebar');
    sidebar.addEventListener('keydown', (e) => {
      if (!isDrawer() || !document.body.classList.contains('sidebar-open')) return;
      if (e.key === 'Escape' && !sidebar.querySelector('.menu-list:not([hidden])')) {
        e.preventDefault();
        closeDrawer(true);
      } else if (e.key === 'Tab') {
        // Keep focus inside the open drawer.
        const items = [...sidebar.querySelectorAll('button:not([disabled])')].filter((b) => b.offsetParent !== null);
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    // Choosing a page or a menu action closes the drawer.
    sidebar.addEventListener('click', (e) => {
      if (isDrawer() && e.target.closest('.view-btn, .menu-item')) closeDrawer();
    });
    drawerQuery.addEventListener('change', () => closeDrawer());
  }

  const PAGE_TITLES = {
    list: ['Görevler', 'Liste'],
    board: ['Görevler', 'Board'],
    report: ['Görevler', 'Rapor'],
    'timesheet:entries': ['Aktiviteler', 'Girişler'],
    'timesheet:report': ['Aktiviteler', 'Rapor'],
    settings: ['Ayarlar', 'Görünüm ve listeler'],
  };

  function renderNav() {
    const tab = timesheet ? timesheet.tab() : 'entries';
    const key = ui.view === 'timesheet' ? `timesheet:${tab}` : ui.view;
    document.querySelectorAll('.view-btn').forEach((btn) => {
      const active = btn.dataset.view === ui.view && (!btn.dataset.tab || btn.dataset.tab === tab);
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    const [defaultSection, title] = PAGE_TITLES[key];
    const section = (ui.view === 'list' || ui.view === 'board' || ui.view === 'report') && hierarchy && hierarchy.structure
      ? hierarchy.breadcrumbText()
      : defaultSection;
    $('#page-section').textContent = section;
    $('#page-title').textContent = title;
    document.title = `${title} · ${section} – SkyTrack`;
    const perms = myPerms();
    const onTaskView = ui.view === 'list' || ui.view === 'board';
    const roBadge = $('#page-readonly-badge');
    if (roBadge) roBadge.hidden = !(onTaskView && hasActiveBoard() && !perms.createTask && !perms.editTask);
    $('#btn-add').hidden = !onTaskView || !hasActiveBoard() || !perms.createTask;
    $('#ts-add').hidden = ui.view !== 'timesheet' || !data.tasks.some((t) => timesheet && timesheet.isSelectable(t));
    const importBtn = $('#btn-import-json');
    if (importBtn) importBtn.hidden = !hasActiveBoard() || !perms.createTask;
  }

  function bindEvents() {
    $('#btn-add').addEventListener('click', () => addTask());
    setupSidebar();

    document.querySelectorAll('.view-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        if (ui.view === btn.dataset.view && (!tab || !timesheet || timesheet.tab() === tab)) return;
        ui.view = btn.dataset.view;
        localStorage.setItem(VIEW_KEY, ui.view);
        if (tab && timesheet) {
          timesheet.setTab(tab);
          localStorage.setItem(TS_TAB_KEY, tab);
        }
        resetPinned();
        renderView();
        renderSummary();
        updateFilterUi();
      });
    });

    $('#task-form').addEventListener('submit', saveTaskDialog);
    const gorevInput = $('#task-form').elements.gorev;
    gorevInput.addEventListener('input', updateTaskFormState);
    // In a new task dialog, Tab from the title jumps straight to the description editor (skipping close & toolbar buttons).
    gorevInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (editingTask || !richTasks || taskTab !== 'general' || !editorEditable()) return;
      e.preventDefault();
      placeCaret();
    });
    $('#task-form').elements.alan.addEventListener('change', (e) => { if (e.target.value) showAlanError(false); });
    gorevInput.addEventListener('blur', () => { if ($('#task-dialog').open && !gorevInput.value.trim()) showGorevError(true); });
    document.querySelectorAll('#task-dialog [data-close]').forEach((btn) => {
      btn.addEventListener('click', closeTaskDialog);
    });
    $('#task-dialog').addEventListener('cancel', (e) => { e.preventDefault(); closeTaskDialog(); });
    $('#task-dialog').addEventListener('close', () => { desc.token += 1; attach.token += 1; attach.taskId = null; comm.token += 1; comm.taskId = null; comm.editing = null; comm.focusId = null; closeMentions(); taskTimeToken += 1; taskTimeShown = null; });
    setupTaskTabs();
    setupEditor();
    setupImageDialog();
    setupAttachments();
    setupComments();
    if (!richTasks) document.body.classList.add('no-task-extras');
    $('#task-delete').addEventListener('click', async () => {
      if (editingTask && await deleteTask(editingTask)) $('#task-dialog').close();
    });
    $('#btn-task-time').addEventListener('click', () => {
      if (timesheet && editingTask) timesheet.openEntry({ taskId: editingTask.id });
    });
    if (window.TaskHierarchy) {
      hierarchy = window.TaskHierarchy.create({
        $, el, icon, iconButton, toast, uid, apiFetch, structureUrl,
        isCloud: () => !!structureUrl,
        tasks: () => data.tasks,
        lists: () => data.lists,
        saveLocal: () => { syncActiveBoardLists(); save(); },
        onContextChanged: (opts = {}) => {
          syncActiveBoardLists();
          ui.filters = emptyFilters();
          ui.due = null;
          if (opts.openView && ui.view === 'settings') {
            ui.view = 'list';
            localStorage.setItem(VIEW_KEY, ui.view);
          }
          resetPinned();
          render();
        },
        onStructureUpdated: () => {
          syncActiveBoardLists();
          if (cloud) {
            persistCloudCache();
            sync({ pull: true });
          }
          render();
        },
        openSettings: (key) => {
          ui.view = 'settings';
          localStorage.setItem(VIEW_KEY, ui.view);
          settingsUi.key = key || null;
          render();
        },
        openTasksWithFilter: (key, value) => showTasksWith(key, value),
        buildAvatar,
        toneFor,
        fullNameOf: (username) => (username ? displayName(username) : '—'),
      });
      if (structureUrl) {
        if (cachedStructure) hierarchy.setStructure(cachedStructure);
      } else {
        hierarchy.setStructure(data.hierarchy || window.TaskHierarchy.seedLocalStructure(data.lists));
      }
      syncActiveBoardLists();
    }
    if (timesheetEnabled) {
      $('#nav-group-timesheet').hidden = false;
      timesheet = window.TaskTimesheet.create({
        $, el, icon, iconButton, toast, uid, buildAvatar, toneFor, DONE, loadSheetJs, download,
        store: () => (cloud ? cloud.store : null),
        tasks: () => data.tasks,
        lists: () => data.lists,
        directory: () => activeOrgMembers(),
        me: () => myUsername(),
        fullNameOf: (username) => (username ? displayName(username) : '—'),
        openTask: (task) => {
          if (hierarchy && task.boardId && task.boardId !== activeBoardId()) hierarchy.selectBoard(task.boardId);
          openTaskDialog(task);
        },
        isVisible: () => ui.view === 'timesheet' && !document.body.classList.contains('auth-locked'),
        onEntriesChanged: (taskId) => {
          if ($('#task-dialog').open && editingTask && editingTask.id === taskId) loadTaskTime(editingTask);
        },
        scopeBoardIds: (scope) => (hierarchy ? hierarchy.scopeBoardIds(scope) : new Set([DEFAULT_BOARD_ID])),
        boardLabel: (bid) => (hierarchy ? hierarchy.boardLabel(bid) : ''),
        scopeLabels: () => scopeLabelsForReports(),
        canTimesheet: (bid) => myPerms(bid).timesheet,
        activeBoardId: () => activeBoardId(),
      });
      timesheet.setTab(localStorage.getItem(TS_TAB_KEY));
    }
    report = window.TaskReport.create({
      $, el, icon, buildAvatar, toneFor, DONE, loadSheetJs,
      tasks: () => data.tasks,
      lists: () => data.lists,
      fullNameOf: (name) => (name ? displayName(name) : '—'),
      isLoading: () => isInitialLoading(),
      scopeBoardIds: (scope) => (hierarchy ? hierarchy.scopeBoardIds(scope) : new Set([DEFAULT_BOARD_ID])),
      boardLabel: (bid) => (hierarchy ? hierarchy.boardLabel(bid) : ''),
      scopeLabels: () => scopeLabelsForReports(),
    });

    const searchInput = $('#search');
    if (attachmentsEnabled && commentsEnabled) {
      searchInput.placeholder = 'Görev, ek veya yorum ara…';
      searchInput.setAttribute('aria-label', 'Görev, ek veya yorum ara');
      searchInput.title = 'Görev adı, numara, alan, sahip, ek dosya adı ve yorumlarda arar';
    } else if (attachmentsEnabled) {
      searchInput.placeholder = 'Görev veya ek ara…';
      searchInput.setAttribute('aria-label', 'Görev veya ek ara');
      searchInput.title = 'Görev adı, numara, alan, sahip ve ek dosya adlarında arar';
    }
    searchInput.addEventListener('focus', () => ensureSearchIndex());
    searchInput.addEventListener('input', (e) => {
      ui.search = e.target.value;
      if (ui.search.trim()) ensureSearchIndex();
      resetPinned();
      renderView();
      renderSummary();
      updateFilterUi();
    });

    setupFilterMenus();

    $('#show-completed').addEventListener('change', (e) => {
      ui.showCompleted = e.target.checked;
      resetPinned();
      renderView();
      renderSummary();
      updateFilterUi();
    });

    $('#btn-clear-filters').addEventListener('click', () => {
      ui.search = '';
      ui.filters = emptyFilters();
      ui.due = null;
      ui.showCompleted = true;
      resetPinned();
      render();
      $('#search').focus();
    });

    document.querySelectorAll('th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (ui.sort.key === key) ui.sort.dir *= -1;
        else ui.sort = { key, dir: 1 };
        resetPinned();
        renderView();
        renderSortIndicators();
      });
    });

    $('#settings-view').addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && settingsUi.key && !e.defaultPrevented) {
        e.preventDefault();
        openSettingsDetail(null);
      }
    });

    $('#btn-export-json').addEventListener('click', exportJson);
    $('#btn-export-xlsx').addEventListener('click', exportXlsx);
    $('#btn-import-json').addEventListener('click', () => $('#file-import').click());
    $('#file-import').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) importJson(file);
      e.target.value = '';
    });
    setupMenu('#data-menu', '#btn-data-menu', '#data-menu-list');
    setupMenu('#user-menu', '#btn-user-menu', '#user-menu-list');
    setupTaskContextMenu();
    setupReminderDialog();
    setupUserDialog();
    setupCardPicker();
    $('#btn-logout').addEventListener('click', logout);
    $('#btn-change-password').addEventListener('click', changePassword);
    $('#btn-my-tasks').addEventListener('click', toggleMyTasks);
    setupHeader();

    // Keep multiple open tabs in sync.
    window.addEventListener('storage', (e) => {
      if (auth && e.key === auth.sessionKey) {
        // Signed in or out in another tab (token refreshes keep the same user).
        let email = '';
        try { email = e.newValue ? JSON.parse(e.newValue).email : ''; } catch (err) { /* ignore */ }
        if (email !== auth.email && !leaving) {
          if (email) sessionStorage.setItem(LOGIN_NOTIFIED_KEY, '1');
          leaving = true;
          location.reload();
        }
        return;
      }
      if (cloud && e.key === CLOUD_CACHE_KEY && e.newValue) {
        const prevCounts = new Map(data.tasks.map((t) => [t.id, [t.ekSayisi, t.yorumSayisi]]));
        const cache = loadCloudCache();
        data = cache.data;
        Object.assign(cloud, { remote: cache.remote, lastSyncAt: cache.lastSyncAt });
        if (auth) { setDirectory(cache.users); applyDirectory(); renderUser(); }
        renderWhenIdle();
        renderCloudStatus();
        if (cloud.ready) refreshDirtySearchBuckets(prevCounts);
        return;
      }
      if (!cloud && e.key === STORAGE_KEY) {
        data = load();
        render();
        if ($('#task-dialog').open) $('#task-dialog').close();
      }
    });
  }

  bindEvents();
  const resetToken = auth && auth.supportsReset ? new URLSearchParams(location.search).get('sifre') : null;
  const justSignedIn = !!sessionStorage.getItem(LOGIN_NOTIFIED_KEY);
  if (justSignedIn) sessionStorage.removeItem(LOGIN_NOTIFIED_KEY);
  if (resetToken) showPasswordReset(resetToken);
  else if (auth && !auth.session) showLogin();
  else startApp({ justSignedIn });
})();
