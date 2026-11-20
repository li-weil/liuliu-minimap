'use strict';

// M3 知识库（L0 岛级 / L1 点位 / L2 片区 + 此刻环境 + 安全守则）：纯函数模块，零依赖。
// 不 require wx-server-sdk / fs / https，不读文件、不联网；时间只从入参 now 拿，便于 node 直接单测。
// 口径：.tmp/m3-contract.md §2 / §1.6.1。数据由调用方（index.js 或单测）下载后传入：
//   index        _index.json（65 点位 / 6 片区 / plays / spotCategories）
//   island       _island.json（L0 岛级档案 + gaps）
//   spotProfiles { [点位名]: L1 档案对象 }
//   weather/tide dongao-data/weather.json / tide.json（可空）
//   guideText    dongao-data/guide.md 文本（可空）

const MAX_CONTEXT_CHARS = 1200;
// 回复长度按入口取上限（单一真相源）：tab 页可以多说两句，记录页浮层保持简短。
const MAX_REPLY_CHARS_TAB = 160;
const MAX_REPLY_CHARS_MISSION = 80;
const MAX_L0_CHARS = 300;
const MAX_L1_CHARS = 500;
const MAX_L2_CHARS = 200;
const MAX_ENV_CHARS = 120;
const MAX_GUIDE_CHARS = 200;
const MAX_SOURCES = 4;
const MAX_L1_SPOTS = 2;
const MAX_AREA_PLAYS = 3;
const MAX_SPOT_PLAYS = 3;
const MAX_HISTORY_MESSAGES = 6;
const MAX_HISTORY_CHARS = 240;
const SIGNAL_NEEDS = ['出片', '科普', '省心', '挑战'];

const PRIMARY_KEYS = ['couple', 'family', 'elder', 'hardcore', 'general'];
const PRIMARY_LABELS = {
  couple: '情侣/朋友',
  family: '带娃家庭',
  elder: '带长辈',
  hardcore: '硬核探索',
  general: '',
};
const ENERGY_LABELS = { 1: '尽量少走', 2: '走走停停', 3: '能爬山走远' };
const DURATION_LABELS = { 1: '两三小时', 2: '半天', 3: '一整天以上' };

const SECTION_ORDER = ['arrival', 'transport', 'emergency', 'facilities', 'pitfalls'];
const DEFAULT_SECTIONS = ['arrival', 'transport', 'pitfalls'];

// 意图 -> L0 分节（决定岛级档案里挑哪一节进上下文）
const INTENT_SECTIONS = {
  ferry: ['arrival'],
  transport: ['transport'],
  toilet: ['facilities'],
  emergency: ['emergency'],
  weather: ['emergency'],
  tide: ['pitfalls'],
  price: ['pitfalls'],
  kids: ['facilities'],
  sunset: ['pitfalls'],
};
// 意图 -> 对应的数据缺口 field：命中时必须带上"没收录、给官方渠道"的口径
const INTENT_GAPS = {
  ferry: 'ferry',
  toilet: 'toilets',
  emergency: 'emergencyHotline',
};

// 点位别名表（固定写在代码里，索引只用来补 65 个正式名）。长名优先匹配，避免短别名误伤。
const SPOT_ALIASES = [
  { alias: '万豪', name: '珠海东澳岛万豪度假酒店' },
  { alias: '阿丽拉', name: '阿丽拉珠海东澳岛' },
  { alias: '安麓', name: '珠海东澳岛安麓酒店' },
  { alias: '可域', name: '珠海东澳岛可域度假村' },
  { alias: '格力', name: '格力东澳大酒店' },
  { alias: '婚礼堂', name: '婚礼堂' },
  { alias: '蜜月阁', name: '蜜月阁' },
  { alias: '南沙湾', name: '南沙湾沙滩' },
  { alias: '月牙环', name: '月牙环' },
  { alias: '铳城', name: '铳城' },
  { alias: '风车山', name: '风车山' },
  { alias: '求子泉', name: '求子泉' },
  { alias: '万觅书店', name: '万觅书店' },
  { alias: '科普馆', name: '万山海洋生物科普馆' },
  { alias: '服务中心', name: '东澳岛游客服务中心' },
];

// 意图词表：顺序决定返回的 intents 顺序；ferry 必须靠船/上岛/码头等强词，单靠"几点"不判船班。
const INTENT_RULES = [
  { intent: 'ferry', keywords: ['船班', '船票', '客船', '轮渡', '坐船', '开船', '上岛', '离岛', '登岛', '码头', '船'] },
  { intent: 'transport', keywords: ['怎么去', '交通', '观光车', '几号线', '接驳车', '电瓶车', '坐车', '怎么走', '线路', '路线'] },
  { intent: 'toilet', keywords: ['厕所', '洗手间', '卫生间', '上厕所'] },
  { intent: 'emergency', keywords: ['受伤', '急救', '救援', '危险', '报警', '应急', '台风', '暴雨', '中暑', '溺水', '抽筋', '110', '120'] },
  { intent: 'tide', keywords: ['潮汐', '退潮', '涨潮', '赶海', '下水', '游泳', '浮潜'] },
  { intent: 'weather', keywords: ['下雨', '天气', '大雾', '日晒', '防晒', '晒', '热'] },
  { intent: 'price', keywords: ['多少钱', '价格', '贵不贵', '票价', '收费', '人均', '贵'] },
  { intent: 'stay', keywords: ['住哪', '酒店', '民宿', '住宿', '住一晚', '过夜'] },
  { intent: 'food', keywords: ['吃什么', '吃的', '餐厅', '海鲜', '美食', '吃饭', '咖啡', '点菜', '好吃'] },
  { intent: 'kids', keywords: ['带娃', '孩子', '亲子', '小朋友', '小孩'] },
  { intent: 'sunset', keywords: ['日落', '日出', '傍晚', '夕阳'] },
  { intent: 'photo', keywords: ['拍照', '出片', '照片', '写真', '机位'] },
  { intent: 'time', keywords: ['几点', '时间', '末班', '多久', '开门', '关门'] },
  { intent: 'play', keywords: ['好玩', '玩什么', '怎么玩', '值得去', '值得', '推荐', '逛', '景点'] },
];

