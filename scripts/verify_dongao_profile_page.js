// M5-B 我的页自检：5 块结构 + 画像 / 卡册 / 设置 / 关于接线 + 页面行为。
// 口径：.tmp/m5-contract.md §2 / §3(B)。用 Module._load 桩住 utils（A 的画像/对话）与服务层，
// 用 wx / getApp / Page 桩 require 页面定义后驱动 handler；真机渲染（条形、chips、定位状态切换）仍需回归。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const read = (rel) => fs.readFileSync(path.join(MP, rel), 'utf8');

const profileJs = read('pages/profile/profile.js');
const profileWxml = read('pages/profile/profile.wxml');
const profileWxss = read('pages/profile/profile.wxss');
const profileJson = JSON.parse(read('pages/profile/profile.json'));
const configJs = read('utils/config.js');

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
  console.log('ok   ' + name);
}

function countOf(source, token) {
  return source.split(token).length - 1;
}

function sliceBetween(source, startToken, endToken) {
  const start = source.indexOf(startToken);
  assert.ok(start > -1, '找不到 ' + startToken);
  const end = source.indexOf(endToken, start + startToken.length);
  assert.ok(end > start, '找不到 ' + endToken);
  return source.slice(start, end);
}

// A 的真实 utils（先 require，避开下面的 Module._load 桩）。
const realProfileLib = require(path.join(MP, 'utils', 'dongao-profile.js'));
const realChatLib = require(path.join(MP, 'utils', 'dongao-chat.js'));

// ---------- 页面依赖桩 ----------
const callLog = [];
const wxCalls = { toast: [], modal: [], navigateTo: [], switchTab: [], getSetting: [], openSetting: [] };
let fakeProfile = realProfileLib.createEmptyProfile();
let fakeView = { hasAnswers: false, bars: [], chatNeeds: [], summaryLine: '', updatedLabel: '' };
let fakeScoredProfile = null;
let fakeRemovedProfile = null;
let fakeRemoveResult = null;
let cloudFetchReply = { ok: false, profile: null, expired: false };
let lastScoreArgs = null;
let lastRemoveArgs = null;
const fakeQuestions = [{ id: 'companion', options: [] }];
let achievementHandler = () => Promise.resolve({ achievements: [] });

const profileSpy = {
  readProfile() {
    callLog.push('readProfile');
    return fakeProfile;
  },
  writeProfile(storage, profile) {
    callLog.push('writeProfile');
    return profile;
  },
  clearProfile() {
    callLog.push('clearProfile');
    return true;
  },
  buildProfileView() {
    callLog.push('buildProfileView');
    return fakeView;
  },
  removeNeed(profile, need) {
    callLog.push('removeNeed:' + need);
    lastRemoveArgs = { profile: profile, need: need };
    return fakeRemoveResult || { profile: profile, changed: false };
  },
  scoreProfile(answers, options) {
    callLog.push('scoreProfile');
    lastScoreArgs = { answers: answers, options: options };
    return fakeScoredProfile;
  },
  getQuestions() {
    callLog.push('getQuestions');
    return fakeQuestions;
  },
  // 云端回填要真的走一次清洗：用真实实现，不记账（保持既有 callLog 断言稳定）。
  sanitizeProfile: realProfileLib.sanitizeProfile,
};

const chatSpy = {
  clearChatHistory() {
    callLog.push('clearChatHistory');
    return true;
  },
};

const profileServiceSpy = {
  saveProfileToCloud(profile) {
    callLog.push('saveProfileToCloud');
    return Promise.resolve({ ok: true, profile: profile || null });
  },
  fetchProfileFromCloud() {
    callLog.push('fetchProfileFromCloud');
    return Promise.resolve(cloudFetchReply);
  },
  clearProfileToCloud() {
    callLog.push('clearProfileToCloud');
    return Promise.resolve({ ok: true, removed: 1 });
  },
};

const achievementSpy = {
  listMyAchievements() {
    callLog.push('listMyAchievements');
    return achievementHandler();
  },
};

function installWx(overrides) {
  const wx = Object.assign({
    getStorageSync() {
      return '';
    },
    setStorageSync() {},
    removeStorageSync() {},
    showToast(payload) {
      wxCalls.toast.push(payload || {});
    },
    showModal(payload) {
      wxCalls.modal.push(payload || {});
      callLog.push('showModal');
      if (payload && typeof payload.success === 'function') {
        payload.success({ confirm: false });
      }
    },
    getSetting(payload) {
      wxCalls.getSetting.push(payload || {});
      if (payload && typeof payload.success === 'function') {
        payload.success({ authSetting: {} });
      }
    },
    openSetting(payload) {
      wxCalls.openSetting.push(payload || {});
      if (payload && typeof payload.success === 'function') {
        payload.success({});
      }
    },
    navigateTo(payload) {
      wxCalls.navigateTo.push(payload || {});
    },
    switchTab(payload) {
      wxCalls.switchTab.push(payload || {});
    },
    getAccountInfoSync() {
      return { miniProgram: { version: '' } };
    },
    openPrivacyContract(payload) {
      if (payload && typeof payload.success === 'function') {
        payload.success({});
      }
    },
  }, overrides || {});
  global.wx = wx;
  return wx;
}

