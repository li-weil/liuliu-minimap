const {
  cloudEnvId,
  apiBaseUrl,
  brandFontBaseUrl,
  useCloudMediaStorage,
  useCloudWalkStorage,
} = require('./utils/config');
const { applyPlaybackAudioOptions } = require('./utils/audio');
const { getDefaultDraft, loadDraftStore, removeDraft, saveDraft } = require('./utils/draft');
const { listMyTeamWalks } = require('./services/team');
const { listMyWalks } = require('./services/walk');
const {
  clearUserStorage,
  fetchCurrentUser,
  getStoredUser,
  isManualLogoutSuppressed,
  persistUser,
} = require('./services/user');

const PENDING_NAVIGATION_KEY = 'pending_navigation_target_v1';

function buildBrandFontSource(filename) {
  const baseUrl = String(brandFontBaseUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return '';
  }
  return `url("${baseUrl}/${filename}")`;
}

App({
  globalData: {
    user: null,
    activeWalkId: '',
    walkDraft: getDefaultDraft(),
    walkDrafts: {},
    currentTheme: null,
    achievementSnapshot: null,
    authReady: false,
    pendingNavigation: null,
    activeTeamReminderShown: false,
  },

  onLaunch() {
    const draftStore = loadDraftStore();
    const activeWalkId = draftStore.activeWalkId || '';
    this.globalData.user = getStoredUser();
    this.globalData.activeWalkId = activeWalkId;
    this.globalData.walkDrafts = draftStore.drafts || {};
    this.globalData.walkDraft = activeWalkId && this.globalData.walkDrafts[activeWalkId]
      ? this.globalData.walkDrafts[activeWalkId]
      : getDefaultDraft();
    this.globalData.pendingNavigation = this.getPendingNavigation();

    if ((!apiBaseUrl || useCloudWalkStorage || useCloudMediaStorage) && wx.cloud) {
      wx.cloud.init({
        env: cloudEnvId,
        traceUser: true,
      });
    } else if (!apiBaseUrl && !wx.cloud) {
      console.error('wx.cloud is not available in current base library');
    }

    this.loadBrandFonts();
    applyPlaybackAudioOptions();
    this.userReadyPromise = this.bootstrapUser();
    setTimeout(() => {
      this.checkActiveWalkReminder();
    }, 800);
  },

  setWalkDraft(nextDraft, walkId = '') {
    const nextWalkId = walkId || this.globalData.activeWalkId || (nextDraft && nextDraft.walkId) || '';
    const normalizedDraft = {
      ...getDefaultDraft(),
      ...(nextDraft || {}),
      walkId: nextWalkId,
    };
    this.globalData.activeWalkId = nextWalkId;
    this.globalData.walkDraft = normalizedDraft;
    this.globalData.walkDrafts = {
      ...(this.globalData.walkDrafts || {}),
      ...(nextWalkId ? { [nextWalkId]: normalizedDraft } : {}),
    };
    if (nextWalkId) {
      saveDraft(normalizedDraft, nextWalkId);
    }
  },

  activateWalkDraft(walkId) {
    if (!walkId) {
      this.globalData.activeWalkId = '';
      this.globalData.walkDraft = getDefaultDraft();
      return this.globalData.walkDraft;
    }
    const walkDraft = (this.globalData.walkDrafts && this.globalData.walkDrafts[walkId]) || null;
    if (walkDraft) {
      this.globalData.activeWalkId = walkId;
      this.globalData.walkDraft = walkDraft;
      return walkDraft;
    }
    const fallbackDraft = {
      ...getDefaultDraft(),
      walkId,
    };
    this.globalData.activeWalkId = walkId;
    this.globalData.walkDraft = fallbackDraft;
    return fallbackDraft;
  },

  getWalkDraft(walkId) {
    if (!walkId) {
      return this.globalData.walkDraft || getDefaultDraft();
    }
    return (this.globalData.walkDrafts && this.globalData.walkDrafts[walkId]) || null;
  },

  clearWalkDraft(walkId = '') {
    if (!walkId) {
      Object.keys(this.globalData.walkDrafts || {}).forEach((id) => {
        removeDraft(id);
      });
      this.globalData.activeWalkId = '';
      this.globalData.walkDrafts = {};
      this.globalData.walkDraft = getDefaultDraft();
      return;
    }
    removeDraft(walkId);
    const nextDrafts = { ...(this.globalData.walkDrafts || {}) };
    delete nextDrafts[walkId];
    this.globalData.walkDrafts = nextDrafts;
    if (this.globalData.activeWalkId === walkId) {
      this.globalData.activeWalkId = '';
      this.globalData.walkDraft = getDefaultDraft();
    }
  },

  setPendingNavigation(target) {
    const nextTarget = target && typeof target === 'object'
      ? {
          url: target.url || '',
          mode: target.mode || 'redirect',
        }
      : null;
    this.globalData.pendingNavigation = nextTarget;
    try {
      if (nextTarget && nextTarget.url) {
        wx.setStorageSync(PENDING_NAVIGATION_KEY, nextTarget);
      } else {
        wx.removeStorageSync(PENDING_NAVIGATION_KEY);
      }
    } catch (error) {
      // Ignore storage failure and still keep in-memory state.
    }
    return nextTarget;
  },

  getPendingNavigation() {
    if (this.globalData.pendingNavigation && this.globalData.pendingNavigation.url) {
      return this.globalData.pendingNavigation;
    }
    try {
      const stored = wx.getStorageSync(PENDING_NAVIGATION_KEY);
      return stored && typeof stored === 'object' && stored.url ? stored : null;
    } catch (error) {
      return null;
    }
  },

  consumePendingNavigation() {
    const target = this.getPendingNavigation();
    this.setPendingNavigation(null);
    return target;
  },

  setCurrentUser(user) {
    const nextUser = persistUser(user);
    this.globalData.user = nextUser;
    this.globalData.authReady = true;
    return nextUser;
  },

  clearCurrentUser() {
    clearUserStorage();
    this.globalData.user = null;
    this.globalData.authReady = true;
  },

  async bootstrapUser() {
    if (isManualLogoutSuppressed()) {
      this.globalData.authReady = true;
      return null;
    }

    try {
      const result = await fetchCurrentUser();
      if (result && result.loggedIn && result.user) {
        return this.setCurrentUser(result.user);
      }
      clearUserStorage();
      this.globalData.user = null;
      this.globalData.authReady = true;
      return null;
    } catch (error) {
      this.globalData.authReady = true;
      return this.globalData.user || null;
    }
  },

  ensureUserReady() {
    return this.userReadyPromise || Promise.resolve(this.globalData.user || null);
  },

  async checkActiveWalkReminder() {
    if (this.globalData.activeTeamReminderShown) {
      return;
    }

    try {
      await this.ensureUserReady();
      if (!this.globalData.user) {
        return;
      }
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      const currentRoute = pages.length ? pages[pages.length - 1].route || '' : '';
      // 只在「足迹 / 我的」两个 tab 提醒：文案本身就指向足迹页，其他页面弹出会打断主流程。
      const REMINDER_PAGES = ['pages/history/history'];
      if (REMINDER_PAGES.indexOf(currentRoute) === -1) {
        return;
      }
      const [teamResult, soloResult] = await Promise.all([
        listMyTeamWalks({ limit: 10 }),
        listMyWalks({ limit: 10 }),
      ]);
      const activeTeam = (teamResult.records || []).filter((item) => item && item.status === 'active');
      const activeSolo = (soloResult.records || []).filter((item) => item && item.status === 'active');
      if (!activeTeam.length && !activeSolo.length) {
        return;
      }
      // 同一条进行中的记录只提醒一次：用户看到后自己决定什么时候继续，
      // 每次进足迹都弹一遍会把页面本身挡住（文案还让他「前往足迹」，自相矛盾）。
      const activeKey = activeTeam.concat(activeSolo)
        .map((item) => String(item.walkId || item.teamId || item.id || ''))
        .filter(Boolean)
        .sort()
        .join('|');
      const dismissKey = 'dongao_active_walk_reminder_v1';
      if (activeKey && wx.getStorageSync(dismissKey) === activeKey) {
        return;
      }
      const count = activeTeam.length + activeSolo.length;
      this.globalData.activeTeamReminderShown = true;
      wx.showModal({
        title: '你还有进行中的漫步',
        content: '下面「纪念卡册」里标着「进行中」的 ' + count + ' 条记录还没结束，点开就能接着记录。',
        showCancel: false,
        confirmText: '去看看',
        success: () => {
          if (activeKey) {
            try {
              wx.setStorageSync(dismissKey, activeKey);
            } catch (error) {
              // 存不下就算了，下次还会提醒，不是致命问题。
            }
          }
        },
      });
    } catch (error) {
      // Ignore reminder failure to avoid blocking app startup.
    }
  },

  loadBrandFonts() {
    if (!wx.loadFontFace) {
      return;
    }

    const fonts = [
      {
        family: 'ZCOOL KuaiLe',
        source: buildBrandFontSource('zcool-kuaile.ttf'),
      },
      {
        family: 'ZCOOL XiaoWei',
        source: buildBrandFontSource('zcool-xiaowei.ttf'),
      },
    ].filter((font) => font.source);

    fonts.forEach((font) => {
      wx.loadFontFace({
        family: font.family,
        source: font.source,
        global: true,
        success: () => {},
        fail: () => {},
      });
    });
  },
});
