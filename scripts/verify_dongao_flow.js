// 东澳岛页（M1）流程自检：不依赖微信开发者工具，用 wx / 云服务桩驱动页面逻辑。
// 覆盖：首访问卷 → 画像落库 → 大按钮定位 → 推荐排序 → 生成卡片 → 定位失败 / 岛外预览 / 左右滑 / 稍后再说。
// 说明：只验证状态机与数据接线，真机渲染、地图与真实定位仍需真机回归。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const PAGE_PATH = path.join(ROOT, 'miniprogram/pages/dongao/dongao.js');

const CENTER = { latitude: 22.0193, longitude: 113.7129 };
const ON_ISLAND = { latitude: 22.019, longitude: 113.713 };
const OFF_ISLAND = { latitude: 39.9088, longitude: 116.3975 };

const storage = Object.create(null);
let locationReply = { ok: true, value: ON_ISLAND };
let toasts = [];
let navigations = [];
let recommendCalls = [];
let generateCalls = [];

let recommendReply = {
  spots: [
    { map_name: '婚礼堂', lat: 22.021783, lng: 113.696811, coords: '113.696811,22.021783', distance: 300, sortRank: 1, category: 'spot', area: '蜜月山片', audiences: ['couple'], bestTime: '全天可拍；14:00-18:30', duration: '30分钟' },
    { map_name: '风车山', lat: 22.024095, lng: 113.711937, coords: '113.711937,22.024095', distance: 900, sortRank: 2, category: 'spot', area: '风车山片', audiences: ['couple', 'hardcore'], bestTime: '上午或傍晚', duration: '30-45分钟' },
    { map_name: '万觅餐吧', lat: 22.017014, lng: 113.714015, coords: '113.714015,22.017014', distance: 500, sortRank: 3, category: 'food', area: '东澳湾码头片', audiences: [], bestTime: '', duration: '' },
  ],
};

global.wx = {
  getStorageSync: (key) => (key in storage ? storage[key] : ''),
  setStorageSync: (key, value) => { storage[key] = value; },
  removeStorageSync: (key) => { delete storage[key]; },
  getLocation: (options) => {
    if (locationReply.ok) options.success(locationReply.value);
    else options.fail(locationReply.error);
  },
  showToast: (options) => { toasts.push(options && options.title); },
  showLoading: () => {},
  hideLoading: () => {},
  showModal: (options) => { if (options && options.success) options.success({ confirm: false }); },
  navigateTo: (options) => { navigations.push(options && options.url); },
  switchTab: () => {},
  reLaunch: () => {},
  navigateBack: () => {},
  openLocation: () => {},
  openSetting: (options) => { if (options && options.fail) options.fail(); },
  cloud: { callFunction: () => Promise.resolve({ result: {} }) },
};

let walkDraft = null;
global.getApp = () => ({
  globalData: {},
  setWalkDraft: (draft) => { walkDraft = draft; },
});

let pageDefinition = null;
global.Page = (definition) => { pageDefinition = definition; };

