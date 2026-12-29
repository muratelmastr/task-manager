'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApi } = require('../src/lib/router');
const { memoryAdapter } = require('../src/lib/store');
const { hashPassword } = require('../src/lib/crypto');
const { userKey } = require('../src/lib/tree');
const { runDueReminders } = require('../src/lib/reminders');
const { runOverdueDigest } = require('../src/lib/overdue');
const {
  DEFAULT_ORG_ID,
  DEFAULT_WS_ID,
  DEFAULT_BOARD_ID,
  DEFAULT_ORG_NAME,
  DEFAULT_WS_NAME,
  DEFAULT_BOARD_NAME,
} = require('../src/lib/hierarchy');

const SECRET = 'test-secret-key-at-least-32-characters-long-12345';

async function setupLegacyApi() {
  const pwHash = await hashPassword('secret123');
  const today = new Date().toISOString().slice(0, 10);
  const gun = Math.floor(Date.now() / 86400000);

  const legacyDb = {
    users: {
      [userKey('admin@logosoft.com.tr')]: { ad: 'Murat', soyad: 'Elmas', kullaniciAdi: 'Murat', email: 'admin@logosoft.com.tr', sira: 1, yonetici: true },
      [userKey('ali@logosoft.com.tr')]: { ad: 'Ali', soyad: 'Veli', kullaniciAdi: 'Ali', email: 'ali@logosoft.com.tr', sira: 2 },
      [userKey('ayse@logosoft.com.tr')]: { ad: 'Ayşe', soyad: 'Yılmaz', kullaniciAdi: 'Ayse', email: 'ayse@logosoft.com.tr', sira: 3 },
    },
    lists: {
      alan: 'Skymate\nSkyBee\nCopilot',
      sahip: 'Murat\nAli\nAyse',
      durum: 'Başlanmadı\nDevam Ediyor\nTamamlandı',
      ortam: 'N/A\nTest\nProd',
    },
    tasks: {
      t1: {
        id: 't1',
        no: 1,
        gorev: 'Mevcut görev 1',
        alan: 'Skymate',
        sahip: 'Ali',
        durum: 'Devam Ediyor',
        ortam: 'Test',
        tamamlanmaTarihi: '2026-01-01',
        createdAt: '2026-01-01T08:00:00.000Z',
        updatedAt: '2026-01-01T08:00:00.000Z',
        createdBy: 'Murat',
        aciklamaVar: true,
        ekSayisi: 1,
        yorumSayisi: 1,
      },
    },
    taskNumbers: { '1': 't1' },
    details: { t1: { aciklama: '<p>Eski açıklama</p>', updatedAt: '2026-01-01T08:00:00.000Z', updatedBy: 'Murat' } },
    attachments: { t1: { f1: { ad: 'rapor.pdf', boyut: 1200, tur: 'application/pdf', yukleyen: 'Murat', yuklenmeTarihi: '2026-01-01T08:00:00.000Z', parca: 1 } } },
    files: { t1: { f1: { yukleyen: 'Murat' } } },
    comments: { t1: { c1: { yazan: 'Murat', metin: 'İlk yorum', tarih: '2026-01-01T09:00:00.000Z' } } },
    logs: { t1: { l1: { kim: 'Murat', tarih: '2026-01-01T08:00:00.000Z', tur: 'olustur' } } },
    timesheets: {
      ts1: { gorevId: 't1', kullanici: 'Ali', tarih: today, gun, saat: 2, not: 'Eski efor', gorevNo: 1, gorevAdi: 'Mevcut görev 1', alan: 'Skymate', createdAt: '2026-01-01T10:00:00.000Z', updatedAt: '2026-01-01T10:00:00.000Z' },
    },
  };

  const authInit = {
    users: {
      'admin@logosoft.com.tr': { hash: pwHash, ver: 1 },
      'ali@logosoft.com.tr': { hash: pwHash, ver: 1 },
      'ayse@logosoft.com.tr': { hash: pwHash, ver: 1 },
    },
  };

  const adapter = memoryAdapter({ 'db.json': legacyDb, 'auth.json': authInit });
  await adapter.putPart('t1', 'f1', '0', 'BASE64CHUNK');
  const sentMails = [];
  const createTransport = () => ({
    sendMail: async (m) => { sentMails.push(m); return { messageId: `m-${sentMails.length}` }; },
  });
  const api = createApi({
    adapter,
    secret: SECRET,
    appUrl: 'https://example.test/',
    mail: { smtp: { host: 'localhost', port: 465, user: 'u', pass: 'p' }, from: 'SkyTrack <noreply@example.test>', redirectTo: '' },
    createTransport,
  });

  async function req(method, path, body, token, queryStr = '') {
    const res = await api.handle({
      method,
      path,
      query: new URLSearchParams(queryStr),
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
  }

  async function login(email, password = 'secret123') {
    const r = await req('POST', 'auth/login', { email, password });
    assert.equal(r.status, 200, `login failed for ${email}: ${JSON.stringify(r.body)}`);
    return r.body.idToken;
  }

  return { api, adapter, sentMails, req, login, today, gun };
}

test('1. Lossless v1 -> v2 migration preserves all tasks, files, comments, logs, timesheets and permissions', async () => {
  const { req, login } = await setupLegacyApi();
  const adminToken = await login('admin@logosoft.com.tr');
  const aliToken = await login('ali@logosoft.com.tr');

  const st = await req('GET', 'structure', undefined, adminToken);
  assert.equal(st.status, 200);
  assert.equal(st.body.organizations.length, 1);
  assert.equal(st.body.organizations[0].id, DEFAULT_ORG_ID);
  assert.equal(st.body.organizations[0].ad, DEFAULT_ORG_NAME);
  assert.equal(st.body.workspaces[0].id, DEFAULT_WS_ID);
  assert.equal(st.body.workspaces[0].ad, DEFAULT_WS_NAME);
  assert.equal(st.body.boards[0].id, DEFAULT_BOARD_ID);
  assert.equal(st.body.boards[0].ad, DEFAULT_BOARD_NAME);
  assert.equal(st.body.boards[0].varsayilan, true);
  assert.deepEqual(st.body.boards[0].fields.alan.values, ['Skymate', 'SkyBee', 'Copilot']);
  assert.deepEqual(st.body.boards[0].fields.ortam.values, ['N/A', 'Test', 'Prod']);

  const tasksRes = await req('GET', 'db/tasks.json', undefined, aliToken);
  assert.equal(tasksRes.status, 200);
  assert.equal(tasksRes.body.t1.gorev, 'Mevcut görev 1');
  assert.equal(tasksRes.body.t1.boardId, DEFAULT_BOARD_ID);

  const detailRes = await req('GET', 'db/details/t1.json', undefined, aliToken);
  assert.equal(detailRes.body.aciklama, '<p>Eski açıklama</p>');

  const chunkRes = await req('GET', 'db/files/t1/f1/p/0.json', undefined, aliToken);
  assert.equal(chunkRes.body, 'BASE64CHUNK');

  const commentsRes = await req('GET', 'db/comments/t1.json', undefined, aliToken);
  assert.equal(commentsRes.body.c1.metin, 'İlk yorum');

  const logsRes = await req('GET', 'db/logs/t1.json', undefined, aliToken);
  assert.equal(logsRes.body.l1.tur, 'olustur');

  const tsRes = await req('GET', 'db/timesheets.json', undefined, aliToken);
  assert.equal(tsRes.body.ts1.saat, 2);
  assert.equal(tsRes.body.ts1.boardId, DEFAULT_BOARD_ID);
});

test('2. Granular permissions, wsAdmin, boardAdmin, inheritance & explicit board overrides', async () => {
  const { req, login, today, gun } = await setupLegacyApi();
  const adminToken = await login('admin@logosoft.com.tr');
  const aliToken = await login('ali@logosoft.com.tr');
  const ayseToken = await login('ayse@logosoft.com.tr');

  const wsMod = await req('POST', 'structure/workspaces', { orgId: DEFAULT_ORG_ID, ad: 'Modernwork', initialBoardAd: 'Proje 1' }, adminToken);
  assert.equal(wsMod.status, 201);
  const wsModId = wsMod.body.id;
  const proj1Id = wsMod.body.boardId;

  const proj2 = await req('POST', 'structure/boards', { workspaceId: wsModId, ad: 'Proje 2' }, adminToken);
  assert.equal(proj2.status, 201);
  const proj2Id = proj2.body.id;

  const wsAws = await req('POST', 'structure/workspaces', { orgId: DEFAULT_ORG_ID, ad: 'AWS', initialBoardAd: 'Infra' }, adminToken);
  assert.equal(wsAws.status, 201);
  const wsAwsId = wsAws.body.id;
  const infraId = wsAws.body.boardId;

  const p1Task = { id: 'p1t', boardId: proj1Id, gorev: 'Proje 1 işi', alan: 'Skymate', sahip: 'Ali', durum: 'Başlanmadı', createdBy: 'Murat', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z' };
  const p2Task = { id: 'p2t', boardId: proj2Id, gorev: 'Gizli Proje 2 işi', alan: 'Skymate', sahip: 'Murat', durum: 'Başlanmadı', createdBy: 'Murat', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z' };
  const awsTask = { id: 'awst', boardId: infraId, gorev: 'AWS gizli iş', alan: 'Skymate', sahip: 'Murat', durum: 'Başlanmadı', createdBy: 'Murat', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z' };
  assert.equal((await req('PUT', 'db/tasks/p1t.json', p1Task, adminToken)).status, 200);
  assert.equal((await req('PUT', 'db/tasks/p2t.json', p2Task, adminToken)).status, 200);
  assert.equal((await req('PUT', 'db/tasks/awst.json', awsTask, adminToken)).status, 200);
  assert.equal((await req('PUT', 'db/details/p2t.json', { aciklama: 'Gizli detay' }, adminToken)).status, 200);

  // Before granting Ali anything in Modernwork or AWS, Ali must NOT see Proje 1, Proje 2, or Infra
  let aliTasks = await req('GET', 'db/tasks.json', undefined, aliToken);
  assert.deepEqual(Object.keys(aliTasks.body).sort(), ['t1']);
  assert.equal((await req('GET', 'db/tasks/p2t.json', undefined, aliToken)).status, 403);
  assert.equal((await req('GET', 'db/details/p2t.json', undefined, aliToken)).status, 403);

  // Make Ayşe a Workspace Admin of Modernwork ONLY
  assert.equal((await req('PUT', `structure/workspaces/${wsModId}/permissions/ayse@logosoft.com.tr`, { perms: { wsAdmin: true } }, adminToken)).status, 200);

  // Ayşe can create a 3rd board in Modernwork, CANNOT create a board in AWS, CANNOT create a workspace
  const urun1 = await req('POST', 'structure/boards', { workspaceId: wsModId, ad: 'Ürün 1' }, ayseToken);
  assert.equal(urun1.status, 201);
  const urun1Id = urun1.body.id;
  assert.equal((await req('POST', 'structure/boards', { workspaceId: wsAwsId, ad: 'Yasak Board' }, ayseToken)).status, 403);
  assert.equal((await req('POST', 'structure/workspaces', { orgId: DEFAULT_ORG_ID, ad: 'Yasak WS' }, ayseToken)).status, 403);

  // Ayşe grants Ali workspace-level granular flags: view + createTask + editTask + comment + timesheet (NO deleteTask)
  assert.equal((await req('PUT', `structure/workspaces/${wsModId}/permissions/ali@logosoft.com.tr`, {
    perms: { view: true, createTask: true, editTask: true, comment: true, timesheet: true },
  }, ayseToken)).status, 200);

  // On Proje 2, Ayşe explicitly HIDES the board from Ali ({ view: false })
  assert.equal((await req('PUT', `structure/boards/${proj2Id}/permissions/ali@logosoft.com.tr`, {
    perms: { view: false },
  }, ayseToken)).status, 200);

  // On Ürün 1, Ayşe restricts Ali to view + comment + timesheet only (override createTask: false, editTask: false)
  assert.equal((await req('PUT', `structure/boards/${urun1Id}/permissions/ali@logosoft.com.tr`, {
    perms: { createTask: false, editTask: false },
  }, ayseToken)).status, 200);

  const u1Task = { id: 'u1t', boardId: urun1Id, gorev: 'Ürün 1 işi', alan: 'Skymate', sahip: 'Ayse', durum: 'Başlanmadı', createdBy: 'Ayse', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z' };
  assert.equal((await req('PUT', 'db/tasks/u1t.json', u1Task, ayseToken)).status, 200);

  aliTasks = await req('GET', 'db/tasks.json', undefined, aliToken);
  assert.deepEqual(Object.keys(aliTasks.body).sort(), ['p1t', 't1', 'u1t']);
  assert.equal((await req('GET', 'db/tasks/p2t.json', undefined, aliToken)).status, 403);

  // Ali can edit p1t on Proje 1, CANNOT delete p1t (no deleteTask)
  assert.equal((await req('PUT', 'db/tasks/p1t.json', { ...p1Task, gorev: 'Proje 1 güncellendi' }, aliToken)).status, 200);
  assert.equal((await req('DELETE', 'db/tasks/p1t.json', undefined, aliToken)).status, 403);

  // On Ürün 1: Ali CANNOT edit u1t, CANNOT create task, CAN comment (and sync yorumSayisi), CAN log timesheet
  assert.equal((await req('PUT', 'db/tasks/u1t.json', { ...u1Task, gorev: 'Yetkisiz düzenleme' }, aliToken)).status, 403);
  assert.equal((await req('PUT', 'db/tasks/u1new.json', { ...u1Task, id: 'u1new', gorev: 'Yetkisiz yeni' }, aliToken)).status, 403);
  assert.equal((await req('PUT', 'db/comments/u1t/c1.json', { yazan: 'Ali', metin: 'Güzel görünüyor', tarih: '2026-02-02T10:00:00Z' }, aliToken)).status, 200);
  assert.equal((await req('PATCH', 'db/.json', { 'tasks/u1t/yorumSayisi': 1, 'tasks/u1t/updatedAt': '2026-02-02T10:00:00Z' }, aliToken)).status, 200);
  assert.equal((await req('PUT', 'db/timesheets/ts_u1.json', {
    boardId: urun1Id, gorevId: 'u1t', kullanici: 'Ali', tarih: today, gun, saat: 1.5, gorevAdi: 'Ürün 1 işi', alan: 'Skymate',
  }, aliToken)).status, 200);

  // Make Ali boardAdmin on Proje 1 ONLY: can rename Proje 1, CANNOT rename Modernwork or delete Proje 1
  assert.equal((await req('PUT', `structure/boards/${proj1Id}/permissions/ali@logosoft.com.tr`, { perms: { boardAdmin: true } }, ayseToken)).status, 200);
  assert.equal((await req('PATCH', `structure/boards/${proj1Id}`, { ad: 'Proje 1 (v2)' }, aliToken)).status, 200);
  assert.equal((await req('PATCH', `structure/workspaces/${wsModId}`, { ad: 'Hacked' }, aliToken)).status, 403);
  assert.equal((await req('DELETE', `structure/boards/${proj1Id}`, undefined, aliToken)).status, 403);

  // Delete protection: Ayşe cannot delete Proje 1 while it has tasks
  assert.equal((await req('DELETE', `structure/boards/${proj1Id}`, undefined, ayseToken)).status, 409);
});

test('3. Scoped parametric fields & lists (org / workspace / board enablement & valueScope)', async () => {
  const { req, login } = await setupLegacyApi();
  const adminToken = await login('admin@logosoft.com.tr');
  const ayseToken = await login('ayse@logosoft.com.tr');

  const wsMod = await req('POST', 'structure/workspaces', { orgId: DEFAULT_ORG_ID, ad: 'Modernwork', initialBoardAd: 'Proje 1' }, adminToken);
  const wsModId = wsMod.body.id;
  const proj1Id = wsMod.body.boardId;
  const proj2Id = (await req('POST', 'structure/boards', { workspaceId: wsModId, ad: 'Proje 2' }, adminToken)).body.id;

  await req('PUT', `structure/workspaces/${wsModId}/permissions/ayse@logosoft.com.tr`, { perms: { wsAdmin: true } }, adminToken);

  // 1) "Ortam sadece şu boardlarda geçerli olsun" -> only DEFAULT_BOARD_ID & proj1Id
  const ortRes = await req('PUT', `structure/orgs/${DEFAULT_ORG_ID}/parametric/ortam`, {
    enabledMode: 'boards',
    boardIds: [DEFAULT_BOARD_ID, proj1Id],
    valueScope: 'board',
  }, adminToken);
  assert.equal(ortRes.status, 200);

  // 2) "Alan sadece Modernwork workspace'inde geçerli olsun" + workspace-scoped list
  const alanRes = await req('PUT', `structure/orgs/${DEFAULT_ORG_ID}/parametric/alan`, {
    enabledMode: 'workspaces',
    workspaceIds: [wsModId],
    valueScope: 'workspace',
  }, adminToken);
  assert.equal(alanRes.status, 200);

  // 3) "Durum tüm şirket için geçerli olsun" (locked to org)
  const durRes = await req('PUT', `structure/orgs/${DEFAULT_ORG_ID}/parametric/durum`, {
    valueScope: 'org',
  }, adminToken);
  assert.equal(durRes.status, 200);

  const st = await req('GET', 'structure', undefined, adminToken);
  const bDef = st.body.boards.find((b) => b.id === DEFAULT_BOARD_ID);
  const bP1 = st.body.boards.find((b) => b.id === proj1Id);
  const bP2 = st.body.boards.find((b) => b.id === proj2Id);

  assert.equal(bDef.fields.ortam.enabled, true);
  assert.equal(bP1.fields.ortam.enabled, true);
  assert.equal(bP2.fields.ortam.enabled, false);

  assert.equal(bDef.fields.alan.enabled, false);
  assert.equal(bP1.fields.alan.enabled, true);
  assert.equal(bP2.fields.alan.enabled, true);

  // Ayşe (wsAdmin) CANNOT edit org-locked durum at workspace or board level
  assert.equal((await req('PUT', `structure/workspaces/${wsModId}/lists/durum`, { values: ['Açık', 'Tamamlandı'] }, ayseToken)).status, 403);
  assert.equal((await req('PUT', `structure/boards/${proj1Id}/lists/durum`, { values: ['Açık', 'Tamamlandı'] }, ayseToken)).status, 403);

  // Ayşe CAN edit Modernwork's workspace-level Alan list & rename atomically updates tasks in Modernwork
  assert.equal((await req('PUT', `structure/workspaces/${wsModId}/lists/alan`, { values: ['M365', 'Teams', 'Intune'] }, ayseToken)).status, 200);
  assert.equal((await req('PUT', 'db/tasks/m1.json', { id: 'm1', boardId: proj1Id, gorev: 'Teams kurulum', alan: 'Teams', sahip: 'Ayse', durum: 'Başlanmadı', createdBy: 'Ayse' }, ayseToken)).status, 200);

  // Deleting 'Teams' while used by m1 must fail with 409
  assert.equal((await req('PUT', `structure/workspaces/${wsModId}/lists/alan`, { values: ['M365', 'Intune'] }, ayseToken)).status, 409);

  // Renaming 'Teams' -> 'MS Teams' updates m1 atomically
  assert.equal((await req('PUT', `structure/workspaces/${wsModId}/lists/alan`, { rename: { from: 'Teams', to: 'MS Teams' } }, ayseToken)).status, 200);
  const m1After = await req('GET', 'db/tasks/m1.json', undefined, ayseToken);
  assert.equal(m1After.body.alan, 'MS Teams');

  // Board-level Ortam list edit works on Proje 1 without changing Ana Board
  assert.equal((await req('PUT', `structure/boards/${proj1Id}/lists/ortam`, { values: ['N/A', 'Dev', 'Stage', 'Canlı'] }, ayseToken)).status, 200);
  const st2 = await req('GET', 'structure', undefined, ayseToken);
  assert.deepEqual(st2.body.boards.find((b) => b.id === proj1Id).fields.ortam.values, ['N/A', 'Dev', 'Stage', 'Canlı']);
  assert.deepEqual(st2.body.boards.find((b) => b.id === DEFAULT_BOARD_ID).fields.ortam.values, ['N/A', 'Test', 'Prod']);
});

test('4. Multi-org isolation: separate companies cannot see each other users, tasks, or structure', async () => {
  const { req, login } = await setupLegacyApi();
  const sysToken = await login('admin@logosoft.com.tr');
  const aliToken = await login('ali@logosoft.com.tr');

  const org2 = await req('POST', 'structure/orgs', { ad: 'Acme Corp', workspaceAd: 'Engineering', boardAd: 'Sprint' }, sysToken);
  assert.equal(org2.status, 201);
  const acmeId = org2.body.id;
  const acmeBoardId = org2.body.structure.boards.find((b) => b.orgId === acmeId).id;

  const acmeUser = await req('POST', 'users', {
    orgId: acmeId,
    orgRole: 'admin',
    email: 'ceo@acme.test',
    ad: 'Jane',
    soyad: 'Doe',
    kullaniciAdi: 'Jane',
    sifreYontemi: 'belirle',
    sifre: 'acme1234',
  }, sysToken);
  assert.equal(acmeUser.status, 201);
  const janeToken = await login('ceo@acme.test', 'acme1234');

  assert.equal((await req('PUT', 'db/tasks/acme1.json', {
    id: 'acme1', boardId: acmeBoardId, gorev: 'Acme secret roadmap', alan: 'Genel', sahip: 'Jane', durum: 'Başlanmadı', createdBy: 'Jane',
  }, janeToken)).status, 200);

  const janeStruct = await req('GET', 'structure', undefined, janeToken);
  assert.deepEqual(janeStruct.body.organizations.map((o) => o.id), [acmeId]);
  const janeTasks = await req('GET', 'db/tasks.json', undefined, janeToken);
  assert.deepEqual(Object.keys(janeTasks.body), ['acme1']);
  const janeUsers = await req('GET', 'db/users.json', undefined, janeToken);
  assert.ok(!janeUsers.body[userKey('ali@logosoft.com.tr')]);

  assert.equal((await req('POST', 'structure/orgs', { ad: 'Rogue Org' }, janeToken)).status, 403);
  assert.equal((await req('PATCH', `structure/orgs/${DEFAULT_ORG_ID}`, { ad: 'Hacked' }, janeToken)).status, 403);

  const aliTasks = await req('GET', 'db/tasks.json', undefined, aliToken);
  assert.ok(!aliTasks.body.acme1);
  const aliUsers = await req('GET', 'db/users.json', undefined, aliToken);
  assert.ok(!aliUsers.body[userKey('ceo@acme.test')]);
});

test('5. Notifications, reminders, and overdue digest enforce board permissions & include board label', async () => {
  const { api, sentMails, req, login } = await setupLegacyApi();
  const adminToken = await login('admin@logosoft.com.tr');
  const aliToken = await login('ali@logosoft.com.tr');

  const wsSec = await req('POST', 'structure/workspaces', { orgId: DEFAULT_ORG_ID, ad: 'Gizli WS', initialBoardAd: 'Gizli Board' }, adminToken);
  const secretBoardId = wsSec.body.boardId;
  await req('PUT', 'db/tasks/sec1.json', {
    id: 'sec1', no: 99, boardId: secretBoardId, gorev: 'Gizli görev', alan: 'Skymate', sahip: 'Ali', durum: 'Devam Ediyor', tamamlanmaTarihi: '2026-01-01', createdBy: 'Murat',
  }, adminToken);
  await req('PUT', 'db/comments/sec1/cm1.json', { yazan: 'Murat', metin: 'Merhaba @Ali @Ayse', tarih: '2026-02-01T10:00:00Z' }, adminToken);

  const assignSkip = await req('POST', 'assignment-notify', { task: 'sec1' }, adminToken);
  assert.equal(assignSkip.body.status, 'skipped');
  assert.equal(assignSkip.body.reason, 'owner-no-access');

  const commSkip = await req('POST', 'comment-notify', { task: 'sec1', comment: 'cm1' }, adminToken);
  assert.equal(commSkip.body.status, 'skipped');
  assert.equal(commSkip.body.reason, 'nobody');

  const remDenied = await req('POST', 'reminders', { task: 'sec1', zaman: new Date(Date.now() + 3600000).toISOString() }, aliToken);
  assert.equal(remDenied.status, 403);

  const remOk = await req('POST', 'reminders', { task: 't1', zaman: new Date(Date.now() + 60000).toISOString(), not: 'Kontrol et' }, aliToken);
  assert.equal(remOk.status, 200);
  await req('PUT', `structure/boards/${DEFAULT_BOARD_ID}/permissions/ali@logosoft.com.tr`, { perms: { view: false } }, adminToken);
  const remReport = await runDueReminders({
    doc: api.doc,
    remindersDoc: api.remindersDoc,
    mail: { smtp: { host: 'localhost', port: 465, user: 'u', pass: 'p' }, from: 'SkyTrack <noreply@example.test>', redirectTo: '' },
    appUrl: 'https://example.test/',
    now: () => Date.now() + 120000,
  });
  assert.equal(remReport.sent.length, 0);
  assert.equal(remReport.dropped[0].reason, 'no-access');

  await req('PUT', `structure/boards/${DEFAULT_BOARD_ID}/permissions/ali@logosoft.com.tr`, { perms: { view: true } }, adminToken);
  const overdueReport = await runOverdueDigest({
    doc: api.doc,
    jobsDoc: { get: async () => ({ value: {} }), update: async () => ({}) },
    mail: { smtp: { host: 'localhost', port: 465, user: 'u', pass: 'p' }, from: 'SkyTrack <noreply@example.test>', redirectTo: '' },
    appUrl: 'https://example.test/',
    createTransport: () => ({ sendMail: async (m) => { sentMails.push(m); return { messageId: 'ov-1' }; } }),
  }, { force: true });
  assert.equal(overdueReport.sent.length, 1);
  assert.equal(overdueReport.sent[0].email, 'ali@logosoft.com.tr');
  assert.equal(overdueReport.sent[0].tasks.length, 1);
  assert.ok(sentMails[sentMails.length - 1].html.includes('AI &amp; Digital Solutions / Ana Board'));
  assert.ok(!sentMails[sentMails.length - 1].html.includes('Gizli görev'));
});

test('6. New task with description (pre-task /details write) works for creators and is blocked for read-only users', async () => {
  const { req, login } = await setupLegacyApi();
  const adminToken = await login('admin@logosoft.com.tr');
  const aliToken = await login('ali@logosoft.com.tr');
  const ayseToken = await login('ayse@logosoft.com.tr');

  // Restrict Ayşe to view-only on Ana Board (cannot create tasks anywhere)
  assert.equal((await req('PUT', `structure/boards/${DEFAULT_BOARD_ID}/permissions/ayse@logosoft.com.tr`, { perms: { view: true } }, adminToken)).status, 200);

  // Admin writes /details/new-task-1 BEFORE /tasks/new-task-1 exists (exact browser saveTaskDialog flow)
  assert.equal((await req('GET', 'db/details/new-task-1.json', undefined, adminToken)).status, 200);
  assert.equal((await req('PUT', 'db/details/new-task-1.json', {
    aciklama: '<p>Yeni görev açıklaması</p>',
    updatedAt: '2026-12-29T17:00:00.000Z',
    updatedBy: 'Murat',
  }, adminToken)).status, 200);

  // Caller can re-read their own pending detail before the task is pushed; others cannot
  assert.equal((await req('GET', 'db/details/new-task-1.json', undefined, adminToken)).status, 200);
  assert.equal((await req('GET', 'db/details/new-task-1.json', undefined, aliToken)).status, 403);
  assert.equal((await req('PUT', 'db/details/new-task-1.json', {
    aciklama: '<p>Başkası ezemez</p>',
    updatedAt: '2026-12-29T17:01:00.000Z',
    updatedBy: 'Ali',
  }, aliToken)).status, 403);

  // Then client claims number & pushes the new task atomically (exact tryClaimNumbers flow)
  const patchRes = await req('PATCH', 'db/.json', {
    'taskNumbers/2': 'new-task-1',
    'tasks/new-task-1': {
      id: 'new-task-1',
      boardId: DEFAULT_BOARD_ID,
      gorev: 'Açıklamalı yeni görev',
      alan: 'Skymate',
      sahip: 'Ali',
      durum: 'Başlanmadı',
      tamamlanmaTarihi: '',
      createdAt: '2026-12-29T17:00:01.000Z',
      updatedAt: '2026-12-29T17:00:01.000Z',
      createdBy: 'Murat',
      no: 2,
      aciklamaVar: true,
    },
  }, adminToken);
  assert.equal(patchRes.status, 200);

  // Read-only user (Ayşe) CANNOT write a pre-task detail
  assert.equal((await req('PUT', 'db/details/ayse-blocked.json', {
    aciklama: '<p>Yetkisiz</p>',
    updatedAt: '2026-12-29T17:02:00.000Z',
    updatedBy: 'Ayse',
  }, ayseToken)).status, 403);
});