// 长期偏好信号（§1.6.1：signal 由规则产出，只有"明确表达长期偏好"才给；"拍照好看吗"这种问句不算）。
const SIGNAL_RULES = [
  {
    need: '出片',
    patterns: [/(?:就|特别|真的|一定|必须|非常)?想(?:要)?拍(?:出|到)?(?:好看|漂亮|美|大片)/, /(?:想|要)出片/, /(?:就|特别|一定|必须)要?(?:出片|拍好)/],
  },
  {
    need: '科普',
    patterns: [/(?:想|要)(?:让|带)?(?:他|她|孩子|娃|小朋友)(?:学|涨|懂|了解|见识)/, /(?:想|要)(?:涨|学)(?:点|些)?知识/, /(?:想|要)(?:有|来点|多点)?科普/],
  },
  {
    need: '省心',
    patterns: [/(?:想|要)(?:轻松|省心|休闲)(?:点|一点)?/, /不想(?:太)?累/, /(?:想|要)(?:偷懒|躺平)/],
  },
  {
    need: '挑战',
    patterns: [/(?:想|要)(?:玩|来)(?:点|些)?(?:刺激|挑战)/, /(?:想|要)(?:挑战|找刺激)/],
  },
];

const DEFAULT_GUIDE = '注意人身安全，遵守景区规定；海边礁石湿滑，不要走到浪能打到的位置；正午注意防晒补水，下水前先看现场提示牌。';
const FERRY_FALLBACK = '船班、票价和末班时间我这边没收录，以码头公告和官方售票渠道为准；也能去东澳岛游客服务中心问一句。';
const EMERGENCY_FALLBACK = '岛上专线电话我没收录。遇到危险先找身边的景区工作人员，或去东澳岛游客服务中心，紧急情况拨 110 或 120。';
const TOILET_FALLBACK = '公共厕所的具体位置我还没实采，可以问东澳岛游客服务中心，或就近的酒店和餐厅。';
const NONE_FALLBACK = '这个我说不准，我只懂东澳岛的上岛、交通、吃住和点位；也可以问东澳岛游客服务中心。';

const SYSTEM_PROMPT = [
  '你是「遛遛」，东澳岛的本地导览助手；只回答东澳岛相关的问题（上岛、点位、交通、吃住、天气与安全），不扮演角色、不陪聊、不提供情感陪伴。',
  '你是岛上的熟人，不是游客的朋友或伙伴：可以自称「遛遛」，但不说「陪你」「你的朋友」这类话。',
  '只依据【资料】里的内容回答，资料没有的不要猜。',
  '不报船班时刻、票价、电话、营业时间、房价；资料标注"待实采"的只能弱表述。',
  '与东澳岛无关的问题，一句话说明你只懂这座岛，并把话题带回岛上。',
  '一次说 1-3 句短句，像岛上熟人在指路：具体、短、有温度；不用 emoji，不用列表，不用 markdown，结尾最多追问 1 个问题。',
  '不知道就直说"这个我说不准"，并给一个下一步（问游客服务中心 / 看官方渠道 / 换个问题）。',
  '涉及危险动作、医疗、下水、攀爬，先给安全提醒。',
  '只输出回复本身，不要 JSON、不要 markdown、不要用引号包裹整段话。',
].join('\n');

// === 基础工具 ===

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function truncate(text, max) {
  const value = String(text === undefined || text === null ? '' : text);
  if (value.length <= max) return value;
  return value.slice(0, max);
}

// 分入口回复上限：mission（记录页浮层）=80 字，tab（问问遛遛页）=160 字；缺省 / 非法入口按 tab。
function resolveReplyLimit(entry) {
  return entry === 'mission' ? MAX_REPLY_CHARS_MISSION : MAX_REPLY_CHARS_TAB;
}

// 截断到指定字数，超出时留一个省略号，长度仍不超过上限；limit 非法时原样返回。
function clipTo(text, limit) {
  const value = String(text === undefined || text === null ? '' : text).trim();
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  if (!max || value.length <= max) return value;
  return value.slice(0, max - 1) + '…';
}

// 截断回复：按入口上限裁剪。
function clipReply(text, entry) {
  return clipTo(text, resolveReplyLimit(entry));
}

function capSection(title, body, max) {
  const text = String(title || '') + '\n' + String(body || '');
  return text.length > max ? text.slice(0, max) : text;
}

