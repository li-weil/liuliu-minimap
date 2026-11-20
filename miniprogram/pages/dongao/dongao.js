const { recommendSpots, generateMission } = require('../../services/dongao');
const { dongaoProfileEnabled, dongaoPreviewEnabled, debugGenerationPanel } = require('../../utils/config');
const profileLib = require('../../utils/dongao-profile');
const { fetchProfileFromCloud, saveProfileToCloud } = require('../../services/profile');
const rankLib = require('../../utils/dongao-rank');
const { pickSpotPhoto, FALLBACK_LOCAL } = require('../../utils/dongao-spot-photos');
const {
  listAreas,
  listAllSpots,
  findArea,
  isOnIsland,
  distanceFromIslandCenter,
  DONGAO_ISLAND_CENTER,
} = require('../../utils/dongao-spots');

const REFRESH_INTERVAL_MS = 30000;
const MAX_HISTORY_CARDS = 10;
const GENERATION_STEPS = [
  { key: 'spot', label: '读取景点' },
  { key: 'weather', label: '整理天气' },
  { key: 'mission', label: '生成任务' },
];

function formatMissionDate(date) {
  if (!date) return '';
  return (date.getMonth() + 1) + '.' + date.getDate();
}

function readProfile() {
  try {
    return profileLib.sanitizeProfile(wx.getStorageSync(profileLib.PROFILE_STORAGE_KEY));
  } catch (error) {
    return profileLib.createEmptyProfile();
  }
}

function saveProfile(profile) {
  try {
    wx.setStorageSync(profileLib.PROFILE_STORAGE_KEY, profile);
  } catch (error) {
    // 存不进去也不阻塞体验，下次进入会重新问一次。
  }
}

// 本地没有答过题（换手机 / 清缓存）：先按空画像渲染首屏，再从云端补；失败就当日新用户。
function hydrateProfileFromCloud(page) {
  const local = page.data.profile;
  if (!dongaoProfileEnabled || !local || local.answeredAt > 0) {
    return;
  }
  fetchProfileFromCloud().then((result) => {
    if (!result || !result.ok || !result.profile) {
      return;
    }
    const merged = profileLib.sanitizeProfile(result.profile);
    if (!merged.answeredAt) {
      return;
    }
    saveProfile(merged);
    page.setData({
      profile: merged,
      profileLabels: profileLib.describeProfile(merged),
      profileKicker: buildProfileKicker(merged),
      showQuestionnaire: false,
      phase: 'ready',
    });
  }).catch(() => {});
}

// 首屏的一句话画像：让人一眼知道「这条推荐是按什么挑的」。
function buildProfileKicker(profile) {
  const labels = profileLib.describeProfile(profile);
  const parts = [];
  if (labels.primaryLabel) parts.push(labels.primaryLabel);
  if (labels.durationLabel) parts.push(labels.durationLabel);
  if (labels.energyLabel) parts.push(labels.energyLabel);
  return parts.join(' · ');
}

// 定位失败的三种口径：拒授权 / 超时 / 其他。文案必须给出下一步。
function describeLocationError(error) {
  const message = String((error && (error.errMsg || error.message)) || '').toLowerCase();
  if (message.indexOf('auth') >= 0 || message.indexOf('deny') >= 0 || message.indexOf('authorize') >= 0 || message.indexOf('permission') >= 0) {
    return {
      title: '还没打开定位',
      text: '没有定位权限，就不知道该推荐离你最近的哪个点位。可以先去设置里打开定位，或者先看看岛上有什么。',
    };
  }
  if (message.indexOf('timeout') >= 0) {
    return {
      title: '这次定位超时了',
      text: '可能是网络或信号不稳。再点一次开始试试，或者先看看岛上有什么。',
    };
  }
  return {
    title: '这次没定上位',
    text: '再点一次开始试试，或者先看看岛上有什么。',
  };
}

