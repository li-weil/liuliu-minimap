const app = getApp();
const { requestUpload } = require('../../services/api');
const { clearUserStorage, fetchCurrentUser, markManualLogout, syncUser } = require('../../services/user');
const {
  createDefaultPrivacyPopup,
  ensurePrivacyAuthorization,
  openPrivacyContract,
  rejectPrivacyAuthorization,
  resolvePrivacyAuthorization,
} = require('../../utils/privacy');
const { dongaoBeianNumber } = require('../../utils/config');
const profileLib = require('../../utils/dongao-profile');
const chatLib = require('../../utils/dongao-chat');
const { clearProfileToCloud, fetchProfileFromCloud, saveProfileToCloud } = require('../../services/profile');
const { listMyAchievements } = require('../../services/achievement');

// 定位权限三态（契约 §2.1）：标题只说状态，下一步提示单独写，拒绝态给出「为什么要去设置」。
function buildLocationAuthView(authValue) {
  if (authValue === true) {
    return {
      locationStatus: 'granted',
      locationStatusText: '已允许',
      locationHintText: '',
    };
  }
  if (authValue === false) {
    return {
      locationStatus: 'denied',
      locationStatusText: '已拒绝',
      locationHintText: '去设置里允许定位，才能记录轨迹和到点距离。',
    };
  }
  if (authValue === undefined) {
    return {
      locationStatus: 'unasked',
      locationStatusText: '未询问过',
      locationHintText: '第一次进漫步流程时会请你授权。',
    };
  }
  return {
    locationStatus: 'unknown',
    locationStatusText: '暂时读不到',
    locationHintText: '点「去设置」可以手动查看定位权限。',
  };
}

// 卡册解锁数（契约 §2.3）：云函数 summary.unlockedCount 是权威口径，优先用它；
// 拿不到 summary（老数据 / 接口降级）才数 unlocked === true；连 unlocked 字段都没有时退化为总数。
// 三者都不可信时宁可返回 0 —— 显示 0 比把总数当解锁数更不容易误导。
function countUnlockedAchievements(achievements, summary) {
  const reportedTotal = summary ? Number(summary.totalCount) : NaN;
  const reportedUnlocked = summary ? Number(summary.unlockedCount) : NaN;
  if (Number.isFinite(reportedTotal) && reportedTotal > 0 && Number.isFinite(reportedUnlocked)) {
    return Math.max(0, Math.round(reportedUnlocked));
  }
  const list = Array.isArray(achievements) ? achievements.filter(Boolean) : [];
  const hasUnlockedField = list.some((item) => Object.prototype.hasOwnProperty.call(item, 'unlocked'));
  if (!hasUnlockedField) {
    return list.length;
  }
  return list.filter((item) => item.unlocked === true).length;
}

// 开发者工具 / 体验版取不到 version 时回落「开发版」，不编造版本号。
function buildVersionLabel(version) {
  const text = String(version || '').trim();
  return text || '开发版';
}

function explainProfileSaveFailure(error, fallbackTitle) {
  const message = String((error && error.message) || (error && error.errMsg) || '').toLowerCase();
  if (message.includes('nickname_required')) {
    return '先填写昵称';
  }
  if (message.includes('nickname_risky')) {
    return '昵称未通过安全校验，请换一个试试';
  }
  return fallbackTitle;
}

function buildProfileShareTitle(data = {}) {
  const user = data.user || null;
  if (user && user.nickName) {
    return `遛遛东澳 | ${user.nickName} 邀你一起逛岛`;
  }

  return '遛遛东澳 | 邀你一起逛岛';
}