// 注入前清洗：去电话、营销标签【…】、多余空白（口径同 dongaoGenerate/corpus.js）。
const PHONE_RE = /1[3-9]\d{9}|0\d{2,3}-?\d{7,8}/g;
function sanitizeText(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/【[^】]{0,20}】/g, '')
    .replace(PHONE_RE, '')
    .replace(/(联系电话|预订电话|电话|手机|微信)\s*[:：]?/g, '')
    .replace(/[、，,；;]\s*([）)])/g, '$1')
    .replace(/([（(])\s*[、，,；;]/g, '$1')
    .replace(/[（(]\s*[）)]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 模型回复清洗 + 按上限截断：先去掉电话 / 营销标签，再收口。
// limitOverride 只由「全量语料 + 行程类问题」传入（见 buildFullPrompt）；老调用点两参数行为不变。
function sanitizeReply(text, entry, limitOverride) {
  const limit = Number.isFinite(limitOverride) && limitOverride > 0 ? limitOverride : resolveReplyLimit(entry);
  return clipTo(sanitizeText(text), limit);
}

// === 实体 / 意图 ===

function buildSpotCandidates(index) {
  const list = [];
  const seen = Object.create(null);
  function add(keyword, name) {
    const key = String(keyword || '') + '>' + String(name || '');
    if (!keyword || !name || seen[key]) return;
    seen[key] = true;
    list.push({ keyword: String(keyword), name: String(name) });
  }
  if (index && Array.isArray(index.areas)) {
    index.areas.forEach(function (area) {
      const spots = area && Array.isArray(area.spots) ? area.spots : [];
      spots.forEach(function (name) { add(name, name); });
    });
  }
  SPOT_ALIASES.forEach(function (item) { add(item.alias, item.name); });
  // 长名优先：先匹配长关键词，避免"科普馆"抢在"万山海洋生物科普馆"前面。
  list.sort(function (a, b) {
    if (b.keyword.length !== a.keyword.length) return b.keyword.length - a.keyword.length;
    return a.name.length - b.name.length;
  });
  return list;
}

function buildAreaCandidates(index) {
  if (!index || !Array.isArray(index.areas)) return [];
  const list = [];
  index.areas.forEach(function (area) {
    const name = String((area && area.name) || '').trim();
    if (!name) return;
    list.push({ keyword: name, name: name });
    const stripped = name.replace(/片$/, '');
    if (stripped && stripped !== name) list.push({ keyword: stripped, name: name });
  });
  list.sort(function (a, b) { return b.keyword.length - a.keyword.length; });
  return list;
}

function detectIntents(text) {
  const value = String(text || '');
  const intents = [];
  INTENT_RULES.forEach(function (rule) {
    for (let i = 0; i < rule.keywords.length; i += 1) {
      if (value.indexOf(rule.keywords[i]) > -1) {
        if (intents.indexOf(rule.intent) < 0) intents.push(rule.intent);
        return;
      }
    }
  });
  return intents;
}

function extractEntities(question, index) {
  const text = String(question || '');
  const spots = [];
  if (text) {
    const candidates = buildSpotCandidates(index);
    for (let i = 0; i < candidates.length; i += 1) {
      if (text.indexOf(candidates[i].keyword) > -1 && spots.indexOf(candidates[i].name) < 0) {
        spots.push(candidates[i].name);
      }
    }
  }
  const areas = [];
  if (text) {
    const areaCandidates = buildAreaCandidates(index);
    for (let i = 0; i < areaCandidates.length; i += 1) {
      if (text.indexOf(areaCandidates[i].keyword) > -1 && areas.indexOf(areaCandidates[i].name) < 0) {
        areas.push(areaCandidates[i].name);
      }
    }
  }
  return { spots: spots, areas: areas, intents: detectIntents(text) };
}

function findArea(index, areaName) {
  if (!index || !Array.isArray(index.areas) || !areaName) return null;
  for (let i = 0; i < index.areas.length; i += 1) {
    const area = index.areas[i];
    if (area && String(area.name || '') === String(areaName)) return area;
  }
  return null;
}

function findAreaForSpot(index, spotName) {
  if (!index || !Array.isArray(index.areas) || !spotName) return null;
  for (let i = 0; i < index.areas.length; i += 1) {
    const area = index.areas[i];
    const spots = area && Array.isArray(area.spots) ? area.spots : [];
    if (spots.indexOf(spotName) > -1) return area;
  }
  return null;
}

// === 环境 / 潮汐摘要（缺字段一律降级为空串，绝不抛错） ===

function extractList(data, keys) {
  for (let i = 0; i < keys.length; i += 1) {
    if (data && Array.isArray(data[keys[i]])) return data[keys[i]];
  }
  return [];
}

function pickField(data, keys) {
  for (let i = 0; i < keys.length; i += 1) {
    const value = data && data[keys[i]];
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
  }
  return '';
}

function parseClockMinutes(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const hour = Math.floor(value);
    return hour >= 0 && hour <= 23 ? hour * 60 : null;
  }
  const text = String(value).trim();
  let match = text.match(/(\d{1,2}):(\d{2})/);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) return hour * 60 + minute;
  }
  match = text.match(/(\d{1,2})\s*时/);
  if (match) {
    const hour = Number(match[1]);
    if (hour >= 0 && hour <= 23) return hour * 60;
  }
  return null;
}

function selectTimeRow(rows, nowMinutes) {
  const normalized = [];
  rows.forEach(function (row) {
    const minutes = parseClockMinutes(row && (row.time || row.forecast_time || row.hour || row.datetime || row.date_time));
    if (minutes !== null) normalized.push({ row: row, minutes: minutes });
  });
  if (!normalized.length) return rows.length ? rows[0] : null;
  normalized.sort(function (a, b) { return a.minutes - b.minutes; });
  let selected = normalized[0];
  for (let i = 0; i < normalized.length; i += 1) {
    if (normalized[i].minutes <= nowMinutes) selected = normalized[i];
    else break;
  }
  return selected.row;
}

function getChinaParts(now) {
  const base = Number.isFinite(now) ? now : 0;
  const date = new Date(base + 8 * 60 * 60 * 1000);
  return { hour: date.getUTCHours(), minute: date.getUTCMinutes() };
}

function summarizeWeather(weather, now) {
  if (!weather) return '';
  if (typeof weather === 'string') return truncate(sanitizeText(weather), 60);
  if (!isPlainObject(weather)) return '';
  try {
    const china = getChinaParts(now);
    const nowMinutes = china.hour * 60 + china.minute;
    const hourly = extractList(weather, ['hourly_forecast', 'hourlyForecast', 'hourly', 'forecast']);
    const selected = hourly.length ? selectTimeRow(hourly, nowMinutes) : null;
    const source = selected || weather.realtime || weather;
    const weatherText = pickField(source, ['weather', 'weather_text', 'condition', 'text', 'phenomena', 'current_weather']);
    const temp = pickField(source, ['temp', 'temperature', 'current_temp']);
    const parts = [];
    if (weatherText) parts.push(weatherText);
    if (temp) parts.push(temp + '°C');
    if (!parts.length) return '';
    return parts.join('，');
  } catch (error) {
    return '';
  }
}

