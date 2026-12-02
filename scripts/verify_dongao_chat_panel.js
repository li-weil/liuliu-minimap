// M3 静态自检：components/chat-panel 双入口面板 + pages/chat 改造 + utils/dongao-chat 纯逻辑 + 服务/接口接线。
// 只读源码、直接 require 纯函数；页面 / 组件依赖 wx / Page / Component，所以只用文本断言。
// 口径：.tmp/m3-contract.md §3 / §4 表格 ①–⑦。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const read = (rel) => fs.readFileSync(path.join(MP, rel), 'utf8');

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
  console.log('ok   ' + name);
}

function countOf(source, token) {
  return source.split(token).length - 1;
}

// 取 source 在 startToken（含）与 endToken（不含）之间的片段，把断言限定在某段配置 / 样式里。
function sliceBetween(source, startToken, endToken) {
  const start = source.indexOf(startToken);
  assert.ok(start > -1, '找不到 ' + startToken);
  const end = source.indexOf(endToken, start + startToken.length);
  assert.ok(end > start, '找不到 ' + endToken);
  return source.slice(start, end);
}

function createFakeStorage(initial) {
  const store = Object.assign({}, initial || {});
  return {
    store: store,
    getStorageSync(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : '';
    },
    setStorageSync(key, value) {
      store[key] = value;
    },
    removeStorageSync(key) {
      delete store[key];
    },
  };
}

// M4 视觉规范（.tmp/m4-b-rules.md §1）：组件里允许出现的 hex = token 值 + 规则里点名过的纸感色。
const PALETTE = ['#f4efe6', '#fffefb', '#fffdf8', '#f7f1e4', '#171310', '#6d665c', '#9a9082', '#c9b795', '#2f6f6a', '#a55449', '#e6ddcd', '#4a4136'];
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const chatLib = require(path.join(MP, 'utils', 'dongao-chat.js'));
const profileLib = require(path.join(MP, 'utils', 'dongao-profile.js'));
const config = require(path.join(MP, 'utils', 'config.js'));

const panelJs = read('components/chat-panel/chat-panel.js');
const panelWxml = read('components/chat-panel/chat-panel.wxml');
const panelWxss = read('components/chat-panel/chat-panel.wxss');
const panelJson = JSON.parse(read('components/chat-panel/chat-panel.json'));
const pageJs = read('pages/chat/chat.js');
const pageWxml = read('pages/chat/chat.wxml');
const pageWxss = read('pages/chat/chat.wxss');
const pageJson = JSON.parse(read('pages/chat/chat.json'));
const apiJs = read('services/api.js');
const chatServiceJs = read('services/chat.js');
const configJs = read('utils/config.js');
const chatLibSource = read('utils/dongao-chat.js');

check('① services/api.js：dongaoChat 端点按合同归一化，且列入 CLOUD_ONLY_ENDPOINTS', () => {
  const cloudOnlyBlock = sliceBetween(apiJs, 'const CLOUD_ONLY_ENDPOINTS = new Set([', ']);');
  assert.ok(cloudOnlyBlock.indexOf("'dongaoChat'") > -1, 'CLOUD_ONLY_ENDPOINTS 缺少 dongaoChat');
  const start = apiJs.indexOf('  dongaoChat: {');
  const end = apiJs.indexOf('  listMyTeamWalks: {');
  assert.ok(start > -1, 'ENDPOINTS 缺少 dongaoChat');
  assert.ok(end > start, 'dongaoChat 后面应继续是原有端点');
  const block = apiJs.slice(start, end);
  assert.ok(block.indexOf("cloudName: 'dongaoChat'") > -1, 'cloudName 应为 dongaoChat');
  ['reply', 'confidence', 'signal', 'sources', 'fallback', 'rateLimited', 'used', 'limit'].forEach((field) => {
    assert.ok(block.indexOf(field + ':') > -1, '归一化缺少字段 ' + field);
  });
  assert.ok(block.indexOf('slice(0, 4)') > -1, 'sources 最多 4 条');
  assert.ok(block.indexOf('|| 60') > -1, 'limit 缺省应为 60');
  assert.ok(block.indexOf('web:') === -1, 'dongaoChat 不应有 Web 分支');
});

check('② utils/config.js：dongaoChatEnabled 开关存在且为布尔', () => {
  assert.ok(configJs.indexOf('dongaoChatEnabled') > -1, '缺少 dongaoChatEnabled');
  assert.strictEqual(typeof config.dongaoChatEnabled, 'boolean');
});

check('③a normalizeMessages：脏 storage 只保留合法消息、补齐去重 id、截断超长内容', () => {
  assert.deepStrictEqual(chatLib.normalizeMessages('not-json'), []);
  assert.deepStrictEqual(chatLib.normalizeMessages(null), []);
  assert.deepStrictEqual(chatLib.normalizeMessages({ a: 1 }), []);
  const dirty = [
    { id: 'a', role: 'user', content: ' 几点有船 ', at: 111 },
    { id: 'a', role: 'assistant', content: '重复 id', at: 112 },
    { role: 'system', content: '角色非法' },
    { role: 'assistant', content: '   ' },
    { role: 'user', content: { nope: 1 } },
    null,
    'oops',
  ];
  const messages = chatLib.normalizeMessages(dirty);
  assert.strictEqual(messages.length, 2);
  assert.strictEqual(messages[0].content, '几点有船');
  assert.strictEqual(messages[0].at, 111);
  assert.notStrictEqual(messages[0].id, messages[1].id, '重复 id 应重新生成');
  messages.forEach((item) => {
    assert.ok(item.role === 'user' || item.role === 'assistant');
    assert.ok(typeof item.content === 'string' && item.content.length > 0);
    assert.ok(typeof item.id === 'string' && item.id.length > 0);
  });
  const longText = new Array(500).join('字');
  const truncated = chatLib.normalizeMessages([{ role: 'user', content: longText }]);
  // tab 回复上限 160 字，单条存储放到 400 才够「160 字回复 + 历史脏数据」，同时仍能挡住异常大字段。
  assert.strictEqual(truncated[0].content.length, 400, '单条内容应截断到 400 字');
});

