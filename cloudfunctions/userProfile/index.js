'use strict';

// 东澳岛画像云端留存：userProfiles 集合，按 _openid 一坑一份。
// 分工：小程序里的 dongao_profile_v1 只是缓存（离线可读、首屏不等网络）；这里才是跨端恢复源，
// 换手机 / 重装小程序后登录一次就能把画像捞回来，不必重新答那几道题。
// 为什么要服务端再做一遍白名单：画像的 primary / needs / energy / duration 会被拼进 AI prompt，
// 一条脏值（越界分数、未知枚举、超长文案）就能让 prompt 口径漂移，所以写入前按 version 1 的
// 字段表逐项收窄：认得的字段、认得的值域才落库，其余丢弃或回默认值。客户端一律不可信。
// 出参统一 { ok, ... }，任何异常都兜成 { ok:false, error }，绝不 throw：端上只需要"拿到 / 没拿到"两种结果。
// 注意：config.json 只声明本函数没有使用任何 openapi 权限；集合名与 7 天有效期是代码常量，
// 不搬进配置，避免和本地 dongao-profile.js 的 PROFILE_TTL_MS 形成两份口径。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV, timeout: 20000 });

const COLLECTION_NAME = 'userProfiles';
// 与 miniprogram/utils/dongao-profile.js 的 PROFILE_VERSION / PROFILE_TTL_MS 保持一致。
const PROFILE_VERSION = 1;
const PROFILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AUDIENCE_KEYS = ['couple', 'family', 'elder', 'hardcore'];
const NEED_KEYS = ['出片', '科普', '省心', '挑战'];
// answers 每题的最大选项下标：companion / goal / duration / source 四选一（0-3），energy 三选一（0-2）。
// source 是"从哪知道东澳岛"的采集题，只存答案不参与评分，但它同样要过白名单，
// 否则前端拼 prompt 时可能读到未定义的值。
const ANSWER_LIMITS = { companion: 3, goal: 3, energy: 2, duration: 3, source: 3 };
const ANSWER_KEYS = Object.keys(ANSWER_LIMITS);

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error) {
  if (!error) {
    return 'unknown_error';
  }
  return String(error.errMsg || error.message || error);
}

// 集合不存在有三种常见表现：errCode -502005、message 里的 COLLECTION_NOT_EXIST 或 "not exists"。
function isMissingCollection(error) {
  if (!error) {
    return false;
  }
  if (error.errCode === -502005) {
    return true;
  }
  const message = String(error.message || error.errMsg || '');
  if (!message) {
    return false;
  }
  return message.toLowerCase().indexOf('not exists') > -1
    || message.indexOf('COLLECTION_NOT_EXIST') > -1
    || message.indexOf('-502005') > -1;
}

// 逐字段白名单清洗：这份输出既是落库内容，也是 save / get 的返回画像，两边口径必须一致。
function sanitizeProfile(raw) {
  const source = isPlainObject(raw) ? raw : {};

  let answeredAt = 0;
  if (Number.isFinite(source.answeredAt) && source.answeredAt > 0) {
    answeredAt = Math.round(source.answeredAt);
  }
  // 没点过"稍后再说"就是没延后过，默认 0。
  let deferredAt = 0;
  if (Number.isFinite(source.deferredAt) && source.deferredAt > 0) {
    deferredAt = Math.round(source.deferredAt);
  }

  const answers = {};
  const rawAnswers = isPlainObject(source.answers) ? source.answers : {};
  ANSWER_KEYS.forEach((key) => {
    const value = rawAnswers[key];
    if (Number.isInteger(value) && value >= 0 && value <= ANSWER_LIMITS[key]) {
      answers[key] = value;
    }
  });

  // skipped 只认合法题 id 并去重，脏数据不该把"已跳过"列表撑大。
  const skipped = [];
  (Array.isArray(source.skipped) ? source.skipped : []).forEach((key) => {
    if (ANSWER_KEYS.indexOf(key) > -1 && skipped.indexOf(key) === -1) {
      skipped.push(key);
    }
  });

  // 四维固定 0-100 整数：越界钳制而不是整条丢弃，避免一条脏分数让整份画像失效。
  // 与本地 sanitizeProfile 同口径（Number 转换 + 四舍五入 + 钳制），保证本地 / 云端清洗结果一致。
  const scores = {};
  const rawScores = isPlainObject(source.scores) ? source.scores : {};
  AUDIENCE_KEYS.forEach((key) => {
    const value = Number(rawScores[key]);
    scores[key] = Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : 0;
  });

  const primary = AUDIENCE_KEYS.indexOf(source.primary) > -1 ? source.primary : 'general';
  const secondary = AUDIENCE_KEYS.indexOf(source.secondary) > -1 && source.secondary !== primary
    ? source.secondary
    : '';

  const needs = [];
  (Array.isArray(source.needs) ? source.needs : []).forEach((need) => {
    if (NEED_KEYS.indexOf(need) > -1 && needs.indexOf(need) === -1 && needs.length < 2) {
      needs.push(need);
    }
  });

  const energy = source.energy === 1 || source.energy === 2 || source.energy === 3 ? source.energy : 2;
  const duration = source.duration === 1 || source.duration === 2 || source.duration === 3 ? source.duration : 2;

  let signalCount = 0;
  if (Number.isFinite(source.signalCount) && source.signalCount > 0) {
    signalCount = Math.round(source.signalCount);
  }

  const signals = {};
  const rawSignals = isPlainObject(source.signals) ? source.signals : {};
  NEED_KEYS.forEach((need) => {
    const value = Number(rawSignals[need]);
    if (Number.isFinite(value) && value > 0) {
      // 单项上限 5：聊天信号只做倾向提示，不能让一个词把偏好刷成极端值。
      signals[need] = Math.min(5, Math.round(value));
    }
  });

  return {
    version: PROFILE_VERSION,
    answeredAt,
    // expiresAt 一律由 answeredAt 推导：客户端传什么都不采信，避免脏 expiresAt 让旧画像永久"新鲜"。
    expiresAt: answeredAt > 0 ? answeredAt + PROFILE_TTL_MS : 0,
    deferredAt,
    skipped,
    answers,
    scores,
    primary,
    secondary,
    needs,
    energy,
    duration,
    signalCount,
    signals,
  };
}

