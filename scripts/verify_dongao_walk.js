// M2-B 静态自检：record 页东澳岛「点位任务条」+ walk-detail 的 island 卡片接线。
// 只读源码、调用 utils/dongao-card.js 的纯函数；不 require 页面（页面依赖 wx / Page，需要真机或开发者工具）。
// 口径：.tmp/m2-contract.md §3 / §4 / §5。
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

check('record.wxml 的 dongao-spot-bar 只在 draft.walkMode === dongao 时渲染', () => {
  assert.strictEqual(countOf(recordWxml, 'class="dongao-spot-bar"'), 1, '点位条应只有一个根节点');
  const barAt = recordWxml.indexOf('class="dongao-spot-bar"');
  const tag = recordWxml.slice(recordWxml.lastIndexOf('<view', barAt), recordWxml.indexOf('>', barAt) + 1);
  assert.ok(tag.indexOf("wx:if=\"{{draft.walkMode === 'dongao'}}\"") > -1, '点位条必须被 draft.walkMode 判定包住: ' + tag);
  const heroAt = recordWxml.indexOf('class="record-hero"');
  const statusAt = recordWxml.indexOf('class="location-status-bar"');
  assert.ok(heroAt > -1 && barAt > heroAt && statusAt > barAt, '点位条应位于 record-hero 之后、location-status-bar 之前');
});

check('点位条三段式：点位名可省略、距离按可信定位出没、打卡进度复用已有字段', () => {
  const barAt = recordWxml.indexOf('class="dongao-spot-bar"');
  const barBlock = recordWxml.slice(barAt, recordWxml.indexOf('class="location-status-bar"'));
  assert.ok(barBlock.indexOf('>{{spotBarName}}<') > -1, '左侧应渲染 spotBarName');
  assert.ok(barBlock.indexOf('class="dongao-spot-distance"') > -1, '缺少距离 pill');
  assert.ok(barBlock.indexOf('wx:if="{{spotDistanceLabel}}"') > -1, '距离 pill 应绑定 spotDistanceLabel（无可信定位时为空串）');
  assert.ok(barBlock.indexOf('打卡 {{missionCompletedCount}}/{{missionTotalCount}}') > -1, '右侧打卡进度应复用已有字段');
});

check('record.js 复用 dongao-spots 的距离函数，并按 4 个位置参数调用', () => {
  assert.ok(/const \{ distanceBetweenMeters \} = require\('\.\.\/\.\.\/utils\/dongao-spots'\);/.test(recordJs), '缺少 dongao-spots.distanceBetweenMeters 引入');
  assert.ok(recordJs.indexOf('distanceBetweenMeters(fromLatitude, fromLongitude, spotLatitude, spotLongitude)') > -1, 'distanceBetweenMeters 应按 dongao-spots 的 4 个位置参数调用');
  assert.ok(recordJs.indexOf('function getDistanceMeters') > -1, '页面原有的轨迹距离函数应保持原样');
});