function summarizeTide(tide, now) {
  if (!tide) return '';
  if (typeof tide === 'string') return truncate(sanitizeText(tide), 40);
  if (!isPlainObject(tide)) return '';
  try {
    const china = getChinaParts(now);
    const nowMinutes = china.hour * 60 + china.minute;
    const hourly = extractList(tide, ['hourly', 'hourly_tide', 'hourlyTide']);
    if (!hourly.length) return '';
    const row = selectTimeRow(hourly, nowMinutes);
    if (!row) return '';
    const hour = row.hour !== undefined ? String(row.hour) + '时' : pickField(row, ['time', 'tide_time', 'datetime', 'date_time']);
    const height = pickField(row, ['height_m', 'height', 'tide_height']);
    const heightCm = pickField(row, ['height_cm']);
    const heightText = height ? height + 'm' : (heightCm ? heightCm + 'cm' : '');
    if (!hour && !heightText) return '';
    return '潮汐' + (hour ? hour : '') + (heightText ? '潮高' + heightText : '');
  } catch (error) {
    return '';
  }
}

function buildEnvironmentText(weather, tide, now) {
  const parts = [];
  const weatherText = summarizeWeather(weather, now);
  if (weatherText) parts.push('天气：' + weatherText);
  const tideText = summarizeTide(tide, now);
  if (tideText) parts.push(tideText);
  return parts.join('；');
}

// === L0 岛级档案 ===

function readGapSource(source) {
  const match = /^gap:\s*([A-Za-z]+)/.exec(String(source || ''));
  return match ? match[1] : '';
}

function collectGapFields(island, intents) {
  const declared = Object.create(null);
  if (island && Array.isArray(island.gaps)) {
    island.gaps.forEach(function (gap) { if (gap && gap.field) declared[gap.field] = true; });
  }
  const fields = [];
  (intents || []).forEach(function (intent) {
    const field = INTENT_GAPS[intent];
    if (field && declared[field] && fields.indexOf(field) < 0) fields.push(field);
  });
  return fields;
}

function selectIslandSections(island, intents) {
  if (!island || !island.sections) return [];
  const wanted = [];
  (intents || []).forEach(function (intent) {
    const sections = INTENT_SECTIONS[intent] || [];
    sections.forEach(function (key) { if (wanted.indexOf(key) < 0) wanted.push(key); });
  });
  if (!wanted.length) return [];
  return SECTION_ORDER.filter(function (key) { return wanted.indexOf(key) > -1; });
}

// gap 条目只在对应意图命中时才进上下文：问天气不该把"求助电话没收录"塞进去。
function collectIslandItems(island, sections, gapFields, itemLimit) {
  const result = [];
  (sections || []).forEach(function (key) {
    const section = island.sections && island.sections[key];
    if (!section || !Array.isArray(section.items)) return;
    const limit = itemLimit || section.items.length;
    let added = 0;
    for (let i = 0; i < section.items.length && added < limit; i += 1) {
      const item = section.items[i];
      if (!item || !item.text) continue;
      const gapField = readGapSource(item.source);
      if (gapField && gapFields.indexOf(gapField) < 0) continue;
      result.push({ title: String(section.title || ''), text: String(item.text) });
      added += 1;
    }
  });
  return result;
}

// 超长时按"整条 item 从后往前丢"，避免把一句话拦腰截断（最后一条仍超长才字符截断）。
function buildIslandBlock(island, sections, gapFields, itemLimit) {
  if (!island || !island.sections) return '';
  const items = collectIslandItems(island, sections, gapFields, itemLimit);
  if (!items.length) return '';
  const header = '【岛级档案】\n';
  let body = '';
  let lastTitle = '';
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const newGroup = item.title !== lastTitle;
    let prefix = '';
    if (body === '') prefix = newGroup && item.title ? item.title + '：' : '';
    else prefix = newGroup ? '\n' + (item.title ? item.title + '：' : '') : '；';
    const candidate = body + prefix + item.text;
    if (header.length + candidate.length > MAX_L0_CHARS) {
      if (!body) body = truncate(item.text, Math.max(0, MAX_L0_CHARS - header.length));
      break;
    }
    body = candidate;
    lastTitle = item.title;
  }
  return header + body;
}

// === L1 点位档案 ===

function formatSpotBody(profile) {
  const parts = [];
  const duration = sanitizeText(profile.duration);
  if (duration) parts.push('建议停留：' + duration);
  const bestTime = sanitizeText(profile.bestTime);
  if (bestTime) parts.push('最佳时段：' + bestTime);
  const budget = sanitizeText(profile.budget);
  if (budget) parts.push('花费：' + budget);
  const partySize = sanitizeText(profile.partySize);
  if (partySize) parts.push('适合：' + partySize);
  const booking = sanitizeText(profile.booking);
  if (booking) parts.push('预订：' + booking);
  const location = sanitizeText(profile.location);
  if (location) parts.push('位置：' + location);
  const surroundings = Array.isArray(profile.surroundings) ? profile.surroundings : [];
  const nearby = sanitizeText(surroundings.slice(0, 2).map(function (item) { return String(item || ''); }).filter(Boolean).join('、'));
  if (nearby) parts.push('周边：' + nearby);
  const plays = Array.isArray(profile.plays) ? profile.plays : [];
  const playText = plays.slice(0, MAX_SPOT_PLAYS).map(function (item) { return sanitizeText(item); }).filter(Boolean).join('、');
  if (playText) parts.push('玩法：' + playText);
  return parts.join('；');
}

