#!/usr/bin/env node
'use strict';

// 画像上云自检：userProfile 云函数 + services/api.js 端点接线 + services/profile.js 服务层。
// 做法：用 Module._load 桩掉 wx-server-sdk（假 db + 假 OPENID），真实调用云函数 exports.main；
// api.js / profile.js 用桩模块走真实 require 路径，锁住路由与 normalize 口径。
// 运行：node scripts/verify_dongao_profile_cloud.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const FN_DIR = path.join(ROOT, 'cloudfunctions', 'userProfile');
const INDEX_PATH = path.join(FN_DIR, 'index.js');
const API_PATH = path.join(ROOT, 'miniprogram', 'services', 'api.js');
const SERVICE_PATH = path.join(ROOT, 'miniprogram', 'services', 'profile.js');
const SELF_PATH = path.join(ROOT, 'scripts', 'verify_dongao_profile_cloud.js');

const OPENID = 'openid-verify-profile';
const COLLECTION = 'userProfiles';
const DAY_MS = 24 * 60 * 60 * 1000;
const TTL_MS = 7 * DAY_MS;
const ANSWERED_AT = 1731931200000;
const CR = String.fromCharCode(13);

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

// === 假 db（userProfiles 集合） ===

const dbState = {
  docs: Object.create(null),
  nextId: 1,
  collectionExists: true,
  missingMode: 'errcode',
  createCollectionCalls: 0,
  createdCollections: [],
  createCollectionThrows: false,
  serverDateCalls: 0,
  reads: 0,
  writes: 0,
  adds: 0,
  updates: 0,
  fail: '',
  permissionDenied: false,
  collections: [],
};

function resetDb() {
  dbState.docs = Object.create(null);
  dbState.nextId = 1;
  dbState.collectionExists = true;
  dbState.missingMode = 'errcode';
  dbState.createCollectionCalls = 0;
  dbState.createdCollections = [];
  dbState.createCollectionThrows = false;
  dbState.serverDateCalls = 0;
  dbState.reads = 0;
  dbState.writes = 0;
  dbState.adds = 0;
  dbState.updates = 0;
  dbState.fail = '';
  dbState.permissionDenied = false;
  dbState.collections = [];
}

function allDocs() {
  return Object.keys(dbState.docs).map(function (id) { return clone(dbState.docs[id]); });
}

function missingCollectionError() {
  if (dbState.missingMode === 'message') {
    // 有的环境只给 message 不给 errCode，两种表现都要认。
    return new Error('collection.get:fail database collection not exists. Please check your collection name');
  }
  const error = new Error('database collection not exists');
  error.errCode = -502005;
  return error;
}

function maybeThrow(operation) {
  if (dbState.fail === operation || dbState.fail === 'all') {
    throw new Error('mock db failure: ' + operation);
  }
  if (dbState.permissionDenied) {
    throw new Error('permission denied: ' + COLLECTION);
  }
  if (!dbState.collectionExists) {
    throw missingCollectionError();
  }
}

function matchDocs(query) {
  const keys = Object.keys(query || {});
  return Object.keys(dbState.docs)
    .map(function (id) { return dbState.docs[id]; })
    .filter(function (doc) {
      return keys.every(function (key) { return doc[key] === query[key]; });
    });
}

function createQueryRef(query) {
  const ref = {
    limit: function () { return ref; },
    get: async function () {
      maybeThrow('query');
      dbState.reads += 1;
      return { data: matchDocs(query).map(function (doc) { return clone(doc); }) };
    },
    remove: async function () {
      maybeThrow('query');
      dbState.writes += 1;
      const rows = matchDocs(query);
      rows.forEach(function (doc) { delete dbState.docs[doc._id]; });
      return { stats: { removed: rows.length } };
    },
  };
  return ref;
}

