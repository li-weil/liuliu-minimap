// 「遛遛」对话纯逻辑：消息清洗、请求裁剪、欢迎语、示例问题、本地会话与画像信号。
// 契约：.tmp/m3-contract.md §3.4。存储一律通过注入的 { getStorageSync, setStorageSync } 适配器读写，
// 所以本模块在 node 里可以直接 require 单测，不依赖 wx / Page / Component。
// 画像累计规则复用 utils/dongao-profile.js 的 applyChatSignal（单次 +1、单项上限 5、累计 ≥3 才进 needs）。
const profileLib = require('./dongao-profile');

const CHAT_STORAGE_KEY = 'dongao_chat_v1';
const MAX_STORED_MESSAGES = 30;
const MAX_REQUEST_MESSAGES = 8;
const MAX_INPUT_CHARS = 120;
// 单条存储内容上限：用户输入 ≤120 字、模型回复 tab ≤160 字 / mission ≤80 字，
// 400 字够放一条 160 字回复加历史脏数据，又不让一条坏字段把 storage 撑大。
const MAX_STORED_CONTENT_CHARS = 400;
// IP 口径：欢迎语由「遛遛」自己开口，只说岛上能问什么；不自称朋友/伙伴，不写陪聊、陪伴。
const WELCOME_TEXT = '我是遛遛，岛上的船、路和吃的，都可以问我。';
const ROLE_USER = 'user';
const ROLE_ASSISTANT = 'assistant';

const EXAMPLE_QUESTIONS = {
  tab: ['几点有船能上岛', '岛上怎么坐观光车', '日落几点最好看'],
  mission: ['这个点有什么讲究', '附近还有什么值得去', '现在去还来得及吗'],
};

let messageSeq = 0;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// 消息 id 只在本地做列表 key / scroll-into-view 锚点，不上传、不落库。
// 用递增序号兜底，保证同一毫秒内连续创建也不会重复。
function createMessageId(at) {
  messageSeq += 1;
  const stamp = Math.round(Number.isFinite(at) && at > 0 ? at : Date.now());
  return 'm' + stamp.toString(36) + '_' + messageSeq;
}

function createWelcomeMessage() {
  const at = Date.now();
  return {
    id: createMessageId(at),
    role: ROLE_ASSISTANT,
    content: WELCOME_TEXT,
    at,
  };
}

// storage 里理论上存数组；历史上可能被写成 JSON 字符串，这里一并兼容。
function parseStoredMessages(raw) {
  if (typeof raw !== 'string') {
    return raw;
  }
  const text = raw.trim();
  if (!text) {
    return [];
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    return [];
  }
}

// 脏 storage 清洗：role 白名单、content 截断、去重 id；非法条目直接丢弃。
function normalizeMessages(raw) {
  const source = parseStoredMessages(raw);
  const list = Array.isArray(source) ? source : [];
  const seen = Object.create(null);
  const messages = [];
  list.forEach((item) => {
    if (!isPlainObject(item)) {
      return;
    }
    const role = item.role === ROLE_USER
      ? ROLE_USER
      : (item.role === ROLE_ASSISTANT ? ROLE_ASSISTANT : '');
    if (!role) {
      return;
    }
    const content = (typeof item.content === 'string' ? item.content : '')
      .trim()
      .slice(0, MAX_STORED_CONTENT_CHARS);
    if (!content) {
      return;
    }
    const at = Number.isFinite(item.at) && item.at > 0 ? Math.round(item.at) : Date.now();
    let id = String(item.id === undefined || item.id === null ? '' : item.id).trim();
    if (!id || seen[id]) {
      id = createMessageId(at);
      while (seen[id]) {
        id = createMessageId(at);
      }
    }
    seen[id] = true;
    messages.push({ id, role, content, at });
  });
  if (messages.length > MAX_STORED_MESSAGES) {
    return messages.slice(messages.length - MAX_STORED_MESSAGES);
  }
  return messages;
}