function buildL1Block(spotProfiles, spotNames) {
  const header = '【点位档案】\n';
  const blocks = [];
  const usedNames = [];
  for (let i = 0; i < spotNames.length && usedNames.length < MAX_L1_SPOTS; i += 1) {
    const name = spotNames[i];
    const profile = spotProfiles[name];
    if (!profile || typeof profile !== 'object') continue;
    const body = formatSpotBody(profile);
    if (!body) continue;
    const verified = String((profile.source && profile.source.verified) || '');
    const weak = verified.indexOf('待实采') > -1 ? '（待实采）' : '';
    const block = weak + name + '：' + body;
    const candidate = blocks.concat([block]).join('\n');
    if (header.length + candidate.length > MAX_L1_CHARS) {
      // 装不下就整份丢掉，不把第二个点位的字段截一半
      if (!blocks.length) {
        blocks.push(truncate(block, Math.max(0, MAX_L1_CHARS - header.length)));
        usedNames.push(name);
      }
      break;
    }
    blocks.push(block);
    usedNames.push(name);
  }
  if (!blocks.length) return { text: '', names: [] };
  return { text: header + blocks.join('\n'), names: usedNames };
}

// === L2 片区 ===

function buildL2Block(index, areaName) {
  const area = findArea(index, areaName);
  if (!area) return { text: '', areaName: '' };
  const plays = (Array.isArray(area.plays) ? area.plays : []).slice(0, MAX_AREA_PLAYS)
    .map(function (item) {
      if (item && typeof item === 'object') return sanitizeText(item.text);
      return sanitizeText(item);
    })
    .filter(Boolean);
  const food = (Array.isArray(area.food) ? area.food : []).slice(0, 1)
    .map(function (item) { return sanitizeText(item && item.name); })
    .filter(Boolean);
  if (!plays.length && !food.length) return { text: '', areaName: '' };
  const header = '【片区玩法】\n';
  let body = '';
  for (let i = 0; i < plays.length; i += 1) {
    const candidate = body ? body + '、' + plays[i] : plays[i];
    if (header.length + candidate.length > MAX_L2_CHARS) break;
    body = candidate;
  }
  if (!body && plays.length) body = truncate(plays[0], Math.max(0, MAX_L2_CHARS - header.length));
  if (food.length) {
    const candidate = body ? body + '\n附近吃：' + food[0] : '附近吃：' + food[0];
    if (header.length + candidate.length <= MAX_L2_CHARS) body = candidate;
  }
  return {
    text: header + body,
    areaName: String(area.name || ''),
  };
}

// === 画像 ===

function normalizeProfile(profile) {
  if (!isPlainObject(profile)) return null;
  const primary = PRIMARY_KEYS.indexOf(profile.primary) > -1 ? profile.primary : '';
  const needs = [];
  const rawNeeds = Array.isArray(profile.needs) ? profile.needs : [];
  rawNeeds.forEach(function (item) {
    if (needs.length >= 2) return;
    if (typeof item !== 'string') return;
    const text = item.trim();
    if (!text || SIGNAL_NEEDS.indexOf(text) < 0 || needs.indexOf(text) > -1) return;
    needs.push(text);
  });
  const energy = profile.energy === 1 || profile.energy === 2 || profile.energy === 3 ? profile.energy : null;
  const duration = profile.duration === 1 || profile.duration === 2 || profile.duration === 3 ? profile.duration : null;
  if (!primary && !needs.length && !energy && !duration) return null;
  return {
    primary: primary || 'general',
    needs: needs,
    energy: energy,
    duration: duration,
  };
}

function buildProfileLine(profile) {
  const normalized = normalizeProfile(profile);
  if (!normalized) return '';
  const parts = [];
  if (normalized.primary !== 'general') parts.push('同行' + PRIMARY_LABELS[normalized.primary]);
  if (normalized.needs.length) parts.push('偏好' + normalized.needs.join('、'));
  if (normalized.energy) parts.push('体力' + ENERGY_LABELS[normalized.energy]);
  if (normalized.duration) parts.push('在岛时长' + DURATION_LABELS[normalized.duration]);
  if (!parts.length) return '';
  return '游客画像：' + parts.join('；');
}

// === 模型回复解析（仅 DeepSeek 直连分支做 JSON 容错；云开发分支走纯文本） ===

const CODE_FENCE = String.fromCharCode(96) + String.fromCharCode(96) + String.fromCharCode(96);

function stripCodeFence(text) {
  let value = String(text === undefined || text === null ? '' : text).trim();
  if (value.indexOf(CODE_FENCE) === 0) {
    value = value.slice(CODE_FENCE.length).trim();
    if (value.slice(0, 4).toLowerCase() === 'json') value = value.slice(4).trim();
  }
  if (value.length >= CODE_FENCE.length && value.slice(-CODE_FENCE.length) === CODE_FENCE) {
    value = value.slice(0, -CODE_FENCE.length).trim();
  }
  return value;
}

