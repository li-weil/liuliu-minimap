// 双入口共用的「遛遛」对话面板。
// - entry="tab"：pages/chat 内联卡片，无遮罩、无关闭按钮。
// - entry="mission"：record 页底部浮层，固定遮罩 + 底部面板 + 关闭按钮 + 打开时锁滚动。
// 消息区 / 输入区 / 发送态只有一份（wxml 里用 template 复用），差异只在布局和 context。
// 契约：.tmp/m3-contract.md §3.5。纯逻辑在 utils/dongao-chat.js，网络只在 services/chat.js。
const chatLib = require('../../utils/dongao-chat');
const { askDongao } = require('../../services/chat');

const ERROR_TEXT = '岛上信号有点弱，再试一次';
const DEFAULT_LIMIT = 60;
const PLACEHOLDERS = {
  tab: '问问船班、吃饭、怎么走…',
  mission: '问问这一站…',
};

function buildRateTip(limit) {
  const total = Number(limit) > 0 ? Math.round(Number(limit)) : DEFAULT_LIMIT;
  return '今天已经聊满 ' + total + ' 次，明天再来找遛遛';
}

function createPanelState() {
  return {
    entry: 'tab',
    contextLabel: '',
    messages: [],
    draft: '',
    canSend: false,
    sending: false,
    errorText: '',
    rateLimited: false,
    rateTip: '',
    examples: chatLib.buildExampleQuestions('tab'),
    showExamples: true,
    lastReplyLabel: '',
    scrollIntoView: '',
    maxInputChars: chatLib.MAX_INPUT_CHARS,
    placeholder: PLACEHOLDERS.tab,
  };
}

