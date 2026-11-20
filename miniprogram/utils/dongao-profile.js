// M1 画像纯函数：首访问卷 → 多维画像，供推荐排序与主题生成消费。
// 契约：.tmp/m1-contract.md §1；口径：docs/遛遛东澳二期设计说明.md §4.2 / D3。
// 零依赖：不 require wx、不读 storage、不引 npm 包，可直接 node 单测。
// 评分只用固定权重表 + 归一化，不调模型——要可复现、可单测、不会因为一次闲聊跳变。

const PROFILE_STORAGE_KEY = 'dongao_profile_v1';
const PROFILE_VERSION = 1;
const PROFILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AUDIENCE_KEYS = ['couple', 'family', 'elder', 'hardcore'];
const NEED_KEYS = ['出片', '科普', '省心', '挑战'];
const ENERGY_LABELS = { 1: '尽量少走', 2: '走走停停', 3: '能爬山走远' };
const DURATION_LABELS = { 1: '两三小时', 2: '半天', 3: '一整天以上' };
const AUDIENCE_LABELS = {
  couple: '情侣 / 朋友',
  family: '带娃家庭',
  elder: '带长辈',
  hardcore: '硬核探索',
  general: '通用',
};

// 4 道题的选项顺序 / 权重是冻结契约：答案里存选项下标，改顺序等于改历史画像语义。
// weights 只影响客群四维；energy / duration 是独立维度，need 用于 needs top2。
// 第 1–4 题参与评分；第 5 题 source 只采集渠道，collectOnly 不参与评分、不留默认值。
const QUESTIONS = [
  {
    id: 'companion',
    title: '这次和谁一起？',
    subtitle: '同行人不同，好走的路线也不同',
    options: [
      { label: '一个人', img: '/assets/stickers/compass.png', weights: { couple: 10, hardcore: 25 } },
      { label: '伴侣或朋友', img: '/assets/stickers/sun.png', weights: { couple: 40, hardcore: 10 } },
      { label: '带孩子', img: '/assets/stickers/fish.png', weights: { family: 40, couple: 5 } },
      { label: '带长辈', img: '/assets/stickers/shell.png', weights: { elder: 40, family: 5 } },
    ],
    defaultAnswer: 1,
  },
  {
    id: 'goal',
    title: '最想要什么？',
    subtitle: '这次出门最想带走的收获',
    options: [
      { label: '好看好拍', img: '/assets/stickers/starfish.png', weights: { couple: 20 }, need: '出片' },
      { label: '孩子有收获', img: '/assets/stickers/island.png', weights: { family: 20 }, need: '科普' },
      { label: '轻松省心', img: '/assets/stickers/cloud.png', weights: { elder: 20 }, need: '省心' },
      { label: '玩点有意思的', img: '/assets/stickers/sailboat.png', weights: { hardcore: 20 }, need: '挑战' },
    ],
    defaultAnswer: 0,
  },
  {
    id: 'energy',
    title: '体力节奏？',
    subtitle: '按当天状态选，不用勉强',
    options: [
      { label: '能爬山走远', img: '/assets/stickers/lighthouse.png', energy: 3, weights: { hardcore: 15 } },
      { label: '走走停停', img: '/assets/stickers/wave.png', energy: 2 },
      { label: '尽量少走', img: '/assets/stickers/buoy.png', energy: 1, weights: { elder: 15, family: 5 } },
    ],
    defaultAnswer: 1,
  },
  {
    id: 'duration',
    title: '在岛上多久？',
    subtitle: '待多久决定能走多深',
    options: [
      { label: '两三小时', img: '/assets/stickers/gull.png', duration: 1 },
      { label: '半天', img: '/assets/stickers/palm.png', duration: 2 },
      { label: '一整天', img: '/assets/stickers/anchor.png', duration: 3 },
      { label: '住一晚', img: '/assets/stickers/ticket.png', duration: 3, weights: { couple: 5, elder: 5 } },
    ],
    defaultAnswer: 1,
  },
  {
    id: 'source',
    title: '从哪儿知道东澳岛的？',
    subtitle: '看看推广有没有用，不影响给你推荐',
    collectOnly: true,
    options: [
      { label: '小红书 / 抖音', img: '/assets/stickers/stamp.png' },
      { label: '综艺或影视', img: '/assets/stickers/sanddollar.png' },
      { label: '朋友家人推荐', img: '/assets/stickers/shell.png' },
      { label: '公司 / 学校组织', img: '/assets/stickers/sailboat.png' },
    ],
    defaultAnswer: -1,
  },
];

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function findQuestion(questionId) {
  for (let i = 0; i < QUESTIONS.length; i += 1) {
    if (QUESTIONS[i].id === questionId) {
      return QUESTIONS[i];
    }
  }
  return null;
}

