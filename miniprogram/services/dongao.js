const { callApi } = require('./api');

function recommendSpots(lat, lng, excludeNames = []) {
  return callApi('dongaoRecommend', { lat, lng, excludeNames });
}

// 画像维度（needs / energy / duration）缺省即老行为；云函数侧会再做一次白名单与枚举校验。
function generateMission(mapName, options = {}) {
  const payload = {
    map_name: mapName,
    preference: options.preference || 'general',
    recentMissions: Array.isArray(options.recentMissions) ? options.recentMissions.slice(0, 3) : [],
  };
  const needs = Array.isArray(options.needs) ? options.needs.filter(Boolean).slice(0, 2) : [];
  if (needs.length) {
    payload.needs = needs;
  }
  const energy = Number(options.energy);
  if (energy === 1 || energy === 2 || energy === 3) {
    payload.energy = energy;
  }
  const duration = Number(options.duration);
  if (duration === 1 || duration === 2 || duration === 3) {
    payload.duration = duration;
  }
  return callApi('dongaoGenerate', payload);
}

module.exports = {
  recommendSpots,
  generateMission,
};