Page({
  data: {
    user: null,
    syncing: false,
    checkingAccount: false,
    draftNickName: '',
    draftAvatarUrl: '',
    profileInlineError: '',
    pageMode: 'login',
    detectedUser: null,
    privacyPopup: createDefaultPrivacyPopup(),
    // === M5 新增（契约 §2.1）：画像 / 卡册 / 设置 / 关于四块的状态 ===
    profileView: null,
    questions: [],
    questionnaireVisible: false,
    achievementLoaded: false,
    unlockedCount: 0,
    locationStatus: 'unknown',
    locationStatusText: '正在读取',
    locationHintText: '稍候会自动确认定位权限。',
    versionLabel: '开发版',
    beianNumber: dongaoBeianNumber || '',
    clearingLocalData: false,
  },

  async onShow() {
    await app.ensureUserReady();
    await this.syncPageUser();
    this.refreshProfileView();
    this.hydrateProfileFromCloud();
    this.loadLocationAuthState();
    this.loadVersionInfo();
    await this.loadAchievementCount();
  },

  onShareAppMessage() {
    return {
      title: buildProfileShareTitle(this.data),
      path: '/pages/dongao/dongao',
    };
  },

  onShareTimeline() {
    return {
      title: buildProfileShareTitle(this.data),
      query: '',
    };
  },

  resumePendingNavigation() {
    const target = app.consumePendingNavigation();
    if (!target || !target.url) {
      return false;
    }

    const navigate =
      target.mode === 'switchTab'
        ? wx.switchTab
        : target.mode === 'navigateTo'
          ? wx.navigateTo
          : wx.redirectTo;
    navigate({
      url: target.url,
      fail: () => {
        wx.reLaunch({ url: target.url });
      },
    });
    return true;
  },

  async syncPageUser() {
    const user = app.globalData.user;
    if (user) {
      this.setData({
        user,
        draftNickName: user.nickName || '',
        draftAvatarUrl: user.avatarUrl || '',
        profileInlineError: '',
        pageMode: 'view',
        detectedUser: user,
      });
      return;
    }

    this.setData({
      user: null,
      draftNickName: '',
      draftAvatarUrl: '',
      profileInlineError: '',
      pageMode: 'login',
      detectedUser: null,
    });

    await this.detectExistingAccount();
  },

  async detectExistingAccount() {
    if (this.data.checkingAccount || this.data.user) {
      return;
    }

    this.setData({ checkingAccount: true });
    try {
      const result = await fetchCurrentUser();
      if (result && result.loggedIn && result.user) {
        this.setData({
          draftNickName: result.user.nickName || '',
          draftAvatarUrl: result.user.avatarUrl || '',
          pageMode: 'login',
          detectedUser: result.user,
        });
      } else {
        this.setData({ pageMode: 'register', detectedUser: null });
      }
    } catch (error) {
      this.setData({ pageMode: 'register', detectedUser: null });
    } finally {
      this.setData({ checkingAccount: false });
    }
  },

  handleChooseAvatar(event) {
    const avatarUrl = event.detail && event.detail.avatarUrl ? event.detail.avatarUrl : '';
    if (!avatarUrl) {
      return;
    }
    this.setData({ draftAvatarUrl: avatarUrl });
  },

  handleNickNameInput(event) {
    this.setData({
      draftNickName: event.detail.value || '',
      profileInlineError: '',
    });
  },

  async ensurePersistedAvatar(avatarUrl) {
    const normalized = String(avatarUrl || '').trim();
    if (!normalized) {
      return '';
    }
    if (normalized.startsWith('cloud://') || /^https?:\/\//i.test(normalized)) {
      return normalized;
    }
    return requestUpload(normalized, { kind: 'image' });
  },

  async handleQuickLogin() {
    this.setData({ syncing: true });
    try {
      const result = await fetchCurrentUser();
      const nextUser =
        (result && result.loggedIn && result.user) ||
        this.data.detectedUser ||
        null;
      if (!nextUser) {
        this.setData({ pageMode: 'register', detectedUser: null });
        throw new Error('profile_required');
      }
      const mergedUser = app.setCurrentUser(nextUser);
      this.setData({
        user: mergedUser,
        draftNickName: mergedUser ? mergedUser.nickName : '',
        draftAvatarUrl: mergedUser ? mergedUser.avatarUrl : '',
        pageMode: 'view',
        detectedUser: mergedUser,
      });
      wx.showToast({ title: '登录成功', icon: 'success' });
      setTimeout(() => {
        this.resumePendingNavigation();
      }, 80);
    } catch (error) {
      wx.showToast({
        title: error && error.message === 'profile_required' ? '首次登录先设置资料' : '登录失败',
        icon: 'none',
      });
    } finally {
      this.setData({ syncing: false });
    }
  },

  async handleRegister() {
    this.setData({ syncing: true });
    try {
      await ensurePrivacyAuthorization(this, {
        title: '保存资料前说明',
        content: '昵称与头像将用于保存你的个人足迹，并在同行模式中向受邀队友展示你的身份。',
      });
      const nickName = (this.data.draftNickName || '').trim();
      const avatarUrl = await this.ensurePersistedAvatar(this.data.draftAvatarUrl || '');
      if (!nickName) {
        this.setData({ profileInlineError: '先填写昵称，再保存足迹册身份。' });
        throw new Error('nickname_required');
      }
      const result = await syncUser({
        nickName,
        avatarUrl,
      });
      const mergedUser = app.setCurrentUser(result && result.user ? result.user : {
        nickName,
        avatarUrl,
      });
      this.setData({
        user: mergedUser,
        draftNickName: mergedUser ? mergedUser.nickName : nickName,
        draftAvatarUrl: mergedUser ? mergedUser.avatarUrl : avatarUrl,
        profileInlineError: '',
        pageMode: 'view',
        detectedUser: mergedUser,
      });
      wx.showToast({ title: '登录成功', icon: 'success' });
      setTimeout(() => {
        this.resumePendingNavigation();
      }, 80);
    } catch (error) {
      if (error && error.message === 'privacy_authorization_denied') {
        wx.showToast({ title: '未同意隐私说明，暂时无法保存资料', icon: 'none' });
        return;
      }
      wx.showToast({ title: explainProfileSaveFailure(error, '登录失败'), icon: 'none' });
    } finally {
      this.setData({ syncing: false });
    }
  },

  startEditingProfile() {
    const user = this.data.user;
    this.setData({
      pageMode: 'edit',
      draftNickName: user ? user.nickName || '' : '',
      draftAvatarUrl: user ? user.avatarUrl || '' : '',
      profileInlineError: '',
    });
  },

  enterRegisterMode() {
    this.setData({
      pageMode: 'register',
      draftNickName: '',
      draftAvatarUrl: '',
      profileInlineError: '',
      detectedUser: null,
    });
  },

  async handleSaveProfile() {
    this.setData({ syncing: true });
    try {
      await ensurePrivacyAuthorization(this, {
        title: '保存资料前说明',
        content: '昵称与头像将用于保存你的个人足迹，并在同行模式中向受邀队友展示你的身份。',
      });
      const nickName = (this.data.draftNickName || '').trim();
      const avatarUrl = await this.ensurePersistedAvatar(this.data.draftAvatarUrl || '');
      if (!nickName) {
        this.setData({ profileInlineError: '昵称不能为空。' });
        throw new Error('nickname_required');
      }
      const result = await syncUser({ nickName, avatarUrl });
      const mergedUser = app.setCurrentUser(result && result.user ? result.user : {
        nickName,
        avatarUrl,
      });
      this.setData({
        user: mergedUser,
        draftNickName: mergedUser ? mergedUser.nickName : nickName,
        draftAvatarUrl: mergedUser ? mergedUser.avatarUrl : avatarUrl,
        profileInlineError: '',
        pageMode: 'view',
        detectedUser: mergedUser,
      });
      wx.showToast({ title: '资料已更新', icon: 'success' });
    } catch (error) {
      if (error && error.message === 'privacy_authorization_denied') {
        wx.showToast({ title: '未同意隐私说明，暂时无法保存资料', icon: 'none' });
        return;
      }
      wx.showToast({ title: explainProfileSaveFailure(error, '保存失败'), icon: 'none' });
    } finally {
      this.setData({ syncing: false });
    }
  },

  handleLogout() {
    wx.showModal({
      title: '退出当前账户',
      content: '退出后会暂停自动登录，直到你下次手动点一次登录。',
      success: (res) => {
        if (!res.confirm) {
          return;
        }

        try {
          clearUserStorage();
          markManualLogout();
        } catch (error) {
          // Ignore storage cleanup failure and still reset in-memory user state.
        }

        app.clearCurrentUser();
        this.setData({ user: null, draftNickName: '', draftAvatarUrl: '', profileInlineError: '', pageMode: 'login', detectedUser: null });
        this.detectExistingAccount();
        wx.showToast({ title: '已退出登录', icon: 'success' });
      },
    });
  },

  resetDraftProfile() {
    if (this.data.user) {
      this.setData({
        draftNickName: this.data.user.nickName || '',
        draftAvatarUrl: this.data.user.avatarUrl || '',
        profileInlineError: '',
        pageMode: 'view',
      });
      return;
    }

    this.setData({
      draftNickName: '',
      draftAvatarUrl: '',
      profileInlineError: '',
      pageMode: this.data.detectedUser ? 'login' : 'register',
    });
  },

  clearDraft() {
    app.clearWalkDraft();
    wx.showToast({ title: '草稿已清空', icon: 'success' });
  },

  // === M5：我的画像 ===
  refreshProfileView() {
    const profile = profileLib.readProfile(wx);
    this.setData({ profileView: profileLib.buildProfileView(profile) });
  },

  // 本机画像为空（换手机 / 清缓存）时从云端恢复；恢复失败只当日新用户，不弹错。
  hydrateProfileFromCloud() {
    const local = profileLib.readProfile(wx);
    if (local && local.answeredAt > 0) {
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
      profileLib.writeProfile(wx, merged);
      this.refreshProfileView();
    }).catch(() => {});
  },

  ensureQuestions() {
    if (Array.isArray(this.data.questions) && this.data.questions.length) {
      return this.data.questions;
    }
    const questions = profileLib.getQuestions();
    this.setData({ questions });
    return questions;
  },

  handleOpenQuestionnaire() {
    this.ensureQuestions();
    this.setData({ questionnaireVisible: true });
  },

  // 问卷 finish：空 answers 视作取消（「稍后再说」/整体跳过）；有答案才写回，
  // 且必须把旧画像带进 scoreProfile，保留对话累计的 signals / signalCount。
  handleQuestionnaireFinish(event) {
    this.setData({ questionnaireVisible: false });
    const detail = event && event.detail ? event.detail : {};
    const answers = detail.answers && typeof detail.answers === 'object' ? detail.answers : {};
    const skipped = Array.isArray(detail.skipped) ? detail.skipped : [];
    if (!Object.keys(answers).length) {
      return;
    }
    const currentProfile = profileLib.readProfile(wx);
    const nextProfile = profileLib.scoreProfile(answers, {
      skipped,
      answeredAt: Date.now(),
      profile: currentProfile,
    });
    profileLib.writeProfile(wx, nextProfile);
    saveProfileToCloud(nextProfile);
    this.refreshProfileView();
    wx.showToast({ title: '画像已更新', icon: 'success' });
  },

  // chips 上的 ×：只移除这一条对话偏好；其余字段（含 signalCount）由 utils 保证不变。
  handleRemoveNeed(event) {
    const dataset = event && event.currentTarget && event.currentTarget.dataset ? event.currentTarget.dataset : {};
    const need = String(dataset.need || '').trim();
    const profile = profileLib.readProfile(wx);
    const result = profileLib.removeNeed(profile, need);
    if (!result || !result.changed) {
      return;
    }
    profileLib.writeProfile(wx, result.profile);
    saveProfileToCloud(result.profile);
    this.refreshProfileView();
  },

  // === M5：我的卡册 ===
  async loadAchievementCount() {
    if (!this.data.user) {
      this.setData({ achievementLoaded: false, unlockedCount: 0 });
      return;
    }
    try {
      const result = await listMyAchievements();
      const achievements = result && Array.isArray(result.achievements) ? result.achievements : [];
      const summary = result && result.summary ? result.summary : null;
      this.setData({
        achievementLoaded: true,
        unlockedCount: countUnlockedAchievements(achievements, summary),
      });
    } catch (error) {
      // 拉不到就隐藏数字行：不显示 0，也不挡住其它块。
      this.setData({ achievementLoaded: false, unlockedCount: 0 });
    }
  },

  handleOpenHistory() {
    wx.switchTab({ url: '/pages/history/history' });
  },

  // === M5：设置 ===
  loadLocationAuthState() {
    if (typeof wx.getSetting !== 'function') {
      this.setData(buildLocationAuthView(null));
      return;
    }
    wx.getSetting({
      success: (res) => {
        const authSetting = res && res.authSetting ? res.authSetting : {};
        this.setData(buildLocationAuthView(authSetting['scope.userLocation']));
      },
      fail: () => {
        this.setData(buildLocationAuthView(null));
      },
    });
  },

  handleOpenSetting() {
    if (typeof wx.openSetting !== 'function') {
      wx.showToast({ title: '暂时打不开设置', icon: 'none' });
      return;
    }
    wx.openSetting({
      success: () => {
        this.loadLocationAuthState();
      },
      fail: () => {
        wx.showToast({ title: '暂时打不开设置', icon: 'none' });
      },
    });
  },

  handleOpenFeedback() {
    wx.navigateTo({ url: '/pages/feedback/feedback' });
  },

  // 清除本地数据：先二次确认；确认后只清本机画像与对话，不动账号资料与历史足迹。
  handleClearLocalData() {
    wx.showModal({
      title: '清除本地数据',
      content: '会清掉本机与云端的画像、本机对话记录，清除后重新进小程序要重新做一次小测。账号资料与历史足迹不会删除。',
      confirmText: '清除',
      confirmColor: '#a55449',
      success: (res) => {
        if (!res || !res.confirm) {
          return;
        }
        this.clearLocalData();
      },
    });
  },

  clearLocalData() {
    this.setData({ clearingLocalData: true });
    try {
      profileLib.clearProfile(wx);
      chatLib.clearChatHistory(wx);
      // 云端画像同步清掉，否则下次启动又会被 hydrate 捞回来，用户会觉得"没清干净"。
      clearProfileToCloud();
    } catch (error) {
      // utils 已保证不抛；这里只是兜底，清除失败也不阻断页面刷新。
    }
    this.refreshProfileView();
    this.setData({ clearingLocalData: false });
    wx.showToast({ title: '本地数据已清除', icon: 'success' });
  },

  // === M5：关于 ===
  loadVersionInfo() {
    let version = '';
    try {
      const info = typeof wx.getAccountInfoSync === 'function' ? wx.getAccountInfoSync() : null;
      version = info && info.miniProgram ? info.miniProgram.version : '';
    } catch (error) {
      version = '';
    }
    const versionLabel = buildVersionLabel(version);
    if (versionLabel !== this.data.versionLabel) {
      this.setData({ versionLabel });
    }
  },

  handlePrivacyAgree() {
    resolvePrivacyAuthorization(this);
  },

  handlePrivacyReject() {
    rejectPrivacyAuthorization(this);
  },

  handleOpenPrivacyContract() {
    openPrivacyContract().catch(() => {
      wx.showToast({ title: '暂时无法打开隐私指引', icon: 'none' });
    });
  },
});

// 仅供 node 自检消费（scripts/verify_dongao_profile_page.js）；小程序运行时不读这个导出。
module.exports = {
  buildLocationAuthView,
  countUnlockedAchievements,
  buildVersionLabel,
};