// skipped 只认合法题 id，并去重：脏 storage 不该让"已跳过"列表无限膨胀。
function normalizeSkipped(skipped) {
  const source = Array.isArray(skipped) ? skipped : [];
  const result = [];
  source.forEach((questionId) => {
    if (findQuestion(questionId) && result.indexOf(questionId) === -1) {
      result.push(questionId);
    }
  });
  return result;
}

function getQuestions() {
  // 深拷贝：问卷组件可能就地改文案 / 派发事件，不能污染模块内冻结的权重表。
  return JSON.parse(JSON.stringify(QUESTIONS));
}

function createEmptyProfile(now) {
  // now 仅为契约签名保留：没答过题时 answeredAt / expiresAt 恒为 0，
  // 避免把"空画像"伪装成新鲜数据，否则用户会跳过问卷却读不到任何画像。
  const scores = {};
  AUDIENCE_KEYS.forEach((key) => {
    scores[key] = 0;
  });
  return {
    version: PROFILE_VERSION,
    answeredAt: 0,
    expiresAt: 0,
    deferredAt: 0,
    skipped: [],
    answers: {},
    scores,
    primary: 'general',
    secondary: '',
    needs: [],
    energy: 2,
    duration: 2,
    signalCount: 0,
    signals: {},
  };
}

// 返回该题实际参与计分的选项下标：
// 1) answers 里是合法下标 → 用答案；
// 2) 明确标了 skipped → 用 defaultAnswer（D3：跳过不阻断推荐）；
// 3) 既没答也没标跳过 → -1，不计分。这样"完全空答案"会落到 general 分支，
//    而不是被默认选项强行判成"情侣"。
function getEffectiveOptionIndex(question, answers, skipped) {
  if (question && isPlainObject(answers)) {
    const index = answers[question.id];
    if (Number.isInteger(index) && index >= 0 && index < question.options.length) {
      return index;
    }
  }
  if (question && skipped.indexOf(question.id) > -1) {
    // 采集题（来源）不参与评分，跳过时不能回落到默认选项，否则等于替用户编一条渠道。
    return question.collectOnly ? -1 : question.defaultAnswer;
  }
  return -1;
}

function readScale(questionId, effectiveIndexes, fallback) {
  const question = findQuestion(questionId);
  const index = effectiveIndexes[questionId];
  if (!question || !(index >= 0)) {
    return fallback;
  }
  // 选项上的 energy / duration 字段与题 id 同名，直接取值。
  const value = question.options[index][questionId];
  return value === 1 || value === 2 || value === 3 ? value : fallback;
}