check('③b appendMessage：追加后按 30 条裁剪，最旧的先出队，且不就地改入参', () => {
  let messages = [];
  for (let i = 0; i < 40; i += 1) {
    messages = chatLib.appendMessage(messages, { role: i % 2 === 0 ? 'user' : 'assistant', content: '消息' + i });
  }
  assert.strictEqual(chatLib.MAX_STORED_MESSAGES, 30);
  assert.strictEqual(messages.length, 30);
  assert.strictEqual(messages[messages.length - 1].content, '消息39');
  assert.strictEqual(messages[0].content, '消息10');
  const base = chatLib.normalizeMessages([{ role: 'user', content: '原始' }]);
  const appended = chatLib.appendMessage(base, { role: 'assistant', content: '回复' });
  assert.strictEqual(base.length, 1, 'appendMessage 不能就地修改入参');
  assert.strictEqual(appended.length, 2);
  assert.deepStrictEqual(chatLib.appendMessage([], {}), [], '非法 message 不应入列');
});

check('③c buildRequestMessages：只保留最后 8 条，且只含 role / content', () => {
  const messages = [];
  for (let i = 0; i < 12; i += 1) {
    messages.push({ role: i % 2 === 0 ? 'user' : 'assistant', content: 'q' + i });
  }
  const request = chatLib.buildRequestMessages(messages);
  assert.strictEqual(chatLib.MAX_REQUEST_MESSAGES, 8);
  assert.strictEqual(request.length, 8);
  assert.deepStrictEqual(Object.keys(request[0]).sort(), ['content', 'role']);
  assert.strictEqual(request[7].content, 'q11');
});

check('③d formatConfidence / buildExampleQuestions：文案与两种入口固定', () => {
  assert.strictEqual(chatLib.formatConfidence('high'), '有据可查');
  assert.strictEqual(chatLib.formatConfidence('medium'), '大概知道');
  assert.strictEqual(chatLib.formatConfidence('low'), '不太确定');
  assert.strictEqual(chatLib.formatConfidence(undefined), '不太确定');
  assert.strictEqual(chatLib.MAX_INPUT_CHARS, 120);
  assert.deepStrictEqual(chatLib.buildExampleQuestions('tab'), ['几点有船能上岛', '岛上怎么坐观光车', '日落几点最好看']);
  assert.deepStrictEqual(chatLib.buildExampleQuestions('mission'), ['这个点有什么讲究', '附近还有什么值得去', '现在去还来得及吗']);
  assert.deepStrictEqual(chatLib.buildExampleQuestions('unknown'), chatLib.buildExampleQuestions('tab'));
});

check('③e readHistory / writeHistory：空 storage 出欢迎语，坏 storage 也被接住，写入落在注入的 storage', () => {
  const empty = createFakeStorage();
  const first = chatLib.readHistory(empty);
  assert.strictEqual(chatLib.CHAT_STORAGE_KEY, 'dongao_chat_v1');
  assert.strictEqual(first.length, 1);
  assert.strictEqual(first[0].role, 'assistant');
  assert.ok(first[0].content.length > 0, '欢迎语不能为空');
  assert.ok(first[0].at > 0);

  const broken = createFakeStorage({ [chatLib.CHAT_STORAGE_KEY]: '<<<not json>>>' });
  assert.strictEqual(chatLib.readHistory(broken).length, 1, '坏 storage 应退回欢迎语');

  const throwing = {
    getStorageSync() { throw new Error('storage_down'); },
    setStorageSync() { throw new Error('storage_down'); },
  };
  assert.strictEqual(chatLib.readHistory(throwing).length, 1);
  assert.doesNotThrow(() => chatLib.writeHistory(throwing, first));

  const storage = createFakeStorage();
  const written = chatLib.writeHistory(storage, first.concat([{ role: 'user', content: '几点有船' }]));
  assert.strictEqual(written.length, 2);
  assert.strictEqual(storage.store[chatLib.CHAT_STORAGE_KEY].length, 2, '应写回注入的 storage');
  const capped = [];
  for (let i = 0; i < 35; i += 1) {
    capped.push({ role: 'user', content: 'x' + i });
  }
  assert.strictEqual(chatLib.writeHistory(createFakeStorage(), capped).length, 30);
});

check('③f readProfile：统一走 dongao-profile.sanitizeProfile，脏画像归零', () => {
  const profile = chatLib.readProfile(createFakeStorage());
  assert.deepStrictEqual(Object.keys(profile).sort(), Object.keys(profileLib.createEmptyProfile()).sort());
  assert.strictEqual(profile.primary, 'general');
  const dirty = createFakeStorage({
    [profileLib.PROFILE_STORAGE_KEY]: { version: 1, answers: { companion: 99 }, primary: 'hacker' },
  });
  const sanitized = chatLib.readProfile(dirty);
  assert.strictEqual(sanitized.primary, 'general');
  assert.deepStrictEqual(sanitized.answers, {});
});

check('③g applyReplySignal：单次 +1、单项上限 5、累计 3 次才进 needs，并写回 storage', () => {
  const storage = createFakeStorage();
  const first = chatLib.applyReplySignal(storage, { signal: { need: '出片', delta: 1 } });
  assert.strictEqual(first.changed, true);
  assert.strictEqual(first.profile.signals['出片'], 1);
  assert.deepStrictEqual(first.profile.needs, []);
  const second = chatLib.applyReplySignal(storage, { signal: { need: '出片', delta: 1 } });
  assert.deepStrictEqual(second.profile.needs, [], '第 2 次还不该进 needs');
  const third = chatLib.applyReplySignal(storage, { signal: { need: '出片', delta: 1 } });
  assert.deepStrictEqual(third.profile.needs, ['出片'], '同一 need 累计 3 次才进 needs');
  assert.strictEqual(third.profile.signalCount, 3);
  let last = third;
  for (let i = 0; i < 4; i += 1) {
    last = chatLib.applyReplySignal(storage, { signal: { need: '出片', delta: 9 } });
  }
  assert.strictEqual(last.profile.signals['出片'], 5, '单项上限 5，delta 再多也只 +1');
  assert.ok(last.profile.signalCount >= 3);
  assert.strictEqual(storage.store[profileLib.PROFILE_STORAGE_KEY].signals['出片'], 5, '应写回注入的 storage');
  assert.strictEqual(chatLib.applyReplySignal(createFakeStorage(), { signal: { need: '随便' } }).changed, false);
  assert.strictEqual(chatLib.applyReplySignal(createFakeStorage(), {}).changed, false);
  assert.strictEqual(chatLib.applyReplySignal(createFakeStorage(), { signal: null }).changed, false);
});

