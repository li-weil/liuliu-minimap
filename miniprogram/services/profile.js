// 画像上云服务层：只做入参收敛与出参兜底，路由仍交给 services/api.js（userProfile 只有云开发分支）。
// 契约：task-1 交付物 2。云端字段口径与白名单见 cloudfunctions/userProfile/index.js 头注释。
// 为什么全部不抛：页面调它的时候本地画像已经能用了，同步失败只该是"这次没备份上"，
// 不该把首屏或问卷流程带进 catch。
const { callApi } = require('./api');

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function toPlainProfile(value) {
  return isPlainObject(value) ? value : null;
}

// 保存：成功后返回服务端清洗过的画像（以它为准备份），失败返回 profile: null。
function saveProfileToCloud(profile) {
  if (!isPlainObject(profile)) {
    // 不是画像对象就没必要发请求：序列化成 {} 只会换来一次无意义的云调用。
    return Promise.resolve({ ok: false, profile: null });
  }
  return callApi('userProfile', { action: 'save', profile }).then((result) => {
    const source = isPlainObject(result) ? result : {};
    return { ok: !!source.ok, profile: toPlainProfile(source.profile) };
  }).catch(() => ({ ok: false, profile: null }));
}

// 读取：云端没答过题时 profile 为 null；expired 只在真拿到画像时才有意义。
function fetchProfileFromCloud() {
  return callApi('userProfile', { action: 'get' }).then((result) => {
    const source = isPlainObject(result) ? result : {};
    return {
      ok: !!source.ok,
      profile: toPlainProfile(source.profile),
      expired: !!source.expired,
    };
  }).catch(() => ({ ok: false, profile: null, expired: false }));
}

// 清除：removed 是服务端实际删掉的文档数，0 也算成功（云端本来就没有）。
function clearProfileToCloud() {
  return callApi('userProfile', { action: 'clear' }).then((result) => {
    const source = isPlainObject(result) ? result : {};
    const removed = Number(source.removed);
    return {
      ok: !!source.ok,
      removed: Number.isFinite(removed) && removed > 0 ? Math.round(removed) : 0,
    };
  }).catch(() => ({ ok: false, removed: 0 }));
}

module.exports = {
  saveProfileToCloud,
  fetchProfileFromCloud,
  clearProfileToCloud,
};