// 云服务桩：只替换 services/dongao，其余模块走真实实现（配置文件、纯函数）。
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (typeof request === 'string' && request.replace(/\\/g, '/').endsWith('services/dongao')) {
    return {
      recommendSpots: (lat, lng, excludeNames) => {
        recommendCalls.push({ lat, lng, excludeNames: excludeNames || [] });
        return Promise.resolve(recommendReply);
      },
      generateMission: (mapName, options) => {
        generateCalls.push({ mapName, options: options || {} });
        return Promise.resolve({
          mode: mapName === '万觅餐吧' ? 'food' : 'spot',
          mission: '在' + mapName + '停一下，找找最想拍的角度',
          tips: '下午光线更软',
          safetyNote: '注意脚下',
          spotName: mapName,
          debug: null,
        });
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

require(PAGE_PATH);
Module._load = originalLoad;

assert.ok(pageDefinition, '页面没有调用 Page()');

const createdPages = [];

function createPage() {
  const page = Object.assign({}, pageDefinition);
  page.data = JSON.parse(JSON.stringify(pageDefinition.data));
  page.setData = function setData(patch) {
    Object.keys(patch).forEach((key) => { this.data[key] = patch[key]; });
  };
  createdPages.push(page);
  return page;
}

// 问卷品牌头的头像必须是真实存在的素材（组件里直接引用，缺文件就是线上裂图）。
const questionnaireWxml = fs.readFileSync(path.join(ROOT, 'miniprogram/components/questionnaire/questionnaire.wxml'), 'utf8');
const brandAvatar = /class="q-brand-avatar" src="([^"]+)"/.exec(questionnaireWxml);
assert.ok(brandAvatar, '问卷品牌头缺少 q-brand-avatar');
assert.ok(fs.existsSync(path.join(ROOT, 'miniprogram', brandAvatar[1])), '问卷头像素材缺失：' + brandAvatar[1]);

async function run() {
  // 1) 首访：没有画像 → 出问卷，主行动还没出来
  let page = createPage();
  page.onLoad();
  assert.strictEqual(page.data.showQuestionnaire, true, '首次进入应出问卷');
  assert.strictEqual(page.data.phase, 'needProfile', '问卷期间 phase 应为 needProfile');
  assert.strictEqual(page.data.questions.length, 5, '应有 5 道题（4 道计分 + 1 道渠道采集）');

  // 2) 答完问卷 → 画像落库 + 回到 ready
  const answered = { companion: 1, goal: 0, energy: 1, duration: 1 };
  page.onQuestionnaireFinish({ detail: { answers: answered, skipped: [] } });
  assert.strictEqual(page.data.showQuestionnaire, false);
  assert.strictEqual(page.data.phase, 'ready');
  assert.strictEqual(page.data.profile.primary, 'couple', '伴侣或朋友应落到 couple');
  assert.ok(storage.dongao_profile_v1, '画像应写入 dongao_profile_v1');
  assert.strictEqual(storage.dongao_profile_v1.primary, 'couple');
  assert.ok(page.data.profileKicker.indexOf('情侣') >= 0, '首屏应显示画像摘要: ' + page.data.profileKicker);

  // 3) 大按钮定位 → 推荐排序 → 生成卡片
  await page.onStartTap();
  assert.strictEqual(page.data.showCard, true, '定位后应出卡片');
  assert.strictEqual(page.data.phase, 'ready');
  assert.ok(page.data.currentCard && page.data.currentCard.mission, '卡片应有任务文本');
  assert.strictEqual(page.data.currentCard.isPreview, false);
  assert.ok(page.data.cardReason, '卡片应有一句推荐理由: ' + page.data.cardReason);
  assert.strictEqual(page.data.recommendList.length, 3);
  assert.ok(page.data.recommendList[0].recommendScore >= page.data.recommendList[1].recommendScore, '推荐列表应降序');
  const firstGenerate = generateCalls[0];
  assert.strictEqual(firstGenerate.options.preference, 'couple', '生成任务应带画像 preference');
  assert.strictEqual(firstGenerate.options.energy, 2, '生成任务应带体力（走走停停 = 2）');
  assert.strictEqual(firstGenerate.options.duration, 2, '生成任务应带时长（半天 = 2）');

  // 4) 左滑 → 换内容气泡；返回后仍在 ready
  page.onTouchStart({ touches: [{ clientX: 300 }] });
  page.onTouchEnd({ changedTouches: [{ clientX: 120 }] });
  assert.strictEqual(page.data.phase, 'choosing', '左滑应弹出换内容气泡');
  page.onCancelChoose();
  assert.strictEqual(page.data.phase, 'ready');

  // 5) 右滑 → 本次会话历史（只有一张时给提示，不崩）
  toasts = [];
  page.onTouchStart({ touches: [{ clientX: 120 }] });
  page.onTouchEnd({ changedTouches: [{ clientX: 320 }] });
  assert.ok(toasts.indexOf('没有更早的卡片了') >= 0, '只有一张卡时右滑应提示');

  // 6) 拒绝定位 → 明确下一步，不出卡片
  page = createPage();
  page.onLoad();
  page.onQuestionnaireFinish({ detail: { answers: answered, skipped: [] } });
  locationReply = { ok: false, error: { errMsg: 'getLocation:fail auth deny' } };
  await page.onStartTap();
  assert.strictEqual(page.data.showCard, false);
  assert.strictEqual(page.data.phase, 'ready');
  assert.strictEqual(page.data.locationErrorTitle, '还没打开定位');
  assert.ok(page.data.locationErrorText.length > 0);

  // 7) 岛外定位 → 直接给上岛前预览
  locationReply = { ok: true, value: OFF_ISLAND };
  await page.onStartTap();
  assert.strictEqual(page.data.previewOpen, true, '岛外应自动打开预览');
  assert.ok(page.data.locationErrorTitle.indexOf('你离东澳岛还有') === 0, '岛外应给出距离提示: ' + page.data.locationErrorTitle);

  // 8) 预览：片区 → 点位 → 生成预览卡片
  assert.strictEqual(page.data.previewAreas.length, 6, '应有 6 个片区');
  page.onPreviewAreaTap({ currentTarget: { dataset: { id: 'miyue' } } });
  assert.strictEqual(page.data.previewAreaName, '蜜月山片');
  assert.strictEqual(page.data.previewSpots.length, 10);
  await page.onPreviewSpotTap({ currentTarget: { dataset: { name: '婚礼堂' } } });
  assert.strictEqual(page.data.showCard, true, '预览选完点位应出卡片');
  assert.strictEqual(page.data.currentCard.isPreview, true, '预览卡片应挂预览标记');
  assert.strictEqual(page.data.currentCard.spotName, '婚礼堂');
  assert.ok(String(page.data.currentCard.coords).indexOf(',') > 0, '预览卡片应带坐标');

  // 9) 开始漫步 → 草稿写入 record 页
  page.onStartWalk();
  assert.strictEqual(navigations[navigations.length - 1], '/pages/record/record');
  assert.ok(walkDraft && walkDraft.walkMode === 'dongao', '开始漫步应写 dongao 草稿');

  // 10) 重测画像入口（开发选项）会重新出问卷
  page.devRetakeProfile();
  assert.strictEqual(page.data.showQuestionnaire, true, '重测画像应重新出问卷');
  assert.strictEqual(page.data.phase, 'needProfile');

  // 11) 「稍后再说」不写默认答案：只记 deferredAt，刷新后 7 天内不再弹
  delete storage.dongao_profile_v1;
  const deferredPage = createPage();
  deferredPage.onLoad();
  assert.strictEqual(deferredPage.data.showQuestionnaire, true, '没有画像仍应出问卷');
  deferredPage.onQuestionnaireFinish({
    detail: { answers: {}, skipped: ['companion', 'goal', 'energy', 'duration', 'source'] },
  });
  assert.strictEqual(deferredPage.data.showQuestionnaire, false, '取消后应关掉问卷');
  assert.strictEqual(deferredPage.data.phase, 'ready', '取消后回到 ready，不挡主流程');
  const deferredProfile = storage.dongao_profile_v1;
  assert.ok(deferredProfile && deferredProfile.deferredAt > 0, '应记下 deferredAt');
  assert.strictEqual(deferredProfile.answeredAt, 0, '取消不能写成"已答过题"');
  assert.strictEqual(deferredProfile.primary, 'general', '取消不能被默认选项贴成情侣画像');
  const reloadPage = createPage();
  reloadPage.onLoad();
  assert.strictEqual(reloadPage.data.showQuestionnaire, false, '跳过后的 7 天内不再弹问卷');

  // 清理：页面里有 30s 推荐轮询与卡片动效定时器，不清理会让 node 挂住。
  createdPages.forEach((item) => { if (typeof item.onUnload === 'function') item.onUnload(); });
  console.log('dongao page flow verification passed (11 groups).');
  process.exit(0);
}

run().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