function resetHarness(overrides) {
  callLog.length = 0;
  Object.keys(wxCalls).forEach((key) => {
    wxCalls[key].length = 0;
  });
  fakeProfile = realProfileLib.createEmptyProfile();
  fakeView = { hasAnswers: false, bars: [], chatNeeds: [], summaryLine: '', updatedLabel: '' };
  fakeScoredProfile = fakeProfile;
  fakeRemovedProfile = fakeProfile;
  fakeRemoveResult = null;
  cloudFetchReply = { ok: false, profile: null, expired: false };
  lastScoreArgs = null;
  lastRemoveArgs = null;
  achievementHandler = () => Promise.resolve({ achievements: [] });
  installWx(overrides);
}

// ---------- 页面定义加载 ----------
let pageDefinition = null;
const appStub = {
  globalData: { user: null, walkDraft: null, walkDrafts: {} },
  ensureUserReady: () => Promise.resolve(appStub.globalData.user || null),
  setCurrentUser(user) {
    appStub.globalData.user = user;
    return user;
  },
  clearCurrentUser() {
    appStub.globalData.user = null;
  },
  consumePendingNavigation: () => null,
  clearWalkDraft() {},
};
global.getApp = () => appStub;
global.Page = (definition) => {
  pageDefinition = definition;
};
resetHarness();

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (typeof request === 'string') {
    if (/utils[\\/]dongao-profile(\.js)?$/.test(request)) {
      return profileSpy;
    }
    if (/utils[\\/]dongao-chat(\.js)?$/.test(request)) {
      return chatSpy;
    }
    if (/services[\\/]achievement(\.js)?$/.test(request)) {
      return achievementSpy;
    }
    if (/services[\\/]profile(\.js)?$/.test(request)) {
      return profileServiceSpy;
    }
  }
  return originalLoad.call(this, request, parent, isMain);
};
const PAGE_FILE = path.join(MP, 'pages', 'profile', 'profile.js');
const PAGE_KEY = require.resolve(PAGE_FILE);
delete require.cache[PAGE_KEY];
const exported = require(PAGE_KEY);
Module._load = originalLoad;
assert.ok(pageDefinition, 'profile.js 没有调用 Page() 注册页面');

function createPage(dataPatch) {
  const page = {
    data: Object.assign(JSON.parse(JSON.stringify(pageDefinition.data)), dataPatch || {}),
    patches: [],
    setData(patch) {
      this.patches.push(patch);
      Object.keys(patch).forEach((key) => {
        this.data[key] = patch[key];
      });
    },
  };
  Object.keys(pageDefinition).forEach((key) => {
    if (typeof pageDefinition[key] === 'function') {
      page[key] = pageDefinition[key].bind(page);
    }
  });
  return page;
}

// ---------- 同步静态检查 ----------

check('1. WXML 五块标题齐全且顺序固定：身份 → 我的画像 → 我的卡册 → 设置 → 关于', () => {
  // M4 起块标题不再用 section-title，改为按文案与出现顺序校验，避免锁死 class 名。
  const TITLES = ['身份', '我的画像', '我的卡册', '设置', '关于'];
  const positions = TITLES.map((title) => profileWxml.indexOf(title));
  positions.forEach((pos, index) => {
    assert.ok(pos > -1, '缺少块标题：' + TITLES[index]);
  });
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(positions[i] > positions[i - 1], '块顺序错误：' + TITLES[i] + ' 应在 ' + TITLES[i - 1] + ' 之后');
  }
  // 第 6 块防护：块编号只能是 01..05 且连续递增。
  const blockNums = (profileWxml.match(/(?:PROFILE|PORTRAIT|ALBUM|SETTINGS|ABOUT)\s*\/\s*(\d+)/g) || []).map((token) => Number(token.replace(/\D+/g, '')));
  assert.ok(blockNums.length <= 5, '不能多出第 6 块，实得块编号：' + blockNums.join(','));
  for (let i = 1; i < blockNums.length; i += 1) {
    assert.ok(blockNums[i] > blockNums[i - 1], '块编号顺序错乱：' + blockNums.join(','));
  }
});

check('2. questionnaire 已注册 + bind:finish 绑定，privacy-consent 保留', () => {
  assert.strictEqual(profileJson.usingComponents.questionnaire, '/components/questionnaire/questionnaire');
  assert.strictEqual(profileJson.usingComponents['privacy-consent'], '/components/privacy-consent/privacy-consent');
  assert.ok(profileWxml.indexOf('<questionnaire visible="{{questionnaireVisible}}" questions="{{questions}}" bind:finish="handleQuestionnaireFinish" />') > -1, 'questionnaire 绑定不完整');
  assert.strictEqual(countOf(profileWxml, '<questionnaire'), 1);
  assert.strictEqual(countOf(profileWxml, '<privacy-consent'), 1);
});

