// 足迹列表 C 列表卡（M4）：只负责展示和抛 open 事件。
// 事件 detail 与旧 components/walk-card 完全一致（id + recordType），history.js 零改动。
// 2026-11-20 收敛：列表卡只留「卡头 + 拍立得封面」一张卡；「今天留下的字 / 小猫66 回话」
// 只在详情页展示，列表不再重复，省出纵向空间。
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