function createCollectionRef(name) {
  return {
    where: function (query) { return createQueryRef(query); },
    add: async function (payload) {
      maybeThrow('add');
      dbState.writes += 1;
      dbState.adds += 1;
      const data = clone((payload && payload.data) || {});
      const id = data._id || ('doc-' + dbState.nextId);
      dbState.nextId += 1;
      data._id = id;
      dbState.docs[id] = data;
      return { _id: id };
    },
    doc: function (id) {
      return {
        get: async function () {
          maybeThrow('query');
          dbState.reads += 1;
          if (!dbState.docs[id]) throw new Error('document.get:fail document does not exist');
          return { data: clone(dbState.docs[id]) };
        },
        update: async function (payload) {
          maybeThrow('update');
          dbState.writes += 1;
          dbState.updates += 1;
          if (!dbState.docs[id]) throw new Error('document.update:fail document does not exist');
          Object.assign(dbState.docs[id], clone((payload && payload.data) || {}));
          return { stats: { updated: 1 } };
        },
        remove: async function () {
          maybeThrow('remove');
          dbState.writes += 1;
          if (!dbState.docs[id]) return { stats: { removed: 0 } };
          delete dbState.docs[id];
          return { stats: { removed: 1 } };
        },
      };
    },
  };
}

const fakeDb = {
  serverDate: function () {
    dbState.serverDateCalls += 1;
    return { __serverDate: 'mock' };
  },
  createCollection: async function (name) {
    dbState.createCollectionCalls += 1;
    dbState.createdCollections.push(name);
    if (dbState.createCollectionThrows) {
      // 并发创建的真实表现：报 already exists，但集合此时其实已经建好了，重试应当成功。
      dbState.collectionExists = true;
      throw new Error('createCollection:fail collection already exists');
    }
    dbState.collectionExists = true;
    return { ok: true };
  },
  collection: function (name) {
    dbState.collections.push(name);
    return createCollectionRef(name);
  },
};

// === 假 wx-server-sdk / api 桩 ===

let wxContextState = { OPENID: OPENID };

const fakeCloud = {
  DYNAMIC_CURRENT_ENV: 'dynamic-env',
  init: function () {},
  database: function () { return fakeDb; },
  getWXContext: function () { return wxContextState; },
};

const apiState = { calls: [], response: null };
const fakeConfig = {
  apiBaseUrl: '',
  apiPrefix: '/api/v1',
  requestTimeout: 10000,
  useCloudMediaStorage: true,
  useCloudWalkStorage: true,
};
const fakeCloudModule = {
  callCloud: function (name, data) {
    apiState.calls.push({ name: name, data: data });
    return Promise.resolve(apiState.response);
  },
  uploadToCloud: function () { throw new Error('uploadToCloud 不应被调用'); },
};

const profileState = { calls: [], response: null, reject: false };
const fakeApiModule = {
  callApi: function (name, data) {
    profileState.calls.push({ name: name, data: data });
    if (profileState.reject) return Promise.reject(new Error('mock network down'));
    return Promise.resolve(profileState.response);
  },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  const parentPath = parent && parent.filename ? parent.filename : '';
  if (request === 'wx-server-sdk') return fakeCloud;
  if (parentPath === API_PATH && request === '../utils/config') return fakeConfig;
  if (parentPath === API_PATH && request === './cloud') return fakeCloudModule;
  if (parentPath === SERVICE_PATH && request === './api') return fakeApiModule;
  return originalLoad.call(this, request, parent, isMain);
};

const userProfile = require(INDEX_PATH);
const api = require(API_PATH);
const profileService = require(SERVICE_PATH);

// === 测试工具 ===

const checks = [];

function check(name, fn) {
  try {
    fn();
  } catch (error) {
    console.error('FAIL ' + name);
    throw error;
  }
  checks.push(name);
  console.log('ok   ' + name);
}

async function checkAsync(name, fn) {
  try {
    await fn();
  } catch (error) {
    console.error('FAIL ' + name);
    throw error;
  }
  checks.push(name);
  console.log('ok   ' + name);
}

function resetAll() {
  resetDb();
  wxContextState = { OPENID: OPENID };
  apiState.calls = [];
  apiState.response = null;
  profileState.calls = [];
  profileState.response = null;
  profileState.reject = false;
  fakeConfig.apiBaseUrl = '';
}

