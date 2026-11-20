'use strict';

// 东澳岛 AI 对话云函数「遛遛」：知识库检索（L0/L1/L2 + 环境 + 守则）+ 模型对话 + 兜底 + 限流 + 内容安全。
// 口径：.tmp/m3-contract.md §1 / §1.6。任何分支都返回 { reply, confidence, signal, sources, fallback, provider, model }，
// 绝不把错误码抛给用户：模型失败 / 超时 / 无能力时直接用 kb.buildFallbackReply 答。

const cloud = require('wx-server-sdk');
const fileConfig = require('./config');
const kb = require('./kb');
const llm = require('./llm');
const corpusFull = require('./corpus-full');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV, timeout: 60000 });
const db = cloud.database();

const CLOUD_FILE_ROOT = 'cloud://cloud1-2gdui7md5af99e5c.636c-cloud1-2gdui7md5af99e5c-1418723303/';
const CACHE_TTL_MS = 5 * 60 * 1000;
const DAILY_LIMIT = 60;
// 全量语料模式（demo）：默认开；设 DONGAO_CHAT_FULL_CORPUS=0 回滚到关键词切片检索。
const FULL_CORPUS = String(process.env.DONGAO_CHAT_FULL_CORPUS || '1') !== '0';
const MAX_REQUEST_MESSAGES = 8;
const MAX_MESSAGE_CHARS = 2000;
const MAX_SEC_CHECK_CHARS = 2000;
const MAX_L1_SPOT_LOADS = 4;

const REQUEST_TIMEOUT_MS = (function () {
  const value = Number(process.env.DONGAO_CHAT_TIMEOUT_MS || fileConfig.timeoutMs || 12000);
  return Number.isFinite(value) && value > 0 ? value : 12000;
})();

const GUIDANCE_REPLY = '想问我点什么？比如几点有船、岛上怎么走、哪里好看好拍…';
const SAFE_REPLY = '这个我不太方便聊，我们聊东澳岛怎么玩吧。';
const RATE_LIMIT_REPLY = '今天的聊天次数用完啦，明天再来找我；也可以先去看看推荐点位。';

const corpusIndexCache = { data: null, ts: 0 };
const islandCache = { data: null, ts: 0 };
const spotCorpusCache = Object.create(null);

function isCacheFresh(entry) {
  return !!entry && (Date.now() - entry.ts) < CACHE_TTL_MS;
}

async function loadFile(fileID) {
  try {
    const res = await cloud.downloadFile({ fileID: fileID });
    const text = res.fileContent.toString('utf-8');
    if (/\.json$/i.test(fileID)) return JSON.parse(text);
    return text;
  } catch (error) {
    console.warn('[dongaoChat] load failed: ' + fileID, error && error.message);
    return null;
  }
}

async function loadCorpusIndex() {
  if (isCacheFresh(corpusIndexCache)) return corpusIndexCache.data;
  const data = await loadFile(CLOUD_FILE_ROOT + 'dongao-corpus/_index.json');
  if (!data || typeof data !== 'object') return null;
  corpusIndexCache.data = data;
  corpusIndexCache.ts = Date.now();
  return data;
}

async function loadIslandCorpus() {
  if (isCacheFresh(islandCache)) return islandCache.data;
  const data = await loadFile(CLOUD_FILE_ROOT + 'dongao-corpus/_island.json');
  if (!data || typeof data !== 'object') return null;
  islandCache.data = data;
  islandCache.ts = Date.now();
  return data;
}

async function loadSpotCorpus(name) {
  if (!name) return null;
  const cached = spotCorpusCache[name];
  if (isCacheFresh(cached)) return cached.data;
  const data = await loadFile(CLOUD_FILE_ROOT + 'dongao-corpus/' + name + '.json');
  if (!data || typeof data !== 'object') return null;
  spotCorpusCache[name] = { data: data, ts: Date.now() };
  return data;
}