check('③h utils/dongao-chat.js 零 wx 依赖，可直接 node 单测', () => {
  assert.strictEqual(chatLibSource.indexOf('wx.'), -1, '纯逻辑不能直接调 wx');
  const requires = chatLibSource.match(/require\([^)]*\)/g) || [];
  assert.deepStrictEqual(requires, ["require('./dongao-profile')"], '只允许依赖本目录的画像纯函数');
});

check('④a chat-panel.wxml：scroll-view / 单份消息区模板 / textarea / AI 声明 / 消息区不塞图片（仅空态贴纸一张）', () => {
  assert.strictEqual(countOf(panelWxml, '<scroll-view'), 1, '消息区应只有一个 scroll-view');
  assert.ok(panelWxml.indexOf('scroll-into-view="{{scrollIntoView}}"') > -1, '发送后要能滚到底');
  assert.ok(panelWxml.indexOf('scroll-y') > -1);
  assert.strictEqual(countOf(panelWxml, '<textarea'), 1, '输入区只应有一份');
  assert.ok(panelWxml.indexOf('auto-height') > -1, 'textarea 需要 auto-height');
  assert.ok(panelWxml.indexOf('maxlength="{{maxInputChars}}"') > -1, 'maxlength 应绑到 MAX_INPUT_CHARS');
  assert.ok(panelWxml.indexOf('回复由 AI 生成，仅供参考') > -1, '缺少 AI 生成声明');
  assert.strictEqual(countOf(panelWxml, '<template name="chatPanelBody">'), 1, '双入口只能有一份消息区/输入区模板');
  assert.strictEqual(countOf(panelWxml, '<template is="chatPanelBody"'), 2, 'tab / mission 都应复用同一份模板');
  // 2026-11-20 IP 视觉：面板顶部固定一张「遛遛」头像；消息区只允许空会话时的一张装饰海鸥，用户内容不许变图片
  assert.strictEqual(countOf(panelWxml, '<image'), 2, '面板只允许品牌头像与空态贴纸各一张');
  assert.ok(panelWxml.indexOf('class="chat-doodle"') > -1, '装饰贴纸应是空态海鸥');
  assert.strictEqual(panelWxml.indexOf('class="chat-bubble"><image'), -1, '消息气泡里不允许塞图片');
});

check('④b chat-panel.wxml：mission 入口固定遮罩 + 关闭按钮 + catchtouchmove + 76vh 底部面板', () => {
  const overlayAt = panelWxml.indexOf('class="chat-overlay"');
  assert.ok(overlayAt > -1, '缺少 mission 遮罩层');
  const overlayTag = panelWxml.slice(panelWxml.lastIndexOf('<view', overlayAt), panelWxml.indexOf('>', overlayAt) + 1);
  assert.ok(overlayTag.indexOf("wx:if=\"{{entry === 'mission'}}\"") > -1, '遮罩层应只在 mission 入口出现: ' + overlayTag);
  assert.ok(overlayTag.indexOf('catchtouchmove="noop"') > -1, '面板打开时需要锁滚动');
  const overlayBlock = panelWxml.slice(panelWxml.lastIndexOf('<view', overlayAt), panelWxml.indexOf('</block>'));
  assert.ok(overlayBlock.indexOf('class="chat-mask"') > -1, '缺少半透明遮罩');
  assert.ok(overlayBlock.indexOf('catchtap="onClose"') > -1, '点遮罩应能关闭');
  assert.ok(overlayBlock.indexOf('chat-panel-mission') > -1, '缺少底部面板容器');

  // 2026-11-20 IP 人格：品牌行（头像 + 「遛遛」+ 导览说明）双入口共用，关闭按钮单独由 mission 门控。
  const closeAt = panelWxml.indexOf('class="chat-close"');
  assert.ok(closeAt > -1, '缺少关闭按钮');
  const closeTag = panelWxml.slice(panelWxml.lastIndexOf('<view', closeAt), panelWxml.indexOf('>', closeAt) + 1);
  assert.ok(closeTag.indexOf('catchtap="onClose"') > -1);
  assert.ok(closeTag.indexOf("wx:if=\"{{entry === 'mission'}}\"") > -1, '关闭按钮只应在 mission 入口出现: ' + closeTag);
  const brandAt = panelWxml.indexOf('class="chat-brand"');
  assert.ok(brandAt > -1, '缺少面板顶部品牌行');
  const brandTag = panelWxml.slice(panelWxml.lastIndexOf('<view', brandAt), panelWxml.indexOf('>', brandAt) + 1);
  assert.strictEqual(brandTag.indexOf('wx:if'), -1, '品牌行应双入口共用，不能只在某一个入口出现: ' + brandTag);
  assert.ok(panelWxml.indexOf('class="chat-brand-name">遛遛') > -1, '品牌行应显示「遛遛」');
  assert.ok(panelWxml.indexOf('东澳岛导览') > -1, '品牌行应说明只导览东澳岛');
  const avatarAt = panelWxml.indexOf('class="chat-brand-avatar"');
  assert.ok(avatarAt > -1, '缺少「遛遛」头像');
  const avatarTag = panelWxml.slice(panelWxml.lastIndexOf('<image', avatarAt), panelWxml.indexOf('>', avatarAt) + 1);
  assert.ok(avatarTag.indexOf('src="/images/liuliu-cat.png"') > -1, '「遛遛」头像应为小猫 IP 图: ' + avatarTag);
  assert.ok(fs.existsSync(path.join(ROOT, 'miniprogram/images/liuliu-cat.png')), '头像素材 /images/liuliu-cat.png 必须真的存在，避免线上裂图');
  assert.strictEqual(panelWxml.indexOf('当前这一站'), -1, 'mission 面板不应再有「当前这一站」标签');
  assert.strictEqual(panelWxml.indexOf('contextLabel'), -1, 'mission 面板不应再渲染上下文说明');
  const tabBranch = panelWxml.slice(panelWxml.indexOf('<view wx:else class="chat-panel chat-panel-tab">'));
  assert.strictEqual(tabBranch.indexOf('chat-close'), -1, 'tab 入口不应出现关闭按钮');

  const maskRule = sliceBetween(panelWxss, '.chat-mask {', '}');
  assert.ok(maskRule.indexOf('position: absolute;') > -1);
  const missionRule = sliceBetween(panelWxss, '.chat-panel-mission {', '}');
  assert.ok(missionRule.indexOf('max-height: 76vh;') > -1, '底部面板 max-height 应为 76vh');
  const overlayRule = sliceBetween(panelWxss, '.chat-overlay {', '}');
  assert.ok(overlayRule.indexOf('position: fixed;') > -1);
  assert.ok(overlayRule.indexOf('justify-content: flex-end;') > -1);
});

