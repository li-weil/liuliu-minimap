// M1 推荐排序纯函数自检：时段判定 / 距离文案 / 四维打分 / 稳定排序 / 推荐理由模板。
// 契约：.tmp/m1-contract.md §2。纯 node 断言，不依赖微信运行时。
const assert = require('assert');

const {
  PERIOD,
  resolvePeriod,
  formatDistance,
  scoreSpot,
  rankSpots,
  buildRecommendReason,
} = require('../miniprogram/utils/dongao-rank');

let assertions = 0;
function ok(condition, message) {
  assertions += 1;
  assert.ok(condition, message);
}
function eq(actual, expected, message) {
  assertions += 1;
  assert.deepStrictEqual(actual, expected, message);
}
function near(actual, expected, message) {
  assertions += 1;
  assert.ok(Math.abs(actual - expected) < 1e-9, message + ' (actual=' + actual + ')');
}

function at(hour, minute) {
  return new Date(2026, 0, 1, hour, minute, 0, 0);
}

// ---------- PERIOD / resolvePeriod ----------
eq(PERIOD, { DAY: 'day', DUSK: 'dusk', NIGHT: 'night' }, 'PERIOD 枚举');
ok(resolvePeriod(at(6, 0)) === 'day', '6:00 是白天');
ok(resolvePeriod(at(16, 59)) === 'day', '16:59 还是白天');
ok(resolvePeriod(at(17, 0)) === 'dusk', '17:00 进入黄昏');
ok(resolvePeriod(at(18, 59)) === 'dusk', '18:59 仍是黄昏');
ok(resolvePeriod(at(19, 0)) === 'night', '19:00 进入夜间');
ok(resolvePeriod(at(5, 59)) === 'night', '5:59 是夜间');
ok(resolvePeriod(at(0, 0)) === 'night', '0:00 是夜间');
ok(resolvePeriod(at(23, 59)) === 'night', '23:59 是夜间');
ok(resolvePeriod(at(10, 0).getTime()) === 'day', '毫秒时间戳可用');
ok(['day', 'dusk', 'night'].indexOf(resolvePeriod(new Date('bad'))) > -1, '非法 Date 有兜底');
ok(['day', 'dusk', 'night'].indexOf(resolvePeriod()) > -1, '缺省 now 有兜底');

// ---------- formatDistance ----------
eq(formatDistance(320), '320m', '米级');
eq(formatDistance(999), '999m', '999 米');
eq(formatDistance(1000), '1.0km', '整公里保留 1 位');
eq(formatDistance(1200), '1.2km', '公里级 1 位小数');
eq(formatDistance(12345), '12.3km', '长距离');
eq(formatDistance(0), '', '0 不展示');
eq(formatDistance(-100), '', '负数非法');
eq(formatDistance(undefined), '', '缺失非法');
eq(formatDistance(null), '', 'null 非法');
eq(formatDistance(NaN), '', 'NaN 非法');
eq(formatDistance('abc'), '', '非数字非法');

// ---------- audienceFit ----------
eq(scoreSpot({ audiences: ['couple'] }, { primary: 'couple' }).audienceFit, 100, 'primary 命中 100');
eq(scoreSpot({ audiences: ['elder'] }, { primary: 'couple', secondary: 'elder' }).audienceFit, 60, 'secondary 命中 60');
eq(scoreSpot({ audiences: ['family'] }, { primary: 'couple', secondary: 'elder' }).audienceFit, 0, '都没命中 0');
eq(scoreSpot({}, { primary: 'couple' }).audienceFit, 0, '缺 audiences 0');
eq(scoreSpot({ audiences: ['couple'] }, { primary: 'general' }).audienceFit, 0, 'primary general 不命中');
eq(scoreSpot({ audiences: ['couple'] }, { primary: 'general', secondary: 'couple' }).audienceFit, 60, 'primary 不命中时 secondary 兜底');

// ---------- timeFit：白天 ----------
eq(scoreSpot({ bestTime: '上午' }, { period: 'day' }).timeFit, 100, 'day 上午');
eq(scoreSpot({ bestTime: '白天' }, { period: 'day' }).timeFit, 100, 'day 白天');
eq(scoreSpot({ bestTime: '全天可走' }, { period: 'day' }).timeFit, 100, 'day 全天');
eq(scoreSpot({ bestTime: '清晨' }, { period: 'day' }).timeFit, 100, 'day 清晨');
eq(scoreSpot({ bestTime: '傍晚' }, { period: 'day' }).timeFit, 40, 'day 傍晚');
eq(scoreSpot({ bestTime: '看日落' }, { period: 'day' }).timeFit, 40, 'day 日落');
eq(scoreSpot({ bestTime: '夜间' }, { period: 'day' }).timeFit, 10, 'day 夜间');
eq(scoreSpot({ bestTime: '晚上' }, { period: 'day' }).timeFit, 10, 'day 晚上');
eq(scoreSpot({ bestTime: '星空' }, { period: 'day' }).timeFit, 10, 'day 星空');
eq(scoreSpot({ bestTime: '' }, { period: 'day' }).timeFit, 30, 'day 空值 30');
eq(scoreSpot({}, { period: 'day' }).timeFit, 30, 'day 缺失 30');
eq(scoreSpot({ bestTime: '随时' }, { period: 'day' }).timeFit, 30, 'day 其余 30');
eq(scoreSpot({ bestTime: '傍晚看完日落再星空' }, { period: 'day' }).timeFit, 40, 'day 先匹配先返回');

