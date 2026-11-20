// 点位摄影图目录（由 D:\万山企划\爬虫\摄影图 生成，勿手改）。
// 图片存在云存储 dongao-photos/<点位名>/NN.jpg，与 cloud1 环境同域，可直接 <image>。
// 生成脚本见 .tmp-shot/compress.py；索引原文件 .tmp/photos/dongao-photos/_index.json。
// 注意：图片在「云存储」域名下，与 fonts 用的静态托管域名（tcloudbaseapp.com）不是同一个。
const PHOTO_BASE = 'https://636c-cloud1-2gdui7md5af99e5c-1418723303.tcb.qcloud.la/dongao-photos';
// 云存储取不到时兜底用的本地图，避免卡片开天窗。
const FALLBACK_LOCAL = '/assets/photos/hero-shore.jpg';

// 每个点位下的文件名，横图排在前（卡片是横框 aspectFill，横图裁得少）。
const SPOT_PHOTOS = {
  "万山海洋生物科普馆": ["01.jpg", "02.jpg"],
  "万海平波": ["01.jpg", "02.jpg", "03.jpg"],
  "万觅书店": ["01.jpg", "02.jpg"],
  "万觅餐吧": ["01.jpg", "02.jpg"],
  "东发海鲜酒家": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg", "06.jpg", "07.jpg"],
  "东澳岛-海龙泉": ["01.jpg"],
  "东澳岛-石景长廊": ["01.jpg", "02.jpg", "03.jpg"],
  "东澳岛-观海平台": ["01.jpg", "02.jpg"],
  "东澳岛-铳城亭": ["01.jpg", "02.jpg", "03.jpg"],
  "东澳岛-风荡石": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg", "06.jpg"],
  "东澳岛旅游度假区": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg"],
  "东澳岛海关遗址": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg"],
  "东澳岛游客服务中心": ["01.jpg", "02.jpg"],
  "东澳岛蜜月山景区山海云道": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg"],
  "东澳岛蜜月山风景区": ["01.jpg", "02.jpg", "03.jpg"],
  "东澳湾": ["01.jpg", "02.jpg", "03.jpg"],
  "东澳湾沙滩": ["01.jpg", "02.jpg", "03.jpg", "04.jpg"],
  "东澳湾灯桩": ["01.jpg", "02.jpg", "03.jpg"],
  "仙鹊桥": ["01.jpg"],
  "南沙湾沙滩": ["01.jpg", "02.jpg", "03.jpg"],
  "听涛步道": ["01.jpg"],
  "夕阳驿站": ["01.jpg", "02.jpg", "03.jpg"],
  "大王庙": ["01.jpg", "02.jpg"],
  "婚礼堂": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg"],
  "将军石林": ["01.jpg"],
  "小竹湾沙滩": ["01.jpg"],
  "山海经书屋": ["01.jpg"],
  "开心石": ["01.jpg"],
  "心心相印": ["01.jpg"],
  "揽海台": ["01.jpg"],
  "摩崖石刻": ["01.jpg", "02.jpg"],
  "斜行电梯": ["01.jpg"],
  "映月滩": ["01.jpg"],
  "是旦有愉食堂": ["01.jpg", "02.jpg"],
  "是旦海鲜餐厅": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg"],
  "月伴湾（大竹湾沙滩）": ["01.jpg"],
  "月牙环": ["01.jpg"],
  "格力东澳大酒店": ["01.jpg", "02.jpg", "03.jpg", "04.jpg"],
  "森林栈道": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg"],
  "水手房遗址": ["01.jpg"],
  "求子泉": ["01.jpg"],
  "滨海栈道": ["01.jpg"],
  "潮汐咖啡": ["01.jpg"],
  "灵犀台": ["01.jpg", "02.jpg"],
  "珠海东澳岛万豪度假酒店": ["01.jpg", "02.jpg", "03.jpg", "04.jpg"],
  "珠海东澳岛可域度假村": ["01.jpg", "02.jpg"],
  "珠海东澳岛安麓酒店": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg", "06.jpg", "07.jpg"],
  "精致拾光": ["01.jpg", "02.jpg"],
  "罗刀湾石滩": ["01.jpg"],
  "聚鲜楼": ["01.jpg", "02.jpg", "03.jpg", "04.jpg"],
  "蜜月阁": ["01.jpg", "02.jpg"],
  "街心公园": ["01.jpg"],
  "观月亭": ["01.jpg", "02.jpg"],
  "观海亭": ["01.jpg"],
  "钻石银滩(南沙湾)": ["01.jpg", "02.jpg", "03.jpg", "04.jpg"],
  "铳城": ["01.jpg", "02.jpg"],
  "阿丽拉珠海东澳岛": ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg", "06.jpg", "07.jpg"],
  "风车山": ["01.jpg"],
  "飞鹰驿站": ["01.jpg"],
};

// 没有对应点位图时统一回落到这里，随机挑一张。
const COMMON_PHOTOS = ["01.jpg", "02.jpg", "03.jpg", "04.jpg"];

const COMMON_KEY = '通用';

function hashString(input) {
  const text = String(input || '');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * 取某个点位的一张摄影图。
 * - 点位有图 → 在该点位的图里按 seed 稳定挑选（同一 seed 同一张，避免重渲染跳图）
 * - 点位没图 / 名字对不上 → 回落到「通用」目录随机挑
 * @param {string} spotName 点位名（与 utils/dongao-spots 的 name 一致）
 * @param {string} [seed] 传 walkId 或 missionId，保证同一次漫步图不跳变
 * @returns {string} 图片 URL，取不到时返回空串
 */
function pickSpotPhoto(spotName, seed) {
  const key = String(spotName || '').trim();
  const own = SPOT_PHOTOS[key];
  const useOwn = Boolean(own && own.length);
  const list = useOwn ? own : COMMON_PHOTOS;
  if (!list.length) {
    return '';
  }
  const folder = useOwn ? key : COMMON_KEY;
  const index = hashString(key + '|' + String(seed || '')) % list.length;
  return PHOTO_BASE + '/' + encodeURIComponent(folder) + '/' + list[index];
}

/** 该点位是否有自己的图（false 表示用的是通用图）。 */
function hasSpotPhoto(spotName) {
  const own = SPOT_PHOTOS[String(spotName || '').trim()];
  return Boolean(own && own.length);
}

/** 该点位自己的图片张数，0 表示只有通用图。 */
function countSpotPhotos(spotName) {
  const own = SPOT_PHOTOS[String(spotName || '').trim()];
  return own && own.length ? own.length : 0;
}

module.exports = {
  PHOTO_BASE,
  FALLBACK_LOCAL,
  SPOT_PHOTOS,
  COMMON_PHOTOS,
  pickSpotPhoto,
  hasSpotPhoto,
  countSpotPhotos,
};
