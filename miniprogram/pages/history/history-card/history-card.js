// 足迹列表 C 列表卡（M4）：只负责展示和抛 open 事件。
// 事件 detail 与旧 components/walk-card 完全一致（id + recordType），history.js 零改动。
// B3 拍立得下沿的短落款：月.日（5.29）+ 点位名（≤10 字），与 walk-detail 同一口径。
// createdAt / createdAtLabel 都缺失时给空串，不出现 undefined / NaN。
function formatShortDate(walk) {
  const label = String((walk && walk.createdAtLabel) || '').trim();
  const matched = label.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (matched) {
    return Number(matched[2]) + '.' + Number(matched[3]);
  }
  const raw = walk ? walk.createdAt : '';
  if (raw === null || raw === undefined || raw === '') {
    return '';
  }
  const date = new Date(Number(raw));
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return (date.getMonth() + 1) + '.' + date.getDate();
}

function formatShortSpot(walk) {
  const text = String((walk && walk.locationName) || '').trim();
  if (!text) {
    return '';
  }
  return text.length > 10 ? text.slice(0, 10) : text;
}

const SUMMARY_MISSION_KEY = '__summary__';

// 右页「小猫66」：优先用总结任务已经生成好的 companionNote；老记录或总结任务生成失败时，
// 回退到该次漫步里最近一条已经生成的任务文案（按打卡时间取最近）。全都没有就返回空串，
// 由 wxml 不渲染右页 —— 不拿硬编码的默认句冒充生成结果。
function resolveCompanionNote(walk) {
  const missionAssetMap = walk && walk.missionAssetMap && typeof walk.missionAssetMap === 'object'
    ? walk.missionAssetMap
    : {};
  const summaryAssets = missionAssetMap[SUMMARY_MISSION_KEY] || {};
  const summaryNote = String(summaryAssets.companionNote || '').trim();
  if (summaryNote) {
    return summaryNote;
  }
  const missionReviews = walk && walk.missionReviews && typeof walk.missionReviews === 'object'
    ? walk.missionReviews
    : {};
  const candidates = Object.keys(missionAssetMap)
    .filter((mission) => !!mission && mission !== SUMMARY_MISSION_KEY)
    .map((mission, index) => {
      const assets = missionAssetMap[mission] || {};
      const review = missionReviews[mission] || {};
      return {
        note: String(assets.companionNote || '').trim(),
        checkedInAt: Number(review.checkedInAt || review.updatedAt || 0) || 0,
        index,
      };
    })
    .filter((item) => !!item.note);
  candidates.sort((a, b) => (b.checkedInAt - a.checkedInAt) || (b.index - a.index));
  return candidates.length ? candidates[0].note : '';
}

const walkCardEventPayload = (walk) => ({
  id: walk && (walk.id || walk._id),
  recordType: walk && walk.recordType ? walk.recordType : 'solo',
});

Component({
  properties: {
    walk: {
      type: Object,
      value: null,
    },
  },

  data: {
    // 封面图加载失败时退回纸色字样块，避免列表里出现空白方块。
    coverFailed: false,
    shortDate: '',
    shortSpot: '',
    companionNote: '',
  },

  observers: {
    'walk.coverImage'() {
      if (this.data.coverFailed) {
        this.setData({ coverFailed: false });
      }
    },

    walk(walk) {
      this.setData({
        shortDate: formatShortDate(walk),
        shortSpot: formatShortSpot(walk),
        companionNote: resolveCompanionNote(walk),
      });
    },
  },

  methods: {
    openDetail() {
      this.triggerEvent('open', walkCardEventPayload(this.properties.walk));
    },

    handleCoverError() {
      this.setData({ coverFailed: true });
    },
  },
});
