// M1 推荐排序纯函数：画像契合度 + 时段 + 距离 + 新鲜度加权，供"最推荐您试试"卡片消费。
// 契约：.tmp/m1-contract.md §2；口径：docs/遛遛东澳二期设计说明.md §4.4。
// 零依赖、不 require wx，可直接 node 单测；理由模板不调模型，保证秒出且不说错。

const PERIOD = { DAY: 'day', DUSK: 'dusk', NIGHT: 'night' };

// 同一时段内按数组顺序先命中先返回：bestTime 常写成"傍晚看日落"这种组合词。
const TIME_FIT_RULES = {
  day: [
    { keywords: ['上午', '白天', '全天', '清晨'], fit: 100 },
    { keywords: ['傍晚', '日落'], fit: 40 },
    { keywords: ['夜间', '晚上', '星空'], fit: 10 },
  ],
  dusk: [{ keywords: ['傍晚', '日落', '黄昏'], fit: 100 }],
  night: [{ keywords: ['夜间', '晚上', '星空'], fit: 100 }],
};
const TIME_FIT_FALLBACK = { day: 30, dusk: 30, night: 20 };
const REASON_MAX_LENGTH = 40;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function resolvePeriod(now) {
  let date;
  if (now instanceof Date) {
    date = now;
  } else if (typeof now === 'number') {
    date = new Date(now);
  } else {
    date = new Date();
  }
  if (!Number.isFinite(date.getTime())) {
    // 非法时间（NaN / 手搓坏 Date）退回当前时刻，时段永远可判定。
    date = new Date();
  }
  const hour = date.getHours();
  if (hour >= 6 && hour < 17) {
    return PERIOD.DAY;
  }
  if (hour >= 17 && hour < 19) {
    return PERIOD.DUSK;
  }
  return PERIOD.NIGHT;
}

function formatDistance(meters) {
  const distance = Number(meters);
  if (!Number.isFinite(distance) || distance <= 0) {
    return '';
  }
  if (distance < 1000) {
    return Math.round(distance) + 'm';
  }
  return (distance / 1000).toFixed(1) + 'km';
}

function getTimeFit(bestTime, period) {
  const text = typeof bestTime === 'string' ? bestTime : '';
  const rules = TIME_FIT_RULES[period] || TIME_FIT_RULES[PERIOD.DAY];
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i];
    for (let j = 0; j < rule.keywords.length; j += 1) {
      if (text.indexOf(rule.keywords[j]) > -1) {
        return rule.fit;
      }
    }
  }
  const fallback = TIME_FIT_FALLBACK[period];
  return typeof fallback === 'number' ? fallback : TIME_FIT_FALLBACK[PERIOD.DAY];
}

function getDistanceFit(distance) {
  const meters = Number(distance);
  // 缺失 / 非法按 0 米处理：没有距离数据不该被当成"很远"惩罚。
  if (!Number.isFinite(meters) || meters <= 0) {
    return 100;
  }
  return Math.max(0, 100 - meters / 50);
}

function toNameList(value) {
  if (Array.isArray(value)) {
    return value;
  }
  if (value instanceof Set) {
    return Array.from(value);
  }
  return [];
}

function scoreSpot(spot, ctx) {
  const source = isPlainObject(spot) ? spot : {};
  const context = isPlainObject(ctx) ? ctx : {};
  const primary = context.primary || 'general';
  const secondary = context.secondary || '';
  const period = context.period || resolvePeriod(Date.now());
  const seenNames = toNameList(context.seenNames);
  const checkedNames = toNameList(context.checkedNames);

  const audiences = Array.isArray(source.audiences) ? source.audiences : [];
  let audienceFit = 0;
  if (primary && audiences.indexOf(primary) > -1) {
    audienceFit = 100;
  } else if (secondary && audiences.indexOf(secondary) > -1) {
    audienceFit = 60;
  }

  const timeFit = getTimeFit(source.bestTime, period);
  const distanceFit = getDistanceFit(source.distance);
  const spotName = source.map_name;
  const freshFit = seenNames.indexOf(spotName) > -1 || checkedNames.indexOf(spotName) > -1 ? 0 : 100;

  // 0.45 而不是更高：65 个点位里只有 25 个有 L1 档案（audiences 缺失记 0 分），
  // 画像权重再高就会把推荐塌缩到这 25 个点；0.45 保证"没人设也有得推"。
  const score = 0.45 * audienceFit + 0.25 * timeFit + 0.15 * distanceFit + 0.15 * freshFit;
  return { score, audienceFit, timeFit, distanceFit, freshFit };
}

function rankSpots(spots, ctx) {
  const list = Array.isArray(spots) ? spots : [];
  const scored = list.map((spot, index) => ({
    spot,
    index,
    score: scoreSpot(spot, ctx).score,
  }));
  // 显式用原始下标兜底，保证同分时顺序稳定：每次刷新卡片不能乱跳。
  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.index - b.index;
  });
  return scored.map((item) => {
    const spot = isPlainObject(item.spot) ? item.spot : {};
    return { ...spot, recommendScore: Number(item.score.toFixed(1)) };
  });
}

function clipReason(text) {
  // Array.from 按码点裁，避免把 emoji / 生僻字从中间截断成乱码。
  const chars = Array.from(text);
  if (chars.length <= REASON_MAX_LENGTH) {
    return text;
  }
  return chars.slice(0, REASON_MAX_LENGTH - 1).join('') + '…';
}

function buildRecommendReason(spot) {
  const source = isPlainObject(spot) ? spot : {};
  const duration = typeof source.duration === 'string' ? source.duration.trim() : '';
  const bestTime = typeof source.bestTime === 'string' ? source.bestTime.trim() : '';
  const distance = formatDistance(source.distance);

  let reason = '';
  if (duration && bestTime) {
    reason = duration + '的量，' + bestTime + '来最合适';
  } else if (duration) {
    reason = '建议停留 ' + duration;
  } else if (bestTime) {
    reason = bestTime + '来最合适';
  } else if (distance) {
    reason = '离你约 ' + distance;
  } else {
    reason = '今天可以试试这里';
  }
  return clipReason(reason);
}

module.exports = {
  PERIOD,
  resolvePeriod,
  formatDistance,
  scoreSpot,
  rankSpots,
  buildRecommendReason,
};