async function loadCorpus(question, contextSpotName) {
  const index = await loadCorpusIndex();
  const entities = kb.extractEntities(question, index);
  const requestedNames = [];
  if (contextSpotName) requestedNames.push(contextSpotName);
  entities.spots.forEach(function (name) {
    if (requestedNames.indexOf(name) < 0) requestedNames.push(name);
  });
  const namesToLoad = requestedNames.slice(0, MAX_L1_SPOT_LOADS);
  const loaded = await Promise.all([
    loadIslandCorpus(),
    loadFile(CLOUD_FILE_ROOT + 'dongao-data/weather.json'),
    loadFile(CLOUD_FILE_ROOT + 'dongao-data/tide.json'),
    loadFile(CLOUD_FILE_ROOT + 'dongao-data/guide.md'),
  ].concat(namesToLoad.map(function (name) { return loadSpotCorpus(name); })));

  const spotProfiles = {};
  for (let i = 0; i < namesToLoad.length; i += 1) {
    const profile = loaded[4 + i];
    if (profile && typeof profile === 'object') spotProfiles[namesToLoad[i]] = profile;
  }
  return {
    index: index,
    island: loaded[0] || null,
    weather: loaded[1] || null,
    tide: loaded[2] || null,
    guideText: typeof loaded[3] === 'string' ? loaded[3] : '',
    spotProfiles: spotProfiles,
  };
}

// === 云端画像兜底（M1：画像上云后，客户端没带画像时按 OPENID 读一次） ===
// 只读 userProfiles，7 天内有效；集合不存在 / 无权限一律静默降级，不影响回答。
const PROFILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function loadCloudProfile(openid) {
  if (!openid) return null;
  try {
    const res = await db.collection('userProfiles').where({ _openid: openid }).limit(1).get();
    const doc = res && res.data && res.data[0];
    if (!doc) return null;
    const answeredAt = Number(doc.answeredAt) || 0;
    if (!answeredAt || Date.now() - answeredAt > PROFILE_TTL_MS) return null;
    return doc;
  } catch (error) {
    console.warn('[dongaoChat] cloud profile skipped:', error && error.message);
    return null;
  }
}

// === 限流：users 集合按天计数（_id = openid，与 syncUser 一致），日期用中国时区 ===

function pad2(value) {
  return String(value).padStart(2, '0');
}

function getChinaDateString() {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return now.getUTCFullYear() + '-' + pad2(now.getUTCMonth() + 1) + '-' + pad2(now.getUTCDate());
}

async function consumeDailyQuota(openid) {
  const collection = db.collection('users');
  const today = getChinaDateString();
  let doc = null;
  try {
    const res = await collection.doc(openid).get();
    doc = res && res.data ? res.data : null;
  } catch (error) {
    doc = null;
  }
  const stored = doc && doc.dongaoChat && typeof doc.dongaoChat === 'object' ? doc.dongaoChat : null;
  const sameDay = !!stored && stored.date === today;
  const count = sameDay && Number.isFinite(Number(stored.count))
    ? Math.max(0, Math.floor(Number(stored.count)))
    : 0;
  if (count >= DAILY_LIMIT) {
    return { allowed: false, used: count + 1, limit: DAILY_LIMIT };
  }
  const used = count + 1;
  const next = { date: today, count: used };
  try {
    if (doc) {
      await collection.doc(openid).update({ data: { dongaoChat: next } });
    } else {
      await collection.doc(openid).set({ data: { openid: openid, dongaoChat: next } });
    }
  } catch (error) {
    // 写库失败不阻断回答（合同 §1.3）
    console.warn('[dongaoChat] quota write failed:', error && error.message);
  }
  return { allowed: true, used: used, limit: DAILY_LIMIT };
}

// === 内容安全（口径同 syncUser：接口缺失 / scope 不支持时跳过，不因安全接口不可用打死对话） ===