function toRemovedCount(result) {
  const stats = result && result.stats ? result.stats : {};
  const removed = Number(stats.removed);
  return Number.isFinite(removed) && removed > 0 ? Math.round(removed) : 0;
}

// upsert：按 _openid 查，有则 update，无则 add（add 时显式写 _openid，云函数侧不会自动补）。
// 集合不存在时建一次再重试：新环境里"第一次保存画像就失败"是必现的坏体验。
async function saveWithCollectionRetry(db, collection, openid, payload) {
  const write = async () => {
    const result = await collection.where({ _openid: openid }).limit(1).get();
    const rows = result && Array.isArray(result.data) ? result.data : [];
    const existing = rows.length ? rows[0] : null;
    if (existing && existing._id) {
      await collection.doc(existing._id).update({ data: payload });
      return;
    }
    await collection.add({ data: Object.assign({ _openid: openid }, payload) });
  };

  try {
    await write();
  } catch (error) {
    if (!isMissingCollection(error)) {
      throw error;
    }
    try {
      await db.createCollection(COLLECTION_NAME);
    } catch (createError) {
      // 并发创建 / 已存在 / 权限不足都会到这里；继续重试，真失败会在第二次写里抛出来。
    }
    await write();
  }
}

async function handleSave(openid, event) {
  const raw = event && event.profile;
  if (!isPlainObject(raw)) {
    // 客户端没带画像（或传了数组 / 字符串）：落库等于把云端已有画像洗成空，宁可拒掉。
    return { ok: false, error: 'invalid_profile' };
  }
  const profile = sanitizeProfile(raw);
  const db = cloud.database();
  const collection = db.collection(COLLECTION_NAME);
  const payload = Object.assign({}, profile, { updatedAt: db.serverDate() });
  await saveWithCollectionRetry(db, collection, openid, payload);
  return { ok: true, profile };
}

async function handleGet(openid) {
  const db = cloud.database();
  const collection = db.collection(COLLECTION_NAME);
  let rows = [];
  try {
    const result = await collection.where({ _openid: openid }).limit(1).get();
    rows = result && Array.isArray(result.data) ? result.data : [];
  } catch (error) {
    // 读不该为了一个空结果去建集合：集合不存在等价于"云端还没有画像"。
    if (!isMissingCollection(error)) {
      throw error;
    }
    rows = [];
  }
  const row = rows.length ? rows[0] : null;
  if (!row) {
    return { ok: true, profile: null, expired: false };
  }
  // 读出来再过一遍清洗：同集合可能被别的写入方（例如标签类云函数）动过，不能假定字段干净。
  const profile = sanitizeProfile(row);
  return { ok: true, profile, expired: profile.expiresAt < Date.now() };
}

async function handleClear(openid) {
  const db = cloud.database();
  const collection = db.collection(COLLECTION_NAME);
  try {
    const result = await collection.where({ _openid: openid }).remove();
    return { ok: true, removed: toRemovedCount(result) };
  } catch (error) {
    // 云端本来就没有画像时清空是"成功"而不是失败：端上不该为此弹错误。
    if (isMissingCollection(error)) {
      return { ok: true, removed: 0 };
    }
    throw error;
  }
}

exports.main = async (event) => {
  const action = event && typeof event.action === 'string' ? event.action : '';
  try {
    const wxContext = cloud.getWXContext();
    const openid = wxContext && wxContext.OPENID ? wxContext.OPENID : '';
    if (!openid) {
      return { ok: false, error: 'no_openid' };
    }
    if (action === 'save') {
      return await handleSave(openid, event);
    }
    if (action === 'get') {
      return await handleGet(openid);
    }
    if (action === 'clear') {
      return await handleClear(openid);
    }
    return { ok: false, error: 'invalid_action' };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
};