function scoreProfile(answers, options) {
  const opts = isPlainObject(options) ? options : {};
  const sourceAnswers = isPlainObject(answers) ? answers : {};
  const skipped = normalizeSkipped(opts.skipped);
  const profileSource = isPlainObject(opts.profile) ? opts.profile : {};
  const raw = {};
  AUDIENCE_KEYS.forEach((key) => {
    raw[key] = 0;
  });

  const normalAnswers = {};
  const effectiveIndexes = {};
  QUESTIONS.forEach((question) => {
    const index = getEffectiveOptionIndex(question, sourceAnswers, skipped);
    effectiveIndexes[question.id] = index;
    if (index < 0) {
      return;
    }
    normalAnswers[question.id] = index;
    const option = question.options[index];
    const weights = isPlainObject(option.weights) ? option.weights : {};
    AUDIENCE_KEYS.forEach((key) => {
      const weight = Number(weights[key]);
      if (Number.isFinite(weight) && weight > 0) {
        raw[key] += weight;
      }
    });
  });

  // 归一化到 0–100：最高维恒为 100，跨问卷版本比较也不会因为题目数量变化而漂移。
  let maxRaw = 0;
  AUDIENCE_KEYS.forEach((key) => {
    if (raw[key] > maxRaw) {
      maxRaw = raw[key];
    }
  });
  const scores = {};
  AUDIENCE_KEYS.forEach((key) => {
    scores[key] = maxRaw > 0 ? Math.round((raw[key] / maxRaw) * 100) : 0;
  });

  // 并列时按 couple → family → elder → hardcore 取先出现者，保证同一份答案永远同一结果。
  let primary = AUDIENCE_KEYS[0];
  AUDIENCE_KEYS.forEach((key) => {
    if (scores[key] > scores[primary]) {
      primary = key;
    }
  });
  if (scores[primary] < 30) {
    primary = 'general';
  }

  // primary 为 general 说明画像信号太弱，此时不输出 secondary：
  // 否则 sort 出来的"第二名"会把 0 分维度当偏好传给排序，推荐被无意义地加权。
  let secondary = '';
  if (primary !== 'general') {
    let secondKey = '';
    AUDIENCE_KEYS.forEach((key) => {
      if (key === primary) {
        return;
      }
      if (secondKey === '' || scores[key] > scores[secondKey]) {
        secondKey = key;
      }
    });
    if (secondKey && scores[secondKey] >= scores[primary] * 0.6) {
      secondary = secondKey;
    }
  }

  const needCounts = {};
  const goalQuestion = findQuestion('goal');
  const goalIndex = goalQuestion ? effectiveIndexes.goal : -1;
  if (goalIndex > -1) {
    const need = goalQuestion.options[goalIndex].need;
    if (NEED_KEYS.indexOf(need) > -1) {
      needCounts[need] = 1;
    }
  }
  const sourceSignals = isPlainObject(profileSource.signals) ? profileSource.signals : {};
  NEED_KEYS.forEach((need) => {
    const count = Number(sourceSignals[need]);
    // 单项累计 >= 3 次才允许进入 needs：一句话不该改变长期偏好（设计说明 §8 风险 2）。
    if (Number.isFinite(count) && count >= 3) {
      needCounts[need] = (needCounts[need] || 0) + Math.min(5, Math.round(count));
    }
  });
  const needs = NEED_KEYS.slice()
    .filter((need) => needCounts[need] > 0)
    .sort((a, b) => {
      const byCount = needCounts[b] - needCounts[a];
      return byCount !== 0 ? byCount : NEED_KEYS.indexOf(a) - NEED_KEYS.indexOf(b);
    })
    .slice(0, 2);

  const energy = readScale('energy', effectiveIndexes, 2);
  const duration = readScale('duration', effectiveIndexes, 2);

  let signalCount = 0;
  if (Number.isFinite(profileSource.signalCount) && profileSource.signalCount > 0) {
    signalCount = Math.round(profileSource.signalCount);
  }
  const signals = {};
  NEED_KEYS.forEach((need) => {
    const count = Number(sourceSignals[need]);
    if (Number.isFinite(count) && count > 0) {
      signals[need] = Math.min(5, Math.round(count));
    }
  });

  // 每次重新作答都刷新 answeredAt，并从它推导 expiresAt：改答案后重新计 7 天。
  const answeredAt = Number.isFinite(opts.answeredAt) && opts.answeredAt > 0
    ? Math.round(opts.answeredAt)
    : Date.now();

  return {
    version: PROFILE_VERSION,
    answeredAt,
    expiresAt: answeredAt + PROFILE_TTL_MS,
    skipped,
    answers: normalAnswers,
    scores,
    primary,
    secondary,
    needs,
    energy,
    duration,
    signalCount,
    signals,
  };
}