check('距离阈值常量与文案口径固定（80m 到点 / 5km 偏远 / 15m 节流）', () => {
  assert.ok(/const SPOT_ARRIVED_METERS = 80;/.test(recordJs), 'SPOT_ARRIVED_METERS 应为 80');
  assert.ok(/const SPOT_FAR_METERS = 5000;/.test(recordJs), 'SPOT_FAR_METERS 应为 5000');
  assert.ok(/const SPOT_DISTANCE_STEP_METERS = 15;/.test(recordJs), '距离节流步长应为 15m');
  assert.ok(recordJs.indexOf('meters < SPOT_ARRIVED_METERS') > -1, '到点判定应使用 SPOT_ARRIVED_METERS');
  assert.ok(recordJs.indexOf('meters > SPOT_FAR_METERS') > -1, '偏远判定应使用 SPOT_FAR_METERS');
  ['到啦，就在附近', '离这条任务有点远', '还有 ', 'toFixed(1)'].forEach((token) => {
    assert.ok(recordJs.indexOf(token) > -1, '距离文案缺少 ' + token);
  });
  assert.ok(/if \(distanceMeters === null \|\| distanceMeters === undefined/.test(recordJs), '距离文案必须显式判 null，不能把 null 当 0 米');
});

check('距离只在有可信定位时计算：无轨迹点且未开定位 → null', () => {
  const resolver = sliceBetween(recordJs, 'function resolveSpotDistanceMeters(draft, isTracking) {', 'function resolveSpotBarName');
  assert.ok(resolver.indexOf('const routePoints = Array.isArray(draft.routePoints)') > -1, '当前位置应优先取 routePoints');
  assert.ok(resolver.indexOf('if (!isTracking) {') > -1, '无轨迹点时只能退回 draft 当前位置，且必须在定位开启时');
  assert.ok(resolver.indexOf('return null;') > -1, '非法坐标 / 无定位应返回 null');
});

check('距离更新节流，且不在 appendTrackPoint 里重复 setData', () => {
  const patchBody = sliceBetween(recordJs, 'buildSpotDistancePatch(draft) {', 'getActiveMissionKey() {');
  assert.ok(patchBody.indexOf('Math.abs(distanceMeters - previous.meters) < SPOT_DISTANCE_STEP_METERS') > -1, '缺少 15m 差值节流');
  assert.ok(patchBody.indexOf('spotDistanceMeters: Math.round(distanceMeters),') > -1, '缺少 spotDistanceMeters 下发');
  assert.ok(patchBody.indexOf('spotDistanceLabel: label,') > -1, '缺少 spotDistanceLabel 下发');
  const appendBody = sliceBetween(recordJs, 'appendTrackPoint(location) {', 'async handleSave()');
  assert.strictEqual(countOf(appendBody, 'setData('), 0, 'appendTrackPoint 不应额外 setData（走 setDraft → refreshState）');
});

check('refreshState 同步点位条标题与距离，不动原有字段', () => {
  const refreshBody = sliceBetween(recordJs, 'refreshState() {', 'setDraft(nextDraft) {');
  assert.ok(refreshBody.indexOf('spotBarName: resolveSpotBarName(theme, nextDraft),') > -1, 'refreshState 未写 spotBarName');
  assert.ok(refreshBody.indexOf('...this.buildSpotDistancePatch(nextDraft),') > -1, 'refreshState 未合并距离 patch');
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

check('record.wxss 点位条：暖底浅块 + 1rpx 细边 + 点位名省略号 + 海岛绿 pill', () => {
  const barAt = recordWxss.indexOf('.dongao-spot-bar {');
  assert.ok(barAt > -1, 'record.wxss 缺少 .dongao-spot-bar');
  const statusAt = recordWxss.indexOf('.location-status-bar {');
  const barSection = recordWxss.slice(barAt, statusAt);
  assert.ok(barSection.indexOf('background: #faf4ea;') > -1, '点位条应是暖底浅块');
  assert.ok(barSection.indexOf('border: 1rpx solid') > -1, '点位条应有 1rpx 细边');
  assert.ok(barSection.indexOf('border-radius: 30rpx;') > -1, '圆角应与 location-status-bar 同档');
  assert.strictEqual(barSection.indexOf('box-shadow'), -1, '契约要求不加新阴影');
  assert.ok(barSection.indexOf('text-overflow: ellipsis;') > -1, '点位名必须 text-overflow: ellipsis');
  assert.ok(barSection.indexOf('white-space: nowrap;') > -1, '点位条窄屏不换行');
  const pillAt = barSection.indexOf('.dongao-spot-distance {');
  assert.ok(pillAt > -1, '缺少 .dongao-spot-distance');
  const pillRule = barSection.slice(pillAt, barSection.indexOf('}', pillAt));
  assert.ok(pillRule.indexOf('background: #e2efe9;') > -1, '距离 pill 应使用 accentSoft 浅底');
  assert.ok(pillRule.indexOf('color: #2f6f6a;') > -1, '距离 pill 应使用海岛绿文字');
});

console.log('');
console.log('M2 walk verification passed (' + checks.length + ' checks).');