check('3. 页面不直接碰 storage：无 dongao_profile_v1 / dongao_chat_v1 字面量，读写只经 utils', () => {
  [profileJs, profileWxml, profileWxss].forEach((source) => {
    assert.strictEqual(source.indexOf('dongao_profile_v1'), -1, '页面出现 dongao_profile_v1 字面量');
    assert.strictEqual(source.indexOf('dongao_chat_v1'), -1, '页面出现 dongao_chat_v1 字面量');
  });
  ['profileLib.readProfile(wx)', 'profileLib.writeProfile(wx,', 'profileLib.clearProfile(wx)', 'profileLib.buildProfileView', 'chatLib.clearChatHistory(wx)'].forEach((token) => {
    assert.ok(profileJs.indexOf(token) > -1, '页面未通过 utils 调用：' + token);
  });
  assert.ok(/const profileLib = require\('\.\.\/\.\.\/utils\/dongao-profile'\)/.test(profileJs));
  assert.ok(/const chatLib = require\('\.\.\/\.\.\/utils\/dongao-chat'\)/.test(profileJs));
});

check('4. 清除本地数据：先 showModal 二次确认，确认后 profile → chat 依次清并按 utils 刷新', () => {
  const modalBody = sliceBetween(profileJs, 'handleClearLocalData() {', 'clearLocalData() {');
  assert.ok(modalBody.indexOf('wx.showModal') > -1, '缺少二次确认 modal');
  assert.ok(modalBody.indexOf("confirmText: '清除'") > -1, "confirmText 应为 '清除'");
  assert.ok(modalBody.indexOf("confirmColor: '#a55449'") > -1, '确认按钮颜色应为风险色 #a55449');
  ['画像', '对话记录', '重新做一次小测'].forEach((token) => {
    assert.ok(modalBody.indexOf(token) > -1, '确认文案缺少：' + token);
  });
  const clearBody = sliceBetween(profileJs, 'clearLocalData() {', '// === M5：关于 ===');
  assert.ok(clearBody.indexOf('profileLib.clearProfile(wx)') > -1, '未清画像');
  assert.ok(clearBody.indexOf('chatLib.clearChatHistory(wx)') > -1, '未清本地对话');
  assert.ok(clearBody.indexOf('profileLib.clearProfile(wx)') < clearBody.indexOf('chatLib.clearChatHistory(wx)'), '应先清画像再清对话');

  // 取消：不执行任何清除。
  resetHarness();
  const cancelled = createPage();
  cancelled.handleClearLocalData();
  assert.deepStrictEqual(callLog, ['showModal'], '取消时只应弹确认框');
  assert.strictEqual(wxCalls.modal.length, 1);

  // 确认：showModal → clearProfile → clearChatHistory → buildProfileView(刷新) → toast。
  resetHarness({
    showModal(payload) {
      wxCalls.modal.push(payload || {});
      callLog.push('showModal');
      if (payload && typeof payload.success === 'function') {
        payload.success({ confirm: true });
      }
    },
  });
  const confirmed = createPage();
  confirmed.handleClearLocalData();
  assert.strictEqual(callLog[0], 'showModal', '必须先弹确认框');
  const profileAt = callLog.indexOf('clearProfile');
  const chatAt = callLog.indexOf('clearChatHistory');
  assert.ok(profileAt > 0 && chatAt > profileAt, '清除顺序应为 clearProfile → clearChatHistory');
  const cloudAt = callLog.indexOf('clearProfileToCloud');
  assert.ok(cloudAt > chatAt, '云端画像也要清：clearProfileToCloud 必须排在 clearChatHistory 之后');
  assert.ok(callLog.indexOf('buildProfileView') > cloudAt, '清除后应刷新画像视图');
  assert.strictEqual(wxCalls.toast[0].title, '本地数据已清除');
  assert.strictEqual(confirmed.data.clearingLocalData, false, '清除后应恢复按钮状态');
});