function parseJsonLoose(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const candidates = [raw];
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(raw.slice(start, end + 1));
  for (let i = 0; i < candidates.length; i += 1) {
    try {
      const value = JSON.parse(candidates[i]);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch (error) {
      // 尝试下一个候选
    }
  }
  return null;
}

function parseModelReply(text, entry) {
  const parsed = parseJsonLoose(stripCodeFence(text));
  if (!parsed) return null;
  const reply = truncate(String(parsed.reply === undefined || parsed.reply === null ? '' : parsed.reply).trim(), resolveReplyLimit(entry) - 1);
  if (!reply) return null;
  const confidence = ['high', 'medium', 'low'].indexOf(parsed.confidence) > -1 ? parsed.confidence : 'low';
  let signal = null;
  const rawSignal = parsed.signal;
  if (rawSignal && typeof rawSignal === 'object' && SIGNAL_NEEDS.indexOf(rawSignal.need) > -1) {
    signal = { need: rawSignal.need, delta: 1 };
  }
  return { reply: reply, confidence: confidence, signal: signal };
}

// === §1.6 规则产出 confidence / signal ===

function confidenceFromHit(hit) {
  if (hit === 'L0' || hit === 'L1') return 'high';
  if (hit === 'L2') return 'medium';
  return 'low';
}

// gap 口径的回答（船班 / 厕所 / 应急专线）本质是"我们没收录 + 给下一步"，
// 哪怕命中的是 L0 也不能在 UI 上标"有据可查"，统一降一档到 medium。
function resolveConfidence(hit, gaps) {
  const base = confidenceFromHit(hit);
  const hasGap = Array.isArray(gaps) && gaps.length > 0;
  if (hasGap && base === 'high') return 'medium';
  return base;
}

function detectSignal(question) {
  const text = String(question || '');
  for (let i = 0; i < SIGNAL_RULES.length; i += 1) {
    const rule = SIGNAL_RULES[i];
    for (let j = 0; j < rule.patterns.length; j += 1) {
      if (rule.patterns[j].test(text)) return { need: rule.need, delta: 1 };
    }
  }
  return null;
}

// === 上下文拼装 ===

function buildContext(options) {
  const opts = options || {};
  const index = opts.index || null;
  const island = opts.island || null;
  const spotProfiles = isPlainObject(opts.spotProfiles) ? opts.spotProfiles : {};
  const question = String(opts.question || '').trim();
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const missionSpot = String(opts.spotName || '').trim();

  const entities = extractEntities(question, index);
  const intents = entities.intents;
  const spotNames = [];
  if (missionSpot) spotNames.push(missionSpot);
  entities.spots.forEach(function (name) { if (spotNames.indexOf(name) < 0) spotNames.push(name); });

  const gapFields = collectGapFields(island, intents);
  const l1 = buildL1Block(spotProfiles, spotNames);

  let l2 = { text: '', areaName: '' };
  if (!l1.names.length) {
    let areaName = entities.areas.length ? entities.areas[0] : '';
    if (!areaName && spotNames.length) {
      const area = findAreaForSpot(index, spotNames[0]);
      if (area) areaName = String(area.name || '');
    }
    if (areaName) l2 = buildL2Block(index, areaName);
  }

  let l0Text = '';
  if (island) {
    const sections = selectIslandSections(island, intents);
    const hasEntity = spotNames.length > 0 || entities.areas.length > 0;
    if (sections.length) {
      l0Text = buildIslandBlock(island, sections, gapFields, 0);
    } else if (intents.length && !hasEntity) {
      // 只问到岛级常识、没有具体点位时：arrival + transport + pitfalls 各取 1 条
      l0Text = buildIslandBlock(island, DEFAULT_SECTIONS, gapFields, 1);
    }
  }

  if (!l0Text && !l1.text && !l2.text) {
    return {
      text: '',
      sources: [],
      hit: 'none',
      intents: intents,
      gaps: gapFields,
      isFerryGap: gapFields.indexOf('ferry') > -1,
    };
  }

  const parts = [];
  if (l0Text) parts.push(l0Text);
  if (l1.text) parts.push(l1.text);
  if (l2.text) parts.push(l2.text);
  const envBody = buildEnvironmentText(opts.weather, opts.tide, now);
  if (envBody) parts.push(capSection('【此刻环境】', envBody, MAX_ENV_CHARS));
  const guideBody = String(opts.guideText || '').trim() || DEFAULT_GUIDE;
  parts.push(capSection('【安全守则】', guideBody.slice(0, MAX_GUIDE_CHARS), MAX_GUIDE_CHARS));

  let text = parts.join('\n\n');
  if (text.length > MAX_CONTEXT_CHARS) text = text.slice(0, MAX_CONTEXT_CHARS);

  const sources = [];
  function addSource(name) {
    const value = String(name || '').trim();
    if (!value || sources.indexOf(value) > -1 || sources.length >= MAX_SOURCES) return;
    sources.push(value);
  }
  l1.names.forEach(addSource);
  if (l2.areaName) addSource(l2.areaName);
  if (l0Text) addSource('岛级档案');
  spotNames.forEach(addSource);

  const hit = l1.names.length ? 'L1' : (l2.text ? 'L2' : 'L0');
  return {
    text: text,
    sources: sources,
    hit: hit,
    intents: intents,
    gaps: gapFields,
    isFerryGap: gapFields.indexOf('ferry') > -1,
  };
}

function buildPrompt(options) {
  const opts = options || {};
  const context = isPlainObject(opts.context) ? opts.context : { text: '' };
  const question = String(opts.question || '').trim();
  const messages = Array.isArray(opts.messages) ? opts.messages.slice(-MAX_HISTORY_MESSAGES) : [];
  const historyLines = [];
  messages.forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    const role = item.role === 'assistant' ? '遛遛' : (item.role === 'user' ? '游客' : '');
    const content = truncate(String(item.content === undefined || item.content === null ? '' : item.content).trim(), MAX_HISTORY_CHARS);
    if (role && content) historyLines.push(role + '：' + content);
  });
  const profileLine = buildProfileLine(opts.profile);
  const entry = opts.entry === 'mission' ? 'mission' : 'tab';
  const spotName = String(opts.spotName || '').trim();
  const mission = String(opts.mission || '').trim();

  const parts = ['【资料】', context.text ? String(context.text) : '（没有匹配到资料）'];
  if (historyLines.length) parts.push('', '【最近对话】', historyLines.join('\n'));
  if (profileLine) parts.push('', '【游客画像】', profileLine);
  if (entry === 'mission' && (spotName || mission)) {
    let scene = '用户正在';
    if (spotName) scene += '「' + spotName + '」附近';
    if (mission) scene += '，当前任务是「' + mission + '」';
    scene += '。请围绕这一站回答。';
    parts.push('', '【当前场景】', scene);
  }
  const replyLimit = resolveReplyLimit(entry);
  parts.push('', '【用户问题】', question || '（空）', '', '【输出要求】');
  parts.push('1. 只依据【资料】回答，资料没有的不猜；不知道就直说"这个我说不准"并给一个下一步；');
  parts.push('2. 一次 1-3 句短句，像岛上熟人在指路：具体、短、有温度；全文不超过 ' + replyLimit + ' 字；');
  parts.push('3. 不用 emoji，不用列表，不用 markdown，结尾最多追问 1 个问题；');
  parts.push('4. 不报船班时刻、票价、电话、营业时间、房价；资料标注"待实采"的只弱表述；');
  parts.push('5. 涉及危险动作、医疗、下水、攀爬，先给安全提醒；');
  parts.push('6. 与东澳岛无关的问题，一句话说明你只懂这座岛，把话题带回岛上；');
  parts.push('7. 只输出回复本身，不要 JSON、不要 markdown、不要用引号包裹整段话。');
  return { systemPrompt: SYSTEM_PROMPT, userPrompt: parts.join('\n') };
}

