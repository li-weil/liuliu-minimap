// 「遛遛」对话服务层：只做入参收敛，路由仍交给 services/api.js（dongaoChat 只有云开发分支）。
// 契约：.tmp/m3-contract.md §1.1 / §3.3。
const { callApi } = require('./api');

const MAX_REQUEST_MESSAGES = 8;
const MAX_MESSAGE_CHARS = 240;
const MAX_CONVERSATION_ID_CHARS = 64;
const MAX_SPOT_NAME_CHARS = 40;
const MAX_MISSION_CHARS = 120;

// 上行消息只保留 { role, content }；非法 role 丢掉，空内容丢掉，最后 8 条才发。
function normalizeRequestMessages(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const normalized = [];
  list.forEach((item) => {
    const role = item && item.role === 'assistant'
      ? 'assistant'
      : (item && item.role === 'user' ? 'user' : '');
    const content = String((item && item.content) || '').trim().slice(0, MAX_MESSAGE_CHARS);
    if (!role || !content) {
      return;
    }
    normalized.push({ role: role, content: content });
  });
  return normalized.slice(-MAX_REQUEST_MESSAGES);
}

// context 按契约 §1.1 组装：entry 原样保留 tab / mission，点位与任务为空就传空串。
function buildContext(context) {
  const source = context && typeof context === 'object' ? context : {};
  const payload = {
    entry: source.entry === 'mission' ? 'mission' : 'tab',
    spotName: String(source.spotName || '').trim().slice(0, MAX_SPOT_NAME_CHARS),
    mission: String(source.mission || '').trim().slice(0, MAX_MISSION_CHARS),
    now: Number.isFinite(source.now) && source.now > 0 ? Math.round(source.now) : Date.now(),
  };
  if (source.profile && typeof source.profile === 'object') {
    payload.profile = source.profile;
  }
  return payload;
}

function askDongao(options = {}) {
  const payload = {
    conversationId: String(options.conversationId || '').slice(0, MAX_CONVERSATION_ID_CHARS),
    messages: normalizeRequestMessages(options.messages),
    context: buildContext(options.context),
  };
  return callApi('dongaoChat', payload);
}

module.exports = {
  askDongao,
};
