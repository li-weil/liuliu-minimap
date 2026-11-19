// 东澳岛片区 × 点位目录（M1「上岛前预览」与「开发者模拟定位」共用）。
// 数据来源：东澳岛/data/corpus/_index.json 的 areas（片区归属）+ 点位坐标表。
// 这里只放静态目录（片区名、点位名、坐标），不放任务、事实或价格文本；
// 任务文本仍由 dongaoGenerate 结合语料生成，避免客户端出现第二份事实来源。
// 一致性由 scripts/verify_dongao_spots.js 对照 _index.json 校验。
const DONGAO_AREAS = [
  {
    id: "miyue",
    name: "蜜月山片",
    spots: [
      { name: "小竹湾沙滩", latitude: 22.025959, longitude: 113.702558 },
      { name: "婚礼堂", latitude: 22.021783, longitude: 113.696811 },
      { name: "蜜月阁", latitude: 22.02165, longitude: 113.70004 },
      { name: "森林栈道", latitude: 22.022294, longitude: 113.698689 },
      { name: "心心相印", latitude: 22.023401, longitude: 113.698871 },
      { name: "斜行电梯", latitude: 22.022203, longitude: 113.698773 },
      { name: "观海亭", latitude: 22.02068, longitude: 113.698489 },
      { name: "观月亭", latitude: 22.019421, longitude: 113.701011 },
      { name: "东澳岛蜜月山风景区", latitude: 22.022256, longitude: 113.698796 },
      { name: "观月台", latitude: 22.019421, longitude: 113.701011 }
    ],
  },
  {
    id: "nansha",
    name: "南沙湾片",
    spots: [
      { name: "月伴湾（大竹湾沙滩）", latitude: 22.02521, longitude: 113.706455 },
      { name: "滨海栈道", latitude: 22.018294, longitude: 113.701571 },
      { name: "南沙湾沙滩", latitude: 22.018745, longitude: 113.705085 },
      { name: "月牙环", latitude: 22.018557, longitude: 113.704917 },
      { name: "夕阳驿站", latitude: 22.011768, longitude: 113.708201 },
      { name: "钻石银滩(南沙湾)", latitude: 22.018668, longitude: 113.70471 },
      { name: "东澳岛蜜月山景区山海云道", latitude: 22.020812, longitude: 113.704251 },
      { name: "珠海东澳岛万豪度假酒店", latitude: 22.025062, longitude: 113.703981 },
      { name: "格力东澳大酒店", latitude: 22.019507, longitude: 113.703204 },
      { name: "珠海东澳岛可域度假村", latitude: 22.015404, longitude: 113.706252 }
    ],
  },
  {
    id: "matou",
    name: "东澳湾码头片",
    spots: [
      { name: "东澳湾", latitude: 22.017373, longitude: 113.713536 },
      { name: "东澳湾沙滩", latitude: 22.017373, longitude: 113.713536 },
      { name: "音乐阶梯", latitude: 22.01695, longitude: 113.71386 },
      { name: "万觅书店", latitude: 22.017, longitude: 113.714008 },
      { name: "万山海洋生物科普馆", latitude: 22.017317, longitude: 113.712819 },
      { name: "求子泉", latitude: 22.020329, longitude: 113.710299 },
      { name: "东澳岛旅游度假区", latitude: 22.01927, longitude: 113.712927 },
      { name: "万觅餐吧", latitude: 22.017014, longitude: 113.714015 },
      { name: "东发海鲜酒家", latitude: 22.020275, longitude: 113.715075 },
      { name: "是旦有愉食堂", latitude: 22.020122, longitude: 113.71442 },
      { name: "是旦海鲜餐厅", latitude: 22.018573, longitude: 113.713932 },
      { name: "潮汐咖啡", latitude: 22.020075, longitude: 113.715475 },
      { name: "精致拾光", latitude: 22.019481, longitude: 113.714515 },
      { name: "聚鲜楼", latitude: 22.01974, longitude: 113.714792 },
      { name: "东澳岛游客服务中心", latitude: 22.020272, longitude: 113.715672 }
    ],
  },
  {
    id: "fengche",
    name: "风车山片",
    spots: [
      { name: "摩崖石刻", latitude: 22.021648, longitude: 113.716646 },
      { name: "大王庙", latitude: 22.018602, longitude: 113.716481 },
      { name: "风车山", latitude: 22.024095, longitude: 113.711937 },
      { name: "东澳岛-海龙泉", latitude: 22.023159, longitude: 113.71808 },
      { name: "东澳岛-风荡石", latitude: 22.022009, longitude: 113.717052 },
      { name: "东澳岛-石景长廊", latitude: 22.020814, longitude: 113.716267 },
      { name: "东澳岛-双豚出海", latitude: 22.021403, longitude: 113.716664 },
      { name: "东澳湾灯桩", latitude: 22.020312, longitude: 113.715989 },
      { name: "万海平波", latitude: 22.02173, longitude: 113.716655 },
      { name: "街心公园", latitude: 22.019882, longitude: 113.714679 }
    ],
  },
  {
    id: "nanya",
    name: "南岸片",
    spots: [
      { name: "揽海台", latitude: 22.009314, longitude: 113.715349 },
      { name: "飞鹰驿站", latitude: 22.011468, longitude: 113.719539 },
      { name: "叠石", latitude: 22.011191, longitude: 113.719356 },
      { name: "阿丽拉珠海东澳岛", latitude: 22.009122, longitude: 113.70653 }
    ],
  },
  {
    id: "beian",
    name: "北岸东片",
    spots: [
      { name: "听涛步道", latitude: 22.027634, longitude: 113.721752 },
      { name: "灵犀台", latitude: 22.029065, longitude: 113.71744 },
      { name: "仙鹊桥", latitude: 22.029352, longitude: 113.718806 },
      { name: "将军石林", latitude: 22.026729, longitude: 113.721741 },
      { name: "铳城", latitude: 22.024948, longitude: 113.721045 },
      { name: "烽火台", latitude: 22.0245, longitude: 113.721297 },
      { name: "东澳岛海关遗址", latitude: 22.024427, longitude: 113.71992 },
      { name: "水手房遗址", latitude: 22.023909, longitude: 113.719665 },
      { name: "映月滩", latitude: 22.023563, longitude: 113.718855 },
      { name: "开心石", latitude: 22.021531, longitude: 113.721859 },
      { name: "罗刀湾石滩", latitude: 22.021499, longitude: 113.723084 },
      { name: "山海经书屋", latitude: 22.021175, longitude: 113.725625 },
      { name: "东澳岛-观海平台", latitude: 22.02132, longitude: 113.725794 },
      { name: "东澳岛-自在佛", latitude: 22.023994, longitude: 113.719937 },
      { name: "东澳岛-铳城亭", latitude: 22.024948, longitude: 113.721045 },
      { name: "珠海东澳岛安麓酒店", latitude: 22.020223, longitude: 113.72661 }
    ],
  },
];