function sanitizeProfile(raw, now) {
  // now 为契约签名保留：过期时间统一由 answeredAt 推导，
  // 避免脏 expiresAt（比如久远的极大值）让画像永久看起来"新鲜"。
  if (!isPlainObject(raw) || raw.version !== PROFILE_VERSION || !isPlainObject(raw.answers)) {
    return createEmptyProfile();
  }

  let answeredAt = 0;
  if (Number.isFinite(raw.answeredAt) && raw.answeredAt > 0) {
    answeredAt = Math.round(raw.answeredAt);
  }

  const answers = {};
  QUESTIONS.forEach((question) => {
    const index = raw.answers[question.id];
    if (Number.isInteger(index) && index >= 0 && index < question.options.length) {
      answers[question.id] = index;
    }
  });

  const skipped = normalizeSkipped(raw.skipped);

  // "稍后再说"只记时间戳，不写 answeredAt：画像仍是空画像，但 7 天内不再弹问卷。
  let deferredAt = 0;
  if (Number.isFinite(raw.deferredAt) && raw.deferredAt > 0) {
    deferredAt = Math.round(raw.deferredAt);
  }

  const scores = {};
  const sourceScores = isPlainObject(raw.scores) ? raw.scores : {};
  AUDIENCE_KEYS.forEach((key) => {
    const value = Number(sourceScores[key]);
    scores[key] = Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : 0;
  });

  let primary = 'general';
  if (AUDIENCE_KEYS.indexOf(raw.primary) > -1) {
    primary = raw.primary;
  }
  let secondary = '';
  if (AUDIENCE_KEYS.indexOf(raw.secondary) > -1 && raw.secondary !== primary) {
    secondary = raw.secondary;
  }

  const needs = [];
  (Array.isArray(raw.needs) ? raw.needs : []).forEach((need) => {
    if (NEED_KEYS.indexOf(need) > -1 && needs.indexOf(need) === -1 && needs.length < 2) {
      needs.push(need);
    }
  });

  const energy = raw.energy === 1 || raw.energy === 2 || raw.energy === 3 ? raw.energy : 2;
  const duration = raw.duration === 1 || raw.duration === 2 || raw.duration === 3 ? raw.duration : 2;

  let signalCount = 0;
  if (Number.isFinite(raw.signalCount) && raw.signalCount > 0) {
    signalCount = Math.round(raw.signalCount);
  }
  const signals = {};
  const sourceSignals = isPlainObject(raw.signals) ? raw.signals : {};
  NEED_KEYS.forEach((need) => {
    const count = Number(sourceSignals[need]);
    if (Number.isFinite(count) && count > 0) {
      signals[need] = Math.min(5, Math.round(count));
    }
  });

  return {
    version: PROFILE_VERSION,
    answeredAt,
    expiresAt: answeredAt > 0 ? answeredAt + PROFILE_TTL_MS : 0,
    deferredAt,
    skipped,
    answers,
    scores,
    primary,
    secondary,
    needs,
    energy,
    duration,
    signalCount,
    signals,
  };
}

// storage 适配器：全部以参数注入（页面传 wx，node 单测传假 storage），模块自身不 require wx。
// 读失败一律降级成空画像：画像缺席只让推荐退化成通用，不该阻断首屏其它块。
function readProfile(storage) {
  try {
    if (!storage || typeof storage.getStorageSync !== 'function') {
      return createEmptyProfile();
    }
    return sanitizeProfile(storage.getStorageSync(PROFILE_STORAGE_KEY));
  } catch (error) {
    return createEmptyProfile();
  }
}

// 写失败返回 null 而不抛：调用方只需要据此提示"没保存上"，其它交互照常。
function writeProfile(storage, profile) {
  if (!isPlainObject(profile)) {
    return null;
  }
  if (!storage || typeof storage.setStorageSync !== 'function') {
    return null;
  }
  try {
    storage.setStorageSync(PROFILE_STORAGE_KEY, profile);
  } catch (error) {
    return null;
  }
  return profile;
}

// 清除同样不抛：设置页要连续清画像和对话，一个失败不能中断另一个。
function clearProfile(storage) {
  if (!storage || typeof storage.removeStorageSync !== 'function') {
    return false;
  }
  try {
    storage.removeStorageSync(PROFILE_STORAGE_KEY);
    return true;
  } catch (error) {
    return false;
  }
}

function isProfileFresh(profile, now) {
  if (!isPlainObject(profile) || profile.version !== PROFILE_VERSION) {
    return false;
  }
  if (!isPlainObject(profile.answers) || Object.keys(profile.answers).length === 0) {
    return false;
  }
  const current = Number.isFinite(now) ? now : Date.now();
  // 严格大于：expiresAt === now 视为过期，边界不会多留一毫秒的"新鲜"。
  return Number.isFinite(profile.expiresAt) && profile.expiresAt > current;
}

// 「稍后再说」：不写 answeredAt，只记 deferredAt，让问卷 7 天后再出现。
function deferProfile(profile, now) {
  const current = Number.isFinite(now) ? now : Date.now();
  const next = sanitizeProfile(profile);
  next.deferredAt = Math.round(current);
  return next;
}