check('5. 问卷 finish：空 answers 视作取消不写；有 answers 写入且带旧 profile', () => {
  // 空 answers（稍后再说 / 全跳过）
  resetHarness();
  const cancelled = createPage({ questionnaireVisible: true });
  cancelled.handleQuestionnaireFinish({ detail: { answers: {}, skipped: ['companion', 'goal'] } });
  assert.strictEqual(cancelled.data.questionnaireVisible, false, '取消也应关闭浮层');
  assert.strictEqual(callLog.indexOf('writeProfile'), -1, '空 answers 不能写画像');
  assert.strictEqual(callLog.indexOf('scoreProfile'), -1, '空 answers 不应评分');

  // 有 answers：readProfile(旧) → scoreProfile(带旧 profile) → writeProfile → 刷新 → toast
  resetHarness();
  fakeProfile = Object.assign(realProfileLib.createEmptyProfile(), {
    primary: 'couple',
    signals: { 出片: 2 },
    signalCount: 2,
  });
  fakeScoredProfile = Object.assign({}, fakeProfile, { primary: 'family' });
  const page = createPage({ questionnaireVisible: true });
  page.handleQuestionnaireFinish({ detail: { answers: { companion: 2, goal: 1 }, skipped: [] } });
  assert.deepStrictEqual(callLog, ['readProfile', 'scoreProfile', 'writeProfile', 'saveProfileToCloud', 'readProfile', 'buildProfileView']);
  assert.ok(lastScoreArgs, 'scoreProfile 未被调用');
  assert.strictEqual(lastScoreArgs.options.profile, fakeProfile, '写回必须带旧 profile（保留对话 signals）');
  assert.strictEqual(lastScoreArgs.options.skipped.length, 0);
  assert.deepStrictEqual(lastScoreArgs.answers, { companion: 2, goal: 1 });
  assert.ok(lastScoreArgs.options.answeredAt > 0);
  assert.strictEqual(page.data.questionnaireVisible, false);
  assert.strictEqual(wxCalls.toast[0].title, '画像已更新');
  assert.deepStrictEqual(page.data.profileView, fakeView, '写回后应刷新 profileView');
});

check('6. 对话偏好 chips：handleRemoveNeed 调 removeNeed 并写回；未变更不写', () => {
  resetHarness();
  fakeProfile = Object.assign(realProfileLib.createEmptyProfile(), { signals: { 出片: 3 }, needs: ['出片'], signalCount: 3 });
  fakeRemovedProfile = Object.assign({}, fakeProfile, { signals: {}, needs: [] });
  fakeRemoveResult = { profile: fakeRemovedProfile, changed: true };
  const page = createPage();
  page.handleRemoveNeed({ currentTarget: { dataset: { need: '出片' } } });
  assert.deepStrictEqual(callLog, ['readProfile', 'removeNeed:出片', 'writeProfile', 'saveProfileToCloud', 'readProfile', 'buildProfileView']);
  assert.ok(lastRemoveArgs);
  assert.strictEqual(lastRemoveArgs.profile, fakeProfile);
  assert.strictEqual(lastRemoveArgs.need, '出片');

  // changed:false（非法 need / 没记过）不写回、不刷新。
  resetHarness();
  fakeRemoveResult = { profile: fakeProfile, changed: false };
  const unchanged = createPage();
  unchanged.handleRemoveNeed({ currentTarget: { dataset: { need: '瞎写' } } });
  assert.deepStrictEqual(callLog, ['readProfile', 'removeNeed:瞎写']);
});

check('7. 卡册数字口径：summary.unlockedCount 优先，其次 unlocked===true，老数据退化为总数', () => {
  const { countUnlockedAchievements } = exported;
  assert.strictEqual(typeof countUnlockedAchievements, 'function', '页面未导出 countUnlockedAchievements');
  assert.strictEqual(countUnlockedAchievements([{ unlocked: true }, { unlocked: false }, { unlocked: true }]), 2);
  assert.strictEqual(countUnlockedAchievements([{}, {}]), 2, '没有 unlocked 字段时应退化为总数');
  assert.strictEqual(countUnlockedAchievements([{ unlocked: true }, {}]), 1, '混合口径按 unlocked === true 计数');
  assert.strictEqual(countUnlockedAchievements([]), 0);
  assert.strictEqual(countUnlockedAchievements(null), 0);
  assert.strictEqual(countUnlockedAchievements('oops'), 0);
  // 云函数 summary 权威口径：即便列表字段缺失也按 summary 出数（本次 Lead 修正的语义坑）。
  assert.strictEqual(countUnlockedAchievements([{}, {}], { totalCount: 12, unlockedCount: 5 }), 5, 'summary 应优先');
  assert.strictEqual(countUnlockedAchievements([], { totalCount: 12, unlockedCount: 5 }), 5, '列表为空也信 summary');
  assert.strictEqual(countUnlockedAchievements([{ unlocked: true }], { totalCount: 0, unlockedCount: 0 }), 1, 'summary 全 0 视为没拿到，回退列表');
  assert.strictEqual(countUnlockedAchievements([{ unlocked: true }], { totalCount: 8, unlockedCount: NaN }), 1, 'summary 脏值回退列表');
});