Page({
  data: {
    phase: 'ready',
    heroPhotoUrl: FALLBACK_LOCAL,
    showCard: false,
    currentCard: null,
    cardPhotoUrl: '',
    cardPhotoFailed: false,
    missionDateLabel: '',
    heroDateLabel: '',
    cardReason: '',
    cardMotion: '',
    historyCards: [],
    cardIndex: 0,
    recommendList: [],
    eliminatedNames: [],
    isPreviewMode: false,
    profile: null,
    profileLabels: null,
    profileKicker: '',
    questions: [],
    showQuestionnaire: false,
    profileEnabled: dongaoProfileEnabled,
    previewEnabled: dongaoPreviewEnabled,
    locationErrorTitle: '',
    locationErrorText: '',
    errorMsg: '',
    generatingSpotName: '',
    generationProgress: 0,
    generationStepIndex: 0,
    generationSteps: GENERATION_STEPS,
    previewOpen: false,
    previewAreas: [],
    previewAreaId: '',
    previewAreaName: '',
    previewSpots: [],
    devToolsEnabled: !!debugGenerationPanel,
    showDevTools: false,
    devLog: '',
    devSpotNames: [],
    debugSpotIndex: -1,
    devModelInputText: '',
    devModelOutputText: '',
    devDebugTitle: '',
    devDebugText: '',
    showDebugDetail: false,
  },

  onLoad() {
    // 首屏大图每次进小程序换一张（取「通用」目录里随机一张），取不到退回本地图。
    this.setData({
      heroPhotoUrl: pickSpotPhoto('', String(Date.now())),
      heroDateLabel: formatMissionDate(new Date()),
    });
    const profile = readProfile();
    const labels = profileLib.describeProfile(profile);
    // shouldAskProfile 会把「稍后再说」也算进去：跳过过的 7 天内不再弹，避免首屏反复挡人。
    const needQuestionnaire = dongaoProfileEnabled && profileLib.shouldAskProfile(profile, Date.now());
    this.setData({
      profile,
      profileLabels: labels,
      profileKicker: buildProfileKicker(profile),
      questions: profileLib.getQuestions(),
      showQuestionnaire: needQuestionnaire,
      phase: needQuestionnaire ? 'needProfile' : 'ready',
      previewAreas: listAreas().map((area) => ({
        id: area.id,
        name: area.name,
        count: area.spots.length,
      })),
      devSpotNames: listAllSpots().map((spot) => spot.name),
    });
    hydrateProfileFromCloud(this);
  },

  onUnload() {
    this._stopRefreshTimer();
    this._stopGenerationLoading();
    if (this._cardMotionTimer) {
      clearTimeout(this._cardMotionTimer);
      this._cardMotionTimer = null;
    }
    if (this._cardMotionClearTimer) {
      clearTimeout(this._cardMotionClearTimer);
      this._cardMotionClearTimer = null;
    }
  },

  // === 问卷 === 问卷只补画像，不阻塞看内容：答完先存本地，再按新画像生成。
  onQuestionnaireFinish(event) {
    const detail = event && event.detail ? event.detail : {};
    const answers = detail.answers && typeof detail.answers === 'object' ? detail.answers : {};
    const skipped = Array.isArray(detail.skipped) ? detail.skipped : [];
    // 「稍后再说」/ 全跳过：不写默认答案（否则会被贴成"情侣 + 好看好拍"），只记 deferredAt。
    if (!Object.keys(answers).length) {
      const deferred = profileLib.deferProfile(this.data.profile, Date.now());
      saveProfile(deferred);
      this.setData({ profile: deferred, showQuestionnaire: false, phase: 'ready' });
      return;
    }
    // 带上旧画像：重测时保留对话累计的 signals / signalCount（设计说明 §4.6），只重算客群与 needs。
    const profile = profileLib.scoreProfile(answers, {
      skipped,
      answeredAt: Date.now(),
      profile: this.data.profile,
    });
    saveProfile(profile);
    saveProfileToCloud(profile);
    const labels = profileLib.describeProfile(profile);
    this.setData({
      profile,
      profileLabels: labels,
      profileKicker: buildProfileKicker(profile),
      showQuestionnaire: false,
      phase: 'ready',
    });
    this.log('画像已更新: ' + profile.primary + ' / needs=' + (profile.needs || []).join(','));
    const lastSpot = this._lastSpot;
    if (lastSpot) {
      this.generateAndShow(lastSpot, { isPreview: !!this.data.isPreviewMode });
    }
  },

  // === 主链路 === 大按钮 → 定位 → 岛内推荐 / 岛外预览
  async onStartTap() {
    if (this.data.phase === 'locating' || this.data.phase === 'loading') return;
    this.setData({ phase: 'locating', locationErrorTitle: '', locationErrorText: '' });
    try {
      const location = await this.getLocation();
      this._lastLoc = location;
      if (!isOnIsland(location.latitude, location.longitude)) {
        const distance = distanceFromIslandCenter(location.latitude, location.longitude);
        const distanceText = rankLib.formatDistance(distance);
        this.setData({
          phase: 'ready',
          locationErrorTitle: '你离东澳岛还有' + (distanceText ? ' ' + distanceText : '一段距离'),
          locationErrorText: '先看看岛上有什么：按片区挑一个点位，也能生成一条任务；上岛后点开始就会按你的实时位置推荐。',
        });
        if (this.data.previewEnabled) {
          this.openPreview();
        }
        return;
      }
      await this.loadRecommendAndShow(location);
    } catch (error) {
      const described = describeLocationError(error);
      this.setData({
        phase: 'ready',
        locationErrorTitle: described.title,
        locationErrorText: described.text,
      });
      this.log('定位失败: ' + ((error && (error.errMsg || error.message)) || '未知'));
    }
  },

  getLocation() {
    return new Promise((resolve, reject) => {
      wx.getLocation({
        type: 'gcj02',
        success: resolve,
        fail: reject,
      });
    });
  },

  async loadRecommendAndShow(location) {
    this.setData({ isPreviewMode: false, locationErrorTitle: '', locationErrorText: '' });
    try {
      const result = await recommendSpots(location.latitude, location.longitude, this.data.eliminatedNames);
      const spots = result && Array.isArray(result.spots) ? result.spots : [];
      if (!spots.length) {
        this.setData({
          phase: 'ready',
          locationErrorTitle: '附近暂时没有可用点位',
          locationErrorText: '可以先看看岛上有什么，或者在岛上换个位置再点一次开始。',
        });
        return;
      }
      const ranked = this.rankSpots(spots);
      this.setData({ recommendList: ranked, phase: 'ready' });
      this._startRefreshTimer();
      await this.generateAndShow(ranked[0], { isPreview: false });
    } catch (error) {
      this.setData({
        phase: 'ready',
        locationErrorTitle: '推荐没加载出来',
        locationErrorText: '网络可能不稳，稍后再点一次开始。',
      });
      this.log('推荐失败: ' + ((error && error.message) || '未知'));
    }
  },

  rankSpots(spots) {
    const profile = this.data.profile || {};
    const context = {
      primary: profile.primary || 'general',
      secondary: profile.secondary || '',
      period: rankLib.resolvePeriod(new Date()),
      seenNames: this.data.historyCards.map((card) => card.spotName),
      checkedNames: [],
    };
    return rankLib.rankSpots(spots, context);
  },

  async generateAndShow(spot, options) {
    const isPreview = !!(options && options.isPreview);
    if (!spot || !spot.map_name) return;
    this._lastSpot = spot;
    this._startGenerationLoading(spot);
    const profile = this.data.profile || {};
    try {
      const result = await generateMission(spot.map_name, {
        preference: profile.primary || 'general',
        needs: profile.needs,
        energy: profile.energy,
        duration: profile.duration,
        recentMissions: this.data.historyCards.slice(0, 3).map((item) => item.mission),
      });
      this._stopGenerationLoading();
      this._cacheModelDebug(result.debug);
      const distanceText = isPreview ? '' : (Number(spot.distance) > 0 ? rankLib.formatDistance(spot.distance) : '');
      const reason = isPreview ? '' : rankLib.buildRecommendReason(spot);
      const card = {
        mode: result.mode === 'food' ? 'food' : 'spot',
        mission: result.mission,
        tips: result.tips,
        safetyNote: result.safetyNote,
        spotName: spot.map_name,
        coords: spot.coords || '',
        lat: spot.lat,
        lng: spot.lng,
        distanceText,
        reason,
        isPreview,
        category: spot.category || 'spot',
        area: spot.area || '',
        audiences: Array.isArray(spot.audiences) ? spot.audiences : [],
        bestTime: spot.bestTime || '',
        duration: spot.duration || '',
        // 图片 URL 存在卡片上：每张卡各自固定一张图，展示 / 滑动 / 重渲染都不重算。
        photoUrl: this._pickCardPhotoUrl(spot.map_name),
      };
      const historyCards = [card].concat(this.data.historyCards).slice(0, MAX_HISTORY_CARDS);
      this.setData({
        currentCard: card,
        cardPhotoUrl: card.photoUrl,
        cardPhotoFailed: false,
        missionDateLabel: formatMissionDate(new Date()),
        cardReason: reason,
        showCard: true,
        historyCards,
        cardIndex: 0,
        phase: 'ready',
        generationProgress: 100,
        generationStepIndex: GENERATION_STEPS.length - 1,
        generatingSpotName: '',
        cardMotion: 'card-enter-left',
      });
      this._clearCardMotionSoon();
    } catch (error) {
      this._stopGenerationLoading();
      const hadCard = !!this.data.currentCard;
      this.setData({
        phase: 'ready',
        generatingSpotName: '',
        showCard: hadCard,
        errorMsg: hadCard ? '这条任务没生成出来，可以左滑换一个。' : '任务没生成出来，再点一次开始试试。',
      });
      this.log('生成失败: ' + ((error && error.message) || '未知'));
    }
  },

  onNavigateToSpot() {
    const card = this.data.currentCard;
    if (!card || card.isPreview || !card.lat || !card.lng) return;
    wx.openLocation({
      latitude: card.lat,
      longitude: card.lng,
      name: card.spotName,
      scale: 16,
    });
  },

  onStartWalk() {
    const card = this.data.currentCard;
    if (!card || !card.mission || this.data.phase !== 'ready') return;
    const app = getApp();
    const themeCategory = card.mode === 'food' ? '东澳岛美食' : '东澳岛景点';
    app.globalData.currentTheme = {
      title: card.spotName,
      category: themeCategory,
      missions: [card.mission],
    };
    app.setWalkDraft({
      walkId: '',
      walkMode: 'dongao',
      themeTitle: card.spotName,
      themeSnapshot: {
        title: card.spotName,
        category: themeCategory,
        missions: [card.mission],
      },
      locationName: card.spotName,
      latitude: card.lat,
      longitude: card.lng,
      generationSource: 'dongao-scenic-spot',
      // M2：record 页「点位任务条」要按点位算距离；跟踪开始后 draft.latitude/longitude
      // 会被当前位置覆盖，所以点位坐标必须单独存一份。
      spotMeta: {
        name: card.spotName,
        latitude: card.lat,
        longitude: card.lng,
        area: card.area || '',
        category: card.category || 'spot',
      },
    });
    wx.navigateTo({ url: '/pages/record/record' });
  },

  // === 左滑换内容 / 右滑看本次会话历史（跨会话历史交给「历史足迹」）===
  onTouchStart(event) {
    this._touchStartX = event.touches[0].clientX;
  },

  onTouchEnd(event) {
    if (!this.data.showCard) return;
    const deltaX = event.changedTouches[0].clientX - (this._touchStartX || 0);
    if (Math.abs(deltaX) < 60) return;
    if (deltaX < 0) {
      if (this.data.cardIndex === 0) {
        this.onSwipeLeftNew();
      } else {
        this.onSwipeLeftBack();
      }
    } else {
      this.onSwipeRightHistory();
    }
  },

  onSwipeLeftNew() {
    if (this.data.phase !== 'ready') return;
    this.setData({ phase: 'choosing' });
  },

  async onNewMission() {
    const spot = this._findCurrentSpot();
    if (!spot) {
      this.setData({ phase: 'ready' });
      wx.showToast({ title: '预览模式先回开始重新选', icon: 'none' });
      return;
    }
    await this.generateAndShow(spot, { isPreview: !!this.data.currentCard && this.data.currentCard.isPreview });
  },

  async onNewSpot() {
    const card = this.data.currentCard;
    const eliminatedNames = this.data.eliminatedNames.concat(card ? [card.spotName] : []);
    const nextSpot = this.data.recommendList.find((spot) => eliminatedNames.indexOf(spot.map_name) < 0);
    if (!nextSpot) {
      wx.showToast({ title: '附近没有更多点位了', icon: 'none' });
      this.setData({ phase: 'ready' });
      return;
    }
    this.setData({ eliminatedNames });
    await this.generateAndShow(nextSpot, { isPreview: false });
  },

  _findCurrentSpot() {
    const card = this.data.currentCard;
    if (!card) return null;
    const found = this.data.recommendList.find((spot) => spot.map_name === card.spotName);
    if (found) return found;
    if (card.isPreview && this._lastSpot) return this._lastSpot;
    return null;
  },

  // 每张任务卡单独随机取一张该点位的图：多图点位连续换任务会换图，单图点位只能同一张。
  // 随机种子每次新起，然后拿结果和上一张卡比对，撞了就再摇一次，避免「左滑换任务图不变」。
  _pickCardPhotoUrl(spotName) {
    const prevUrl = (this.data.currentCard && this.data.currentCard.photoUrl) || '';
    let url = '';
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const seed = String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8);
      url = pickSpotPhoto(spotName, seed);
      if (url && url !== prevUrl) break;
    }
    return url;
  },

  onSwipeRightHistory() {
    if (this.data.phase !== 'ready') return;
    const nextIndex = this.data.cardIndex + 1;
    if (nextIndex >= this.data.historyCards.length) {
      wx.showToast({ title: '没有更早的卡片了', icon: 'none' });
      return;
    }
    const nextCard = this.data.historyCards[nextIndex];
    this._animateCardSwitch('right', {
      cardIndex: nextIndex,
      currentCard: nextCard,
      // 卡片图跟着目标卡一起切；失败标记重置，让它重新尝试加载自己的图。
      cardPhotoUrl: nextCard.photoUrl || '',
      cardPhotoFailed: false,
      cardReason: nextCard.reason || '',
    });
  },

  onSwipeLeftBack() {
    const prevIndex = this.data.cardIndex - 1;
    if (prevIndex < 0) return;
    const prevCard = this.data.historyCards[prevIndex];
    this._animateCardSwitch('left', {
      cardIndex: prevIndex,
      currentCard: prevCard,
      cardPhotoUrl: prevCard.photoUrl || '',
      cardPhotoFailed: false,
      cardReason: prevCard.reason || '',
    });
  },

  onCancelChoose() {
    this.setData({ phase: 'ready' });
  },

  // === 岛外预览：片区 → 点位 → 用该点位坐标生成任务，卡片挂「预览」角标 ===
  openPreview() {
    if (!this.data.previewEnabled) return;
    this.setData({
      previewOpen: true,
      previewSpots: [],
      previewAreaId: '',
      previewAreaName: '',
    });
    this._ensurePreviewMeta();
  },

  onPreviewTap() {
    this.openPreview();
  },

  onPreviewClose() {
    this.setData({ previewOpen: false });
  },

  onPreviewAreaTap(event) {
    const areaId = event.currentTarget.dataset.id;
    const area = findArea(areaId);
    if (!area) return;
    this.setData({
      previewAreaId: area.id,
      previewAreaName: area.name,
      previewSpots: area.spots.map((spot) => ({
        name: spot.name,
        latitude: spot.latitude,
        longitude: spot.longitude,
      })),
    });
  },

  onPreviewBack() {
    this.setData({ previewAreaId: '', previewAreaName: '', previewSpots: [] });
  },

  async onPreviewSpotTap(event) {
    const name = event.currentTarget.dataset.name;
    const area = findArea(this.data.previewAreaId);
    const found = area ? area.spots.find((spot) => spot.name === name) : null;
    if (!found) return;
    const meta = await this._ensurePreviewMeta();
    const info = meta[name] || {};
    const spot = {
      map_name: name,
      lat: found.latitude,
      lng: found.longitude,
      coords: found.longitude + ',' + found.latitude,
      distance: 0,
      category: info.category || 'spot',
      area: info.area || (area ? area.name : ''),
      audiences: Array.isArray(info.audiences) ? info.audiences : [],
      bestTime: info.bestTime || '',
      duration: info.duration || '',
    };
    this.setData({ previewOpen: false, isPreviewMode: true });
    await this.generateAndShow(spot, { isPreview: true });
  },

  async _ensurePreviewMeta() {
    if (this._previewMeta) return this._previewMeta;
    try {
      const result = await recommendSpots(DONGAO_ISLAND_CENTER.latitude, DONGAO_ISLAND_CENTER.longitude, []);
      const meta = {};
      const spots = result && Array.isArray(result.spots) ? result.spots : [];
      spots.forEach((spot) => {
        if (spot && spot.map_name) meta[spot.map_name] = spot;
      });
      this._previewMeta = meta;
    } catch (error) {
      // 预览元数据只是锦上添花（受众/时段/时长），拿不到就直接生成任务。
      this._previewMeta = {};
    }
    return this._previewMeta;
  },

  onOpenSetting() {
    wx.openSetting({
      success: (result) => {
        if (result && result.authSetting && result.authSetting['scope.userLocation']) {
          this.onStartTap();
        }
      },
      fail: () => {
        wx.showModal({
          title: '怎么打开定位',
          content: '点右上角「…」-「设置」，把「位置信息」打开后再回来。',
          showCancel: false,
          confirmText: '知道了',
        });
      },
    });
  },

  // === 生成中的进度 / 卡片动效 / 推荐轮询 ===
  onHeroPhotoError() {
    if (this.data.heroPhotoUrl !== FALLBACK_LOCAL) {
      this.setData({ heroPhotoUrl: FALLBACK_LOCAL });
    }
  },

  onCardPhotoError() {
    // 云存储取不到（未上传 / 网络 / 域名变更）时退回本地图，保证卡片不空。
    if (!this.data.cardPhotoFailed) {
      this.setData({ cardPhotoUrl: FALLBACK_LOCAL, cardPhotoFailed: true });
    }
  },

  _startGenerationLoading(spot) {
    this._stopGenerationLoading();
    this.setData({
      phase: 'loading',
      showCard: true,
      errorMsg: '',
      generatingSpotName: spot && spot.map_name ? spot.map_name : '',
      generationProgress: 18,
      generationStepIndex: 0,
    });
    const progressFrames = [
      { progress: 42, step: 1 },
      { progress: 68, step: 1 },
      { progress: 86, step: 2 },
    ];
    let frameIndex = 0;
    this._generationTimer = setInterval(() => {
      const frame = progressFrames[Math.min(frameIndex, progressFrames.length - 1)];
      this.setData({
        generationProgress: frame.progress,
        generationStepIndex: frame.step,
      });
      frameIndex += 1;
    }, 900);
  },

  _stopGenerationLoading() {
    if (this._generationTimer) {
      clearInterval(this._generationTimer);
      this._generationTimer = null;
    }
  },

  _animateCardSwitch(direction, nextData) {
    const exitClass = direction === 'left' ? 'card-exit-left' : 'card-exit-right';
    const enterClass = direction === 'left' ? 'card-enter-left' : 'card-enter-right';
    if (this._cardMotionTimer) clearTimeout(this._cardMotionTimer);
    if (this._cardMotionClearTimer) clearTimeout(this._cardMotionClearTimer);
    this.setData({ cardMotion: exitClass });
    this._cardMotionTimer = setTimeout(() => {
      const patch = { cardMotion: enterClass };
      Object.keys(nextData).forEach((key) => { patch[key] = nextData[key]; });
      this.setData(patch);
      this._clearCardMotionSoon();
    }, 130);
  },

  _clearCardMotionSoon() {
    if (this._cardMotionClearTimer) clearTimeout(this._cardMotionClearTimer);
    this._cardMotionClearTimer = setTimeout(() => {
      this.setData({ cardMotion: '' });
    }, 260);
  },

  _startRefreshTimer() {
    this._stopRefreshTimer();
    this._refreshTimer = setInterval(() => {
      const location = this._lastLoc;
      if (!location || this.data.isPreviewMode) return;
      recommendSpots(location.latitude, location.longitude, this.data.eliminatedNames)
        .then((result) => {
          const spots = result && Array.isArray(result.spots) ? result.spots : [];
          if (spots.length) this.setData({ recommendList: this.rankSpots(spots) });
        })
        .catch(() => {});
    }, REFRESH_INTERVAL_MS);
  },

  _stopRefreshTimer() {
    if (this._refreshTimer) {
      clearInterval(this._refreshTimer);
      this._refreshTimer = null;
    }
  },

  _cacheModelDebug(debug) {
    if (!debug) return;
    this.setData({
      devModelInputText: JSON.stringify(debug.modelInput || {}, null, 2),
      devModelOutputText: JSON.stringify(debug.modelOutput || {}, null, 2),
    });
  },

  _showDebugText(title, text) {
    if (!text) {
      wx.showToast({ title: '先生成一次任务', icon: 'none' });
      return;
    }
    this.setData({ devDebugTitle: title, devDebugText: text, showDebugDetail: true });
  },

  // === 开发选项（默认只在 config.debugGenerationPanel 打开时出现，不进主 UI）===
  toggleDevTools() {
    this.setData({ showDevTools: !this.data.showDevTools });
  },

  showModelInput() {
    this._showDebugText('模型原始输入', this.data.devModelInputText);
  },

  showModelOutput() {
    this._showDebugText('模型原始输出', this.data.devModelOutputText);
  },

  closeDebugDetail() {
    this.setData({ showDebugDetail: false });
  },

  noop() {},

  log(message) {
    if (!this.data.devToolsEnabled) return;
    const time = new Date().toLocaleTimeString();
    this.setData({ devLog: '[' + time + '] ' + message + String.fromCharCode(10) + (this.data.devLog || '') });
  },

  onDebugSpotChange(event) {
    const index = parseInt(event.detail.value, 10);
    const spot = listAllSpots()[index];
    if (!spot) return;
    this._lastLoc = { latitude: spot.latitude, longitude: spot.longitude };
    this.setData({ debugSpotIndex: index });
    this.log('模拟定位: ' + spot.name + '（' + spot.areaName + '）');
    this.loadRecommendAndShow(this._lastLoc);
  },

  async devInitSpots() {
    this.log('初始化 spots 集合...');
    wx.showLoading({ title: '初始化中' });
    try {
      const res = await wx.cloud.callFunction({ name: 'initDongaoSpots' });
      wx.hideLoading();
      this.log('完成: ' + JSON.stringify(res.result));
      wx.showToast({ title: '初始化完成', icon: 'success' });
    } catch (error) {
      wx.hideLoading();
      this.log('失败: ' + error.message);
      wx.showToast({ title: '初始化失败', icon: 'error' });
    }
  },

  async devCreateIndex() {
    this.log('创建 geo 索引...');
    wx.showLoading({ title: '创建索引中' });
    try {
      const res = await wx.cloud.callFunction({ name: 'ensureSpotsIndex' });
      wx.hideLoading();
      this.log('索引已创建: ' + JSON.stringify(res.result));
      wx.showToast({ title: '索引创建成功', icon: 'success' });
    } catch (error) {
      wx.hideLoading();
      this.log('失败: ' + error.message);
    }
  },

  async devTestRecommend() {
    const location = this._lastLoc || DONGAO_ISLAND_CENTER;
    wx.showLoading({ title: '查询中' });
    try {
      const result = await recommendSpots(location.latitude, location.longitude, []);
      wx.hideLoading();
      const spots = this.rankSpots(result && Array.isArray(result.spots) ? result.spots : []);
      const summary = spots.slice(0, 6).map((spot, index) => {
        const audiences = Array.isArray(spot.audiences) && spot.audiences.length ? spot.audiences.join('/') : '无档案';
        return '#' + (index + 1) + ' ' + spot.map_name + '(' + spot.recommendScore + '/' + audiences + ')';
      }).join(', ');
      this.log('排序结果: ' + summary);
      this.setData({ recommendList: spots });
      wx.showToast({ title: '找到 ' + spots.length + ' 个点位', icon: 'none' });
    } catch (error) {
      wx.hideLoading();
      this.log('失败: ' + error.message);
    }
  },

  async devTestRefreshData() {
    this.log('测试天气/潮汐刷新...');
    wx.showLoading({ title: '刷新中' });
    try {
      const res = await wx.cloud.callFunction({ name: 'dongaoRefreshData' });
      wx.hideLoading();
      const result = res && res.result ? res.result : {};
      const weather = result.weather || {};
      const tide = result.tide || {};
      this.log(
        '刷新结果: weather=' + (weather.ok ? 'OK' : 'FAIL')
        + ', tide=' + (tide.ok ? 'OK' : 'FAIL')
      );
      wx.showToast({ title: result.ok ? '刷新完成' : '有失败项', icon: result.ok ? 'success' : 'none' });
    } catch (error) {
      wx.hideLoading();
      this.log('刷新失败: ' + (error.message || error.errMsg || '未知错误'));
    }
  },

  async devTestGenerate() {
    const location = this._lastLoc || DONGAO_ISLAND_CENTER;
    this.log('测试生成...');
    wx.showLoading({ title: '生成中' });
    try {
      const result = await recommendSpots(location.latitude, location.longitude, []);
      const spots = result && Array.isArray(result.spots) ? result.spots : [];
      if (!spots.length) {
        wx.hideLoading();
        this.log('失败: 无点位');
        return;
      }
      const generated = await generateMission(spots[0].map_name, { preference: (this.data.profile || {}).primary || 'general' });
      wx.hideLoading();
      this._cacheModelDebug(generated.debug);
      this.log(spots[0].map_name + ': ' + generated.mission);
      wx.showToast({ title: '生成完成', icon: 'success' });
    } catch (error) {
      wx.hideLoading();
      this.log('失败: ' + error.message);
    }
  },

  devRetakeProfile() {
    saveProfile(profileLib.createEmptyProfile());
    const profile = readProfile();
    this.setData({
      profile,
      profileLabels: profileLib.describeProfile(profile),
      profileKicker: buildProfileKicker(profile),
      showQuestionnaire: true,
      phase: 'needProfile',
    });
    this.log('已重置画像，重新出问卷');
  },
});