// 追加一条消息并按 MAX_STORED_MESSAGES 裁剪；不就地修改入参。
function appendMessage(messages, message) {
  const list = normalizeMessages(messages);
  const addition = normalizeMessages([message]);
  if (!addition.length) {
    return list;
  }
  return normalizeMessages(list.concat(addition));
}

// 上行只带 role / content，最多 8 条：服务端还会再截断一次，这里先收敛。
function buildRequestMessages(messages) {
  const list = normalizeMessages(messages);
  const start = Math.max(0, list.length - MAX_REQUEST_MESSAGES);
  return list.slice(start).map((item) => ({ role: item.role, content: item.content }));
}

function formatConfidence(confidence) {
  if (confidence === 'high') {
    return '有据可查';
  }
  if (confidence === 'medium') {
    return '大概知道';
  }
  return '不太确定';
}

function buildExampleQuestions(entry) {
  const list = EXAMPLE_QUESTIONS[entry] || EXAMPLE_QUESTIONS.tab;
  return list.slice();
}

function readStorageValue(storage, key) {
  if (!storage || typeof storage.getStorageSync !== 'function') {
    return null;
  }
  try {
    return storage.getStorageSync(key);
  } catch (error) {
    return null;
  }
}

// 没有历史时给一条欢迎语，保证首屏永远有内容；空会话不立刻写盘。
function readHistory(storage) {
  const messages = normalizeMessages(readStorageValue(storage, CHAT_STORAGE_KEY));
  if (messages.length) {
    return messages;
  }
  return [createWelcomeMessage()];
}

function writeHistory(storage, messages) {
  const normalized = normalizeMessages(messages);
  if (storage && typeof storage.setStorageSync === 'function') {
    try {
      storage.setStorageSync(CHAT_STORAGE_KEY, normalized);
    } catch (error) {
      // 本地存不下不阻断对话：这次会话仍在内存里。
    }
  }
  return normalized;
}

// 清除本地会话：设置页「清除本地数据」要和画像一起清，失败返回 false 但不抛。
function clearChatHistory(storage) {
  if (!storage || typeof storage.removeStorageSync !== 'function') {
    return false;
  }
  try {
    storage.removeStorageSync(CHAT_STORAGE_KEY);
    return true;
  } catch (error) {
    return false;
  }
}

// 画像只读：清理口径统一交给 dongao-profile.sanitizeProfile，不在这里重复实现。
function readProfile(storage) {
  try {
    return profileLib.sanitizeProfile(readStorageValue(storage, profileLib.PROFILE_STORAGE_KEY));
  } catch (error) {
    return profileLib.createEmptyProfile();
  }
}

// 模型返回的 signal 只做偏好累计：delta 固定 1，客群维度一律不动。
function applyReplySignal(storage, reply) {
  const profile = readProfile(storage);
  const rawSignal = isPlainObject(reply) ? reply.signal : null;
  const signal = isPlainObject(rawSignal) && rawSignal.need
    ? { need: rawSignal.need, delta: 1 }
    : null;
  const applied = profileLib.applyChatSignal(profile, signal);
  if (!applied.changed) {
    return { changed: false, profile: profile };
  }
  if (storage && typeof storage.setStorageSync === 'function') {
    try {
      storage.setStorageSync(profileLib.PROFILE_STORAGE_KEY, applied.profile);
    } catch (error) {
      // 画像写不进去只影响下次推荐，不影响这次回答。
    }
  }
  return { changed: true, profile: applied.profile };
}

module.exports = {
  CHAT_STORAGE_KEY,
  MAX_STORED_MESSAGES,
  MAX_REQUEST_MESSAGES,
  MAX_INPUT_CHARS,
  createWelcomeMessage,
  normalizeMessages,
  appendMessage,
  buildRequestMessages,
  formatConfidence,
  buildExampleQuestions,
  readHistory,
  writeHistory,
  clearChatHistory,
  readProfile,
  applyReplySignal,
};