Component({
  properties: {
    // mission 入口用；tab 入口恒为 true（tab 形态看到 entry 就直接渲染）。
    visible: {
      type: Boolean,
      value: false,
    },
    entry: {
      type: String,
      value: 'tab',
    },
    spotName: {
      type: String,
      value: '',
    },
    mission: {
      type: String,
      value: '',
    },
    // 配置关闭时置 true：面板整体不渲染，页面自己显示兜底卡片 / 不显示浮标。
    disabled: {
      type: Boolean,
      value: false,
    },
  },

  data: {
    panel: createPanelState(),
  },

  observers: {
    entry(value) {
      this.applyEntry(value);
      this.applyContextLabel(value);
    },
    spotName() {
      this.applyContextLabel();
    },
    mission() {
      this.applyContextLabel();
    },
    visible(value) {
      if (!value) {
        return;
      }
      // 浮层是 wx:if 重建的：先把 scroll-into-view 清空，再设回最后一条，
      // 属性真正发生两次变化，scroll-view 才会在重新挂载后滚到底。
      this.setData({ 'panel.scrollIntoView': '' }, () => {
        this.scrollToBottom();
      });
    },
  },

  lifetimes: {
    attached() {
      this._storage = null;
      this._conversationId = '';
      this.applyEntry(this.data.entry);
      this.applyContextLabel();
      this.loadHistory();
    },
  },

  methods: {
    // wx 的同步读写包成契约要求的三件套，方便把 storage 换成假对象做单测。
    getStorage() {
      if (!this._storage) {
        this._storage = {
          getStorageSync: (key) => wx.getStorageSync(key),
          setStorageSync: (key, value) => wx.setStorageSync(key, value),
        };
      }
      return this._storage;
    },

    ensureConversationId() {
      if (!this._conversationId) {
        this._conversationId = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      }
      return this._conversationId;
    },

    applyEntry(entry) {
      const resolved = entry === 'mission' ? 'mission' : 'tab';
      this.setData({
        'panel.entry': resolved,
        'panel.examples': chatLib.buildExampleQuestions(resolved),
        'panel.placeholder': PLACEHOLDERS[resolved],
      });
    },

    // mission 入口把当前点位 / 当前任务摆到标题下，让用户知道在问哪一站。
    applyContextLabel(entry) {
      const resolved = entry === 'mission' || entry === 'tab'
        ? entry
        : (this.data.entry === 'mission' ? 'mission' : 'tab');
      let label = '';
      if (resolved === 'mission') {
        const spotName = String(this.data.spotName || '').trim();
        const mission = String(this.data.mission || '').trim();
        if (mission) {
          label = spotName ? spotName + ' · ' + mission : mission;
        } else {
          label = spotName;
        }
      }
      this.setData({ 'panel.contextLabel': label });
    },

    loadHistory() {
      const messages = chatLib.readHistory(this.getStorage());
      this.setData({
        'panel.messages': messages,
        'panel.showExamples': messages.length <= 1,
      }, () => {
        this.scrollToBottom();
      });
    },

    scrollToBottom() {
      const messages = this.data.panel.messages || [];
      const last = messages[messages.length - 1];
      if (!last) {
        return;
      }
      this.setData({ 'panel.scrollIntoView': 'msg-' + last.id });
    },

    onInput(event) {
      const value = String((event.detail && event.detail.value) || '');
      const draft = value.slice(0, chatLib.MAX_INPUT_CHARS);
      this.setData({
        'panel.draft': draft,
        'panel.canSend': !!draft.trim() && !this.data.panel.sending,
      });
    },

    onSend() {
      this.submitMessage(this.data.panel.draft);
    },

    onExampleTap(event) {
      const dataset = event.currentTarget && event.currentTarget.dataset ? event.currentTarget.dataset : {};
      this.submitMessage(dataset.question);
    },

    onClose() {
      this.triggerEvent('close');
    },

    // catchtouchmove 的空处理器：mission 打开时把页面滚动锁住。
    noop() {},

    // 请求上下文：entry 原样传 tab / mission；点位与任务直接来自属性，为空就传空串。
    buildContext() {
      const entry = this.data.entry === 'mission' ? 'mission' : 'tab';
      const context = {
        entry: entry,
        spotName: String(this.data.spotName || '').trim(),
        mission: String(this.data.mission || '').trim(),
      };
      // 没答过问卷就不传画像，避免把默认值当成真实偏好喂给模型。
      const profile = chatLib.readProfile(this.getStorage());
      if (profile && profile.answeredAt > 0) {
        context.profile = {
          primary: profile.primary,
          needs: Array.isArray(profile.needs) ? profile.needs.slice(0, 2) : [],
          energy: profile.energy,
          duration: profile.duration,
        };
      }
      return context;
    },

    submitMessage(rawText) {
      const content = String(rawText || '').trim().slice(0, chatLib.MAX_INPUT_CHARS);
      const panel = this.data.panel;
      if (!content || panel.sending || this.data.disabled) {
        return;
      }
      const storage = this.getStorage();
      const historyBefore = panel.messages;
      const previousDraft = String(panel.draft || '');
      const nextMessages = chatLib.appendMessage(historyBefore, { role: 'user', content: content });
      chatLib.writeHistory(storage, nextMessages);
      const last = nextMessages[nextMessages.length - 1];
      this.setData({
        'panel.messages': nextMessages,
        'panel.draft': '',
        'panel.canSend': false,
        'panel.sending': true,
        'panel.errorText': '',
        'panel.rateLimited': false,
        'panel.rateTip': '',
        'panel.lastReplyLabel': '',
        'panel.showExamples': false,
        'panel.scrollIntoView': last ? 'msg-' + last.id : '',
      }, () => {
        this.scrollToBottom();
      });
      askDongao({
        conversationId: this.ensureConversationId(),
        messages: chatLib.buildRequestMessages(nextMessages),
        context: this.buildContext(),
      }).then((reply) => {
        this.applyReply(storage, reply);
      }).catch(() => {
        this.handleSendFailure(storage, historyBefore, previousDraft || content);
      });
    },

    // 失败回滚：把这条还没答上的提问收回到输入框，重试不会在历史里留重复问题。
    handleSendFailure(storage, historyBefore, fallbackDraft) {
      const messages = Array.isArray(historyBefore) ? historyBefore : [];
      chatLib.writeHistory(storage, messages);
      const draft = String(this.data.panel.draft || '') || fallbackDraft;
      const last = messages[messages.length - 1];
      this.setData({
        'panel.messages': messages,
        'panel.draft': draft,
        'panel.sending': false,
        'panel.canSend': !!draft.trim(),
        'panel.errorText': ERROR_TEXT,
        'panel.showExamples': messages.length <= 1,
        'panel.scrollIntoView': last ? 'msg-' + last.id : '',
      });
    },

    applyReply(storage, reply) {
      const safe = reply && typeof reply === 'object' ? reply : {};
      const answer = String(safe.reply || '').trim();
      const panel = this.data.panel;
      const nextMessages = answer
        ? chatLib.appendMessage(panel.messages, { role: 'assistant', content: answer })
        : panel.messages;
      if (answer) {
        chatLib.writeHistory(storage, nextMessages);
      }
      // 画像只在组件内部统一写回：tab / mission 两个入口行为一致，页面不需要知道。
      const applied = chatLib.applyReplySignal(storage, safe);
      const draft = String(panel.draft || '');
      const last = nextMessages[nextMessages.length - 1];
      this.setData({
        'panel.messages': nextMessages,
        'panel.sending': false,
        'panel.canSend': !!draft.trim(),
        'panel.errorText': answer ? '' : ERROR_TEXT,
        'panel.rateLimited': !!safe.rateLimited,
        'panel.rateTip': safe.rateLimited ? buildRateTip(safe.limit) : '',
        'panel.lastReplyLabel': answer ? chatLib.formatConfidence(safe.confidence) : '',
        'panel.showExamples': false,
        'panel.scrollIntoView': last ? 'msg-' + last.id : panel.scrollIntoView,
      });
      this.triggerEvent('sendcomplete', {
        reply: safe,
        signal: safe.signal || null,
        changedProfile: applied.changed ? applied.profile : null,
      });
    },
  },
});