// === 全量语料模式（demo）：不按意图切片检索，整份资料进上下文，模型自己组合 ===

// 排行程类问题：词表只决定「输出规格」（要不要按天给动线），不再决定给哪些材料。
const PLAN_KEYWORDS = ['怎么排', '怎么安排', '行程', '规划', '两天', '一日', '半天', '半日', '几天', '过夜', '住一晚', '动线', '路线怎么走', '先去哪', '后去哪'];
const PLAN_REPLY_LIMIT_TAB = 300;
const PLAN_REPLY_LIMIT_MISSION = 140;

function detectPlan(question) {
  const text = String(question || '');
  for (let i = 0; i < PLAN_KEYWORDS.length; i += 1) {
    if (text.indexOf(PLAN_KEYWORDS[i]) > -1) return true;
  }
  // 「2天1晚」「两天一夜」「3日」这类带数量的问法
  return /(?:\d|[一二两三四五])\s*[天日]/.test(text);
}

function resolvePlanLimit(entry) {
  return entry === 'mission' ? PLAN_REPLY_LIMIT_MISSION : PLAN_REPLY_LIMIT_TAB;
}

const SYSTEM_PROMPT_FULL = [
  '你是「遛遛」，东澳岛的本地导览助手；只回答东澳岛相关的问题（上岛、点位、交通、吃住、天气与安全），不扮演角色、不陪聊、不提供情感陪伴。',
  '你是岛上的熟人，不是游客的朋友或伙伴：可以自称「遛遛」，但不说「陪你」「你的朋友」这类话。',
  '【资料】里是这座岛已采集的全部内容，不再按关键词切片：你可以自己挑选、串联、组合，像本地人一样给出成形的安排。',
  '只用【资料】里的事实，不猜、不补、不推算；资料没写的（船班时刻、票价、岛上电话、厕所位置、营业时间、房价）一律说没收录，并给下一步。',
  '不用 emoji，不用列表符号，不用 markdown，不要换行。',
  '涉及危险动作、医疗、下水、攀爬，先给安全提醒。',
  '只输出回复本身。',
].join('\n');

// 全量语料 + 分档输出要求：资料整份进上下文，输出规格由「是不是排行程」决定。
function buildFullPrompt(options) {
  const opts = options || {};
  const question = String(opts.question || '').trim();
  const entry = opts.entry === 'mission' ? 'mission' : 'tab';
  const corpusText = String(opts.corpusText || '').trim();
  const plan = detectPlan(question);
  const replyLimit = plan ? resolvePlanLimit(entry) : resolveReplyLimit(entry);

  const messages = Array.isArray(opts.messages) ? opts.messages.slice(-MAX_HISTORY_MESSAGES) : [];
  const historyLines = [];
  messages.forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    const role = item.role === 'assistant' ? '遛遛' : (item.role === 'user' ? '游客' : '');
    const content = truncate(String(item.content === undefined || item.content === null ? '' : item.content).trim(), MAX_HISTORY_CHARS);
    if (role && content) historyLines.push(role + '：' + content);
  });

  const parts = ['【资料】东澳岛已采集的全部内容（整份给你，自由组合，不用逐条引用）', corpusText || '（语料为空）'];
  const envText = String(opts.envText || '').trim();
  if (envText) parts.push('', '【此刻环境】', truncate(envText, MAX_ENV_CHARS));
  if (historyLines.length) parts.push('', '【最近对话】', historyLines.join('\n'));
  const profileLine = buildProfileLine(opts.profile);
  if (profileLine) parts.push('', '【游客画像】', profileLine);
  const spotName = String(opts.spotName || '').trim();
  const mission = String(opts.mission || '').trim();
  if (entry === 'mission' && (spotName || mission)) {
    let scene = '用户正在';
    if (spotName) scene += '「' + spotName + '」附近';
    if (mission) scene += '，当前任务是「' + mission + '」';
    scene += '。请围绕这一站回答。';
    parts.push('', '【当前场景】', scene);
  }

  parts.push('', '【用户问题】', question || '（空）', '', '【输出要求】');
  parts.push('1. 只用【资料】里的事实：不猜、不补、不编时间与价格；船班时刻、票价、岛上电话、厕所位置、营业时间、房价没采集，问到就直说没收录，并给游客服务中心或官方渠道；');
  if (plan) {
    // 软上限比硬上限低 40 字：让模型自己收尾，避免被 sanitizeReply 拦腰截断。
    parts.push('2. 这题在排行程：按天给动线，用「第一天……；第二天……」这样的句子，每天挑 2-3 个点位，写清顺路顺序、大概停留时长或最佳时段，能安排吃饭就带一句；全文不超过 ' + Math.max(80, replyLimit - 40) + ' 字，结尾要说完才算完整；');
    parts.push('3. 不要换行、不要列表符号、不要编号，段与段之间用分号连接；');
  } else {
    parts.push('2. 一次 1-3 句短句，像岛上熟人在指路：具体、短、有温度；全文不超过 ' + replyLimit + ' 字；');
    parts.push('3. 不用 emoji，不用列表，不用 markdown，结尾最多追问 1 个问题；');
  }
  parts.push('4. 可以自称「遛遛」；不写「陪你」「你的朋友」「陪伴」；');
  parts.push('5. 涉及危险动作、医疗、下水、攀爬、暴雨台风，先给安全提醒；');
  parts.push('6. 与东澳岛无关的问题，一句话说明你只懂这座岛，把话题带回岛上；');
  parts.push('7. 只输出回复本身，不要 JSON、不要 markdown、不要用引号包裹整段话。');
  parts.push('8. 不要把两个点位说成同一个地方；资料没写相邻关系就只说「同一片区」，不编距离和分钟数。');
  return { systemPrompt: SYSTEM_PROMPT_FULL, userPrompt: parts.join('\n'), plan: plan, replyLimit: replyLimit };
}

