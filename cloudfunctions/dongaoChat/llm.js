'use strict';

// M3 统一模型调用层（§1.6）：优先微信云开发官方 AI（cloud.ai），DeepSeek 直连只作应急。
// provider 顺序由 resolveProviderOrder 决定；任一 provider 缺能力/缺 key 都静默跳下一个，
// 全失败返回 { text: '', error }，由 index.js 走 kb.buildFallbackReply 兜底。
// 不向调用方抛错，也不把密钥写进返回值。

const cloud = require('wx-server-sdk');
const https = require('https');
const fileConfig = require('./config');

const PROVIDERS = ['cloudbase', 'deepseek'];
const DEFAULT_TIMEOUT_MS = 12000;

// 云开发 AI 的分组/模型尝试顺序：
// 1) createModel('cloudbase') + 主模型（默认 hy4-flash）
// 2) 同组 + 备用模型（默认 hy3）
// 3) createModel('hunyuan-v3') + hy3（非资源点套餐下 cloudbase 分组不可用时的退路）
const CLOUDBASE_ATTEMPTS = [
  { group: 'cloudbase', modelKey: 'model' },
  { group: 'cloudbase', modelKey: 'fallbackModel' },
  { group: 'hunyuan-v3', modelKey: 'fallbackModel' },
];

function readString(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || fallback;
}

function getConfig() {
  const cfg = fileConfig || {};
  const apiKey = readString(process.env.DEEPSEEK_API_KEY, '') || readString(process.env.AI_API_KEY, '') || readString(cfg.apiKey, '');
  return {
    provider: readString(process.env.DONGAO_CHAT_PROVIDER, cfg.provider || 'cloudbase'),
    model: readString(process.env.DONGAO_CHAT_MODEL, cfg.model || 'hy4-flash'),
    fallbackModel: readString(process.env.DONGAO_CHAT_FALLBACK_MODEL, cfg.fallbackModel || 'hy3'),
    allowDirectProvider: cfg.allowDirectProvider === true,
    apiKey: apiKey,
    baseUrl: readString(process.env.DEEPSEEK_BASE_URL, '') || readString(process.env.AI_BASE_URL, '') || readString(cfg.baseUrl, 'https://api.deepseek.com'),
    modelDeepseek: readString(process.env.DEEPSEEK_CHAT_MODEL, '') || readString(process.env.AI_CHAT_MODEL, '') || readString(cfg.modelDeepseek, 'deepseek-flash'),
    timeoutMs: Number.isFinite(Number(cfg.timeoutMs)) && Number(cfg.timeoutMs) > 0 ? Number(cfg.timeoutMs) : DEFAULT_TIMEOUT_MS,
  };
}

// 纯函数：环境变量优先（cloudbase / deepseek），非法值忽略；DeepSeek 直连默认关闭（§1.6.4）。
function resolveProviderOrder(config) {
  const cfg = config && typeof config === 'object' ? config : {};
  const forced = String(process.env.DONGAO_CHAT_PROVIDER || '').trim().toLowerCase();
  const allowDirect = String(process.env.DONGAO_CHAT_ALLOW_DIRECT || '') === '1' || cfg.allowDirectProvider === true;
  const order = [];
  if (forced === 'deepseek') order.push('deepseek');
  if (order.indexOf('cloudbase') < 0) order.push('cloudbase');
  if ((allowDirect || forced === 'deepseek') && order.indexOf('deepseek') < 0) order.push('deepseek');
  return order;
}

function failure(provider, error) {
  return { text: '', provider: provider || '', model: '', usage: null, error: error || 'model_failed' };
}

function cleanError(prefix, error) {
  const message = String((error && error.message) || error || 'unknown_error');
  return prefix + ': ' + message;
}