function validProfile(extra) {
  const base = {
    version: 1,
    // 默认取"刚刚答过"，这样 get 不该判过期；要测算术 / 过期时由调用方显式覆盖 answeredAt。
    answeredAt: Date.now() - 60 * 60 * 1000,
    deferredAt: 0,
    skipped: ['duration'],
    answers: { companion: 1, goal: 0 },
    scores: { couple: 70, family: 20, elder: 0, hardcore: 35 },
    primary: 'couple',
    secondary: '',
    needs: ['出片'],
    energy: 2,
    duration: 2,
    signalCount: 1,
    signals: { 出片: 1 },
  };
  const patch = extra || {};
  Object.keys(patch).forEach(function (key) { base[key] = patch[key]; });
  return base;
}

(async function main() {
  // ---------- 静态检查 ----------

  check('新增文件均为 LF（无 CR）', function () {
    const files = [
      INDEX_PATH,
      path.join(FN_DIR, 'config.json'),
      path.join(FN_DIR, 'package.json'),
      SERVICE_PATH,
      SELF_PATH,
    ];
    files.forEach(function (file) {
      const text = fs.readFileSync(file, 'utf8');
      assert.strictEqual(text.indexOf(CR), -1, path.basename(file) + ' 必须 LF');
    });
  });

  check('package.json 只依赖 wx-server-sdk 4.0.2（照 dongaoChat）', function () {
    const pkg = JSON.parse(fs.readFileSync(path.join(FN_DIR, 'package.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(pkg.dependencies), ['wx-server-sdk']);
    assert.strictEqual(pkg.dependencies['wx-server-sdk'], '4.0.2');
    assert.strictEqual(pkg.main, 'index.js');
  });

  check('config.json 是合法 JSON，且不申请任何 openapi 权限', function () {
    const cfg = JSON.parse(fs.readFileSync(path.join(FN_DIR, 'config.json'), 'utf8'));
    assert.deepStrictEqual(cfg.permissions.openapi, []);
  });

  check('index.js 只 require wx-server-sdk，不引别的依赖', function () {
    const source = fs.readFileSync(INDEX_PATH, 'utf8');
    assert.strictEqual(source.split('require(').length - 1, 1, 'index.js 只能有一个 require');
    assert.ok(source.indexOf("require('wx-server-sdk')") > -1);
  });

  check('services/profile.js 只经 api.js 路由，不直接碰 wx', function () {
    const source = fs.readFileSync(SERVICE_PATH, 'utf8');
    assert.ok(source.indexOf("require('./api')") > -1, '服务层必须经 api.js');
    assert.strictEqual(source.indexOf('wx.cloud'), -1, '服务层不许直接调云函数');
    assert.strictEqual(source.indexOf('wx.request'), -1, '服务层不许直接发请求');
    assert.strictEqual(typeof profileService.saveProfileToCloud, 'function');
    assert.strictEqual(typeof profileService.fetchProfileFromCloud, 'function');
    assert.strictEqual(typeof profileService.clearProfileToCloud, 'function');
  });

  // ---------- save：白名单清洗 ----------

  await checkAsync('save：非法 answers / scores / needs / energy / duration / signals 被逐项清洗', async function () {
    resetAll();
    const result = await userProfile.main({
      action: 'save',
      profile: {
        version: 1,
        answeredAt: ANSWERED_AT,
        deferredAt: -5,
        skipped: ['goal', 'goal', 'source', 'unknown'],
        answers: { companion: 9, goal: 2, energy: '1', duration: 2.5, source: 3, extra: 1 },
        scores: { couple: 999, family: -20, elder: '70', hardcore: 41.6, extra: 50 },
        primary: 'superman',
        secondary: 'superman',
        needs: ['出片', '出片', '吃', '科普', '挑战'],
        energy: 9,
        duration: '2',
        signalCount: 3.7,
        signals: { 出片: 9, 科普: 0, 省心: 'abc', 挑战: 3.6, 别的: 5 },
      },
    });
    assert.strictEqual(result.ok, true);
    const profile = result.profile;
    assert.strictEqual(profile.version, 1);
    assert.strictEqual(profile.answeredAt, ANSWERED_AT);
    assert.strictEqual(profile.expiresAt, ANSWERED_AT + TTL_MS);
    assert.strictEqual(profile.deferredAt, 0, '负 deferredAt 回默认 0');
    assert.deepStrictEqual(profile.answers, { goal: 2, source: 3 }, '越界下标 / 字符串 / 小数丢弃，source 0-3 合法');
    assert.deepStrictEqual(profile.skipped, ['goal', 'source'], 'skipped 去重且只认合法题 id');
    assert.deepStrictEqual(profile.scores, { couple: 100, family: 0, elder: 70, hardcore: 42 }, 'scores 钳到 0-100 整数');
    assert.strictEqual(profile.primary, 'general', '未知 primary 回 general');
    assert.strictEqual(profile.secondary, '', '未知 secondary 回空串');
    assert.deepStrictEqual(profile.needs, ['出片', '科普'], 'needs 去重 + 白名单 + 最多 2 个');
    assert.strictEqual(profile.energy, 2, '越界 energy 回默认 2');
    assert.strictEqual(profile.duration, 2, '字符串 duration 不认，回默认 2');
    assert.strictEqual(profile.signalCount, 4, '小数 signalCount 四舍五入');
    assert.deepStrictEqual(profile.signals, { 出片: 5, 挑战: 4 }, 'signals 上限 5，丢弃 0 与非数字');
    const docs = allDocs();
    assert.strictEqual(docs.length, 1);
    assert.strictEqual(docs[0]._openid, OPENID, 'add 必须显式写 _openid');
    assert.deepStrictEqual(docs[0].updatedAt, { __serverDate: 'mock' }, 'updatedAt 用 db.serverDate()');
    assert.strictEqual(dbState.serverDateCalls, 1);
  });

  await checkAsync('save：source 只存答案，服务端不重算 scores / primary', async function () {
    resetAll();
    const result = await userProfile.main({
      action: 'save',
      profile: validProfile({
        answers: { companion: 2, source: 3 },
        scores: { couple: 10, family: 90, elder: 0, hardcore: 0 },
        primary: 'family',
      }),
    });
    assert.strictEqual(result.profile.answers.source, 3, 'source 答案必须原样收下');
    assert.deepStrictEqual(
      result.profile.scores,
      { couple: 10, family: 90, elder: 0, hardcore: 0 },
      '服务端只校验不重算（重算会复制一份冻结权重表）'
    );
    assert.strictEqual(result.profile.primary, 'family');
  });

  await checkAsync('save：客户端传错 expiresAt 被服务端按 answeredAt+7 天重算', async function () {
    resetAll();
    const result = await userProfile.main({
      action: 'save',
      profile: validProfile({ answeredAt: ANSWERED_AT, expiresAt: 9999999999999 }),
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.profile.expiresAt, ANSWERED_AT + TTL_MS, '出参 expiresAt 必须重算');
    assert.strictEqual(allDocs()[0].expiresAt, ANSWERED_AT + TTL_MS, '落库 expiresAt 必须重算');
  });

  await checkAsync('save：answeredAt 非法 → 0，expiresAt 同步归 0（不伪造新鲜度）', async function () {
    resetAll();
    const result = await userProfile.main({
      action: 'save',
      profile: validProfile({ answeredAt: 'yesterday', expiresAt: 123 }),
    });
    assert.strictEqual(result.profile.answeredAt, 0);
    assert.strictEqual(result.profile.expiresAt, 0);
  });

  await checkAsync('save：画像不是对象 → ok:false，且不写库', async function () {
    resetAll();
    const bads = [null, 'x', [1, 2], 3, undefined];
    for (const bad of bads) {
      const result = await userProfile.main({ action: 'save', profile: bad });
      assert.strictEqual(result.ok, false, '非法 profile 应拒绝: ' + String(bad));
      assert.strictEqual(result.error, 'invalid_profile');
    }
    assert.strictEqual(dbState.writes, 0, '非法入参不该写库');
    assert.strictEqual(allDocs().length, 0);
  });

  // ---------- save：upsert ----------

  await checkAsync('save：首次 add、二次 update，同一 openid 只有一份文档', async function () {
    resetAll();
    const first = await userProfile.main({ action: 'save', profile: validProfile() });
    assert.strictEqual(first.ok, true);
    assert.strictEqual(allDocs().length, 1);
    assert.strictEqual(dbState.adds, 1);
    assert.strictEqual(dbState.updates, 0);

    const second = await userProfile.main({
      action: 'save',
      profile: validProfile({ primary: 'family', needs: ['科普'], answers: { companion: 2 } }),
    });
    assert.strictEqual(second.ok, true);
    assert.strictEqual(allDocs().length, 1, '同一 openid 不能长出第二份文档');
    assert.strictEqual(dbState.adds, 1, '第二次应走 update');
    assert.strictEqual(dbState.updates, 1);
    const doc = allDocs()[0];
    assert.strictEqual(doc.primary, 'family');
    assert.strictEqual(doc._openid, OPENID);
    assert.strictEqual(doc.version, 1);

    const fetched = await userProfile.main({ action: 'get' });
    assert.deepStrictEqual(fetched.profile, second.profile, '保存返回 == 再读回来，不能有两套口径');
  });

  // ---------- 集合不存在 ----------

  await checkAsync('集合不存在（errCode -502005）→ createCollection 后重试成功', async function () {
    resetAll();
    dbState.collectionExists = false;
    dbState.missingMode = 'errcode';
    const result = await userProfile.main({ action: 'save', profile: validProfile() });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(dbState.createCollectionCalls, 1);
    assert.deepStrictEqual(dbState.createdCollections, [COLLECTION]);
    assert.strictEqual(allDocs().length, 1);
  });

  await checkAsync('集合不存在（仅 message 含 not exists）→ 建集合失败也照常重试一次', async function () {
    resetAll();
    dbState.collectionExists = false;
    dbState.missingMode = 'message';
    dbState.createCollectionThrows = true;
    const result = await userProfile.main({ action: 'save', profile: validProfile() });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(dbState.createCollectionCalls, 1);
    assert.strictEqual(allDocs().length, 1);
  });

  await checkAsync('非集合类错误（permission denied）→ 不建集合、ok:false 不抛', async function () {
    resetAll();
    dbState.permissionDenied = true;
    const result = await userProfile.main({ action: 'save', profile: validProfile() });
    assert.strictEqual(result.ok, false);
    assert.ok(result.error.indexOf('permission') > -1, result.error);
    assert.strictEqual(dbState.createCollectionCalls, 0, '只有集合不存在才建集合');
  });

  // ---------- get ----------

  await checkAsync('get：无文档 → profile:null、expired:false', async function () {
    resetAll();
    const result = await userProfile.main({ action: 'get' });
    assert.deepStrictEqual(result, { ok: true, profile: null, expired: false });
  });

  await checkAsync('get：有文档 → 清洗后的画像，不带 _id / _openid / updatedAt', async function () {
    resetAll();
    const saved = await userProfile.main({ action: 'save', profile: validProfile() });
    const result = await userProfile.main({ action: 'get' });
    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(result.profile, saved.profile);
    assert.strictEqual(result.expired, false);
    ['_id', '_openid', 'updatedAt'].forEach(function (key) {
      assert.strictEqual(
        Object.prototype.hasOwnProperty.call(result.profile, key),
        false,
        '出参不应带 ' + key
      );
    });
  });

  await checkAsync('get：answeredAt 超过 7 天 → expired:true', async function () {
    resetAll();
    const oldAt = Date.now() - 8 * DAY_MS;
    await userProfile.main({ action: 'save', profile: validProfile({ answeredAt: oldAt }) });
    const result = await userProfile.main({ action: 'get' });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.profile.answeredAt, Math.round(oldAt));
    assert.strictEqual(result.profile.expiresAt, Math.round(oldAt) + TTL_MS);
    assert.strictEqual(result.expired, true);
    assert.strictEqual(result.profile.expiresAt < Date.now(), true);
  });

  await checkAsync('get：集合不存在 → 视作没有画像，且不建集合', async function () {
    resetAll();
    dbState.collectionExists = false;
    const result = await userProfile.main({ action: 'get' });
    assert.deepStrictEqual(result, { ok: true, profile: null, expired: false });
    assert.strictEqual(dbState.createCollectionCalls, 0, '读不该建集合');
  });

  // ---------- clear ----------

  await checkAsync('clear：删除该 openid 文档并返回 removed（再清一次幂等）', async function () {
    resetAll();
    await userProfile.main({ action: 'save', profile: validProfile() });
    const first = await userProfile.main({ action: 'clear' });
    assert.deepStrictEqual(first, { ok: true, removed: 1 });
    assert.strictEqual(allDocs().length, 0);
    const again = await userProfile.main({ action: 'clear' });
    assert.deepStrictEqual(again, { ok: true, removed: 0 });
  });

  await checkAsync('clear：集合不存在 → removed:0 且不建集合', async function () {
    resetAll();
    dbState.collectionExists = false;
    const result = await userProfile.main({ action: 'clear' });
    assert.deepStrictEqual(result, { ok: true, removed: 0 });
    assert.strictEqual(dbState.createCollectionCalls, 0);
  });

  // ---------- 无 OPENID / 非法 action ----------

  await checkAsync('无 OPENID → save / get / clear 全部 {ok:false, error:no_openid}', async function () {
    resetAll();
    wxContextState = {};
    const actions = ['save', 'get', 'clear'];
    for (const action of actions) {
      const result = await userProfile.main({ action: action, profile: validProfile() });
      assert.strictEqual(result.ok, false, action);
      assert.strictEqual(result.error, 'no_openid', action);
    }
    assert.strictEqual(dbState.writes, 0, '无 openid 不该写库');
    assert.strictEqual(dbState.collections.length, 0, '无 openid 不该碰集合');
  });

  await checkAsync('未知 action → {ok:false, error:invalid_action}', async function () {
    resetAll();
    const result = await userProfile.main({ action: 'dropTable' });
    assert.deepStrictEqual(result, { ok: false, error: 'invalid_action' });
    assert.strictEqual(dbState.collections.length, 0);
  });

  // ---------- db 异常不 throw ----------

  await checkAsync('db 抛错：save / get / clear 都返回 ok:false，不 throw', async function () {
    const cases = [['save', 'add'], ['get', 'query'], ['clear', 'query']];
    for (const item of cases) {
      resetAll();
      dbState.fail = item[1];
      const result = await userProfile.main({ action: item[0], profile: validProfile() });
      assert.strictEqual(result.ok, false, item[0] + ' 应 ok:false');
      assert.strictEqual(typeof result.error, 'string', item[0] + ' 必须给 error');
      assert.ok(result.error.length > 0, item[0] + ' error 不能为空');
    }

    resetAll();
    await userProfile.main({ action: 'save', profile: validProfile() });
    dbState.fail = 'update';
    const updateFail = await userProfile.main({ action: 'save', profile: validProfile() });
    assert.strictEqual(updateFail.ok, false);
    assert.strictEqual(allDocs().length, 1, '更新失败不该多出一份文档');
  });

  // ---------- api.js 端点 ----------

  await checkAsync('api.js：userProfile 走云函数，normalize 产出 {ok, profile, expired, removed}', async function () {
    resetAll();
    apiState.response = { ok: true, profile: { version: 1, primary: 'family' }, expired: true, removed: 0 };
    const result = await api.callApi('userProfile', { action: 'get' });
    assert.deepStrictEqual(apiState.calls, [{ name: 'userProfile', data: { action: 'get' } }]);
    assert.deepStrictEqual(result, { ok: true, profile: { version: 1, primary: 'family' }, expired: true, removed: 0 });

    apiState.response = { ok: false, error: 'no_openid' };
    const failed = await api.callApi('userProfile', { action: 'save', profile: { version: 1 } });
    assert.deepStrictEqual(failed, { ok: false, profile: null, expired: false, removed: 0 });
  });

  await checkAsync('api.js：profile 非 plain object → null，removed 归一成整数', async function () {
    resetAll();
    apiState.response = { ok: true, profile: ['x'], removed: '2' };
    const result = await api.callApi('userProfile', { action: 'clear' });
    assert.strictEqual(result.profile, null);
    assert.strictEqual(result.removed, 2);
    apiState.response = { ok: true, profile: 'not-an-object' };
    const second = await api.callApi('userProfile', { action: 'get' });
    assert.strictEqual(second.profile, null);
    assert.strictEqual(second.expired, false);
  });

  await checkAsync('api.js：Web 后端模式下 userProfile 仍走云函数（CLOUD_ONLY）', async function () {
    resetAll();
    fakeConfig.apiBaseUrl = 'https://example.com';
    delete require.cache[API_PATH];
    const webModeApi = require(API_PATH);
    apiState.response = { ok: true, profile: null, expired: false };
    const result = await webModeApi.callApi('userProfile', { action: 'get' });
    assert.strictEqual(apiState.calls.length, 1, 'Web 模式也必须走云函数');
    assert.strictEqual(apiState.calls[0].name, 'userProfile');
    assert.strictEqual(result.ok, true);
    fakeConfig.apiBaseUrl = '';
    delete require.cache[API_PATH];
  });

  // ---------- services/profile.js ----------

  await checkAsync('services/profile.js：三个函数出参形态符合契约', async function () {
    resetAll();
    const profile = { version: 1, answers: { companion: 1 } };
    profileState.response = { ok: true, profile: { version: 1 }, expired: false, removed: 0 };
    const saved = await profileService.saveProfileToCloud(profile);
    assert.deepStrictEqual(saved, { ok: true, profile: { version: 1 } });
    assert.deepStrictEqual(profileState.calls[0], { name: 'userProfile', data: { action: 'save', profile: profile } });

    profileState.response = { ok: true, profile: { version: 1 }, expired: true, removed: 0 };
    const fetched = await profileService.fetchProfileFromCloud();
    assert.deepStrictEqual(fetched, { ok: true, profile: { version: 1 }, expired: true });

    profileState.response = { ok: true, profile: null, expired: false, removed: 2 };
    const cleared = await profileService.clearProfileToCloud();
    assert.deepStrictEqual(cleared, { ok: true, removed: 2 });

    const actionList = profileState.calls.map(function (call) { return call.data.action; });
    assert.deepStrictEqual(actionList, ['save', 'get', 'clear']);

    profileState.response = { ok: false, profile: null, expired: false, removed: 0 };
    const denied = await profileService.fetchProfileFromCloud();
    assert.deepStrictEqual(denied, { ok: false, profile: null, expired: false });
    assert.strictEqual(profileState.calls[3].data.action, 'get');
  });

  await checkAsync('services/profile.js：网络异常 / 非法入参都兜成 ok:false，不抛', async function () {
    resetAll();
    profileState.reject = true;
    const saved = await profileService.saveProfileToCloud({ version: 1 });
    assert.deepStrictEqual(saved, { ok: false, profile: null });
    const fetched = await profileService.fetchProfileFromCloud();
    assert.deepStrictEqual(fetched, { ok: false, profile: null, expired: false });
    const cleared = await profileService.clearProfileToCloud();
    assert.deepStrictEqual(cleared, { ok: false, removed: 0 });

    resetAll();
    const invalid = await profileService.saveProfileToCloud(null);
    assert.deepStrictEqual(invalid, { ok: false, profile: null });
    assert.strictEqual(profileState.calls.length, 0, '非法入参不该发请求');
  });

  console.log('');
  console.log('passed (' + checks.length + ' checks).');
})().catch(function (error) {
  console.error('');
  console.error('FAILED: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
});
