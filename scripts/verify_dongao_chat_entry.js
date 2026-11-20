// M3「问问遛遛」记录页入口自检：浮标 + chat-panel 浮层接线 + buildChatMissionText 纯函数。
// 口径：.tmp/m3-contract.md §3.7 / §4。静态断言 + 用 wx / getApp / Page 桩 require 页面定义后驱动 handler；
// 不依赖微信开发者工具，真机渲染（浮标位置、安全区、面板遮罩）仍需真机回归。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const read = (rel) => fs.readFileSync(path.join(MP, rel), 'utf8');

const recordJs = read('pages/record/record.js');
const recordWxml = read('pages/record/record.wxml');
const recordWxss = read('pages/record/record.wxss');
const recordJson = JSON.parse(read('pages/record/record.json'));

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
  console.log('ok   ' + name);
}

// 取 source 在 startToken（含）与 endToken（不含）之间的片段，把断言限定在某个函数里。
function sliceBetween(source, startToken, endToken) {
  const start = source.indexOf(startToken);
  assert.ok(start > -1, '找不到 ' + startToken);
  const end = source.indexOf(endToken, start + startToken.length);
  assert.ok(end > start, '找不到 ' + endToken);
  return source.slice(start, end);
}

function countOf(source, token) {
  return source.split(token).length - 1;
}

function cssRule(className) {
  const at = recordWxss.indexOf(className + ' {');
  assert.ok(at > -1, 'record.wxss 缺少 ' + className);
  const end = recordWxss.indexOf('}', at);
  return recordWxss.slice(at, end + 1);
}

// ---------- 页面定义加载器 ----------
// record.js 顶部有 getApp()、结尾有 Page()；自检用最小桩 require 进来，
// 既拿模块导出（纯函数），也拿 data 初值与 handler 来驱动，不执行 onLoad。
const realConfig = Object.assign({}, require(path.join(MP, 'utils', 'config.js')));
const configStub = Object.assign({}, realConfig);

