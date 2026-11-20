// 静态自检：record 页地图/地点 → 定位开关条（点位任务条已按真机反馈移除）+ walk-detail 的 island 卡片接线。
// 只读源码、调用 utils/dongao-card.js 的纯函数；不 require 页面（页面依赖 wx / Page，需要真机或开发者工具）。
// 口径：.tmp/m2-contract.md §4 / §5 + 2026-11-20 真机反馈（去掉地图下打卡进度栏）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const read = (rel) => fs.readFileSync(path.join(MP, rel), 'utf8');

const CARD_FIELDS = ['theme', 'spotName', 'duration', 'distance', 'checkedCount', 'missionTotal', 'period', 'coordinateLabel'];

const recordWxml = read('pages/record/record.wxml');
const recordJs = read('pages/record/record.js');
const recordWxss = read('pages/record/record.wxss');
const detailJs = read('pages/walk-detail/walk-detail.js');
const detailWxml = read('pages/walk-detail/walk-detail.wxml');
const cardLib = require(path.join(MP, 'utils', 'dongao-card.js'));

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
  console.log('ok   ' + name);
}

// 取 source 在 startToken（含）与 endToken（不含）之间的片段，用来把断言限定在某个函数里。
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

check('record.wxml：地图/地点之后直接是定位开关条，不再有打卡进度栏', () => {
  assert.strictEqual(countOf(recordWxml, 'class="dongao-spot-bar"'), 0, '点位条应已从 record.wxml 删除');
  assert.strictEqual(countOf(recordWxml, 'class="record-progress"'), 0, '旧版进度条应已删除');
  assert.strictEqual(recordWxml.indexOf('已打卡'), -1, 'record.wxml 不应再出现「已打卡 x/x」');
  assert.strictEqual(recordWxml.indexOf('missionProgressPercent'), -1, 'record.wxml 不应再渲染进度百分比');

  const heroAt = recordWxml.indexOf('class="record-hero"');
  const mapAt = recordWxml.indexOf('class="record-map"');
  const metaAt = recordWxml.indexOf('class="record-meta"');
  const statusAt = recordWxml.indexOf('class="location-status-bar"');
  const workbenchAt = recordWxml.indexOf('class="mission-workbench"');
  assert.ok(heroAt > -1 && mapAt > heroAt, 'record-hero 内应有地图');
  assert.ok(metaAt > mapAt, '地点应在图之下');
  assert.ok(statusAt > metaAt, '定位开关条应紧随地点');
  assert.ok(workbenchAt > statusAt, '定位条之后才是任务区');
  const between = recordWxml.slice(metaAt, statusAt);
  assert.ok(between.indexOf('dongao-spot') === -1 && between.indexOf('progress') === -1, '地点与定位条之间不应再夹任何进度栏');
});

check('record.js 不再计算点位距离（点位条已按真机反馈移除）', () => {
  [
    'distanceBetweenMeters',
    'SPOT_ARRIVED_METERS',
    'SPOT_FAR_METERS',
    'SPOT_DISTANCE_STEP_METERS',
    'formatSpotDistanceLabel',
    'resolveSpotDistanceMeters',
    'buildSpotDistancePatch',
    'spotDistanceLabel',
    'spotDistanceMeters',
  ].forEach((token) => {
    assert.strictEqual(recordJs.indexOf(token), -1, 'record.js 仍残留点位距离逻辑：' + token);
  });
  assert.ok(recordJs.indexOf('function getDistanceMeters') > -1, '页面原有的轨迹距离函数应保持原样');
});

check('refreshState 仍同步点位名与任务计数，不动原有字段', () => {
  const refreshBody = sliceBetween(recordJs, 'refreshState() {', 'setDraft(nextDraft) {');
  assert.ok(refreshBody.indexOf('spotBarName: resolveSpotBarName(theme, nextDraft),') > -1, 'refreshState 未写 spotBarName（chat-panel 的 spotName 用它）');
  ['missionCompletedCount:', 'missionProgressPercent:', 'routeStats,'].forEach((token) => {
    assert.ok(refreshBody.indexOf(token) > -1, 'refreshState 原有字段被破坏：' + token);
  });
});

check('M2 不加 AI 入口：record 页不出现 pages/chat 跳转', () => {
  assert.strictEqual(recordJs.indexOf('pages/chat'), -1, 'record.js 不应出现 pages/chat');
  assert.strictEqual(recordWxml.indexOf('pages/chat'), -1, 'record.wxml 不应出现 pages/chat');
});