// 是否需要出问卷：画像新鲜就不问；明确跳过过的，一个 TTL 内也不再追问。
function shouldAskProfile(profile, now) {
  const current = Number.isFinite(now) ? now : Date.now();
  if (isProfileFresh(profile, current)) {
    return false;
  }
  const deferredAt = isPlainObject(profile) && Number.isFinite(profile.deferredAt) ? profile.deferredAt : 0;
  if (deferredAt > 0 && current - deferredAt < PROFILE_TTL_MS) {
    return false;
  }
  return true;
}

function isProfileComplete(profile) {
  if (!isPlainObject(profile)) {
    return false;
  }
  const answers = isPlainObject(profile.answers) ? profile.answers : {};
  const skipped = normalizeSkipped(profile.skipped);
  return QUESTIONS.every((question) => {
    if (skipped.indexOf(question.id) > -1) {
      return true;
    }
    const index = answers[question.id];
    return Number.isInteger(index) && index >= 0 && index < question.options.length;
  });
}

function applyChatSignal(profile, signal) {
  if (!isPlainObject(profile)) {
    return { profile, changed: false };
  }
  const need = isPlainObject(signal) ? signal.need : '';
  const delta = isPlainObject(signal) ? signal.delta : 0;
  if (NEED_KEYS.indexOf(need) === -1 || !(Number.isFinite(delta) && delta > 0)) {
    return { profile, changed: false };
  }

  const sourceSignals = isPlainObject(profile.signals) ? profile.signals : {};
  const signals = {};
  NEED_KEYS.forEach((key) => {
    const count = Number(sourceSignals[key]);
    if (Number.isFinite(count) && count > 0) {
      signals[key] = Math.min(5, Math.round(count));
    }
  });
  // 单项上限 5：聊天信号只做"倾向"提示，不能让一个词把画像刷成极端值。
  signals[need] = Math.min(5, (signals[need] || 0) + 1);

  let currentCount = 0;
  if (Number.isFinite(profile.signalCount) && profile.signalCount > 0) {
    currentCount = Math.round(profile.signalCount);
  }
  const signalCount = currentCount + 1;

  const currentNeeds = [];
  (Array.isArray(profile.needs) ? profile.needs : []).forEach((item) => {
    if (NEED_KEYS.indexOf(item) > -1 && currentNeeds.indexOf(item) === -1) {
      currentNeeds.push(item);
    }
  });
  let needs = currentNeeds.slice();
  // 同一 need 累计到 3 次才并入 needs；只更新 needs，绝不动 primary / secondary。
  if (signals[need] >= 3) {
    if (needs.indexOf(need) === -1) {
      needs.push(need);
    }
    needs = needs
      .sort((a, b) => {
        const byCount = (signals[b] || 0) - (signals[a] || 0);
        return byCount !== 0 ? byCount : NEED_KEYS.indexOf(a) - NEED_KEYS.indexOf(b);
      })
      .slice(0, 2);
  }

  return {
    profile: { ...profile, needs, signals, signalCount },
    changed: true,
  };
}

function describeProfile(profile) {
  const source = isPlainObject(profile) ? profile : createEmptyProfile();
  const primaryKey = AUDIENCE_LABELS[source.primary] ? source.primary : 'general';
  const secondaryKey = AUDIENCE_KEYS.indexOf(source.secondary) > -1 && source.secondary !== primaryKey
    ? source.secondary
    : '';
  const needsLabels = [];
  (Array.isArray(source.needs) ? source.needs : []).forEach((need) => {
    if (NEED_KEYS.indexOf(need) > -1 && needsLabels.indexOf(need) === -1 && needsLabels.length < 2) {
      needsLabels.push(need);
    }
  });
  return {
    primaryLabel: AUDIENCE_LABELS[primaryKey],
    secondaryLabel: secondaryKey ? AUDIENCE_LABELS[secondaryKey] : '',
    needsLabels,
    energyLabel: ENERGY_LABELS[source.energy] || '',
    durationLabel: DURATION_LABELS[source.duration] || '',
  };
}

// 本地日期天序号：只比较自然日，避免把 23:59 和次日 00:01 算成同一天 / 差一天。
function calendarDayIndex(timestamp) {
  const date = new Date(timestamp);
  return Math.floor((date.getTime() - date.getTimezoneOffset() * 60000) / 86400000);
}