// ---------- timeFit：黄昏 ----------
eq(scoreSpot({ bestTime: '傍晚' }, { period: 'dusk' }).timeFit, 100, 'dusk 傍晚');
eq(scoreSpot({ bestTime: '日落' }, { period: 'dusk' }).timeFit, 100, 'dusk 日落');
eq(scoreSpot({ bestTime: '黄昏' }, { period: 'dusk' }).timeFit, 100, 'dusk 黄昏');
eq(scoreSpot({ bestTime: '上午' }, { period: 'dusk' }).timeFit, 30, 'dusk 其余 30');
eq(scoreSpot({ bestTime: '' }, { period: 'dusk' }).timeFit, 30, 'dusk 空值 30');

// ---------- timeFit：夜间 ----------
eq(scoreSpot({ bestTime: '夜间' }, { period: 'night' }).timeFit, 100, 'night 夜间');
eq(scoreSpot({ bestTime: '晚上' }, { period: 'night' }).timeFit, 100, 'night 晚上');
eq(scoreSpot({ bestTime: '星空' }, { period: 'night' }).timeFit, 100, 'night 星空');
eq(scoreSpot({ bestTime: '下午' }, { period: 'night' }).timeFit, 20, 'night 其余 20');
eq(scoreSpot({ bestTime: '' }, { period: 'night' }).timeFit, 20, 'night 空值 20');

// 缺省 period 用当前时段
const nowPeriod = resolvePeriod(Date.now());
eq(scoreSpot({ bestTime: '' }, {}).timeFit, nowPeriod === 'night' ? 20 : 30, '缺省 period 按时段兜底');

// ---------- distanceFit ----------
eq(scoreSpot({ distance: 0 }, {}).distanceFit, 100, '0m 满分');
eq(scoreSpot({ distance: 2500 }, {}).distanceFit, 50, '2500m 恰好 50');
eq(scoreSpot({ distance: 5000 }, {}).distanceFit, 0, '5000m 归零');
eq(scoreSpot({ distance: 9000 }, {}).distanceFit, 0, '超长距离不为负');
eq(scoreSpot({}, {}).distanceFit, 100, '缺失按 0m 处理');
eq(scoreSpot({ distance: undefined }, {}).distanceFit, 100, 'undefined 按 0m 处理');

// ---------- freshFit ----------
eq(scoreSpot({ map_name: 'A' }, { seenNames: ['A'] }).freshFit, 0, '已展示过 0');
eq(scoreSpot({ map_name: 'A' }, { checkedNames: new Set(['A']) }).freshFit, 0, 'Set 形式的已打卡 0');
eq(scoreSpot({ map_name: 'B' }, { seenNames: ['A'], checkedNames: ['A'] }).freshFit, 100, '没见过 100');
eq(scoreSpot({ map_name: 'A' }, {}).freshFit, 100, '缺省名单 100');

// ---------- 加权总分（可手算） ----------
const weightedCtx = { primary: 'couple', secondary: '', period: 'day', seenNames: ['A'], checkedNames: [] };
const weighted = scoreSpot({
  map_name: 'A',
  audiences: ['couple'],
  bestTime: '傍晚',
  distance: 2500,
}, weightedCtx);
eq(weighted.audienceFit, 100, '加权样本 audienceFit');
eq(weighted.timeFit, 40, '加权样本 timeFit');
eq(weighted.distanceFit, 50, '加权样本 distanceFit');
eq(weighted.freshFit, 0, '加权样本 freshFit');
// 0.45*100 + 0.25*40 + 0.15*50 + 0.15*0 = 62.5
near(weighted.score, 62.5, '加权总分 62.5');

const freshWeighted = scoreSpot({
  map_name: 'B',
  audiences: ['couple'],
  bestTime: '傍晚',
  distance: 2500,
}, { ...weightedCtx, seenNames: [] });
near(freshWeighted.score, 77.5, '未展示过 +15 → 77.5');

