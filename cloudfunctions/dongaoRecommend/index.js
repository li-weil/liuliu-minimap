const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// === 语料补字段（M1）===
// category / area 来自 dongao-corpus/_index.json；audiences / bestTime / duration 来自 L1 点位档案。
// 与 dongaoGenerate 保持一致：同一个云存储根目录 + 5 分钟内存缓存；任何读取失败只降级为空值，不影响原有 geo 结果。
const CLOUD_FILE_ROOT = 'cloud://cloud1-2gdui7md5af99e5c.636c-cloud1-2gdui7md5af99e5c-1418723303/';
const CORPUS_CACHE_TTL_MS = 5 * 60 * 1000;
let corpusIndexCache = null;
const corpusSpotCache = Object.create(null);

function isCacheFresh(entry) {
  return !!entry && (Date.now() - entry.ts) < CORPUS_CACHE_TTL_MS;
}

function toFiniteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readGeoDistanceMeters(item) {
  if (!item || typeof item !== 'object') return null;
  const candidates = [
    item._distance,
    item.distance,
    item.dist && item.dist.calculated,
    item.location && item.location.distance,
  ];
  for (const candidate of candidates) {
    const number = toFiniteNumber(candidate);
    if (number !== null) return number;
  }
  return null;
}

function calculateDistanceMeters(fromLat, fromLng, toLat, toLng) {
  if (![fromLat, fromLng, toLat, toLng].every((value) => Number.isFinite(value))) {
    return null;
  }
  const radiusMeters = 6371000;
  const toRad = (degree) => (degree * Math.PI) / 180;
  const dLat = toRad(toLat - fromLat);
  const dLng = toRad(toLng - fromLng);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(toRad(fromLat)) * Math.cos(toRad(toLat))
    * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return radiusMeters * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function loadCorpusFile(fileID) {
  try {
    const res = await cloud.downloadFile({ fileID });
    return JSON.parse(res.fileContent.toString('utf-8'));
  } catch (e) {
    console.warn(`[dongaoRecommend] corpus load failed: ${fileID}`, e.message);
    return null;
  }
}

async function loadCorpusIndex() {
  if (isCacheFresh(corpusIndexCache)) return corpusIndexCache.data;
  const data = await loadCorpusFile(`${CLOUD_FILE_ROOT}dongao-corpus/_index.json`);
  // 失败也缓存空值，避免同一实例内的请求反复重试大文件
  corpusIndexCache = { data: (data && typeof data === 'object') ? data : null, ts: Date.now() };
  return corpusIndexCache.data;
}

async function loadSpotProfile(mapName) {
  if (!mapName) return null;
  const cached = corpusSpotCache[mapName];
  if (isCacheFresh(cached)) return cached.data;
  const data = await loadCorpusFile(`${CLOUD_FILE_ROOT}dongao-corpus/${mapName}.json`);
  // 65 个点位里只有 25 个有 L1 档案；失败也缓存空值，避免反复请求不存在的文件
  corpusSpotCache[mapName] = { data: (data && typeof data === 'object') ? data : null, ts: Date.now() };
  return corpusSpotCache[mapName].data;
}

// areas[].spots 反查片区名
function buildAreaLookup(index) {
  const lookup = Object.create(null);
  if (!index || !Array.isArray(index.areas)) return lookup;
  for (let i = 0; i < index.areas.length; i += 1) {
    const area = index.areas[i] || {};
    const areaName = area.name ? String(area.name) : '';
    const spotsInArea = Array.isArray(area.spots) ? area.spots : [];
    for (let j = 0; j < spotsInArea.length; j += 1) {
      const spotName = spotsInArea[j];
      if (spotName && !lookup[spotName]) lookup[spotName] = areaName;
    }
  }
  return lookup;
}

function readCorpusFields(index, areaLookup, mapName, profile) {
  const categories = (index && index.spotCategories) || {};
  const category = categories[mapName] ? String(categories[mapName]) : 'spot';
  const area = areaLookup[mapName] || '';
  const audiences = (profile && Array.isArray(profile.audiences))
    ? profile.audiences
      .filter((item) => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => !!item)
    : [];
  const bestTime = (profile && typeof profile.bestTime === 'string') ? profile.bestTime : '';
  const duration = (profile && typeof profile.duration === 'string') ? profile.duration : '';
  return { category, area, audiences, bestTime, duration };
}

exports.main = async (event) => {
  const lat = Number(event.lat);
  const lng = Number(event.lng);
  const excludeNames = Array.isArray(event.excludeNames) ? event.excludeNames.filter(Boolean) : [];
  const limit = Math.min(20, Math.max(1, Number(event.limit) || 20));

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { spots: [] };
  }

  const whereCondition = {
    location: _.geoNear({
      geometry: db.Geo.Point(lng, lat),
      maxDistance: 20000,
      minDistance: 0,
    }),
  };

  if (excludeNames.length) {
    whereCondition.map_name = _.nin(excludeNames);
  }

  const result = await db.collection('spots')
    .where(whereCondition)
    .limit(limit)
    .get();

  const spots = (result.data || [])
    .map((item, index) => {
      const coordsParts = (item.coords || '').split(',');
      const spotLat = Number(coordsParts[1]) || 0;
      const spotLng = Number(coordsParts[0]) || 0;
      const dbDistance = readGeoDistanceMeters(item);
      const fallbackDistance = calculateDistanceMeters(lat, lng, spotLat, spotLng);
      const distance = dbDistance !== null ? dbDistance : (fallbackDistance || 0);
      return {
        map_name: item.map_name || '',
        amap_name: item.amap_name || '',
        coords: item.coords || '',
        lat: spotLat,
        lng: spotLng,
        distance: Math.round(distance),
        sortRank: index + 1,
        distanceSource: dbDistance !== null ? 'database' : 'calculated',
      };
    });

  // 补语料字段：_index.json 与每个点位的 L1 档案并行读取；失败一律降级为空值
  const [corpusIndex, profiles] = await Promise.all([
    loadCorpusIndex().catch(() => null),
    Promise.all(spots.map((spot) => loadSpotProfile(spot.map_name).catch(() => null))),
  ]);
  const areaLookup = buildAreaLookup(corpusIndex);

  return {
    spots: spots.map((spot, index) => Object.assign(
      {},
      spot,
      readCorpusFields(corpusIndex, areaLookup, spot.map_name, profiles[index])
    )),
  };
};