function isContentSecurityRejected(error) {
  const message = String((error && error.message) || (error && error.errMsg) || '').toLowerCase();
  return (
    message.indexOf('risky') > -1 ||
    message.indexOf('content violate') > -1 ||
    message.indexOf('content security') > -1 ||
    message.indexOf('msgseccheck') > -1 ||
    message.indexOf('errcode: 87014') > -1 ||
    message.indexOf('errcode:87014') > -1
  );
}

function shouldSkipCloudSecurity(error) {
  const message = String((error && error.message) || (error && error.errMsg) || '').toLowerCase();
  return (
    message.indexOf('msgseccheck is not a function') > -1 ||
    message.indexOf('openapi') > -1 ||
    message.indexOf('api unsupported') > -1 ||
    message.indexOf('invalid scope') > -1 ||
    message.indexOf('not available') > -1
  );
}

async function isContentSafe(content) {
  const text = String(content || '').trim();
  if (!text) return true;
  if (!(cloud.openapi && cloud.openapi.security && typeof cloud.openapi.security.msgSecCheck === 'function')) {
    return true;
  }
  try {
    await cloud.openapi.security.msgSecCheck({ content: text.slice(0, MAX_SEC_CHECK_CHARS) });
    return true;
  } catch (error) {
    // 先判"接口不可用"：接口不存在 / scope 不支持时跳过，不能把对话打死（合同 §1.4）。
    // 注意 "msgSecCheck is not a function" 里也含 msgseccheck 字样，必须先于风险判定。
    if (shouldSkipCloudSecurity(error)) {
      console.warn('[dongaoChat] msgSecCheck unavailable, skipped:', error && error.message);
      return true;
    }
    if (isContentSecurityRejected(error)) return false;
    // 安全接口未知异常：跳过检查而不是拒绝回答
    console.warn('[dongaoChat] msgSecCheck skipped:', error && error.message);
    return true;
  }
}

// === 入参清洗 ===

function normalizeInput(event) {
  const source = event && typeof event === 'object' ? event : {};
  const messages = [];
  const rawMessages = Array.isArray(source.messages) ? source.messages : [];
  rawMessages.forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    const role = item.role === 'user' ? 'user' : (item.role === 'assistant' ? 'assistant' : '');
    if (!role) return;
    const content = typeof item.content === 'string' ? item.content.trim().slice(0, MAX_MESSAGE_CHARS) : '';
    if (!content) return;
    messages.push({ role: role, content: content });
  });
  const trimmed = messages.slice(-MAX_REQUEST_MESSAGES);
  let question = '';
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    if (trimmed[i].role === 'user') {
      question = trimmed[i].content;
      break;
    }
  }
  const rawContext = source.context && typeof source.context === 'object' ? source.context : {};
  // spotName 会拼进云存储路径，去掉斜杠与 .. 防止读到别的文件（点位名本身不含这两个字符）
  const rawSpotName = typeof rawContext.spotName === 'string' ? rawContext.spotName : '';
  const context = {
    entry: rawContext.entry === 'mission' ? 'mission' : 'tab',
    spotName: rawSpotName.replace(/[\\/]/g, '').replace(/\.{2,}/g, '').trim().slice(0, 40),
    mission: typeof rawContext.mission === 'string' ? rawContext.mission.trim().slice(0, 200) : '',
    profile: kb.normalizeProfile(rawContext.profile),
    now: Number.isFinite(rawContext.now) ? rawContext.now : 0,
  };
  return { messages: trimmed, question: question, context: context };
}

// === 出参统一收口：任何分支都带齐必填字段 ===

// 回复长度按入口收口：entry=mission 80 字，其余（tab）160 字；上限只在 kb.resolveReplyLimit 一处定义。
function buildResult(reply, extras) {
  const extra = extras || {};
  const replyLimit = Number.isFinite(extra.replyLimit) && extra.replyLimit > 0
    ? extra.replyLimit
    : kb.resolveReplyLimit(extra.entry);
  const signal = extra.signal && extra.signal.need ? { need: extra.signal.need, delta: 1 } : null;
  const result = {
    reply: String(reply === undefined || reply === null ? '' : reply).slice(0, replyLimit),
    confidence: ['high', 'medium', 'low'].indexOf(extra.confidence) > -1 ? extra.confidence : 'low',
    signal: signal,
    sources: Array.isArray(extra.sources) ? extra.sources.slice(0, 4) : [],
    fallback: !!extra.fallback,
    provider: typeof extra.provider === 'string' ? extra.provider : '',
    model: typeof extra.model === 'string' ? extra.model : '',
    limit: DAILY_LIMIT,
  };
  if (extra.rateLimited) result.rateLimited = true;
  if (Number.isFinite(extra.used)) result.used = extra.used;
  return result;
}