const allFit = scoreSpot({
  map_name: 'C',
  audiences: ['couple'],
  bestTime: '上午',
  distance: 2500,
}, { primary: 'couple', secondary: '', period: 'day', seenNames: [], checkedNames: [] });
near(allFit.score, 92.5, '0.45*100 + 0.25*100 + 0.15*50 + 0.15*100 = 92.5');

// ---------- rankSpots ----------
const spots = [
  { map_name: 's1', audiences: ['couple'], bestTime: '傍晚', distance: 2500 },
  { map_name: 's2', audiences: ['couple'], bestTime: '傍晚', distance: 2500 },
  { map_name: 's3', audiences: [], bestTime: '上午', distance: 5000 },
];
const rankCtx = { primary: 'couple', secondary: '', period: 'day', seenNames: ['s1'], checkedNames: [] };
const spotsSnapshot = JSON.parse(JSON.stringify(spots));
const ranked = rankSpots(spots, rankCtx);
eq(ranked.map((item) => item.map_name), ['s2', 's1', 's3'], '按分数降序');
eq(ranked.map((item) => item.recommendScore), [77.5, 62.5, 40], 'recommendScore 保留 1 位小数');
eq(spots, spotsSnapshot, 'rankSpots 不改入参');
ok(ranked !== spots, 'rankSpots 返回新数组');
ok(ranked[0] !== spots[0] && ranked[0] !== spots[1], 'rankSpots 每项是新对象');
ok(spots[0].recommendScore === undefined, '入参没被塞 recommendScore');

// 同分稳定：保持云函数返回顺序
const tieCtx = { primary: 'general', secondary: '', period: 'night', seenNames: [], checkedNames: [] };
eq(rankSpots([{ map_name: 'A' }, { map_name: 'B' }], tieCtx).map((item) => item.map_name), ['A', 'B'], '同分稳定 A→B');
eq(rankSpots([{ map_name: 'B' }, { map_name: 'A' }], tieCtx).map((item) => item.map_name), ['B', 'A'], '同分稳定 B→A');

// 小数位收敛
const decimalCtx = { primary: 'general', secondary: '', period: 'day', seenNames: [], checkedNames: [] };
const decimal = rankSpots([{ map_name: 'd', bestTime: '傍晚', distance: 1234 }], decimalCtx)[0];
eq(decimal.recommendScore, 36.3, '0.25*40 + 0.15*75.32 + 0.15*100 = 36.298 → 36.3');

// 空输入 / 脏项
eq(rankSpots(), [], 'undefined 输入返回空数组');
eq(rankSpots([]), [], '空数组原样返回空');
eq(rankSpots([{}]).length, 1, '空点位仍可参与排序');
ok(typeof rankSpots([{}])[0].recommendScore === 'number', '空点位也有 recommendScore');

// ---------- buildRecommendReason ----------
eq(buildRecommendReason({ duration: '1小时', bestTime: '傍晚' }), '1小时的量，傍晚来最合适', 'duration + bestTime');
eq(buildRecommendReason({ duration: '1小时', bestTime: '傍晚', distance: 320 }), '1小时的量，傍晚来最合适', '优先级 1 高于距离');
eq(buildRecommendReason({ duration: '1小时' }), '建议停留 1小时', '只有 duration');
eq(buildRecommendReason({ bestTime: '傍晚' }), '傍晚来最合适', '只有 bestTime');
eq(buildRecommendReason({ distance: 320 }), '离你约 320m', '只有距离（米）');
eq(buildRecommendReason({ distance: 1200 }), '离你约 1.2km', '只有距离（公里）');
eq(buildRecommendReason({}), '今天可以试试这里', '兜底文案');
eq(buildRecommendReason(null), '今天可以试试这里', 'null 兜底文案');
eq(buildRecommendReason({ duration: '  ', bestTime: '  ', distance: 0 }), '今天可以试试这里', '空白值走兜底');

// 40 字上限
const exact40 = buildRecommendReason({ bestTime: '时'.repeat(36) });
eq(Array.from(exact40).length, 40, '正好 40 字不截断');
eq(exact40, '时'.repeat(36) + '来最合适', '正好 40 字内容不变');
const tooLong = buildRecommendReason({ bestTime: '时'.repeat(37) });
eq(Array.from(tooLong).length, 40, '超出后截断到 40 字');
eq(tooLong, '时'.repeat(37) + '来最' + '…', '截断补省略号');
const longDuration = buildRecommendReason({ duration: '一'.repeat(60) });
eq(Array.from(longDuration).length, 40, '长 duration 截断');
ok(longDuration.indexOf('建议停留 ') === 0 && longDuration.slice(-1) === '…', '长 duration 截断形态');

console.log('Dongao rank verification passed (' + assertions + ' assertions).');