check('walk-detail 两处 missionCardRenderPayload 都合并 buildIslandCardProps', () => {
  assert.ok(/const cardLib = require\('\.\.\/\.\.\/utils\/dongao-card'\);/.test(detailJs), '缺少 dongao-card 引入');
  assert.strictEqual(countOf(detailJs, 'buildIslandCardProps('), 2, 'buildIslandCardProps 应只出现两次（两处 payload）');
  const prepareBody = sliceBetween(detailJs, 'async prepareMissionCard()', 'handleGenerateMissionCard()');
  const generateBody = sliceBetween(detailJs, 'handleGenerateMissionCard()', 'async persistMissionCard(');
  assert.ok(prepareBody.indexOf('...cardLib.buildIslandCardProps(this.data.walk),') > -1, 'prepareMissionCard 的 payload 未合并 island 入参');
  assert.ok(generateBody.indexOf('...cardLib.buildIslandCardProps(this.data.walk),') > -1, 'handleGenerateMissionCard 的 payload 未合并 island 入参');
});

check('walk-detail.wxml 把 8 个 island 入参逐个绑到 checkin-card', () => {
  const cardAt = detailWxml.indexOf('<checkin-card');
  assert.ok(cardAt > -1, 'walk-detail.wxml 缺少 checkin-card');
  const cardBlock = detailWxml.slice(cardAt, detailWxml.indexOf('/>', cardAt));
  CARD_FIELDS.forEach((field) => {
    assert.ok(cardBlock.indexOf(' ' + field + '="{{missionCardRenderPayload.' + field + '}}"') > -1, 'checkin-card 缺少 ' + field + ' 绑定');
  });
  assert.strictEqual(cardBlock.indexOf('...'), -1, 'WXML 不支持 ...spread');
});

check('buildIslandCardProps：非东澳岛返回 {}，东澳岛返回 8 个字段', () => {
  assert.deepStrictEqual(cardLib.buildIslandCardProps({ walkMode: 'pure' }), {});
  assert.deepStrictEqual(cardLib.buildIslandCardProps({ walkMode: 'advanced' }), {});
  assert.deepStrictEqual(cardLib.buildIslandCardProps(null), {});
  const props = cardLib.buildIslandCardProps({
    walkMode: 'dongao',
    themeTitle: '婚礼堂',
    locationName: '婚礼堂',
    latitude: 22.021783,
    longitude: 113.696811,
    startedAt: new Date(2026, 0, 2, 10, 0, 0).getTime(),
    routeStats: { durationMs: 42 * 60 * 1000, distanceMeters: 1234 },
    detailMetrics: { completedCount: 2, missionTotalCount: 3 },
  });
  assert.deepStrictEqual(Object.keys(props).sort(), CARD_FIELDS.slice().sort());
  assert.strictEqual(props.theme, cardLib.CARD_THEME_ISLAND);
  assert.strictEqual(props.spotName, '婚礼堂');
  assert.strictEqual(props.duration, 42 * 60 * 1000);
  assert.strictEqual(props.distance, 1234);
  assert.strictEqual(props.checkedCount, 2);
  assert.strictEqual(props.missionTotal, 3);
  assert.strictEqual(props.period, 'day', '10 点的漫步应落 day 时段');
  assert.strictEqual(props.coordinateLabel, '22.0218°N 113.6968°E');
});

check('formatCardStats 空值不产生 0 m / 0分 / 0/0 打卡', () => {
  const empty = cardLib.formatCardStats({ durationMs: 0, distanceMeters: 0, checkedCount: 0, missionTotalCount: 0 });
  assert.strictEqual(empty.hasStats, false);
  assert.deepStrictEqual(empty.items, []);
  const filled = cardLib.formatCardStats({ durationMs: 42 * 60 * 1000, distanceMeters: 1234, checkedCount: 2, missionTotalCount: 3 });
  assert.deepStrictEqual(filled.items, ['42分', '1.2km', '2/3 打卡']);
});

check('record.wxss：点位条/进度条样式已清掉，定位条保留', () => {
  assert.strictEqual(recordWxss.indexOf('.dongao-spot-bar'), -1, 'record.wxss 不应再保留 .dongao-spot-bar');
  assert.strictEqual(recordWxss.indexOf('.record-progress'), -1, 'record.wxss 不应再保留 .record-progress');
  assert.ok(recordWxss.indexOf('.record-map {') > -1, '地图样式应保留');
  assert.ok(recordWxss.indexOf('.location-status-bar {') > -1, '定位开关条样式应保留');
});

console.log('');
console.log('M2 walk verification passed (' + checks.length + ' checks).');
