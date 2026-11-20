const https = require('https');
const cloud = require('wx-server-sdk');
const configFile = require('./config');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

// 单次 HTTP 请求超时。云函数自身的响应时间上限是另一个配置，需要在云端控制台单独调高。
const REQUEST_TIMEOUT_MS = Number(process.env.AI_REQUEST_TIMEOUT_MS || configFile.timeoutMs || 60000);

function requestJson(urlString, apiKey, body) {
  const url = new URL(urlString);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(data || '{}');
          } catch (error) {
            parsed = null;
          }
          if (res.statusCode >= 400) {
            const message = parsed && parsed.error && parsed.error.message
              ? parsed.error.message
              : `http_${res.statusCode}`;
            reject(new Error(message));
            return;
          }
          if (!parsed || typeof parsed !== 'object') {
            reject(new Error('invalid_ai_response_json'));
            return;
          }
          resolve(parsed);
        });
      }
    );

    req.on('error', reject);
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy(new Error(`ai_request_timeout_${REQUEST_TIMEOUT_MS}ms`));
    });
    req.write(body);
    req.end();
  });
}

function parseAssistantText(payload) {
  return payload && payload.choices && payload.choices[0] && payload.choices[0].message
    ? payload.choices[0].message.content || ''
    : '';
}

function stripCodeFence(text) {
  return String(text || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
}

// 模型偶尔会在 JSON 前后多说一句，直接 JSON.parse 会整条失败。先按原样解析，
// 失败再截取第一个 { 到最后一个 } 之间的内容。
function parseModelJson(text) {
  const raw = String(text || '').trim();
  if (!raw) {
    return null;
  }
  const candidates = [raw];
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    candidates.push(raw.slice(start, end + 1));
  }
  for (let index = 0; index < candidates.length; index += 1) {
    try {
      const value = JSON.parse(candidates[index]);
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value;
      }
    } catch (error) {
      // 尝试下一个候选
    }
  }
  return null;
}

// 与 dongaoGenerate / generateTheme 同一套 DeepSeek 配置（DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL /
// DEEPSEEK_CHAT_MODEL）。第二优先级保留火山方舟：只有在没有 DeepSeek key 但配置了 ARK_API_KEY 时
// 整组切过去（地址和模型一起换），用于临时回滚。方舟的地址和模型名不写进 config.js，避免两家混搭。
function getAiConfig() {
  const deepseekKey = process.env.DEEPSEEK_API_KEY || process.env.AI_API_KEY || configFile.apiKey || '';
  if (!deepseekKey && process.env.ARK_API_KEY) {
    return {
      provider: 'ark',
      apiKey: process.env.ARK_API_KEY,
      baseUrl: process.env.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3',
      model: process.env.ARK_TEXT_MODEL || '',
    };
  }
  return {
    provider: deepseekKey ? 'deepseek' : '',
    apiKey: deepseekKey,
    baseUrl: process.env.DEEPSEEK_BASE_URL || process.env.AI_BASE_URL || configFile.baseUrl || 'https://api.deepseek.com',
    model: process.env.DEEPSEEK_CHAT_MODEL || process.env.AI_CHAT_MODEL || configFile.model || 'deepseek-flash',
  };
}

async function chatJson({ systemPrompt, prompt }) {
  const config = getAiConfig();
  if (!config.apiKey) {
    throw new Error('missing_deepseek_api_key');
  }
  if (!config.model) {
    throw new Error('missing_ai_model');
  }

  const payload = await requestJson(
    `${config.baseUrl.replace(/\/$/, '')}/chat/completions`,
    config.apiKey,
    JSON.stringify({
      model: config.model,
      temperature: 0.9,
      max_tokens: 400,
      thinking: { type: 'disabled' },
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
    })
  );

  const parsed = parseModelJson(stripCodeFence(parseAssistantText(payload)));
  if (!parsed) {
    throw new Error(`invalid_model_json:${config.model}`);
  }
  return parsed;
}