let pageDefinition = null;
global.getApp = () => ({ globalData: {} });
global.wx = {
  getStorageSync: () => '',
  setStorageSync: () => {},
  showToast: () => {},
  showModal: () => {},
  showLoading: () => {},
  hideLoading: () => {},
};
global.Page = (definition) => {
  pageDefinition = definition;
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (typeof request === 'string' && /utils[\\/]config(\.js)?$/.test(request)) {
    return configStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const RECORD_FILE = path.join(MP, 'pages', 'record', 'record.js');
const RECORD_KEY = require.resolve(RECORD_FILE);
function loadRecordModule(chatEnabled) {
  configStub.dongaoChatEnabled = chatEnabled;
  pageDefinition = null;
  delete require.cache[RECORD_KEY];
  const exported = require(RECORD_KEY);
  return { exported, definition: pageDefinition };
}

const enabledLoad = loadRecordModule(true);
const disabledLoad = loadRecordModule(false);
Module._load = originalLoad;

function createPage(definition, dataPatch) {
  const page = {
    data: Object.assign(JSON.parse(JSON.stringify(definition.data)), dataPatch || {}),
    patches: [],
    setData(patch) {
      this.patches.push(patch);
      Object.keys(patch).forEach((key) => {
        this.data[key] = patch[key];
      });
    },
  };
  return page;
}

check('① record.json 注册 chat-panel，原有组件不丢', () => {
  const using = recordJson.usingComponents || {};
  assert.strictEqual(using['chat-panel'], '/components/chat-panel/chat-panel', 'usingComponents 缺少 chat-panel 或路径不对');
  assert.ok(using['mission-list'], 'mission-list 应保留注册');
  assert.ok(using['privacy-consent'], 'privacy-consent 应保留注册');
});

check('② record.wxml：右侧浮标 + chat-panel 4 属性 + 2 事件', () => {
  const fabAt = recordWxml.indexOf('class="record-chat-fab"');
  assert.ok(fabAt > -1, '缺少浮标 .record-chat-fab');
  const fabTag = recordWxml.slice(recordWxml.lastIndexOf('<view', fabAt), recordWxml.indexOf('>', fabAt) + 1);
  assert.ok(fabTag.indexOf('bindtap="handleChatOpen"') > -1, '浮标缺少 bindtap="handleChatOpen"');
  assert.ok(fabTag.indexOf('hover-class="record-chat-fab-hover"') > -1, '浮标缺少按压反馈 hover-class');
  assert.ok(recordWxml.indexOf('<text class="record-chat-fab-glyph">问</text>') > -1, '浮标文字应是「问」');

  assert.strictEqual(countOf(recordWxml, '<chat-panel'), 1, 'chat-panel 应只出现一次');
  const panelAt = recordWxml.indexOf('<chat-panel');
  const panelTag = recordWxml.slice(panelAt, recordWxml.indexOf('/>', panelAt) + 2);
  [
    'visible="{{chatPanelVisible}}"',
    'entry="mission"',
    'spotName="{{spotBarName}}"',
    'mission="{{chatMissionText}}"',
    'bind:close="handleChatPanelClose"',
    'bind:sendcomplete="handleChatPanelSendComplete"',
  ].forEach((token) => assert.ok(panelTag.indexOf(token) > -1, 'chat-panel 缺少绑定: ' + token));
  assert.strictEqual(panelTag.indexOf(' ...'), -1, 'WXML 不支持 spread');

  // 位置：根节点末尾、save-action-bar 之后、privacy-consent 之前；整块由开关门控。
  const saveBarAt = recordWxml.indexOf('class="save-action-bar"');
  const rootElseAt = recordWxml.indexOf('<view wx:else class="page-shell empty-copy"');
  const privacyAt = recordWxml.indexOf('<privacy-consent');
  assert.ok(saveBarAt > -1 && fabAt > saveBarAt && panelAt > saveBarAt, '入口应在保存栏之后');
  assert.ok(panelAt < rootElseAt, 'chat-panel 必须仍在 theme && draft 的根节点内');
  assert.ok(rootElseAt < privacyAt, 'privacy-consent 仍在根节点之后');
  assert.ok(recordWxml.indexOf('wx:if="{{chatEntryEnabled}}"') > -1, '入口整块应由显式布尔开关 chatEntryEnabled 门控');
  assert.strictEqual(recordWxml.indexOf('pages/chat'), -1, 'record.wxml 不能出现 pages/chat');
});

check('③ buildChatMissionText：展开优先 / 第一条未完成 / 空串', () => {
  const { buildChatMissionText } = enabledLoad.exported;
  assert.strictEqual(typeof buildChatMissionText, 'function', 'record.js 未导出 buildChatMissionText');
  const theme = { missions: ['任务A', '任务B', '任务C'] };
  const emptyDraft = { completedMissions: [], missionReviews: {} };
  assert.strictEqual(buildChatMissionText(theme, emptyDraft, '任务B'), '任务B', '应优先当前展开任务');
  assert.strictEqual(buildChatMissionText(theme, { completedMissions: ['任务A'], missionReviews: {} }, '任务A'), '任务A', '展开的任务优先（即使已打卡）');
  assert.strictEqual(buildChatMissionText(theme, emptyDraft, ''), '任务A', '没有展开应给第一条未完成任务');
  assert.strictEqual(buildChatMissionText(theme, { completedMissions: ['任务A'], missionReviews: {} }, ''), '任务B', '第一条未完成应跳过已打卡任务');
  assert.strictEqual(
    buildChatMissionText(theme, { completedMissions: ['任务A'], missionReviews: { 任务A: { status: 'needs_recheck' } } }, ''),
    '任务A',
    'needs_recheck 的任务应视为未完成'
  );
  assert.strictEqual(buildChatMissionText(theme, { completedMissions: ['任务A', '任务B', '任务C'], missionReviews: {} }, ''), '', '全部打完给空串');
  assert.strictEqual(buildChatMissionText(theme, emptyDraft, '__summary__'), '任务A', '非本页 mission（__summary__）不应传给 AI');
  assert.strictEqual(buildChatMissionText(null, null, ''), '', '空 theme / draft 应给空串');
  assert.strictEqual(buildChatMissionText({ missions: null }, {}, '任务A'), '', 'missions 缺失应给空串');
  assert.strictEqual(buildChatMissionText({ missions: [] }, {}, ''), '', '空 missions 应给空串');
  const snapshot = JSON.parse(JSON.stringify(emptyDraft));
  buildChatMissionText(theme, emptyDraft, '任务B');
  assert.deepStrictEqual(emptyDraft, snapshot, 'buildChatMissionText 不应修改 draft');
});

check('④ 开关分支：config.dongaoChatEnabled 关掉时整块不渲染、点击不打开', () => {
  assert.ok(/const \{ dongaoChatEnabled \} = require\('\.\.\/\.\.\/utils\/config'\);/.test(recordJs), 'record.js 应从 utils/config.js 读开关，不能写死');
  assert.ok(recordJs.indexOf('const CHAT_ENTRY_ENABLED = !!dongaoChatEnabled;') > -1, '开关应由 dongaoChatEnabled 推导');
  assert.ok(enabledLoad.definition, '开关打开时页面没有调用 Page()');

  // 开：门控为 true、默认不展开面板、任务文案为空串。
  assert.strictEqual(enabledLoad.definition.data.chatEntryEnabled, true, '开关打开时 chatEntryEnabled 应为 true');
  assert.strictEqual(enabledLoad.definition.data.chatPanelVisible, false, '默认面板应关闭');
  assert.strictEqual(enabledLoad.definition.data.chatMissionText, '', '开关打开时任务文案初值应是空串');

  // 关：chatEntryEnabled = false → wxml 的 wx:if={{chatEntryEnabled}} 为假，整块不渲染。
  assert.strictEqual(disabledLoad.definition.data.chatEntryEnabled, false, '开关关闭时 chatEntryEnabled 应为 false');
  assert.strictEqual(typeof disabledLoad.definition.data.chatMissionText, 'string', 'chatMissionText 应始终是字符串，不承担门控');

  const disabledPage = createPage(disabledLoad.definition);
  disabledLoad.definition.handleChatOpen.call(disabledPage);
  assert.deepStrictEqual(disabledPage.patches, [], '开关关闭时点击不应打开浮层');

  // 开：点击只下发 chatPanelVisible / chatMissionText，且不碰定位与草稿。
  const fakeTheme = { missions: ['任务A', '任务B'] };
  const fakeDraft = { completedMissions: ['任务A'], missionReviews: {} };
  const enabledPage = createPage(enabledLoad.definition, { theme: fakeTheme, draft: fakeDraft, expandedMission: '', activeMission: '任务A' });
  enabledLoad.definition.handleChatOpen.call(enabledPage);
  assert.strictEqual(enabledPage.data.chatPanelVisible, true, '点击后应打开浮层');
  assert.strictEqual(enabledPage.data.chatMissionText, '任务B', '没展开时应带第一条未完成任务');
  assert.deepStrictEqual(
    Object.keys(enabledPage.patches[0]).sort(),
    ['chatMissionText', 'chatPanelVisible'],
    'handleChatOpen 只应下发这两个字段'
  );

  const expandedPage = createPage(enabledLoad.definition, { theme: fakeTheme, draft: fakeDraft, expandedMission: '任务A' });
  enabledLoad.definition.handleChatOpen.call(expandedPage);
  assert.strictEqual(expandedPage.data.chatMissionText, '任务A', '展开时应带当前展开任务');

  const openBody = sliceBetween(recordJs, 'handleChatOpen() {', 'handleChatPanelClose() {');
  ['stopTracking', 'switchTab', 'navigateTo', 'setDraft', 'setWalkDraft', 'stopWalkStatusPolling'].forEach((token) => {
    assert.strictEqual(openBody.indexOf(token), -1, 'handleChatOpen 不应出现 ' + token);
  });
});

check('⑤ 保存链路 / walkDraft 未被改动：handleSave 无 chat 调用，关闭与发送完成只动 UI', () => {
  const saveBody = sliceBetween(recordJs, 'async handleSave() {', 'updateSaveProgress(text, current, total, percent) {');
  assert.ok(saveBody.length > 1000, 'handleSave 片段异常（锚点可能失效）');
  assert.strictEqual(/chat/i.test(saveBody), false, 'handleSave 不应出现任何 chat 相关调用');

  const closeBody = sliceBetween(recordJs, 'handleChatPanelClose() {', 'handleChatPanelSendComplete() {');
  assert.ok(closeBody.indexOf('chatPanelVisible: false') > -1, '关闭应只把 chatPanelVisible 置 false');
  ['setDraft', 'setWalkDraft', 'requestUpload', 'uploadAsset', 'walkDraft'].forEach((token) => {
    assert.strictEqual(closeBody.indexOf(token), -1, '关闭面板不应触碰 ' + token);
  });

  const sendBody = sliceBetween(recordJs, 'handleChatPanelSendComplete() {', 'noop() {');
  ['setDraft', 'setWalkDraft', 'walkDraft', 'requestUpload', 'uploadAsset'].forEach((token) => {
    assert.strictEqual(sendBody.indexOf(token), -1, 'sendcomplete 不应触碰 ' + token);
  });

  const fakeDraft = { completedMissions: [], missionReviews: {} };
  const page = createPage(enabledLoad.definition, { theme: { missions: ['任务A'] }, draft: fakeDraft });
  const before = JSON.parse(JSON.stringify(page.data.draft));
  enabledLoad.definition.handleChatPanelSendComplete.call(page, {
    detail: { reply: { reply: '婚礼堂下午光线好' }, signal: { need: '出片', delta: 1 }, changedProfile: { primary: 'couple' } },
  });
  assert.deepStrictEqual(page.patches, [], 'sendcomplete 不应 setData（画像由 chat-panel 自己落库）');
  assert.deepStrictEqual(page.data.draft, before, 'sendcomplete 不应改 walkDraft');
});

check('⑥ record.wxss：浮标常量正确、追加在文件末尾、不与 save-action-bar 冲突', () => {
  const fabRule = cssRule('.record-chat-fab');
  assert.ok(/position:\s*fixed/.test(fabRule), '浮标应 fixed 定位');
  assert.ok(/right:\s*24rpx/.test(fabRule), '浮标 right 应为 24rpx');
  const bottomMatch = fabRule.match(/bottom:\s*([^;]+);/);
  assert.ok(bottomMatch, '浮标缺少 bottom');
  const bottom = bottomMatch[1].trim();
  assert.ok(bottom.indexOf('safe-area-inset-bottom') > -1, 'bottom 应叠加 env(safe-area-inset-bottom)');
  const baseMatch = bottom.match(/^calc\(\s*(\d+(?:\.\d+)?)rpx/);
  assert.ok(baseMatch, 'bottom 应写成 calc(Nrpx + env(...)): ' + bottom);
  const baseBottom = Number(baseMatch[1]);
  assert.ok(baseBottom >= 200, 'bottom 起始值应 >= 200rpx: ' + baseBottom);
  assert.ok(/width:\s*96rpx/.test(fabRule), '浮标直径应为 96rpx（width）');
  assert.ok(/height:\s*96rpx/.test(fabRule), '浮标直径应为 96rpx（height）');
  assert.ok(/border-radius:\s*50%/.test(fabRule), '浮标应为圆形');
  assert.ok(/background:\s*#626247/i.test(fabRule), '浮标底色应为 #626247');
  assert.ok(/color:\s*#fffdf8/i.test(fabRule), '浮标文字色应为 #fffdf8');
  assert.ok(cssRule('.record-chat-fab-glyph').indexOf('color: #fffdf8') > -1, '浮标字色应由 glyph 显式声明');

  // 追加在文件末尾：所有 record-chat 规则都在 M2 最后一段（@keyframes location-pulse）之后。
  const lastM2BlockAt = recordWxss.indexOf('@keyframes location-pulse');
  assert.ok(lastM2BlockAt > -1, '找不到 M2 的 location-pulse 动画');
  ['.record-chat-entry', '.record-chat-fab', '.record-chat-fab-glyph', '.record-chat-fab-hover'].forEach((cls) => {
    assert.ok(recordWxss.indexOf(cls + ' {') > lastM2BlockAt, cls + ' 应追加在文件末尾');
  });

  // 不侵占记录页基础区间（地图/地点 ~ 定位条；点位任务条已按真机反馈移除）。
  const mapAt = recordWxss.indexOf('.record-map {');
  const metaAt = recordWxss.indexOf('.record-meta {');
  const statusAt = recordWxss.indexOf('.location-status-bar {');
  assert.ok(mapAt > -1 && metaAt > mapAt && statusAt > metaAt, '记录页基础区间锚点失效');
  const baseSection = recordWxss.slice(mapAt, statusAt);
  assert.strictEqual(baseSection.indexOf('box-shadow'), -1, '记录页基础区间不应出现 box-shadow');
  assert.strictEqual(baseSection.indexOf('record-chat'), -1, '浮标样式不应插进记录页基础区间');

  // 不遮保存栏：save-action-bar 高度 = 上下 padding 18/28rpx + 按钮 min-height 96rpx = 142rpx。
  const saveBarRule = cssRule('.save-action-bar');
  const paddingMatch = saveBarRule.match(/padding:\s*(\d+)rpx\s+\d+rpx\s+(\d+)rpx/);
  assert.ok(paddingMatch, 'save-action-bar padding 解析失败');
  const saveBtnMatch = cssRule('.save-btn').match(/min-height:\s*(\d+)rpx/);
  assert.ok(saveBtnMatch, 'save-btn min-height 解析失败');
  const saveBarHeight = Number(paddingMatch[1]) + Number(paddingMatch[2]) + Number(saveBtnMatch[1]);
  assert.ok(baseBottom >= saveBarHeight + 40, '浮标 bottom(' + baseBottom + 'rpx) 应比保存栏高度(' + saveBarHeight + 'rpx) 至少高 40rpx');
});

check('⑦ data / handler 收敛：只新增 3 个 data 字段与 3 个 handler', () => {
  const dataKeys = Object.keys(enabledLoad.definition.data).filter((key) => /^chat/i.test(key)).sort();
  assert.deepStrictEqual(dataKeys, ['chatEntryEnabled', 'chatMissionText', 'chatPanelVisible'], 'chat* data 字段应只有 chatEntryEnabled / chatMissionText / chatPanelVisible');
  const methods = Object.keys(enabledLoad.definition).filter((key) => /chat/i.test(key)).sort();
  assert.deepStrictEqual(methods, ['handleChatOpen', 'handleChatPanelClose', 'handleChatPanelSendComplete'], 'chat* handler 应只有 3 个');
});

check('⑧ 改动文件均为 LF 换行，且 node --check 可解析', () => {
  ['pages/record/record.js', 'pages/record/record.wxml', 'pages/record/record.wxss', 'pages/record/record.json'].forEach((rel) => {
    assert.strictEqual(read(rel).indexOf('\r'), -1, rel + ' 出现 CRLF');
  });
  assert.strictEqual(fs.readFileSync(__filename, 'utf8').indexOf('\r'), -1, '自检脚本自身应 LF');
});

console.log('');
console.log('M3 chat entry verification passed (' + checks.length + ' checks).');