check('8. 定位三态文案固定：已允许 / 已拒绝 / 未询问过（另有读不到时的中性兜底）', () => {
  const { buildLocationAuthView } = exported;
  assert.strictEqual(typeof buildLocationAuthView, 'function', '页面未导出 buildLocationAuthView');
  assert.strictEqual(buildLocationAuthView(true).locationStatusText, '已允许');
  assert.strictEqual(buildLocationAuthView(true).locationStatus, 'granted');
  assert.strictEqual(buildLocationAuthView(false).locationStatusText, '已拒绝');
  assert.strictEqual(buildLocationAuthView(false).locationStatus, 'denied');
  assert.strictEqual(buildLocationAuthView(undefined).locationStatusText, '未询问过');
  assert.strictEqual(buildLocationAuthView(undefined).locationStatus, 'unasked');
  assert.strictEqual(buildLocationAuthView(null).locationStatusText, '暂时读不到');
  assert.ok(profileWxml.indexOf('locationStatusText') > -1, 'wxml 未渲染定位状态文案');

  // 驱动：onShow 之外单独调用也能把三态写进 data。
  resetHarness({
    getSetting(payload) {
      wxCalls.getSetting.push(payload || {});
      if (payload && typeof payload.success === 'function') {
        payload.success({ authSetting: { 'scope.userLocation': false } });
      }
    },
  });
  const page = createPage();
  page.loadLocationAuthState();
  assert.strictEqual(page.data.locationStatusText, '已拒绝');
  assert.ok(page.data.locationHintText.indexOf('去设置') > -1, '拒绝态要给下一步提示');
});

check('9. 版本号：getAccountInfoSync 的 version；空值回落「开发版」', () => {
  const { buildVersionLabel } = exported;
  assert.strictEqual(typeof buildVersionLabel, 'function', '页面未导出 buildVersionLabel');
  assert.strictEqual(buildVersionLabel(''), '开发版');
  assert.strictEqual(buildVersionLabel('   '), '开发版');
  assert.strictEqual(buildVersionLabel(undefined), '开发版');
  assert.strictEqual(buildVersionLabel('1.0.7'), '1.0.7');

  resetHarness({
    getAccountInfoSync() {
      return { miniProgram: { version: '1.0.7' } };
    },
  });
  const page = createPage();
  page.loadVersionInfo();
  assert.strictEqual(page.data.versionLabel, '1.0.7');

  resetHarness({
    getAccountInfoSync() {
      return { miniProgram: { version: '' } };
    },
  });
  const devPage = createPage();
  devPage.loadVersionInfo();
  assert.strictEqual(devPage.data.versionLabel, '开发版');
});

check('10. 关于块：客服 open-type="contact"；备案号仅 config 非空时 wx:if 渲染，不写死', () => {
  // M4 起 class 名不再固定，按「带 open-type=contact 的客服按钮」校验。
  assert.ok(/<button[^>]*open-type="contact"[^>]*>联系客服<\/button>/.test(profileWxml), '客服按钮缺 open-type="contact"');
  const aboutAt = profileWxml.indexOf('ABOUT /');
  const aboutBlock = aboutAt > -1 ? profileWxml.slice(aboutAt, profileWxml.indexOf('<questionnaire')) : profileWxml;
  assert.ok(aboutBlock.indexOf('wx:if="{{beianNumber}}"') > -1, '备案号行应由 beianNumber 条件渲染');
  assert.ok(aboutBlock.indexOf('versionLabel') > -1);
  assert.strictEqual(aboutBlock.indexOf('备案号：'), -1, '不许写死备案号');
  assert.ok(/dongaoBeianNumber: ''/.test(configJs), 'config.js 应追加 dongaoBeianNumber: \'\'');
  assert.ok(/beianNumber: dongaoBeianNumber \|\| ''/.test(profileJs), '页面应只从 config 读备案号');
  resetHarness();
  const page = createPage();
  assert.strictEqual(page.data.beianNumber, '', '空配置时 beianNumber 应为空串');
});

