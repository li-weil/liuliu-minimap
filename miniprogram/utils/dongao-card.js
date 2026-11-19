// M2 漫步卡片（island 主题）纯逻辑：时段配色、统计文案、坐标标记、卡片入参组装。
// 契约：.tmp/m2-contract.md；口径：docs/遛遛东澳二期设计说明.md §4.8。
// canvas 绘制在 components/checkin-card；本文件只产可断言的数据，不 require wx。

const rankLib = require('./dongao-rank');

// 三组 island accent 与页面三时段主题（day / dusk / night）同源。
// 底色仍是暖米纸，accent 只做点缀，符合 D2「保留暖米底 + 海岛蓝绿点缀」。
const ISLAND_ACCENTS = {
  day: { period: 'day', label: '白天', accent: '#2f6f6a', accentSoft: '#e2efe9', ink: '#26403d' },
  dusk: { period: 'dusk', label: '黄昏', accent: '#b4603c', accentSoft: '#f6e3d3', ink: '#3f2a1e' },
  night: { period: 'night', label: '夜航', accent: '#3f4a6b', accentSoft: '#e3e7f0', ink: '#242a3c' },
};
const DEFAULT_PERIOD = 'day';
const CARD_THEME_ISLAND = 'island';

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// 非法 / 缺省时段一律退回白天：卡片配色永远可判定，不抛错。
function resolveIslandAccent(period) {
  const key = typeof period === 'string' ? period.trim() : '';
  return ISLAND_ACCENTS[key] || ISLAND_ACCENTS[DEFAULT_PERIOD];
}

// startedAt 缺失时用当前时刻；调用方传 walk.startedAt，保住「晚上走的散步用夜航配色」。
function resolveCardPeriod(startedAt) {
  const timestamp = Number(startedAt);
  if (Number.isFinite(timestamp) && timestamp > 0) {
    return rankLib.resolvePeriod(timestamp);
  }
  return rankLib.resolvePeriod(Date.now());
}

// 卡片底部的短时长：不到 1 分钟不写「0秒」，直接留空由调用方省略该项。
function formatCardDuration(durationMs) {
  const ms = Number(durationMs);
  if (!Number.isFinite(ms) || ms < 60 * 1000) {
    return '';
  }
  const totalMinutes = Math.round(ms / 60000);
  if (totalMinutes < 60) {
    return totalMinutes + '分';
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? hours + '小时' + minutes + '分' : hours + '小时';
}

// 三格统计：时长 / 距离 / 打卡数，空项直接不出现，避免卡片上挂「0 m」。
function formatCardStats(stats) {
  const source = isPlainObject(stats) ? stats : {};
  const durationLabel = formatCardDuration(source.durationMs);
  const distanceLabel = rankLib.formatDistance(source.distanceMeters);
  const checked = Number(source.checkedCount);
  const total = Number(source.missionTotalCount);
  const checkedLabel = Number.isFinite(total) && total > 0 && Number.isFinite(checked) && checked >= 0
    ? Math.min(checked, total) + '/' + total + ' 打卡'
    : '';
  const items = [durationLabel, distanceLabel, checkedLabel].filter(Boolean);
  return {
    durationLabel,
    distanceLabel,
    checkedLabel,
    items,
    hasStats: items.length > 0,
  };
}

// 坐标标记：22.0193°N 113.7129°E。越界 / 非数字返回空串，卡片不画假的定位。
function formatIslandCoordinate(latitude, longitude) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return '';
  }
  const latText = lat.toFixed(4) + '°' + (lat >= 0 ? 'N' : 'S');
  const lngText = lng.toFixed(4) + '°' + (lng >= 0 ? 'E' : 'W');
  return latText + ' ' + lngText;
}

// 卡片入参：只有东澳岛漫步才带 island 主题，其它漫步（含同行）保持默认明信片外观。
function buildIslandCardProps(walk) {
  const source = isPlainObject(walk) ? walk : {};
  if (source.walkMode !== 'dongao') {
    return {};
  }
  const routeStats = isPlainObject(source.routeStats) ? source.routeStats : {};
  const detailMetrics = isPlainObject(source.detailMetrics) ? source.detailMetrics : {};
  return {
    theme: CARD_THEME_ISLAND,
    spotName: source.themeTitle || source.locationName || '',
    duration: Number(routeStats.durationMs || 0),
    distance: Number(routeStats.distanceMeters || 0),
    checkedCount: Number(detailMetrics.completedCount || 0),
    missionTotal: Number(detailMetrics.missionTotalCount || 0),
    period: resolveCardPeriod(Number(source.startedAt || source.trackStartedAt || source.createdAt || 0)),
    coordinateLabel: formatIslandCoordinate(source.latitude, source.longitude),
  };
}

module.exports = {
  CARD_THEME_ISLAND,
  ISLAND_ACCENTS,
  resolveIslandAccent,
  resolveCardPeriod,
  formatCardDuration,
  formatCardStats,
  formatIslandCoordinate,
  buildIslandCardProps,
};