async function tryCloudbase(config, systemPrompt, userPrompt, timeoutMs) {
  if (!cloud || typeof cloud.ai !== 'function') return failure('cloudbase', 'cloud_ai_unavailable');
  let lastError = '';
  for (let i = 0; i < CLOUDBASE_ATTEMPTS.length; i += 1) {
    const attempt = CLOUDBASE_ATTEMPTS[i];
    const modelName = config[attempt.modelKey];
    if (!modelName) continue;
    let model = null;
    try {
      model = cloud.ai().createModel(attempt.group);
    } catch (error) {
      lastError = cleanError('create_model_failed', error);
      continue;
    }
    if (!model || typeof model.generateText !== 'function') {
      lastError = 'generate_text_unavailable';
      continue;
    }
    try {
      const result = await model.generateText(
        {
          model: modelName,
          temperature: 0.6,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        },
        { timeout: timeoutMs }
      );
      const text = result && typeof result.text === 'string' ? result.text.trim() : '';
      if (!text) {
        lastError = result && result.error ? cleanError('model_error', result.error) : 'empty_text';
        continue;
      }
      return {
        text: text,
        provider: 'cloudbase',
        model: modelName,
        usage: (result && result.usage) || null,
        error: null,
      };
    } catch (error) {
      lastError = cleanError('generate_failed', error);
    }
  }
  return failure('cloudbase', lastError || 'cloudbase_failed');
}

function requestJson(urlString, body, timeoutMs, apiKey) {
  const url = new URL(urlString);
  return new Promise(function (resolve, reject) {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + apiKey,
        },
      },
      function (res) {
        let data = '';
        res.on('data', function (chunk) { data += chunk; });
        res.on('end', function () {
          try {
            const parsed = JSON.parse(data || '{}');
            if (res.statusCode >= 400) {
              reject(new Error('http_' + res.statusCode));
              return;
            }
            resolve(parsed);
          } catch (error) {
            reject(new Error('invalid_json'));
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs, function () { req.destroy(new Error('timeout')); });
    req.write(body);
    req.end();
  });
}

async function tryDeepseek(config, systemPrompt, userPrompt, timeoutMs) {
  if (!config.apiKey) return failure('deepseek', 'missing_api_key');
  const requestBody = {
    model: config.modelDeepseek,
    temperature: 0.6,
    max_tokens: 400,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };
  try {
    const payload = await requestJson(
      config.baseUrl.replace(/\/$/, '') + '/chat/completions',
      JSON.stringify(requestBody),
      timeoutMs,
      config.apiKey
    );
    const content = payload && payload.choices && payload.choices[0] && payload.choices[0].message
      ? payload.choices[0].message.content
      : '';
    const text = typeof content === 'string' ? content.trim() : '';
    if (!text) return failure('deepseek', 'empty_content');
    return {
      text: text,
      provider: 'deepseek',
      model: config.modelDeepseek,
      usage: (payload && payload.usage) || null,
      error: null,
    };
  } catch (error) {
    return failure('deepseek', cleanError('direct_failed', error));
  }
}

async function generate(options) {
  const opts = options || {};
  const systemPrompt = String(opts.systemPrompt || '');
  const userPrompt = String(opts.userPrompt || '');
  const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) && Number(opts.timeoutMs) > 0
    ? Number(opts.timeoutMs)
    : DEFAULT_TIMEOUT_MS;
  const config = getConfig();
  const order = resolveProviderOrder(config);
  let lastError = '';
  for (let i = 0; i < order.length; i += 1) {
    const provider = order[i];
    let result = null;
    if (provider === 'cloudbase') {
      result = await tryCloudbase(config, systemPrompt, userPrompt, timeoutMs);
    } else if (provider === 'deepseek') {
      result = await tryDeepseek(config, systemPrompt, userPrompt, timeoutMs);
    } else {
      continue;
    }
    if (result && result.text) return result;
    if (result && result.error) lastError = result.provider + ':' + result.error;
  }
  return failure('', lastError || 'all_providers_failed');
}

module.exports = {
  PROVIDERS: PROVIDERS,
  resolveProviderOrder: resolveProviderOrder,
  generate: generate,
};