function normalizeText(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

function normalizeStringList(value) {
  return (Array.isArray(value) ? value : []).map(normalizeText).filter(Boolean);
}

// walkContext 是前端新增的稳定结构；旧调用方只传 themeTitle / locationName 时也能兼容。
function normalizeWalkContext(event) {
  const walk = event.walkContext && typeof event.walkContext === 'object' ? event.walkContext : {};
  return {
    themeTitle: normalizeText(walk.themeTitle || event.themeTitle),
    themeCategory: normalizeText(walk.themeCategory || event.themeCategory),
    themeDescription: normalizeText(walk.themeDescription || event.themeDescription),
    locationName: normalizeText(walk.locationName || event.locationName),
    spotName: normalizeText(walk.spotName || event.spotName),
    walkMode: normalizeText(walk.walkMode || event.walkMode),
    missionTexts: normalizeStringList(walk.missionTexts),
    summaryNoteText: normalizeText(walk.summaryNoteText || event.summaryNoteText),
  };
}

// 新口径：missionContext 逐条给出任务文本和用户文字（总结任务给全部任务）。
// 旧调用方没有 missionContext 时，退回 mission + userNoteText 这一组字段。
function normalizeMissionContext(event) {
  const list = Array.isArray(event.missionContext) ? event.missionContext : [];
  const normalized = list
    .map((item) => ({
      mission: normalizeText(item && item.mission),
      userNoteText: normalizeText(item && item.userNoteText),
    }))
    .filter((item) => !!item.mission || !!item.userNoteText);
  if (normalized.length) {
    return normalized;
  }
  const legacy = {
    mission: normalizeText(event.mission),
    userNoteText: normalizeText(event.userNoteText),
  };
  return legacy.mission || legacy.userNoteText ? [legacy] : [];
}

function buildCompanionCardPrompt(event) {
  const walk = normalizeWalkContext(event);
  return JSON.stringify({
    role: '为遛遛小程序的打卡卡片生成吉祥物陪伴记录',
    mascot: {
      name: '66',
      species: '小猫',
      persona: '66 是用户城市漫步时一路陪伴的旅伴，观察细腻、温柔、俏皮，不抢戏，但有自己的感受',
    },
    input: {
      ...walk,
      missionContext: normalizeMissionContext(event),
      previousCompanionNote: normalizeText(event.previousCompanionNote),
      regenerationHint: normalizeText(event.regenerationHint),
    },
    requirements: {
      perspective: '必须使用 66 小猫的第一人称视角，像旅伴在记录同行见闻',
      tone: '温柔、灵动、有陪伴感，可以有一点小猫观察世界的敏感，但不要幼稚，不要过度卖萌',
      length: '中文 60 到 100 字',
      grounding: [
        '只依据任务背景（主题、点位、任务文本）和用户写下的文字，不要引用、猜测或描述图片、视频、录音',
        'missionContext 可能是当前这一条任务，也可能是这次漫步的全部任务；总结任务要把全部任务放在一起看',
        '用户没有写文字时，从任务背景和主题里找具体可感的观察点，不要空泛赞美，也不要编造用户做过的事',
        '不要复述用户原文，要换成 66 看到这一幕的视角',
        '如果提供了 previousCompanionNote，新的 companionNote 必须明显换一个观察角度、措辞和意象，不能只是同义改写',
        '不要输出标题，不要输出解释，只返回 JSON',
      ],
      outputFields: ['companionNote'],
      outputFormat: '{"companionNote":"60 到 100 个中文字符的陪伴记录"}',
    },
  }, null, 2);
}

exports.main = async (event) => {
  try {
    const result = await chatJson({
      systemPrompt: '你是遛遛小程序吉祥物 66 的文案作者。只根据任务背景和用户写下的文字，用 66 的视角写一段陪伴记录，并严格返回 JSON。',
      prompt: buildCompanionCardPrompt(event || {}),
    });

    return {
      companionNote: normalizeText(result.companionNote),
    };
  } catch (error) {
    throw new Error(`generate_companion_note_failed: ${error.message || 'unknown_error'}`);
  }
};

// 仅供一次性 node 自检消费；云函数运行时只调用 exports.main。
exports.__test__ = {
  buildCompanionCardPrompt,
  getAiConfig,
  parseModelJson,
};