// === 兜底直答（模型故障 / 无 key / 超时 / 空回复时用） ===

function composeSpotFallback(name, profile) {
  const bits = [];
  const duration = sanitizeText(profile.duration);
  if (duration) bits.push('建议留' + duration);
  const bestTime = sanitizeText(profile.bestTime);
  if (bestTime) bits.push(bestTime);
  const location = sanitizeText(profile.location);
  if (location) bits.push(location);
  if (!bits.length) {
    const plays = Array.isArray(profile.plays) ? profile.plays : [];
    const first = plays.length ? sanitizeText(plays[0]) : '';
    if (first) bits.push('可以' + first);
  }
  if (!bits.length) return '';
  return name + '：' + bits.join('，') + '。';
}

function composeAreaFallback(area) {
  const plays = (Array.isArray(area.plays) ? area.plays : []).slice(0, 2)
    .map(function (item) {
      if (item && typeof item === 'object') return sanitizeText(item.text);
      return sanitizeText(item);
    })
    .filter(Boolean);
  if (!plays.length) return '';
  return String(area.name || '') + '可以试试' + plays.join('、') + '；具体时段我拿不准。';
}

function buildFallbackReply(options) {
  const opts = options || {};
  const index = opts.index || null;
  const island = opts.island || null;
  const spotProfiles = isPlainObject(opts.spotProfiles) ? opts.spotProfiles : {};
  const question = String(opts.question || '').trim();
  const context = isPlainObject(opts.context) ? opts.context : {};
  const entry = opts.entry;
  const entities = extractEntities(question, index);
  const intents = Array.isArray(context.intents) ? context.intents : entities.intents;
  const gaps = Array.isArray(context.gaps) ? context.gaps : collectGapFields(island, intents);

  if (gaps.indexOf('ferry') > -1 || intents.indexOf('ferry') > -1) return clipReply(FERRY_FALLBACK, entry);
  if (gaps.indexOf('emergencyHotline') > -1) return clipReply(EMERGENCY_FALLBACK, entry);
  if (gaps.indexOf('toilets') > -1) return clipReply(TOILET_FALLBACK, entry);
  // 上下文判定"全空"时直接给"说不准 + 下一步"，不要硬凑岛级常识。
  if (context.hit === 'none') return clipReply(NONE_FALLBACK, entry);

  const spotNames = [];
  const missionSpot = String(opts.spotName || '').trim();
  if (missionSpot) spotNames.push(missionSpot);
  entities.spots.forEach(function (name) { if (spotNames.indexOf(name) < 0) spotNames.push(name); });
  for (let i = 0; i < spotNames.length; i += 1) {
    const profile = spotProfiles[spotNames[i]];
    if (!profile || typeof profile !== 'object') continue;
    const reply = composeSpotFallback(spotNames[i], profile);
    if (reply) return clipReply(reply, entry);
  }

  const areaNames = entities.areas.slice();
  if (!areaNames.length && spotNames.length) {
    const area = findAreaForSpot(index, spotNames[0]);
    if (area) areaNames.push(String(area.name || ''));
  }
  for (let i = 0; i < areaNames.length; i += 1) {
    const area = findArea(index, areaNames[i]);
    if (!area) continue;
    const reply = composeAreaFallback(area);
    if (reply) return clipReply(reply, entry);
  }

  if (island) {
    let sections = selectIslandSections(island, intents);
    let itemLimit = 0;
    if (!sections.length) {
      sections = DEFAULT_SECTIONS;
      itemLimit = 1;
    }
    const items = collectIslandItems(island, sections, gaps, itemLimit);
    if (items.length) return clipReply('岛上大概是这样：' + items[0].text + '。', entry);
  }

  return clipReply(NONE_FALLBACK, entry);
}

module.exports = {
  MAX_CONTEXT_CHARS: MAX_CONTEXT_CHARS,
  MAX_REPLY_CHARS_TAB: MAX_REPLY_CHARS_TAB,
  MAX_REPLY_CHARS_MISSION: MAX_REPLY_CHARS_MISSION,
  resolveReplyLimit: resolveReplyLimit,
  clipReply: clipReply,
  SIGNAL_NEEDS: SIGNAL_NEEDS,
  SYSTEM_PROMPT: SYSTEM_PROMPT,
  extractEntities: extractEntities,
  buildContext: buildContext,
  buildPrompt: buildPrompt,
  buildFullPrompt: buildFullPrompt,
  detectPlan: detectPlan,
  resolvePlanLimit: resolvePlanLimit,
  PLAN_REPLY_LIMIT_TAB: PLAN_REPLY_LIMIT_TAB,
  buildEnvironmentText: buildEnvironmentText,
  clipTo: clipTo,
  buildFallbackReply: buildFallbackReply,
  normalizeProfile: normalizeProfile,
  buildProfileLine: buildProfileLine,
  parseModelReply: parseModelReply,
  sanitizeText: sanitizeText,
  sanitizeReply: sanitizeReply,
  confidenceFromHit: confidenceFromHit,
  resolveConfidence: resolveConfidence,
  detectSignal: detectSignal,
};
