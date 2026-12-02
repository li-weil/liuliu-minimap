// M0（外壳）静态自检：入口收敛到东澳岛后，页面注册、tabBar、兜底转运和分享落点是否一致。
// 只做静态断言，不依赖微信运行时；页面交互仍以微信开发者工具 / 真机回归为准。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const read = (rel) => fs.readFileSync(path.join(MP, rel), 'utf8');
const appJson = JSON.parse(read('app.json'));

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
  console.log('ok   ' + name);
}

check('启动页是东澳岛页，index 仍注册为兜底页', () => {
  assert.strictEqual(appJson.pages[0], 'pages/dongao/dongao', 'pages[0] 应为 dongao');
  assert.ok(appJson.pages.includes('pages/index/index'), 'index 必须保留注册，否则旧链接白屏');
  assert.ok(appJson.pages.includes('pages/chat/chat'), 'chat 页需注册');
  const required = ['pages/record/record', 'pages/history/history', 'pages/profile/profile', 'pages/walk-detail/walk-detail', 'pages/achievement-detail/achievement-detail', 'pages/feedback/feedback', 'pages/team-detail/team-detail', 'pages/team-record/team-record', 'pages/team-room/team-room', 'pages/team-join/team-join'];
  required.forEach((p) => assert.ok(appJson.pages.includes(p), p + ' 应继续注册'));
});

// tabBar 必须与「问问遛遛」开关一致：开关开 → 四项（含 chat）；上线屏蔽（开关关）→ 三项、不含 chat。
const chatEnabled = !!require(path.join(MP, 'utils', 'config.js')).dongaoChatEnabled;
const EXPECT_TABS = chatEnabled
  ? [
      ['pages/dongao/dongao', '探索'],
      ['pages/chat/chat', '问问遛遛'],
      ['pages/history/history', '历史足迹'],
      ['pages/profile/profile', '我的'],
    ]
  : [
      ['pages/dongao/dongao', '探索'],
      ['pages/history/history', '历史足迹'],
      ['pages/profile/profile', '我的'],
    ];

check('tabBar 与 dongaoChatEnabled 一致（开=四项含 chat，关=三项不含 chat）', () => {
  const list = appJson.tabBar && appJson.tabBar.list;
  assert.ok(Array.isArray(list), 'tabBar.list 缺失');
  assert.deepStrictEqual(list.map((item) => item.pagePath), EXPECT_TABS.map((item) => item[0]));
  assert.deepStrictEqual(list.map((item) => item.text), EXPECT_TABS.map((item) => item[1]));
  assert.strictEqual(
    list.some((item) => item.pagePath === 'pages/chat/chat'),
    chatEnabled,
    'tabBar 是否包含问问遛遛必须与 dongaoChatEnabled 一致'
  );
});

check('tabBar 每一项都配了图标：素材存在、PNG、81x81、≤ 40KB', () => {
  const list = appJson.tabBar.list;
  const LIMIT_BYTES = 40 * 1024;
  list.forEach((item) => {
    assert.ok(item.iconPath, item.text + ' 缺少 iconPath');
    assert.ok(item.selectedIconPath, item.text + ' 缺少 selectedIconPath');
    assert.notStrictEqual(item.iconPath, item.selectedIconPath, item.text + ' 选中态应换图');
    [item.iconPath, item.selectedIconPath].forEach((rel) => {
      const file = path.join(MP, rel);
      assert.ok(fs.existsSync(file), rel + ' 文件不存在（小程序会直接不渲染图标）');
      const buf = fs.readFileSync(file);
      assert.strictEqual(buf.slice(1, 4).toString('ascii'), 'PNG', rel + ' 必须是 PNG（tabBar 不支持 svg / jpg）');
      assert.ok(buf.length <= LIMIT_BYTES, rel + ' 超过 40KB：' + Math.round(buf.length / 1024) + 'KB');
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      assert.ok(width === 81 && height === 81, rel + ' 建议 81x81，当前 ' + width + 'x' + height);
    });
  });
});

check('品牌名统一为 遛遛东澳', () => {
  assert.strictEqual(appJson.window.navigationBarTitleText, '遛遛东澳');
});

check('每个已注册页面的 js/wxml/json 都在', () => {
  appJson.pages.forEach((page) => {
    ['js', 'wxml', 'json'].forEach((ext) => {
      const file = path.join(MP, page + '.' + ext);
      assert.ok(fs.existsSync(file), page + '.' + ext + ' 缺失');
    });
  });
});

check('index onLoad 第一件事是转运到 dongao', () => {
  const src = read('pages/index/index.js');
  const onLoadIndex = src.indexOf('onLoad() {');
  assert.ok(onLoadIndex > -1, '找不到 onLoad');
  const head = src.slice(onLoadIndex, onLoadIndex + 900);
  const reLaunch = head.indexOf('wx.reLaunch({');
  const url = head.indexOf("url: '/pages/dongao/dongao'");
  const ret = head.indexOf('return;');
  assert.ok(reLaunch > -1, '兜底页缺少 wx.reLaunch');
  assert.ok(url > reLaunch && url < ret, 'reLaunch 目标应为 /pages/dongao/dongao');
  assert.ok(ret > -1, '兜底页 reLaunch 后必须 return，避免继续执行旧逻辑');
  const fallback = head.indexOf("wx.switchTab({ url: '/pages/dongao/dongao' })");
  assert.ok(fallback > url && fallback < ret, 'reLaunch 失败时应兜底 switchTab 到 dongao');
});

check('分享落点全部改到 dongao，不再指向 index', () => {
  const files = [];
  (function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') return;
        walk(full);
      } else if (entry.name.endsWith('.js')) {
        files.push(full);
      }
    });
  })(MP);
  const offenders = [];
  files.forEach((file) => {
    const src = fs.readFileSync(file, 'utf8');
    if (src.indexOf("path: '/pages/index/index'") > -1) offenders.push(path.relative(MP, file));
    if (src.indexOf("wx.switchTab({ url: '/pages/index/index'") > -1) offenders.push(path.relative(MP, file) + ' (switchTab)');
  });
  assert.deepStrictEqual(offenders, [], '仍有指向 index 的分享 / switchTab: ' + offenders.join(', '));
});

check('分享标题改用新品牌，旧标题已清理', () => {
  const files = [];
  (function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') return;
        walk(full);
      } else if (entry.name.endsWith('.js')) {
        files.push(full);
      }
    });
  })(MP);
  const offenders = files.filter((file) => fs.readFileSync(file, 'utf8').indexOf('遛遛 | ') > -1);
  assert.deepStrictEqual(offenders.map((file) => path.relative(MP, file)), [], '仍有旧品牌分享标题');
});

console.log('');
console.log('M0 shell verification passed (' + checks.length + ' checks).');