check('④c tab 入口：内联段落（不套卡片）、无遮罩 / 无关闭、不落 fixed，页面留出 tabBar 空间', () => {
  assert.ok(panelWxml.indexOf('<view wx:else class="chat-panel chat-panel-tab">') > -1, 'tab 入口应是内联卡片分支');
  assert.ok(panelWxml.indexOf('!disabled && (entry === \'tab\' || visible)') > -1, 'disabled 时整体不渲染');
  const tabRule = sliceBetween(panelWxss, '.chat-panel-tab {', '}');
  assert.strictEqual(tabRule.indexOf('position: fixed'), -1, 'tab 内联卡片不能 fixed');
  assert.ok(tabRule.indexOf('position: relative') === -1, 'tab 内联卡片不需要定位上下文');
  assert.ok(pageWxss.indexOf('64rpx') > -1, 'tab 页要留出底部空间');
  // 2026-11-20 手账质感：底纸纹由全局 page 提供，页面容器必须透明；页面级 page{} 会重置纸纹
  assert.ok(/\.chat-page\s*\{[^}]*background:\s*transparent;/.test(pageWxss), 'tab 页容器应透明，让全局纸纹透出');
  assert.strictEqual(/^\s*page\s*\{/m.test(pageWxss), false, '页面级 page 背景规则会重置全局纸纹，禁止');
  assert.strictEqual(pageWxss.indexOf('box-shadow'), -1, 'B 骨架页面不再给区块加卡片投影');
});

check('④d chat-panel.wxss：颜色全部落在项目色板内，不写 page 选择器，长文本省略', () => {
  const hexes = panelWxss.match(/#[0-9a-fA-F]{3,8}/g) || [];
  assert.ok(hexes.length > 0, '没有取到颜色');
  hexes.forEach((hex) => {
    assert.ok(PALETTE.indexOf(hex.toLowerCase()) > -1, '色板外颜色: ' + hex);
  });
  assert.ok(!/^\s*page\b/m.test(panelWxss), '组件不应写 page 选择器');
  assert.ok(panelWxss.indexOf('text-overflow: ellipsis;') > -1, '长文本需要 ellipsis');
  assert.ok(/min-width: 0;/.test(panelWxss), 'flex 子项承载长文本需要 min-width: 0');
  assert.strictEqual(panelWxss.indexOf('@import'), -1, '组件不引外部样式');
});

check('④e 手账气泡：8rpx 圆角；用户便签纸纹 + 细边，AI 纸白 + 左侧海绿竖线；「遛遛 的记录」20rpx/字距 3rpx/sea', () => {
  const userBubble = sliceBetween(panelWxss, '.chat-msg-user .chat-bubble {', '}');
  assert.ok(userBubble.indexOf('background: var(--m4-paper-deep, #f7f1e4);') > -1, '用户气泡应为暖纸底');
  assert.ok(userBubble.indexOf('background-image: var(--j-paper-note);') > -1, '用户气泡要有便签纸纹');
  assert.ok(userBubble.indexOf('border: 1rpx solid var(--m4-line,') > -1, '用户气泡应有 1rpx 细边');
  assert.ok(userBubble.indexOf('color: var(--m4-ink, #171310);') > -1);
  const botBubble = sliceBetween(panelWxss, '.chat-msg-bot .chat-bubble {', '}');
  assert.ok(botBubble.indexOf('background: var(--m4-paper, #fffdf8);') > -1, 'AI 气泡应为纸白底');
  assert.ok(botBubble.indexOf('background-image: var(--j-paper-card);') > -1, 'AI 气泡要有卡片纸纹');
  assert.ok(botBubble.indexOf('border-left: 2rpx solid var(--m4-sea') > -1, 'AI 气泡左侧应为海绿竖线');
  const bubbleRule = sliceBetween(panelWxss, '.chat-bubble {', '}');
  assert.ok(bubbleRule.indexOf('border-radius: 8rpx;') > -1, '气泡圆角应为 8rpx（手账纸片，不用大圆角）');
  assert.strictEqual(panelWxss.indexOf('.chat-msg .chat-bubble'), -1, '气泡圆角只保留一套，不要覆盖声明');
  assert.ok(panelWxml.indexOf('class="chat-msg-k">遛遛 的记录') > -1, 'AI 回复上方缺少「遛遛 的记录」小标题');
  const labelRule = sliceBetween(panelWxss, '.chat-msg-k {', '}');
  assert.ok(labelRule.indexOf('font-size: 20rpx;') > -1, '小标题字号应为 20rpx');
  assert.strictEqual(panelWxss.indexOf('.chat-msg .chat-msg-k'), -1, '小标题字号只保留一套');
  assert.ok(labelRule.indexOf('letter-spacing: 3rpx;') > -1, '小标题字距应为 3rpx');
  assert.ok(labelRule.indexOf('color: var(--m4-sea') > -1, '小标题颜色应为 --m4-sea');
  ['陪聊', '陪伴', 'AI 伴侣'].forEach((word) => {
    assert.strictEqual(panelWxml.indexOf(word), -1, '出现合规禁用词：' + word);
  });
});

check('④f 品牌行样式：头像固定尺寸、品牌名可省略、无渐变/重阴影；两个入口共用一份模板', () => {
  const brandRule = sliceBetween(panelWxss, '.chat-brand {', '}');
  assert.ok(brandRule.indexOf('min-width: 0;') > -1, '品牌行作为 flex 子项需要 min-width: 0');
  assert.strictEqual(brandRule.indexOf('linear-gradient'), -1, '品牌行不用渐变');
  assert.strictEqual(brandRule.indexOf('box-shadow'), -1, '品牌行不用重阴影');
  const avatarRule = sliceBetween(panelWxss, '.chat-brand-avatar {', '}');
  assert.ok(avatarRule.indexOf('flex: none;') > -1, '头像不能被长文本挤变形');
  assert.ok(avatarRule.indexOf('width: 72rpx;') > -1, '头像尺寸应固定 72rpx');
  assert.ok(avatarRule.indexOf('border-radius: 50%;') > -1, '头像应为圆形');
  const textRule = sliceBetween(panelWxss, '.chat-brand-text {', '}');
  assert.ok(textRule.indexOf('min-width: 0;') > -1, '品牌文字列需要 min-width: 0');
  const nameRule = sliceBetween(panelWxss, '.chat-brand-name {', '}');
  assert.ok(nameRule.indexOf('text-overflow: ellipsis;') > -1, '品牌名需要省略号');
  assert.ok(nameRule.indexOf('white-space: nowrap;') > -1, '品牌名不应换行');
  assert.ok(nameRule.indexOf('font-family: var(--m4-hand') > -1, '品牌名应沿用手写体');
  assert.strictEqual(countOf(panelWxml, '<template name="chatPanelBody">'), 1, '两个入口仍共用一份模板');
});

check('⑦ 发送中 / 失败 / 限流三种状态各有独立 class 与固定按钮尺寸', () => {
  assert.ok(panelWxml.indexOf('chat-send-sending') > -1, '缺少发送中状态 class');
  assert.ok(panelWxml.indexOf('loading="{{sending}}"') > -1, '发送中按钮需要 loading');
  assert.ok(panelWxml.indexOf('正在翻岛上的资料…') > -1, '发送中需要展示整理中的提示');
  assert.ok(panelWxml.indexOf('disabled="{{!canSend && !sending}}"') > -1, '输入为空时禁用但发送中仍显示 loading');
  assert.ok(panelWxml.indexOf('class="chat-notice chat-notice-error"') > -1, '缺少失败态提示容器');
  assert.ok(panelWxml.indexOf('class="chat-notice chat-notice-limited"') > -1, '缺少限流提示容器');
  assert.ok(panelJs.indexOf("'岛上信号有点弱，再试一次'") > -1, '失败文案应为合同原文');
  assert.ok(panelJs.indexOf('rateLimited') > -1);
  assert.ok(panelWxss.indexOf('.chat-send-sending {') > -1);
  assert.ok(panelWxss.indexOf('.chat-notice-error {') > -1);
  assert.ok(panelWxss.indexOf('.chat-notice-limited {') > -1);
  assert.ok(panelWxss.indexOf('width: 132rpx;') > -1, '发送按钮需要固定宽度，状态切换不跳');
  // 2026-11-20 手账质感：输入区是纸上一条书写线（虚线 + 透明底），发送按钮是海绿小方章
  const inputRule = sliceBetween(panelWxss, '.chat-input {', '}');
  assert.ok(inputRule.indexOf('border-top: 2rpx dashed') > -1, '输入区上沿应为书写虚线');
  assert.ok(inputRule.indexOf('background: transparent;') > -1, '输入区应透明，让纸纹透出');
  const textareaRule = sliceBetween(panelWxss, '.chat-textarea {', '}');
  assert.ok(textareaRule.indexOf('border-radius: 0;') > -1, '输入框应为纸上的字，不要圆角框');
  const sendRule = sliceBetween(panelWxss, '.chat-send {', '}');
  assert.ok(sendRule.indexOf('background: var(--m4-sea, #2f6f6a);') > -1, '发送按钮应为海绿方章（token）');
  assert.ok(sendRule.indexOf('border-radius: 2rpx;') > -1, '发送按钮应为直角（2rpx）');
  const footRule = sliceBetween(panelWxss, '.chat-foot {', '}');
  assert.ok(footRule.indexOf('font-size: 18rpx;') > -1, 'AI 声明字号应为 18rpx');
  assert.ok(footRule.indexOf('color: var(--m4-ink-3, #9a9082);') > -1, 'AI 声明颜色应为 --m4-ink-3');
});

check('⑤ chat-panel.js：属性 / 事件齐全，请求只经过 services/chat.askDongao，不直接碰 wx.cloud', () => {
  ['visible', 'entry', 'spotName', 'mission', 'disabled'].forEach((prop) => {
    assert.ok(new RegExp('\\b' + prop + ': \\{\\s*type:').test(panelJs), '缺少属性 ' + prop);
  });
  assert.ok(panelJs.indexOf("triggerEvent('close'") > -1, '缺少 close 事件');
  assert.ok(panelJs.indexOf("triggerEvent('sendcomplete'") > -1, '缺少 sendcomplete 事件');
  assert.ok(panelJs.indexOf('changedProfile') > -1, 'sendcomplete detail 缺少 changedProfile');
  assert.ok(panelJs.indexOf("require('../../services/chat')") > -1, '缺少 services/chat 引入');
  assert.ok(panelJs.indexOf('askDongao(') > -1);
  assert.ok(panelJs.indexOf('chatLib.buildRequestMessages') > -1);
  assert.ok(panelJs.indexOf('chatLib.readProfile') > -1, '画像读取应走 dongao-chat.readProfile');
  assert.ok(panelJs.indexOf('chatLib.applyReplySignal') > -1, '画像写回应走 dongao-chat.applyReplySignal');
  assert.ok(panelJs.indexOf('chatLib.readHistory') > -1);
  assert.ok(panelJs.indexOf('chatLib.writeHistory') > -1);
  assert.strictEqual(panelJs.indexOf('wx.cloud'), -1, '组件不允许直接调 wx.cloud');
  assert.strictEqual(panelJs.indexOf("'/pages/"), -1, '组件不应跳转或引用任何页面');
  assert.strictEqual(panelJs.indexOf("require('../../pages"), -1, '组件不应 require 页面代码');
  const requires = panelJs.match(/require\([^)]*\)/g) || [];
  requires.forEach((item) => {
    assert.ok(item.indexOf("'../../") > -1, '组件只允许相对项目内引用: ' + item);
  });
  assert.strictEqual(panelJson.component, true, 'chat-panel.json 必须声明 component');
});

check('⑥ pages/chat：开关开 → tab 面板；开关关 → 兜底分支；单行手写标题；tabBar 跟随开关', () => {
  assert.ok(pageJs.indexOf("require('../../utils/config')") > -1, 'chat 页需要读取开关');
  assert.ok(/chatEnabled: .*dongaoChatEnabled/.test(pageJs), 'chatEnabled 应绑定 dongaoChatEnabled');
  assert.ok(pageWxml.indexOf('<chat-panel wx:if="{{chatEnabled}}" entry="tab" visible="{{true}}" disabled="{{false}}" />') > -1, '缺少开关打开的 tab 面板分支');
  assert.ok(pageWxml.indexOf('<view wx:else class="chat-off">') > -1, '缺少开关关闭时的兜底分支');
  assert.strictEqual(countOf(pageWxml, '<chat-panel'), 1);
  // 手账简约：页面只留一行手写标题；eyebrow / 两行标题 / 42 字副标题都不许回潮
  assert.strictEqual(countOf(pageWxml, 'class="chat-title'), 1, '页面只能有一行标题');
  assert.ok(pageWxml.indexOf('class="chat-title m4-hand">问问遛遛</view>') > -1, '标题应为 m4-hand 手写单行「问问遛遛」');
  assert.strictEqual(pageWxml.indexOf('m4-eyebrow'), -1, '英文 eyebrow 已删除，不许回潮');
  assert.strictEqual(pageWxml.indexOf('chat-title-l2'), -1, '两行标题的第二行样式已删除');
  assert.strictEqual(pageWxml.indexOf('回答只依据岛上的资料'), -1, '42 字副标题已删除，不许回潮');
  assert.strictEqual(chatLib.createWelcomeMessage().content, '我是遛遛，岛上的船、路和吃的，都可以问我。', 'WELCOME_TEXT 应为「遛遛」自我介绍版');
  ['陪你', '陪伴', '朋友', '伙伴'].forEach((word) => {
    assert.strictEqual(chatLib.createWelcomeMessage().content.indexOf(word), -1, '欢迎语出现合规禁用词：' + word);
  });
  assert.ok(pageWxml.indexOf('m4-cta chat-off-cta') > -1, '兜底主行动应复用 m4-cta');
  assert.ok(pageWxml.indexOf('bindtap="onExploreTap"') > -1, '兜底卡片按钮应保留');
  assert.strictEqual(pageWxml.indexOf('pages/record'), -1, 'chat 页不应引用 record');
  // 2026-11-20 手账贴纸：页面只允许页眉一枚装饰贴纸
  assert.strictEqual(countOf(pageWxml, '<image'), 1, 'chat 页只允许页眉一枚装饰贴纸');
  assert.ok(pageWxml.indexOf('class="chat-page-deco"') > -1, '装饰贴纸应挂在页眉');
  assert.ok(pageJson.usingComponents && pageJson.usingComponents['chat-panel'] === '/components/chat-panel/chat-panel', 'chat.json 未注册 chat-panel');
  assert.strictEqual(pageJson.navigationBarTitleText, '问问遛遛');

  const appJson = JSON.parse(read('app.json'));
  assert.ok(appJson.pages.indexOf('pages/chat/chat') > -1, 'app.json 里 pages/chat 不能被摘');
  assert.strictEqual(appJson.pages[0], 'pages/dongao/dongao');
  // tabBar 跟随开关：开关开时 chat 仍是第 2 项；上线屏蔽（开关关）时四项收为三项、不含 chat。
  const chatEnabled = !!config.dongaoChatEnabled;
  assert.strictEqual(appJson.tabBar.list.length, chatEnabled ? 4 : 3, 'tabBar 项数应随 dongaoChatEnabled 变化');
  if (chatEnabled) {
    assert.strictEqual(appJson.tabBar.list[1].pagePath, 'pages/chat/chat', 'tabBar 第 2 项必须还是 chat');
  } else {
    assert.strictEqual(
      appJson.tabBar.list.some((item) => item.pagePath === 'pages/chat/chat'),
      false,
      '开关关闭时 tabBar 不许再挂问问遛遛'
    );
  }
});

check('① services/chat.js：只走 callApi(dongaoChat)，messages ≤8 且只传 role/content，context 原样带 entry', () => {
  assert.ok(chatServiceJs.indexOf("require('./api')") > -1);
  assert.ok(chatServiceJs.indexOf("callApi('dongaoChat'") > -1);
  assert.ok(chatServiceJs.indexOf('function askDongao(') > -1);
  assert.ok(chatServiceJs.indexOf('slice(-MAX_REQUEST_MESSAGES)') > -1, '上行消息应只取最后 8 条');
  assert.ok(chatServiceJs.indexOf('MAX_REQUEST_MESSAGES = 8') > -1);
  assert.ok(chatServiceJs.indexOf("{ role: role, content: content }") > -1, '上行消息只能有 role / content');
  assert.ok(chatServiceJs.indexOf("source.entry === 'mission' ? 'mission' : 'tab'") > -1, 'context.entry 应原样保留');
  assert.ok(chatServiceJs.indexOf('module.exports') > -1);
  assert.strictEqual(chatServiceJs.indexOf('wx.cloud'), -1);
  assert.strictEqual(chatServiceJs.indexOf('wx.request'), -1);
});

check('通用：新增 / 修改文件无 emoji、无第三方依赖、无外部地址', () => {
  [['chat-panel.js', panelJs], ['chat-panel.wxml', panelWxml], ['chat-panel.wxss', panelWxss], ['chat.js', pageJs], ['chat.wxml', pageWxml], ['services/chat.js', chatServiceJs], ['utils/dongao-chat.js', chatLibSource]].forEach((entry) => {
    const name = entry[0];
    const source = entry[1];
    assert.ok(!EMOJI_RE.test(source), name + ' 含 emoji');
    assert.strictEqual(source.indexOf('https://'), -1, name + ' 不应出现外部地址');
    assert.strictEqual(source.indexOf('npm'), -1, name + ' 不应引 npm 包');
  });
});

check('通用：新增 / 修改文件均为 LF 换行', () => {
  const targets = [
    'components/chat-panel/chat-panel.js',
    'components/chat-panel/chat-panel.wxml',
    'components/chat-panel/chat-panel.wxss',
    'components/chat-panel/chat-panel.json',
    'pages/chat/chat.js',
    'pages/chat/chat.wxml',
    'pages/chat/chat.wxss',
    'pages/chat/chat.json',
    'utils/dongao-chat.js',
    'services/chat.js',
    'services/api.js',
    'utils/config.js',
  ];
  targets.forEach((rel) => {
    assert.strictEqual(read(rel).indexOf('\r'), -1, rel + ' 含 CRLF，必须 LF');
  });
  assert.strictEqual(fs.readFileSync(__filename, 'utf8').indexOf('\r'), -1, 'verify_dongao_chat_panel.js 含 CRLF');
});

// 最后一项真的跑一遍 service → api → 云函数的链路：用假 wx 截获 callFunction，
// 同时验证入参收敛和出参归一化，而不是只对着源码做文本断言。
async function runServiceProbe() {
  const name = '① services/chat.askDongao 端到端（假 wx）：请求走 dongaoChat，出参按合同归一化';
  const sent = [];
  global.wx = {
    cloud: {
      callFunction(options) {
        sent.push(options);
        return Promise.resolve({
          result: {
            reply: '婚礼堂傍晚光线最好',
            confidence: 'high',
            signal: { need: '出片', delta: 1 },
            sources: ['婚礼堂', '蜜月山片', '南沙湾', '东澳湾', '多余点位', '再来一条'],
            fallback: false,
            rateLimited: false,
            used: 3,
            limit: 60,
          },
        });
      },
    },
    getStorageSync() {
      return '';
    },
  };
  const chatService = require(path.join(MP, 'services', 'chat.js'));
  const reply = await chatService.askDongao({
    conversationId: 'c-test',
    messages: [
      { role: 'user', content: ' 婚礼堂几点去好 ' },
      { role: 'system', content: '非法角色' },
      { role: 'assistant', content: ' y ' },
    ],
    context: { entry: 'mission', spotName: ' 婚礼堂 ', mission: ' 看光线 ', profile: { primary: 'couple' } },
  });

  assert.strictEqual(sent.length, 1, '应只调用一次云函数');
  assert.strictEqual(sent[0].name, 'dongaoChat', '云函数名应为 dongaoChat');
  const payload = sent[0].data;
  assert.strictEqual(payload.conversationId, 'c-test');
  assert.deepStrictEqual(payload.messages.map((item) => item.role), ['user', 'assistant'], '非法 role 应被丢弃');
  assert.deepStrictEqual(payload.messages.map((item) => item.content), ['婚礼堂几点去好', 'y'], '内容应 trim');
  payload.messages.forEach((item) => {
    assert.deepStrictEqual(Object.keys(item).sort(), ['content', 'role'], '上行消息只能有 role / content');
  });
  assert.strictEqual(payload.context.entry, 'mission', 'context.entry 必须原样保留 mission');
  assert.strictEqual(payload.context.spotName, '婚礼堂');
  assert.strictEqual(payload.context.mission, '看光线');
  assert.ok(payload.context.now > 0, '应带客户端时间戳');
  assert.deepStrictEqual(payload.context.profile, { primary: 'couple' }, '画像由调用方传入，不做改写');

  assert.strictEqual(reply.reply, '婚礼堂傍晚光线最好');
  assert.strictEqual(reply.confidence, 'high');
  assert.deepStrictEqual(reply.signal, { need: '出片', delta: 1 });
  assert.deepStrictEqual(reply.sources, ['婚礼堂', '蜜月山片', '南沙湾', '东澳湾'], 'sources 应截到 4 条');
  assert.strictEqual(reply.fallback, false);
  assert.strictEqual(reply.rateLimited, false);
  assert.strictEqual(reply.used, 3);
  assert.strictEqual(reply.limit, 60);

  // context 为空时也必须给出合法缺省，不让云端收到 undefined。
  sent.length = 0;
  await chatService.askDongao({});
  assert.strictEqual(sent[0].data.context.entry, 'tab', '缺省入口应为 tab');
  assert.strictEqual(sent[0].data.context.spotName, '', '空点位应传空串');
  assert.deepStrictEqual(sent[0].data.messages, [], '空消息应传空数组');

  checks.push(name);
  console.log('ok   ' + name);
}

// 组件本身依赖 Component / wx，这里用最小桩把 chat-panel.js 的注册对象取出来，
// 真实跑一遍「欢迎语 → 发送成功 → 失败回滚 → 限流 → mission 上下文」的状态流转。
async function runPanelProbe() {
  const name = '⑤ chat-panel.js 行为（stub Component / wx）：欢迎语、发送、失败回滚、限流、mission 上下文';
  const store = Object.create(null);
  let nextCloud = null;
  global.wx = {
    getStorageSync(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : '';
    },
    setStorageSync(key, value) {
      store[key] = value;
    },
    cloud: {
      callFunction(options) {
        return nextCloud(options);
      },
    },
  };
  let definition = null;
  global.Component = (config) => {
    definition = config;
  };
  const panelPath = path.join(MP, 'components', 'chat-panel', 'chat-panel.js');
  delete require.cache[require.resolve(panelPath)];
  require(panelPath);
  assert.ok(definition && typeof definition.methods === 'object', 'chat-panel.js 应调用 Component 注册');

  function instantiate(props) {
    const instance = {
      data: JSON.parse(JSON.stringify(definition.data)),
      events: [],
      setData(patch, callback) {
        Object.keys(patch).forEach((key) => {
          const parts = key.split('.');
          let target = this.data;
          for (let i = 0; i < parts.length - 1; i += 1) {
            target = target[parts[i]];
          }
          target[parts[parts.length - 1]] = patch[key];
        });
        if (typeof callback === 'function') {
          callback();
        }
      },
      triggerEvent(eventName, detail) {
        this.events.push({ name: eventName, detail: detail });
      },
    };
    Object.keys(definition.properties).forEach((key) => {
      instance.data[key] = definition.properties[key].value;
    });
    Object.assign(instance.data, props || {});
    Object.keys(definition.methods).forEach((key) => {
      instance[key] = definition.methods[key].bind(instance);
    });
    definition.lifetimes.attached.call(instance);
    return instance;
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const successReply = {
    reply: '傍晚去光线最好',
    confidence: 'high',
    signal: { need: '出片', delta: 1 },
    sources: [],
    fallback: false,
    rateLimited: false,
    used: 1,
    limit: 60,
  };

  // 1) 首屏：欢迎语 + 3 个示例问题
  nextCloud = () => Promise.resolve({ result: successReply });
  const tab = instantiate({ entry: 'tab', visible: true });
  assert.strictEqual(tab.data.panel.entry, 'tab');
  assert.strictEqual(tab.data.panel.contextLabel, '', 'tab 入口不应有 mission 上下文行');
  assert.strictEqual(tab.data.panel.messages.length, 1, '首屏应该只有欢迎语');
  assert.strictEqual(tab.data.panel.messages[0].role, 'assistant');
  assert.strictEqual(tab.data.panel.showExamples, true, '首屏应显示示例问题');
  assert.strictEqual(tab.data.panel.examples.length, 3);
  assert.strictEqual(tab.data.panel.maxInputChars, 120);

  // 2) 发送成功：消息落库、confidence 标签、画像 signal 写回、sendcomplete 事件
  tab.onInput({ detail: { value: '几点有船' } });
  assert.strictEqual(tab.data.panel.canSend, true);
  tab.onSend();
  assert.strictEqual(tab.data.panel.sending, true, '发送中应置 sending');
  await flush();
  assert.strictEqual(tab.data.panel.sending, false);
  assert.strictEqual(tab.data.panel.draft, '', '发送后应清空输入');
  assert.strictEqual(tab.data.panel.messages.length, 3);
  assert.strictEqual(tab.data.panel.messages[1].content, '几点有船');
  assert.strictEqual(tab.data.panel.messages[2].role, 'assistant');
  assert.strictEqual(tab.data.panel.messages[2].content, '傍晚去光线最好');
  assert.strictEqual(tab.data.panel.lastReplyLabel, '有据可查');
  assert.strictEqual(tab.data.panel.showExamples, false);
  assert.strictEqual(store[chatLib.CHAT_STORAGE_KEY].length, 3, '对话应写进 dongao_chat_v1');
  const sendEvents = tab.events.filter((item) => item.name === 'sendcomplete');
  assert.strictEqual(sendEvents.length, 1, '成功回复应派发 sendcomplete');
  assert.strictEqual(sendEvents[0].detail.reply.reply, '傍晚去光线最好');
  assert.deepStrictEqual(sendEvents[0].detail.signal, { need: '出片', delta: 1 });
  assert.ok(sendEvents[0].detail.changedProfile, 'signal 生效时应带 changedProfile');
  assert.strictEqual(store[profileLib.PROFILE_STORAGE_KEY].signals['出片'], 1, '画像信号应由组件写回');

  // 3) 失败：面板内提示原文、输入保留、历史回滚（重试不会出现两条相同提问）
  nextCloud = () => Promise.reject(new Error('network_down'));
  tab.onInput({ detail: { value: '岛上怎么坐观光车' } });
  tab.onSend();
  await flush();
  assert.strictEqual(tab.data.panel.sending, false);
  assert.strictEqual(tab.data.panel.errorText, '岛上信号有点弱，再试一次');
  assert.strictEqual(tab.data.panel.draft, '岛上怎么坐观光车', '失败后应保留输入');
  assert.strictEqual(tab.data.panel.messages.length, 3, '失败应回滚这条提问');
  assert.strictEqual(store[chatLib.CHAT_STORAGE_KEY].length, 3, '失败后 storage 也应回滚');

  // 4) 限流：提示今日次数用完，且不把错误码抛给用户
  nextCloud = () => Promise.resolve({
    result: {
      reply: '今天先聊到这，明天再来找遛遛',
      confidence: 'low',
      signal: null,
      sources: [],
      fallback: true,
      rateLimited: true,
      used: 61,
      limit: 60,
    },
  });
  tab.onSend();
  await flush();
  assert.strictEqual(tab.data.panel.rateLimited, true);
  assert.ok(tab.data.panel.rateTip.indexOf('60') > -1, '限流提示应带今日上限次数');
  assert.strictEqual(tab.data.panel.errorText, '', '限流不是错误态');
  assert.strictEqual(tab.data.panel.messages.length, 5);
  assert.strictEqual(tab.data.panel.messages[4].content, '今天先聊到这，明天再来找遛遛');

  // 5) mission 入口：标题下带点位 / 任务，context.entry 原样传 mission，关闭事件独立
  let capturedContext = null;
  nextCloud = (options) => {
    capturedContext = options.data.context;
    return Promise.resolve({ result: successReply });
  };
  const mission = instantiate({ entry: 'mission', visible: true, spotName: '婚礼堂', mission: '看光线' });
  assert.strictEqual(mission.data.panel.entry, 'mission');
  assert.strictEqual(mission.data.panel.contextLabel, '婚礼堂 · 看光线');
  assert.deepStrictEqual(mission.data.panel.examples, ['这个点有什么讲究', '附近还有什么值得去', '现在去还来得及吗']);
  mission.onInput({ detail: { value: '这个点几点去好' } });
  mission.onSend();
  await flush();
  assert.ok(capturedContext, 'mission 入口应发出请求');
  assert.strictEqual(capturedContext.entry, 'mission');
  assert.strictEqual(capturedContext.spotName, '婚礼堂');
  assert.strictEqual(capturedContext.mission, '看光线');
  mission.onClose();
  assert.strictEqual(mission.events.filter((item) => item.name === 'close').length, 1, '关闭按钮应派发 close');

  checks.push(name);
  console.log('ok   ' + name);
}


// ---------- 本地会话清理（utils/dongao-chat，与上面纯逻辑同层） ----------

check('clearChatHistory 删除会话 key 并返回 true', () => {
  const storage = createFakeStorage();
  storage.setStorageSync(chatLib.CHAT_STORAGE_KEY, [{ id: 'm1', role: 'user', content: '你好', at: 1 }]);
  assert.strictEqual(storage.getStorageSync(chatLib.CHAT_STORAGE_KEY).length, 1, '前置：key 已写入');
  assert.strictEqual(chatLib.clearChatHistory(storage), true, '清除应返回 true');
  assert.strictEqual(storage.getStorageSync(chatLib.CHAT_STORAGE_KEY), '', '会话 key 应被删除');
});

check('clearChatHistory 无 key / 坏 storage 都不抛', () => {
  const storage = createFakeStorage();
  assert.strictEqual(chatLib.clearChatHistory(storage), true, '没有 key 时也返回 true');
  assert.strictEqual(chatLib.clearChatHistory(null), false, '无 storage 返回 false');
  const throwing = { removeStorageSync() { throw new Error('remove fail'); } };
  assert.strictEqual(chatLib.clearChatHistory(throwing), false, '删除抛错返回 false');
});

check('clearChatHistory 只删会话 key，不整体替换注入的 storage', () => {
  const storage = createFakeStorage();
  storage.setStorageSync(chatLib.CHAT_STORAGE_KEY, []);
  storage.setStorageSync('other_key', 'keep-me');
  assert.strictEqual(chatLib.clearChatHistory(storage), true);
  assert.strictEqual(storage.getStorageSync('other_key'), 'keep-me', '其它 key 不受影响');
  assert.strictEqual(Object.keys(storage.store).length, 1, '只删掉会话 key');
});
(async () => {
  await runServiceProbe();
  await runPanelProbe();
  console.log('');
  console.log('M3 chat panel verification passed (' + checks.length + ' checks).');
})().catch((error) => {
  console.error('FAIL ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
});