// 东澳岛的粗略中心点：用于「上岛前预览」时代理推荐坐标（不用于生成任务定位）。
const DONGAO_ISLAND_CENTER = { latitude: 22.0193, longitude: 113.7129 };

// 超过这个距离视为「不在岛上」，走预览兜底（框架 B 方案：>20km）。
const DONGAO_ON_ISLAND_RADIUS_METERS = 20000;

function listAreas() {
  return DONGAO_AREAS;
}

function findArea(areaId) {
  const id = String(areaId || '');
  for (let i = 0; i < DONGAO_AREAS.length; i += 1) {
    if (DONGAO_AREAS[i].id === id) return DONGAO_AREAS[i];
  }
  return null;
}

function listAllSpots() {
  const spots = [];
  DONGAO_AREAS.forEach((area) => {
    area.spots.forEach((spot) => {
      spots.push({ ...spot, areaId: area.id, areaName: area.name });
    });
  });
  return spots;
}

function toRadians(degree) {
  return (degree * Math.PI) / 180;
}

// 球面距离（米）：只用于判断「在不在岛上」，不参与任务生成。
function distanceBetweenMeters(fromLat, fromLng, toLat, toLng) {
  if (![fromLat, fromLng, toLat, toLng].every(function (value) { return Number.isFinite(Number(value)); })) {
    return null;
  }
  const radius = 6371000;
  const dLat = toRadians(Number(toLat) - Number(fromLat));
  const dLng = toRadians(Number(toLng) - Number(fromLng));
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(toRadians(Number(fromLat))) * Math.cos(toRadians(Number(toLat)))
    * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function distanceFromIslandCenter(latitude, longitude) {
  return distanceBetweenMeters(
    DONGAO_ISLAND_CENTER.latitude,
    DONGAO_ISLAND_CENTER.longitude,
    Number(latitude),
    Number(longitude)
  );
}

// >20km 视为不在岛上：走「上岛前预览」，不再给「附近推荐」。
function isOnIsland(latitude, longitude) {
  const distance = distanceFromIslandCenter(latitude, longitude);
  if (distance === null) return false;
  return distance <= DONGAO_ON_ISLAND_RADIUS_METERS;
}

module.exports = {
  distanceBetweenMeters,
  distanceFromIslandCenter,
  isOnIsland,
  DONGAO_AREAS,
  DONGAO_ISLAND_CENTER,
  DONGAO_ON_ISLAND_RADIUS_METERS,
  listAreas,
  listAllSpots,
  findArea,
};