// 页面视图投影：把画像压成「一行摘要 + 4 条条形 + 对话偏好 chips」。
// 页面不再自己拼文案 / 排序，避免同一口径在 wxml 和 js 里各写一遍。
function buildProfileView(profile, now) {
  const current = Number.isFinite(now) ? now : Date.now();
  // 复用 sanitizeProfile：页面传进来的可能是旧版本 / 脏 storage 数据，视图层也要兜住。
  const source = sanitizeProfile(profile, current);
  const hasAnswers = Object.keys(source.answers).length > 0;
  const primaryLabel = AUDIENCE_LABELS[source.primary] || AUDIENCE_LABELS.general;
  const secondaryLabel = source.secondary ? (AUDIENCE_LABELS[source.secondary] || '') : '';
  const energyLabel = ENERGY_LABELS[source.energy] || '';
  const durationLabel = DURATION_LABELS[source.duration] || '';

  // 空画像不拼「通用 · 半天 · 走走停停」：那会让用户以为自己答过题。
  let summaryLine = '';
  if (hasAnswers) {
    summaryLine = [primaryLabel, secondaryLabel, durationLabel, energyLabel]
      .filter((item) => !!item)
      .join(' · ');
  }

  const bars = AUDIENCE_KEYS.map((key) => ({
    key,
    label: AUDIENCE_LABELS[key],
    score: source.scores[key],
  }));

  // 对话偏好只展示真的记过的项：count 降序，同分按 NEED_KEYS 顺序，最多 4 项。
  const chatNeeds = NEED_KEYS
    .map((need, index) => ({ need, count: source.signals[need] || 0, index }))
    .filter((item) => item.count > 0)
    .sort((a, b) => (b.count - a.count) || (a.index - b.index))
    .slice(0, 4)
    .map((item) => ({ need: item.need, count: item.count }));

  let updatedLabel = '';
  if (source.answeredAt > 0) {
    const dayDiff = calendarDayIndex(current) - calendarDayIndex(source.answeredAt);
    if (dayDiff <= 0) {
      updatedLabel = '今天更新';
    } else if (dayDiff === 1) {
      updatedLabel = '昨天更新';
    } else {
      updatedLabel = dayDiff + ' 天前更新';
    }
  }

  return {
    hasAnswers,
    primaryLabel,
    secondaryLabel,
    energyLabel,
    durationLabel,
    summaryLine,
    bars,
    chatNeeds,
    updatedLabel,
    fresh: isProfileFresh(source, current),
  };
}

// 用户手动否掉一条对话偏好：只删这条，不动客群四维 / 体力 / 时长。
// 返回新对象而不是就地改，因为页面会把它直接写回 storage，入参可能是当前 data.profile。
function removeNeed(profile, need) {
  if (!isPlainObject(profile) || NEED_KEYS.indexOf(need) === -1) {
    return { profile, changed: false };
  }
  const sourceSignals = isPlainObject(profile.signals) ? profile.signals : {};
  const sourceNeeds = Array.isArray(profile.needs) ? profile.needs : [];
  const inSignals = Object.prototype.hasOwnProperty.call(sourceSignals, need);
  if (!inSignals && sourceNeeds.indexOf(need) === -1) {
    return { profile, changed: false };
  }
  const signals = {};
  Object.keys(sourceSignals).forEach((key) => {
    if (key !== need) {
      signals[key] = sourceSignals[key];
    }
  });
  return {
    profile: { ...profile, needs: sourceNeeds.filter((item) => item !== need), signals },
    changed: true,
  };
}

module.exports = {
  PROFILE_STORAGE_KEY,
  PROFILE_VERSION,
  PROFILE_TTL_MS,
  AUDIENCE_KEYS,
  NEED_KEYS,
  ENERGY_LABELS,
  DURATION_LABELS,
  AUDIENCE_LABELS,
  QUESTIONS,
  getQuestions,
  createEmptyProfile,
  scoreProfile,
  sanitizeProfile,
  deferProfile,
  shouldAskProfile,
  isProfileFresh,
  isProfileComplete,
  applyChatSignal,
  describeProfile,
  readProfile,
  writeProfile,
  clearProfile,
  buildProfileView,
  removeNeed,
};