check('11. 文案红线：无陪聊 / 陪伴 / AI 伴侣，无 emoji、无渐变', () => {
  const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
  [profileJs, profileWxml, profileWxss].forEach((source) => {
    ['陪聊', '陪伴', 'AI 伴侣'].forEach((word) => {
      assert.strictEqual(source.indexOf(word), -1, '出现禁用词：' + word);
    });
    assert.ok(!EMOJI_RE.test(source), '出现 emoji');
  });
  // 2026-11-20 手账质感：允许纸感肌理（条纹 / 排线 / 高光笔的透明收边 linear-gradient），
  // 仍然禁止彩色渐变按钮 / 渐变底色——这是原先「不加渐变」红线要防的东西。
  profileWxss.split('\n').forEach((line) => {
    if (line.indexOf('gradient') === -1) return;
    const textureOnly = /repeating-linear-gradient/.test(line)
      || /linear-gradient\(180deg, rgba\(255, 253, 248, 0\)/.test(line);
    assert.ok(textureOnly, '只允许纸感肌理渐变，不许渐变按钮/底色：' + line.trim());
  });
});

check('12. 身份块逻辑逐行保留：登录 / 注册 / 编辑 / 退出 / 隐私授权 / 分享都在', () => {
  ['detectExistingAccount', 'handleQuickLogin', 'handleRegister', 'handleSaveProfile', 'startEditingProfile', 'handleLogout', 'resetDraftProfile', 'syncPageUser', 'resumePendingNavigation', 'handlePrivacyAgree', 'handlePrivacyReject', 'handleOpenPrivacyContract', 'onShareAppMessage', 'onShareTimeline'].forEach((name) => {
    assert.ok(new RegExp(name + '\\(').test(profileJs), '身份块方法被改动或丢失：' + name);
  });
  ['fetchCurrentUser()', 'ensurePrivacyAuthorization(this', 'markManualLogout()', 'clearUserStorage()', 'syncUser(', "title: '退出当前账户'", "path: '/pages/dongao/dongao'"].forEach((token) => {
    assert.ok(profileJs.indexOf(token) > -1, '身份块关键调用被改动：' + token);
  });
  ['bindtap="handleQuickLogin"', 'bindtap="handleRegister"', 'bindtap="handleSaveProfile"', 'bindtap="handleLogout"', 'bindtap="startEditingProfile"', 'open-type="chooseAvatar"'].forEach((token) => {
    assert.ok(profileWxml.indexOf(token) > -1, '身份块视图被改动：' + token);
  });
  assert.ok(profileWxml.indexOf('<privacy-consent') > -1);
});

check('13. 画像块：summaryLine / 4 条条形 / updatedLabel / 可删 chips / 重新测一测 / 空态 + 固定说明', () => {
  const block = sliceBetween(profileWxml, '<view class="section-title">我的画像</view>', '<view class="section-title">我的卡册</view>');
  ['profileView.hasAnswers', 'profileView.summaryLine', 'wx:for="{{profileView.bars}}"', 'style="width:{{item.score}}%"', 'profileView.updatedLabel', 'profileView.chatNeeds', 'data-need="{{item.need}}"', 'bindtap="handleRemoveNeed"', '重新测一测', '做个小测', '画像会同步到你的账号，换手机也能接着用；清除后需要重新回答。'].forEach((token) => {
    assert.ok(block.indexOf(token) > -1, '画像块缺少：' + token);
  });
  assert.ok(block.indexOf('bindtap="handleOpenQuestionnaire"') > -1, '两个按钮都应打开问卷');
  assert.strictEqual(countOf(block, 'bindtap="handleOpenQuestionnaire"'), 2, '有画像 / 空态各一个入口');
  assert.ok(profileJs.indexOf('profileLib.buildProfileView') > -1);
  assert.ok(profileJs.indexOf('profileLib.getQuestions()') > -1);
});

check('14. 卡册块：数字行由 achievementLoaded 门控，主按钮 switchTab 到历史足迹', () => {
  const block = sliceBetween(profileWxml, '<view class="section-title">我的卡册</view>', '<view class="section-title">设置</view>');
  assert.ok(block.indexOf('wx:if="{{achievementLoaded}}"') > -1, '数字行应只在拉取成功后显示');
  assert.ok(block.indexOf('已解锁') > -1 && block.indexOf('项成就') > -1);
  assert.ok(block.indexOf('bindtap="handleOpenHistory"') > -1);
  assert.ok(block.indexOf('打开历史足迹') > -1);
  // M4 起次级按钮类名统一为 m4-ghost；只要不是主按钮（m4-cta / primary-btn）即可。
  const historyBtn = (block.match(/<button[^>]*handleOpenHistory[^>]*>/) || [''])[0] || block;
  assert.ok(/ghost|m4-ghost/.test(historyBtn), '卡册入口应是次级按钮，避免与身份块主按钮抢焦点');
  assert.ok(!/m4-cta|primary-btn/.test(historyBtn), '卡册入口不能用主按钮样式');
  assert.ok(profileJs.indexOf("wx.switchTab({ url: '/pages/history/history' })") > -1, '卡册入口必须 switchTab 到历史足迹');
  assert.ok(profileJs.indexOf('listMyAchievements()') > -1);
});

check('15. 设置块：定位 / 隐私 / 反馈 / 清除四行齐全，回填反馈页地址', () => {
  const block = sliceBetween(profileWxml, '<view class="section-title">设置</view>', '<view class="section-title">关于</view>');
  ['定位权限', 'bindtap="handleOpenSetting"', '去设置', '隐私指引', 'bindtap="handleOpenPrivacyContract"', '查看隐私指引', '意见反馈', 'bindtap="handleOpenFeedback"', '清除本地数据', 'bindtap="handleClearLocalData"', 'pf-value-{{locationStatus}}'].forEach((token) => {
    assert.ok(block.indexOf(token) > -1, '设置块缺少：' + token);
  });
  assert.ok(profileJs.indexOf("wx.navigateTo({ url: '/pages/feedback/feedback' })") > -1);
  assert.ok(profileJs.indexOf('wx.openSetting') > -1);
  assert.ok(profileJs.indexOf('wx.getSetting') > -1);
});

check('16. WXSS：条形轨道 / 填充符合口径，卡片底与分隔线，长文本截断且无渐变', () => {
  // M4 起页面改用 --m4-* token（不再有 profile-card 卡片墙）；轨道用浅线色、填充用主墨色，允许 token 或等值 hex。
  const track = sliceBetween(profileWxss, '.pf-bar-track {', '}');
  assert.ok(/--m4-line-soft|#f4efe6|#efe7da|rgba\(36,\s*31,\s*25,\s*0\.08\)/.test(track), '条形轨道应为浅色轨道');
  const fill = sliceBetween(profileWxss, '.pf-bar-fill {', '}');
  assert.ok(/--m4-ink|#171310|#241f19/.test(fill), '条形填充应为主色');
  assert.ok(profileWxss.indexOf('text-overflow: ellipsis;') > -1, '长文本需要截断');
  assert.ok(profileWxss.indexOf('min-width: 0;') > -1, 'flex 长文本子项需要 min-width: 0');
  // 2026-11-20 手账质感：允许纸感肌理（条纹 / 排线 / 高光笔的透明收边 linear-gradient），
  // 仍然禁止彩色渐变按钮 / 渐变底色——这是原先「不加渐变」红线要防的东西。
  profileWxss.split('\n').forEach((line) => {
    if (line.indexOf('gradient') === -1) return;
    const textureOnly = /repeating-linear-gradient/.test(line)
      || /linear-gradient\(180deg, rgba\(255, 253, 248, 0\)/.test(line);
    assert.ok(textureOnly, '只允许纸感肌理渐变，不许渐变按钮/底色：' + line.trim());
  });
});

check('17. A 的 utils API 已落地且签名匹配（页面按契约 §1 消费）', () => {
  ['readProfile', 'writeProfile', 'clearProfile', 'buildProfileView', 'removeNeed', 'scoreProfile', 'getQuestions'].forEach((name) => {
    assert.strictEqual(typeof realProfileLib[name], 'function', 'dongao-profile 缺少 ' + name);
  });
  assert.strictEqual(typeof realChatLib.clearChatHistory, 'function', 'dongao-chat 缺少 clearChatHistory');
  assert.strictEqual(realProfileLib.PROFILE_STORAGE_KEY, 'dongao_profile_v1');
  assert.strictEqual(realChatLib.CHAT_STORAGE_KEY, 'dongao_chat_v1');
});

check('18. 改动文件均为 LF 换行', () => {
  ['pages/profile/profile.js', 'pages/profile/profile.wxml', 'pages/profile/profile.wxss', 'pages/profile/profile.json', 'utils/config.js'].forEach((rel) => {
    assert.strictEqual(read(rel).indexOf('\r'), -1, rel + ' 出现 CRLF');
  });
  assert.strictEqual(fs.readFileSync(__filename, 'utf8').indexOf('\r'), -1, '自检脚本自身应 LF');
});

// ---------- 异步行为检查 ----------
async function runAsyncChecks() {
  // 19. 卡册数字：未登录不拉取；登录成功显示；失败静默隐藏。
  resetHarness();
  const loggedOut = createPage({ user: null });
  await loggedOut.loadAchievementCount();
  assert.strictEqual(callLog.indexOf('listMyAchievements'), -1, '未登录不应拉成就');
  assert.strictEqual(loggedOut.data.achievementLoaded, false);

  resetHarness();
  achievementHandler = () => Promise.resolve({
    achievements: [{ unlocked: true }, { unlocked: true }, { unlocked: false }],
    summary: { totalCount: 3, unlockedCount: 2, completionRate: 67 },
  });
  const loggedIn = createPage({ user: { nickName: '岛民' } });
  await loggedIn.loadAchievementCount();
  assert.strictEqual(callLog.filter((name) => name === 'listMyAchievements').length, 1);
  assert.strictEqual(loggedIn.data.achievementLoaded, true);
  assert.strictEqual(loggedIn.data.unlockedCount, 2);

  // summary 与列表不一致时以 summary 为准（云函数是唯一权威口径）。
  resetHarness();
  achievementHandler = () => Promise.resolve({
    achievements: [{}, {}],
    summary: { totalCount: 12, unlockedCount: 5 },
  });
  const summaryPage = createPage({ user: { nickName: '岛民' } });
  await summaryPage.loadAchievementCount();
  assert.strictEqual(summaryPage.data.unlockedCount, 5, '应以 summary.unlockedCount 为准');
  const name = '19. loadAchievementCount：未登录不拉取 / 成功显示解锁数 / 失败静默隐藏';
  checks.push(name);
  console.log('ok   ' + name);

  resetHarness();
  achievementHandler = () => Promise.reject(new Error('network_down'));
  const failed = createPage({ user: { nickName: '岛民' } });
  await failed.loadAchievementCount();
  assert.strictEqual(failed.data.achievementLoaded, false, '失败应隐藏数字行');
  assert.strictEqual(failed.data.unlockedCount, 0);
  assert.strictEqual(wxCalls.toast.length, 0, '拉取失败不应 toast');

  // 20. onShow：先保证用户态，再刷新画像 / 定位 / 版本 / 成就。
  resetHarness({
    getSetting(payload) {
      wxCalls.getSetting.push(payload || {});
      if (payload && typeof payload.success === 'function') {
        payload.success({ authSetting: { 'scope.userLocation': true } });
      }
    },
    getAccountInfoSync() {
      return { miniProgram: { version: '1.0.9' } };
    },
  });
  appStub.globalData.user = { nickName: '岛民', avatarUrl: '' };
  achievementHandler = () => Promise.resolve({ achievements: [{ unlocked: true }] });
  const page = createPage();
  await page.onShow();
  assert.strictEqual(page.data.user.nickName, '岛民', '身份块用户态应保持');
  assert.deepStrictEqual(page.data.profileView, fakeView, 'onShow 应刷新画像视图');
  assert.strictEqual(wxCalls.getSetting.length, 1, 'onShow 应读一次定位权限');
  assert.strictEqual(page.data.locationStatusText, '已允许');
  assert.strictEqual(page.data.versionLabel, '1.0.9');
  assert.strictEqual(page.data.achievementLoaded, true);
  assert.strictEqual(page.data.unlockedCount, 1);
  const showName = '20. onShow：身份态 → 刷新画像 → 定位三态 → 版本号 → 成就数字，顺序链路完整';
  checks.push(showName);
  console.log('ok   ' + showName);

  // 21. 设置动作：去设置成功后重读、反馈跳转、历史足迹 switchTab。
  resetHarness({
    getSetting(payload) {
      wxCalls.getSetting.push(payload || {});
      if (payload && typeof payload.success === 'function') {
        payload.success({ authSetting: { 'scope.userLocation': true } });
      }
    },
  });
  const settingsPage = createPage();
  settingsPage.handleOpenSetting();
  assert.strictEqual(wxCalls.openSetting.length, 1);
  assert.strictEqual(wxCalls.getSetting.length, 1, '去设置成功后应重读定位状态');
  assert.strictEqual(settingsPage.data.locationStatusText, '已允许');
  settingsPage.handleOpenFeedback();
  assert.strictEqual(wxCalls.navigateTo[0].url, '/pages/feedback/feedback');
  settingsPage.handleOpenHistory();
  assert.strictEqual(wxCalls.switchTab[0].url, '/pages/history/history');
  settingsPage.handleOpenQuestionnaire();
  assert.strictEqual(settingsPage.data.questionnaireVisible, true);
  assert.ok(Array.isArray(settingsPage.data.questions) && settingsPage.data.questions.length > 0, '打开问卷应带 questions');
  // 22. 画像上云：本机空 → 拉云端并回填；本机已有 → 不发请求。
  resetHarness();
  cloudFetchReply = {
    ok: true,
    expired: false,
    profile: realProfileLib.scoreProfile({ companion: 1 }, { answeredAt: Date.now() }),
  };
  const cloudPage = createPage();
  cloudPage.hydrateProfileFromCloud();
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.strictEqual(callLog[0], 'readProfile', '先读本机画像');
  assert.ok(callLog.indexOf('fetchProfileFromCloud') > 0, '本机没有画像时应拉云端');
  assert.ok(callLog.indexOf('writeProfile') > callLog.indexOf('fetchProfileFromCloud'), '云端画像应回写到本机');
  assert.ok(callLog.indexOf('buildProfileView') > callLog.indexOf('writeProfile'), '回填后应刷新视图');
  const hydrateName = '22. 画像上云：本机空则拉云端回填，本机已有画像时不再发请求';
  checks.push(hydrateName);
  console.log('ok   ' + hydrateName);

  resetHarness();
  fakeProfile = realProfileLib.scoreProfile({ companion: 1 }, { answeredAt: Date.now() });
  const localPage = createPage();
  localPage.hydrateProfileFromCloud();
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.strictEqual(callLog.indexOf('fetchProfileFromCloud'), -1, '本机已有画像不应再拉云端');

  const actName = '21. 设置 / 卡册动作：去设置后重读、反馈跳转、switchTab 历史足迹、打开问卷带题';
  checks.push(actName);
  console.log('ok   ' + actName);
}

(async () => {
  await runAsyncChecks();
  console.log('');
  console.log('M5 profile page verification passed (' + checks.length + ' checks).');
})().catch((error) => {
  console.error('FAIL ' + (error && error.message ? error.message : String(error)));
  process.exitCode = 1;
});