exports.main = async function main(event) {
  let used = null;
  // 缺省入口按 tab；normalizeInput 会把 event.context.entry 收敛成 tab / mission。
  let entry = 'tab';
  try {
    const wxContext = cloud.getWXContext() || {};
    const openid = String(wxContext.OPENID || '').trim();
    const input = normalizeInput(event);
    entry = input.context.entry;

    // 客户端没带画像（还没答过题 / 换设备后本地为空）：按 OPENID 从云端补一次。
    if (!input.context.profile && openid) {
      const cloudProfile = await loadCloudProfile(openid);
      input.context.profile = kb.normalizeProfile(cloudProfile);
    }

    // 空消息：给一句引导，不限流、不调模型（合同 §1.2）
    if (!input.question) {
      return buildResult(GUIDANCE_REPLY, { entry: entry, confidence: 'low', fallback: false, provider: 'none' });
    }

    // 限流：无 OPENID（控制台 / CLI 调用）跳过
    if (openid) {
      const quota = await consumeDailyQuota(openid);
      if (!quota.allowed) {
        return buildResult(RATE_LIMIT_REPLY, {
          entry: entry,
          confidence: 'low',
          fallback: false,
          provider: 'none',
          rateLimited: true,
          used: quota.used,
        });
      }
      used = quota.used;
    }

    // 用户输入先过内容安全
    const inputSafe = await isContentSafe(input.question);
    if (!inputSafe) {
      return buildResult(SAFE_REPLY, { entry: entry, confidence: 'low', fallback: true, provider: 'none', used: used });
    }

    // 知识库检索 + 上下文拼装
    const corpus = await loadCorpus(input.question, input.context.spotName);
    const context = kb.buildContext({
      question: input.question,
      index: corpus.index,
      island: corpus.island,
      spotProfiles: corpus.spotProfiles,
      weather: corpus.weather,
      tide: corpus.tide,
      guideText: corpus.guideText,
      now: Date.now(),
      spotName: input.context.spotName,
    });
    // gap 口径（船班 / 厕所 / 应急专线）回答是"没收录 + 给下一步"，命中 L0 也要降一档，
    // 否则 UI 会出现"我说不准"配"有据可查"的自相矛盾。
    const confidence = kb.resolveConfidence(context.hit, context.gaps);
    const signal = kb.detectSignal(input.question);

    // 模型：云开发 AI 优先，DeepSeek 直连只在 env 显式开启时进顺序（llm.js 内部降级）
    const history = input.messages.length && input.messages[input.messages.length - 1].role === 'user'
      ? input.messages.slice(0, -1)
      : input.messages;
    const prompt = FULL_CORPUS
      ? kb.buildFullPrompt({
          question: input.question,
          corpusText: corpusFull.text,
          envText: kb.buildEnvironmentText(corpus.weather, corpus.tide, Date.now()),
          messages: history,
          profile: input.context.profile,
          entry: input.context.entry,
          spotName: input.context.spotName,
          mission: input.context.mission,
        })
      : kb.buildPrompt({
          question: input.question,
          context: context,
          messages: history,
          profile: input.context.profile,
          entry: input.context.entry,
          spotName: input.context.spotName,
          mission: input.context.mission,
        });
    const replyLimit = Number.isFinite(prompt.replyLimit) && prompt.replyLimit > 0
      ? prompt.replyLimit
      : kb.resolveReplyLimit(entry);
    const llmStartedAt = Date.now();
    const llmResult = await llm.generate({
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    // 计时日志：全量语料把输入从 ~1k 拉到 ~6k 字，需要看住「输入 / 输出」各占多少延迟。
    console.log(
      '[dongaoChat] llm provider=' + (llmResult && llmResult.provider) +
      ' model=' + (llmResult && llmResult.model) +
      ' ms=' + (Date.now() - llmStartedAt) +
      ' promptChars=' + prompt.userPrompt.length +
      ' plan=' + (prompt.plan === true) +
      ' replyChars=' + String((llmResult && llmResult.text) || '').length +
      ' usage=' + JSON.stringify((llmResult && llmResult.usage) || null)
    );
    if (llmResult && llmResult.text) {
      let replyText = String(llmResult.text).trim();
      // DeepSeek 直连分支保留 JSON 容错；云开发分支按纯文本处理
      if (llmResult.provider === 'deepseek') {
        const parsed = kb.parseModelReply(replyText, entry);
        if (parsed) replyText = parsed.reply;
      }
      replyText = kb.sanitizeReply(replyText, entry, replyLimit);
      if (replyText) {
        const replySafe = await isContentSafe(replyText);
        if (replySafe) {
          // 全量语料模式没有「命中了哪一层」的概念：改看回复有没有落到语料的点位/片区上，
          // 命到实体才算 high；讲到船班/厕所/电话这类缺口时再降一档（沿用 resolveConfidence）。
          let usedConfidence = confidence;
          let usedSources = context.sources;
          if (FULL_CORPUS) {
            const cited = kb.extractEntities(replyText, corpus.index);
            const asked = kb.extractEntities(input.question, corpus.index);
            const replyNames = cited.spots.concat(cited.areas);
            // 记录页浮层是「人就在这个点位」的场景，当前点位算作答里说到的点。
            const missionSpot = String(input.context.spotName || '').trim();
            if (missionSpot && replyNames.indexOf(missionSpot) < 0) replyNames.unshift(missionSpot);
            // 出处 = 答里说到的点 + 问里点名的点（问到的点位一定被资料覆盖，才算可追溯）。
            const sourceNames = replyNames.slice();
            asked.spots.concat(asked.areas).forEach(function (name) {
              if (sourceNames.indexOf(name) < 0) sourceNames.push(name);
            });
            usedSources = sourceNames.slice(0, 4);
            // confidence 仍按「答里有没有落到语料实体」判，问到的点不算，避免答非所问也标高。
            usedConfidence = kb.resolveConfidence(replyNames.length ? 'L1' : 'L2', context.gaps);
          }
          return buildResult(replyText, {
            entry: entry,
            confidence: usedConfidence,
            signal: signal,
            sources: usedSources,
            fallback: false,
            provider: llmResult.provider,
            model: llmResult.model,
            used: used,
            replyLimit: replyLimit,
          });
        }
        console.warn('[dongaoChat] model reply rejected by msgSecCheck, fallback');
      }
    } else {
      console.warn('[dongaoChat] llm failed:', llmResult && llmResult.error);
    }

    // 兜底：知识库直答（绝不给用户错误码）
    const fallbackReply = kb.buildFallbackReply({
      question: input.question,
      index: corpus.index,
      island: corpus.island,
      spotProfiles: corpus.spotProfiles,
      context: context,
      spotName: input.context.spotName,
      entry: entry,
    });
    return buildResult(fallbackReply, {
      entry: entry,
      confidence: confidence,
      signal: signal,
      sources: context.sources,
      fallback: true,
      provider: 'fallback',
      used: used,
      replyLimit: replyLimit,
    });
  } catch (error) {
    console.error('[dongaoChat] unexpected error:', error && error.message);
    const fallbackReply = kb.buildFallbackReply({ entry: entry });
    return buildResult(fallbackReply, {
      entry: entry,
      confidence: 'low',
      fallback: true,
      provider: 'fallback',
      used: used,
    });
  }
};
