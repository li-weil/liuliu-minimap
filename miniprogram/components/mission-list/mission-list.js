function normalizeMissionKey(item) {
  if (typeof item === 'string') {
    return item;
  }
  if (!item || typeof item !== 'object') {
    return '';
  }
  return item.mission || item.key || item.label || '';
}

function hasMissionCheckIn(completedMissions, missionReviews, mission) {
  if (!mission) {
    return false;
  }
  const review = missionReviews && missionReviews[mission] ? missionReviews[mission] : null;
  if (review && review.status === 'needs_recheck') {
    return false;
  }
  const completedSet = new Set((completedMissions || []).map(normalizeMissionKey).filter(Boolean));
  if (completedSet.has(mission)) {
    return true;
  }
  if (!review) {
    return false;
  }
  return review.status === 'checked_in' || !!review.checkedInAt || review.passed === true;
}

function hasMissionRecheckRequired(missionReviews, mission) {
  const review = missionReviews && missionReviews[mission] ? missionReviews[mission] : null;
  return !!(review && review.status === 'needs_recheck');
}

// 邮戳只放「月.日」：支持 2026-11-19 10:30 / 11-19 10:30 / 11月19日 / 11.19 等写法；
// 解析不到就原样回字符串，空串返回 ''（wxml 侧不渲染邮戳，避免空圈）。
function formatStampLabel(dateLabel) {
  const raw = String(dateLabel === undefined || dateLabel === null ? '' : dateLabel).trim();
  if (!raw || raw === 'undefined' || raw === 'null') {
    return '';
  }
  const isMonthDay = (month, day) => month >= 1 && month <= 12 && day >= 1 && day <= 31;
  const yearFirst = raw.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
  if (yearFirst) {
    const month = Number(yearFirst[2]);
    const day = Number(yearFirst[3]);
    if (isMonthDay(month, day)) {
      return month + '.' + day;
    }
  }
  const monthDay = raw.match(/(^|\D)(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/);
  if (monthDay) {
    const month = Number(monthDay[2]);
    const day = Number(monthDay[3]);
    if (isMonthDay(month, day)) {
      return month + '.' + day;
    }
  }
  return raw;
}

Component({
  data: {
    missionCards: [],
    stampLabel: '',
  },

  properties: {
    activeMission: {
      type: String,
      value: '',
    },
    expandedMission: {
      type: String,
      value: '',
    },
    missions: {
      type: Array,
      value: [],
    },
    completedMissions: {
      type: Array,
      value: [],
    },
    missionReviews: {
      type: Object,
      value: {},
    },
    missionAssetMap: {
      type: Object,
      value: {},
    },
    locationName: {
      type: String,
      value: '',
    },
    themeTitle: {
      type: String,
      value: '',
    },
    dateLabel: {
      type: String,
      value: '',
    },
    accentColor: {
      type: String,
      value: '#c96f4a',
    },
    supplementalMissionKey: {
      type: String,
      value: '',
    },
    supplementalMissionLabel: {
      type: String,
      value: '',
    },
    isRecordingAudio: {
      type: Boolean,
      value: false,
    },
    recordingMission: {
      type: String,
      value: '',
    },
    checkingInMission: {
      type: String,
      value: '',
    },
  },

  observers: {
    'missions, activeMission, expandedMission, completedMissions, missionReviews, missionAssetMap, supplementalMissionKey, supplementalMissionLabel': function updateMissionCards(
      missions,
      activeMission,
      expandedMission,
      completedMissions,
      missionReviews,
      missionAssetMap,
      supplementalMissionKey,
      supplementalMissionLabel
    ) {
      const missionItems = [...(missions || [])];
      if (supplementalMissionKey && supplementalMissionLabel) {
        missionItems.push({
          key: supplementalMissionKey,
          label: supplementalMissionLabel,
          isSupplemental: true,
        });
      }
      const cards = missionItems.map((missionItem) => {
        const isObjectMission = missionItem && typeof missionItem === 'object';
        const mission = isObjectMission ? missionItem.key : missionItem;
        const label = isObjectMission ? missionItem.label : missionItem;
        const isSupplemental = !!(isObjectMission && missionItem.isSupplemental);
        return {
          mission,
          label,
          isSupplemental,
          active: activeMission === mission,
          expanded: expandedMission === mission,
          completed: hasMissionCheckIn(completedMissions, missionReviews, mission),
          needsRecheck: hasMissionRecheckRequired(missionReviews, mission),
          review: missionReviews && missionReviews[mission] ? missionReviews[mission] : null,
          assets: missionAssetMap && missionAssetMap[mission] ? missionAssetMap[mission] : null,
        };
      });
      this.setData({ missionCards: cards });
    },
    // 邮戳短日期：dateLabel 变化时同步；解析失败由 formatStampLabel 回落原字符串
    dateLabel(value) {
      this.setData({ stampLabel: formatStampLabel(value) });
    },
  },

  lifetimes: {
    // 首次挂载时 observers 不保证触发，主动算一次（只写 stampLabel 一个字段）
    attached() {
      this.setData({ stampLabel: formatStampLabel(this.data.dateLabel) });
    },
  },

  methods: {
    selectMission(event) {
      const mission = event.currentTarget.dataset.mission;
      this.triggerEvent('select', { mission });
    },

    captureMissionMedia(event) {
      const mission = event.currentTarget.dataset.mission;
      const mode = event.currentTarget.dataset.mode || '';
      this.triggerEvent('capturemedia', { mission, mode });
    },

    checkIn(event) {
      const mission = event.currentTarget.dataset.mission;
      this.triggerEvent('checkin', { mission });
    },

    inputMissionNote(event) {
      const mission = event.currentTarget.dataset.mission;
      const noteText = event.detail.value;
      this.triggerEvent('missionnote', { mission, noteText });
    },

    removePhoto(event) {
      const mission = event.currentTarget.dataset.mission;
      const index = Number(event.currentTarget.dataset.index);
      this.triggerEvent('removephoto', { mission, index });
    },

    removeVideo(event) {
      const mission = event.currentTarget.dataset.mission;
      const index = Number(event.currentTarget.dataset.index);
      this.triggerEvent('removevideo', { mission, index });
    },

    removeAudio(event) {
      const mission = event.currentTarget.dataset.mission;
      const index = Number(event.currentTarget.dataset.index);
      this.triggerEvent('removeaudio', { mission, index });
    },
  },
});
