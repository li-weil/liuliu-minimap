#!/usr/bin/env node
'use strict';

// M3 后端自检：dongaoChat 云函数 + 纯知识库 kb.js + llm.js 模型接入层。
// 口径：.tmp/m3-contract.md §1 / §1.6 / §2 / §4（①–⑩）。
// 做法：用 Module._load 桩掉 wx-server-sdk 与 https，构造假 db / cloud.ai / msgSecCheck / downloadFile，
// 真实调用 exports.main 覆盖各分支；kb.js / llm.js 的纯函数直接单测。
// 运行：node scripts/verify_dongao_chat.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const CHAT_DIR = path.join(ROOT, 'cloudfunctions', 'dongaoChat');
const INDEX_PATH = path.join(CHAT_DIR, 'index.js');
const KB_PATH = path.join(CHAT_DIR, 'kb.js');
const LLM_PATH = path.join(CHAT_DIR, 'llm.js');
const CORPUS_DIR = path.join(ROOT, '东澳岛', 'data', 'corpus');
const INDEX_JSON = JSON.parse(fs.readFileSync(path.join(CORPUS_DIR, '_index.json'), 'utf8'));
const ISLAND_JSON = JSON.parse(fs.readFileSync(path.join(CORPUS_DIR, '_island.json'), 'utf8'));

const LOCAL_PROFILES = {};
fs.readdirSync(CORPUS_DIR).forEach(function (fileName) {
  if (!/\.json$/.test(fileName) || fileName.charAt(0) === '_') return;
  const data = JSON.parse(fs.readFileSync(path.join(CORPUS_DIR, fileName), 'utf8'));
  if (data && data.mapName) LOCAL_PROFILES[data.mapName] = data;
});

// 先把可能干扰「无 key / provider 顺序」的环境变量清干净（云函数真实部署时才配）。
const ENV_KEYS = [
  'DEEPSEEK_API_KEY',
  'AI_API_KEY',
  'DEEPSEEK_BASE_URL',
  'AI_BASE_URL',
  'DEEPSEEK_CHAT_MODEL',
  'AI_CHAT_MODEL',
  'DONGAO_CHAT_PROVIDER',
  'DONGAO_CHAT_ALLOW_DIRECT',
  'DONGAO_CHAT_MODEL',
  'DONGAO_CHAT_FALLBACK_MODEL',
  'DONGAO_CHAT_TIMEOUT_MS',
];
function clearEnv() {
  ENV_KEYS.forEach(function (key) { delete process.env[key]; });
}
clearEnv();

const FAKE_WEATHER = {
  realtime: { current_weather: '多云', current_temp: 26 },
  hourly_forecast: [{ time: '14时', weather: '多云', temp: 26 }],
};
const FAKE_TIDE = { hourly: [{ hour: 14, height_m: 1.2 }] };
const FAKE_GUIDE = '游客守则：注意人身安全，遵守景区规定；海边礁石湿滑，不要走到浪能打到的位置；正午注意防晒补水；'
  + '下水前先看现场提示牌；台风暴雨天以官方通知为准，行程该取消就取消；垃圾随身带走，不要投喂野生动物；'
  + '遇到危险先联系身边的景区工作人员或到游客服务中心求助；拍照不要翻越护栏，不要在礁石上追逐打闹。';

// === 假 db（users 集合按天限流） ===

const dbState = { store: Object.create(null), reads: 0, writes: 0, failWrites: false };

function resetDb() {
  dbState.store = Object.create(null);
  dbState.reads = 0;
  dbState.writes = 0;
  dbState.failWrites = false;
}

const fakeDb = {
  collection: function (name) {
    return {
      doc: function (id) {
        return {
          get: async function () {
            dbState.reads += 1;
            if (!dbState.store[id]) throw new Error('document.get:fail document does not exist');
            return { data: JSON.parse(JSON.stringify(dbState.store[id])) };
          },
          update: async function (payload) {
            dbState.writes += 1;
            if (dbState.failWrites) throw new Error('permission denied');
            if (!dbState.store[id]) throw new Error('document does not exist');
            Object.assign(dbState.store[id], (payload && payload.data) || {});
            return { stats: { updated: 1 } };
          },
          set: async function (payload) {
            dbState.writes += 1;
            if (dbState.failWrites) throw new Error('permission denied');
            dbState.store[id] = JSON.parse(JSON.stringify((payload && payload.data) || {}));
            return { _id: id };
          },
        };
      },
      add: async function () { dbState.writes += 1; return { _id: 'fake' }; },
    };
  },
  serverDate: function () { return new Date(); },
  command: {},
};

// === 假 cloud（downloadFile / ai / openapi.security） ===

const downloadState = { islandMissing: false, indexMissing: false, envMissing: false, calls: [] };
const secState = { mode: 'pass', calls: 0 };
const aiState = { mode: 'ok', text: '婚礼堂下午光线最好，留半小时就够。', createCalls: [], generateCalls: [] };

function resetAi(mode, text) {
  aiState.mode = mode || 'ok';
  if (typeof text === 'string') aiState.text = text;
  aiState.createCalls = [];
  aiState.generateCalls = [];
}

let wxContextState = { OPENID: 'openid-test' };

const fakeCloud = {
  DYNAMIC_CURRENT_ENV: 'dynamic-env',
  init: function () {},
  database: function () { return fakeDb; },
  getWXContext: function () { return wxContextState; },
  downloadFile: async function (payload) {
    const fileID = String((payload && payload.fileID) || '');
    const relative = fileID.replace(/^cloud:\/\/[^/]+\//, '');
    downloadState.calls.push(relative);
    if (relative === 'dongao-corpus/_index.json') {
      if (downloadState.indexMissing) throw new Error('not found');
      return { fileContent: Buffer.from(JSON.stringify(INDEX_JSON)) };
    }
    if (relative === 'dongao-corpus/_island.json') {
      if (downloadState.islandMissing) throw new Error('not found');
      return { fileContent: Buffer.from(JSON.stringify(ISLAND_JSON)) };
    }
    if (relative === 'dongao-data/weather.json') {
      if (downloadState.envMissing) throw new Error('not found');
      return { fileContent: Buffer.from(JSON.stringify(FAKE_WEATHER)) };
    }
    if (relative === 'dongao-data/tide.json') {
      if (downloadState.envMissing) throw new Error('not found');
      return { fileContent: Buffer.from(JSON.stringify(FAKE_TIDE)) };
    }
    if (relative === 'dongao-data/guide.md') {
      if (downloadState.envMissing) throw new Error('not found');
      return { fileContent: Buffer.from(FAKE_GUIDE) };
    }
    const match = /^dongao-corpus\/(.+)\.json$/.exec(relative);
    if (match) {
      const filePath = path.join(CORPUS_DIR, match[1] + '.json');
      if (!fs.existsSync(filePath)) throw new Error('not found');
      return { fileContent: fs.readFileSync(filePath) };
    }
    throw new Error('not found');
  },
  openapi: {
    security: {
      msgSecCheck: async function () {
        secState.calls += 1;
        if (secState.mode === 'rejectAll') throw new Error('content violate: risky content detected');
        if (secState.mode === 'rejectReply') {
          if (secState.calls > 1) throw new Error('risky content detected');
          return { errCode: 0 };
        }
        if (secState.mode === 'unsupported') throw new Error('errCode -501007 invalid scope: msgSecCheck not available');
        if (secState.mode === 'unknown') throw new Error('random network error');
        return { errCode: 0 };
      },
    },
  },
  ai: function () {
    return {
      createModel: function (group) {
        aiState.createCalls.push(group);
        if (aiState.mode === 'allFail') throw new Error('create_model_unavailable');
        if (aiState.mode === 'cloudbaseThrows' && group === 'cloudbase') throw new Error('create_model_unavailable');
        return {
          generateText: async function (input, options) {
            aiState.generateCalls.push({ group: group, model: input && input.model, options: options });
            if (aiState.mode === 'generateThrows') throw new Error('generate_failed');
            if (aiState.mode === 'primaryThrows' && input && input.model === 'hy3') throw new Error('model_not_found');
            if (aiState.mode === 'emptyText') return { text: '', usage: null };
            return { text: aiState.text, usage: { total_tokens: 12 } };
          },
        };
      },
    };
  },
};

// === 假 https（DeepSeek 直连分支） ===

const httpsState = { mode: 'success', requests: 0 };

const fakeHttps = {
  request: function (options, callback) {
    httpsState.requests += 1;
    const req = {
      handlers: {},
      on: function (event, fn) { req.handlers[event] = fn; return req; },
      setTimeout: function (ms, fn) { req.timeoutFn = fn; return req; },
      write: function () {},
      end: function () {
        process.nextTick(function () {
          if (httpsState.mode === 'error') {
            if (req.handlers.error) req.handlers.error(new Error('socket hang up'));
            return;
          }
          if (httpsState.mode === 'timeout') {
            if (req.timeoutFn) req.timeoutFn();
            return;
          }
          const res = {
            statusCode: httpsState.mode === 'http500' ? 500 : 200,
            handlers: {},
            on: function (event, fn) { res.handlers[event] = fn; return res; },
          };
          if (callback) callback(res);
          let data = '';
          if (httpsState.mode === 'success') {
            data = JSON.stringify({ choices: [{ message: { content: '岛上接驳车分 1、2、3 号线，按站坐不会错。' } }], usage: { total_tokens: 20 } });
          } else if (httpsState.mode === 'jsonReply') {
            data = JSON.stringify({ choices: [{ message: { content: '{"reply":"婚礼堂下午光线最好。","confidence":"high","signal":{"need":"出片","delta":3}}' } }] });
          } else if (httpsState.mode === 'http500') {
            data = JSON.stringify({ error: { message: 'server error' } });
          } else if (httpsState.mode === 'badjson') {
            data = 'not-json';
          } else if (httpsState.mode === 'emptyContent') {
            data = JSON.stringify({ choices: [{ message: { content: '' } }] });
          }
          if (res.handlers.data) res.handlers.data(data);
          if (res.handlers.end) res.handlers.end();
        });
      },
      destroy: function (error) { if (req.handlers.error) req.handlers.error(error || new Error('destroyed')); },
    };
    return req;
  },
};

function resetAll() {
  resetDb();
  resetAi('ok');
  downloadState.islandMissing = false;
  downloadState.indexMissing = false;
  downloadState.envMissing = false;
  downloadState.calls = [];
  secState.mode = 'pass';
  secState.calls = 0;
  httpsState.mode = 'success';
  httpsState.requests = 0;
  wxContextState = { OPENID: 'openid-test' };
  clearEnv();
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'wx-server-sdk') return fakeCloud;
  if (request === 'https') return fakeHttps;
  return originalLoad.call(this, request, parent, isMain);
};

const kb = require(KB_PATH);
const llm = require(LLM_PATH);
function freshChat() {
  delete require.cache[INDEX_PATH];
  return require(INDEX_PATH);
}
let chat = freshChat();

// === 测试工具 ===

const checks = [];
function check(name, fn) {
  try {
    fn();
  } catch (error) {
    console.error('FAIL ' + name);
    throw error;
  }
  checks.push(name);
  console.log('ok   ' + name);
}

async function checkAsync(name, fn) {
  try {
    await fn();
  } catch (error) {
    console.error('FAIL ' + name);
    throw error;
  }
  checks.push(name);
  console.log('ok   ' + name);
}

const NOW = new Date('2026-11-19T14:10:00+08:00').getTime();
const BASE_CONTEXT = {
  index: INDEX_JSON,
  island: ISLAND_JSON,
  spotProfiles: LOCAL_PROFILES,
  weather: FAKE_WEATHER,
  tide: FAKE_TIDE,
  guideText: FAKE_GUIDE,
  now: NOW,
};
function buildCtx(question, extra) {
  const options = Object.assign({}, BASE_CONTEXT, extra || {});
  options.question = question;
  return kb.buildContext(options);
}

function sectionLength(text, title) {
  const start = text.indexOf(title);
  if (start < 0) return 0;
  const titles = ['【岛级档案】', '【点位档案】', '【片区玩法】', '【此刻环境】', '【安全守则】'];
  let end = text.length;
  titles.forEach(function (other) {
    if (other === title) return;
    const at = text.indexOf(other, start + title.length);
    if (at > start && at < end) end = at;
  });
  // 去掉段间用于拼接的空行，只量本段自身字数
  return text.slice(start, end).replace(/\s+$/, '').length;
}

function chinaDateString() {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  function pad(value) { return String(value).padStart(2, '0'); }
  return now.getUTCFullYear() + '-' + pad(now.getUTCMonth() + 1) + '-' + pad(now.getUTCDate());
}

async function ask(question, context) {
  return chat.main({
    conversationId: 'verify-conversation',
    messages: [{ role: 'user', content: question }],
    context: Object.assign({ entry: 'tab' }, context || {}),
  });
}

function assertShape(result) {
  assert.strictEqual(typeof result.reply, 'string', 'reply 必须是字符串');
  assert.ok(result.reply.length > 0, 'reply 不能为空');
  assert.ok(['high', 'medium', 'low'].indexOf(result.confidence) > -1, 'confidence 非法: ' + result.confidence);
  assert.ok(
    result.signal === null || (
      result.signal
      && kb.SIGNAL_NEEDS.indexOf(result.signal.need) > -1
      && result.signal.delta === 1
    ),
    'signal 非法: ' + JSON.stringify(result.signal)
  );
  assert.ok(Array.isArray(result.sources) && result.sources.length <= 4, 'sources 必须是 <=4 的数组');
  assert.strictEqual(typeof result.fallback, 'boolean', 'fallback 必须是布尔');
  assert.strictEqual(typeof result.provider, 'string', 'provider 必须是字符串');
  assert.strictEqual(typeof result.model, 'string', 'model 必须是字符串');
  assert.strictEqual(result.limit, 60, 'limit 固定 60');
}

(async function main() {
  // ---------- 静态检查 ----------

  check('kb.js 是纯模块：不 require、不碰 fs/https/wx-server-sdk/process.env', function () {
    const source = fs.readFileSync(KB_PATH, 'utf8');
    assert.strictEqual(source.indexOf('require('), -1, 'kb.js 不能 require 任何模块');
    assert.strictEqual(/require\s*\(\s*['"](fs|https|path|wx-server-sdk)/.test(source), false, 'kb.js 不能依赖 fs/https/wx-server-sdk');
    assert.strictEqual(source.indexOf('process.env'), -1, 'kb.js 不能读环境变量');
  });

  check('新增文件均为 LF（无 CR）', function () {
    const files = ['index.js', 'kb.js', 'llm.js', 'config.json', 'package.json'].map(function (name) {
      return path.join(CHAT_DIR, name);
    });
    files.push(path.join(ROOT, 'scripts', 'verify_dongao_chat.js'));
    files.forEach(function (file) {
      const text = fs.readFileSync(file, 'utf8');
      assert.strictEqual(text.indexOf('\r'), -1, path.basename(file) + ' 必须 LF');
    });
  });

  check('package.json 只依赖 wx-server-sdk 4.0.2，config.json 口径正确', function () {
    const pkg = JSON.parse(fs.readFileSync(path.join(CHAT_DIR, 'package.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(pkg.dependencies), ['wx-server-sdk']);
    // cloud.ai() 从 4.0.1 起提供（微信开放文档），固定 4.0.2 而不是 latest，避免云端拉到未来大版本。
    assert.strictEqual(pkg.dependencies['wx-server-sdk'], '4.0.2');
    const cfg = JSON.parse(fs.readFileSync(path.join(CHAT_DIR, 'config.json'), 'utf8'));
    assert.strictEqual(cfg.provider, 'cloudbase');
    assert.strictEqual(cfg.model, 'hy3');
    assert.strictEqual(cfg.fallbackModel, 'hy4-flash');
    assert.strictEqual(cfg.allowDirectProvider, false);
    assert.strictEqual(cfg.apiKey, '');
    assert.strictEqual(cfg.timeoutMs, 12000);
  });

  // ---------- ① 20 个典型问题命中率 ----------

  check('① 20 个典型问题 >=16 命中 L0/L1/L2（船班题不计入）', function () {
    const rows = [
      { q: '婚礼堂几点拍照最好看', expect: 'L1' },
      { q: '蜜月阁要爬多久', expect: 'L1' },
      { q: '南沙湾沙滩适合下午去吗', expect: 'L1' },
      { q: '万觅书店怎么走', expect: 'L1' },
      { q: '风车山值得去吗', expect: 'L1' },
      { q: '求子泉在哪', expect: 'L1' },
      { q: '铳城开放了吗', expect: 'L1' },
      { q: '万豪住一晚多少钱', expect: 'L1' },
      { q: '阿丽拉适合带娃吗', expect: 'L1' },
      { q: '可域度假村看日落怎么样', expect: 'L1' },
      { q: '格力东澳大酒店有泳池吗', expect: 'L1' },
      { q: '安麓酒店贵不贵', expect: 'L1' },
      { q: '蜜月山片有什么好玩的', expect: 'L2' },
      { q: '南岸片值得去吗', expect: 'L2' },
      { q: '北岸东片怎么去', expect: 'L2' },
      { q: '岛上厕所在哪里', expect: 'L0' },
      { q: '受伤了找谁帮忙', expect: 'L0' },
      { q: '岛上观光车有几条线', expect: 'L0' },
      { q: '最早一班船几点', expect: 'L0', ferry: true },
      { q: '末班船是几点', expect: 'L0', ferry: true },
    ];
    assert.strictEqual(rows.length, 20, '典型问题必须是 20 个');
    let hits = 0;
    rows.forEach(function (row) {
      const context = buildCtx(row.q);
      assert.strictEqual(context.hit, row.expect, row.q + ' 期望 ' + row.expect + ' 实际 ' + context.hit);
      if (!row.ferry) {
        assert.ok(context.hit === 'L0' || context.hit === 'L1' || context.hit === 'L2', row.q + ' 未命中任何一层');
        hits += 1;
        return;
      }
      // 船班题：不计命中，但必须命中 L0 gap 口径，且不出现具体班次时间（不靠 prompt 赌）
      assert.ok(context.gaps.indexOf('ferry') > -1, row.q + ' 船班题必须标记 ferry gap');
      assert.strictEqual(context.isFerryGap, true, row.q + ' isFerryGap 应为 true');
      assert.ok(
        context.text.indexOf('官方') > -1 || context.text.indexOf('暂未收录') > -1 || context.text.indexOf('不报') > -1,
        row.q + ' 缺少 gap 口径'
      );
      assert.strictEqual(/\d{1,2}[:：]\d{2}/.test(context.text), false, row.q + ' 上下文出现具体时刻');
      assert.strictEqual(/班[次]?\s*\d/.test(context.text), false, row.q + ' 上下文出现具体班次');
      const ferryFallback = kb.buildFallbackReply({ question: row.q, index: INDEX_JSON, island: ISLAND_JSON, spotProfiles: LOCAL_PROFILES, context: context });
      assert.ok(ferryFallback.indexOf('官方') > -1 || ferryFallback.indexOf('服务中心') > -1, row.q + ' 兜底未给官方渠道');
      assert.strictEqual(/\d{1,2}[:：]\d{2}/.test(ferryFallback), false, row.q + ' 兜底出现具体时刻');
      assert.strictEqual(/班[次]?\s*\d/.test(ferryFallback), false, row.q + ' 兜底出现具体班次');
    });
    assert.ok(hits >= 16, '命中数不足 16：' + hits);
    assert.strictEqual(hits, 18, '本次挑选的 20 题应有 18 题命中（2 题船班为诚实拒答）');
  });

  // ---------- ② 船班 gap 口径 ----------

  check('② 船班题走 L0 gap 口径，不出现具体班次时间', function () {
    ['最早一班船几点', '末班船是几点', '怎么坐船上岛'].forEach(function (question) {
      const context = buildCtx(question);
      assert.strictEqual(context.hit, 'L0', question + ' 应走 L0');
      assert.ok(context.gaps.indexOf('ferry') > -1, question + ' 未标记 ferry gap');
      assert.strictEqual(context.isFerryGap, true, 'isFerryGap 应为 true');
      assert.ok(
        context.text.indexOf('官方') > -1 || context.text.indexOf('暂未收录') > -1 || context.text.indexOf('不报') > -1,
        question + ' 上下文缺少 gap 口径'
      );
      assert.strictEqual(/\d{1,2}[:：]\d{2}/.test(context.text), false, question + ' 上下文出现具体时刻');
      assert.strictEqual(/班[次]?\s*\d/.test(context.text), false, question + ' 上下文出现具体班次');
      assert.strictEqual(/\d+\s*元/.test(context.text), false, question + ' 上下文出现票价');
      const fallback = kb.buildFallbackReply({ question: question, index: INDEX_JSON, island: ISLAND_JSON, spotProfiles: LOCAL_PROFILES, context: context, entry: 'mission' });
      assert.ok(fallback.length > 0 && fallback.length <= kb.MAX_REPLY_CHARS_MISSION, '船班兜底在 mission 入口必须 <=80 字');
      assert.ok(fallback.indexOf('官方') > -1 || fallback.indexOf('服务中心') > -1, '船班兜底必须给官方渠道/服务中心');
      assert.strictEqual(/\d{1,2}[:：]\d{2}/.test(fallback), false, '船班兜底出现具体时刻');
      assert.strictEqual(/班[次]?\s*\d/.test(fallback), false, '船班兜底出现具体班次');
    });
    const toilet = buildCtx('岛上厕所在哪里');
    assert.ok(toilet.gaps.indexOf('toilets') > -1, '厕所题未标记 toilets gap');
    assert.ok(toilet.text.indexOf('游客服务中心') > -1, '厕所题缺少工作人员指引');
    const emergency = buildCtx('受伤了找谁帮忙');
    assert.ok(emergency.gaps.indexOf('emergencyHotline') > -1, '应急题未标记 emergencyHotline gap');
    assert.ok(emergency.text.indexOf('110') > -1 || emergency.text.indexOf('工作人员') > -1, '应急题缺少求助指引');
  });

  // ---------- ③ 上下文字数 ----------

  check('③ 上下文 <=1200 字，L0<=300 / L1<=500 / L2<=200 / 环境<=120 / 守则<=200', function () {
    const stress = buildCtx('婚礼堂、蜜月阁、南沙湾、万豪、厕所、船班、天气、日落、带娃、多少钱、怎么去');
    assert.ok(stress.text.length > 0, '压力题应有上下文');
    assert.ok(stress.text.length <= kb.MAX_CONTEXT_CHARS, '上下文超 1200：' + stress.text.length);
    assert.ok(sectionLength(stress.text, '【岛级档案】') <= 300, 'L0 段超 300');
    assert.ok(sectionLength(stress.text, '【点位档案】') <= 500, 'L1 段超 500');
    assert.ok(sectionLength(stress.text, '【此刻环境】') <= 120, '环境段超 120');
    assert.ok(sectionLength(stress.text, '【安全守则】') <= 200, '守则段超 200');
    const l2 = buildCtx('蜜月山片有什么好玩的');
    assert.strictEqual(l2.hit, 'L2');
    const l2Length = sectionLength(l2.text, '【片区玩法】');
    assert.ok(l2Length > 0 && l2Length <= 200, 'L2 段超 200');
    assert.ok(l2.text.length <= kb.MAX_CONTEXT_CHARS, 'L2 上下文超 1200');
  });

  check('③b L1 最多 2 个点位档案、sources <=4', function () {
    const context = buildCtx('万豪、阿丽拉和可域度假村哪个好');
    assert.strictEqual(context.hit, 'L1');
    const count = context.text.split('建议停留：').length - 1;
    assert.ok(count > 0 && count <= 2, 'L1 注入了超过 2 个点位：' + count);
    assert.ok(context.sources.length <= 4, 'sources 超 4');
  });

  // ---------- ④ 无资料问题 ----------

  check('④ 无资料问题 → hit=none + 兜底含"说不准"和下一步', function () {
    const context = buildCtx('帮我写一首关于星星的诗');
    assert.strictEqual(context.hit, 'none');
    assert.strictEqual(context.text, '');
    assert.deepStrictEqual(context.sources, []);
    assert.deepStrictEqual(context.gaps, []);
    const fallback = kb.buildFallbackReply({ question: '帮我写一首关于星星的诗', index: INDEX_JSON, island: ISLAND_JSON, spotProfiles: LOCAL_PROFILES, context: context, entry: 'tab' });
    assert.ok(fallback.indexOf('说不准') > -1, '兜底必须说"说不准"');
    assert.ok(fallback.indexOf('服务中心') > -1 || fallback.indexOf('问我') > -1, '兜底必须给下一步');
    assert.ok(fallback.length > 0 && fallback.length <= kb.MAX_REPLY_CHARS_TAB, 'tab 兜底必须 <=160 字');
    const missionFallback = kb.buildFallbackReply({ question: '帮我写一首关于星星的诗', index: INDEX_JSON, island: ISLAND_JSON, spotProfiles: LOCAL_PROFILES, context: context, entry: 'mission' });
    assert.ok(missionFallback.length > 0 && missionFallback.length <= kb.MAX_REPLY_CHARS_MISSION, 'mission 兜底必须 <=80 字');
  });

  // ---------- ④b 分入口回复长度（单一真相源） ----------

  check('④b resolveReplyLimit / clipReply / sanitizeReply：tab 160 字、mission 80 字，按入口截断', function () {
    assert.strictEqual(kb.MAX_REPLY_CHARS_TAB, 160);
    assert.strictEqual(kb.MAX_REPLY_CHARS_MISSION, 80);
    assert.strictEqual(kb.resolveReplyLimit('tab'), 160);
    assert.strictEqual(kb.resolveReplyLimit('mission'), 80);
    assert.strictEqual(kb.resolveReplyLimit(undefined), 160, '缺省入口应按 tab');
    assert.strictEqual(kb.resolveReplyLimit('other'), 160, '非法入口应按 tab');

    const longReply = new Array(400).join('岛');
    const tabReply = kb.clipReply(longReply, 'tab');
    assert.ok(tabReply.length > kb.MAX_REPLY_CHARS_MISSION && tabReply.length <= kb.MAX_REPLY_CHARS_TAB, 'tab 截断上限应为 160: ' + tabReply.length);
    assert.strictEqual(tabReply.slice(-1), '…', 'tab 超长应留省略号');
    const missionReply = kb.clipReply(longReply, 'mission');
    assert.ok(missionReply.length > 0 && missionReply.length <= kb.MAX_REPLY_CHARS_MISSION, 'mission 截断上限应为 80: ' + missionReply.length);
    assert.strictEqual(missionReply.slice(-1), '…', 'mission 超长应留省略号');
    const shortReply = '婚礼堂下午光线最好。';
    assert.strictEqual(kb.clipReply(shortReply, 'mission'), shortReply, '未超上限不应改写回复');

    const dirty = kb.sanitizeReply('【推荐】联系电话 0756-8855888，手机 13800138000，' + longReply, 'mission');
    assert.strictEqual(dirty.indexOf('0756'), -1, 'sanitizeReply 应去电话');
    assert.strictEqual(dirty.indexOf('13800138000'), -1, 'sanitizeReply 应去手机号');
    assert.strictEqual(dirty.indexOf('【'), -1, 'sanitizeReply 应去营销标签');
    assert.ok(dirty.length <= kb.MAX_REPLY_CHARS_MISSION, 'sanitizeReply 必须按入口收口: ' + dirty.length);
  });

  // ---------- ⑤ parseModelReply ----------

  check('⑤ parseModelReply：非法 JSON / 超长按入口截断（mission 80 / tab 160）/ 非法 signal', function () {
    assert.strictEqual(kb.parseModelReply('不是 JSON'), null);
    assert.strictEqual(kb.parseModelReply(''), null);
    assert.strictEqual(kb.parseModelReply('{"foo":"bar"}'), null);
    const longReply = new Array(120).join('字');
    const parsedMission = kb.parseModelReply(JSON.stringify({ reply: longReply, confidence: 'high' }), 'mission');
    assert.ok(parsedMission && parsedMission.reply.length <= kb.MAX_REPLY_CHARS_MISSION, 'mission 超长回复必须截到 <=80 字');
    assert.ok(parsedMission.reply.length < longReply.length, 'mission 超长回复必须真的被截断');
    const parsedTab = kb.parseModelReply(JSON.stringify({ reply: longReply, confidence: 'high' }), 'tab');
    assert.ok(parsedTab && parsedTab.reply.length > kb.MAX_REPLY_CHARS_MISSION, 'tab 回复不应再被 80 字卡死');
    assert.ok(parsedTab.reply.length <= kb.MAX_REPLY_CHARS_TAB, 'tab 回复必须 <=160 字');
    const parsedSignal = kb.parseModelReply(JSON.stringify({ reply: '好的', signal: { need: '随便', delta: 1 } }));
    assert.strictEqual(parsedSignal.signal, null, '非法 need 必须丢弃 signal');
    const parsedDelta = kb.parseModelReply(JSON.stringify({ reply: '好的', signal: { need: '出片', delta: 3 } }));
    assert.deepStrictEqual(parsedDelta.signal, { need: '出片', delta: 1 }, 'signal.delta 必须固定 1');
    const parsedConfidence = kb.parseModelReply(JSON.stringify({ reply: '好的', confidence: '超神' }));
    assert.strictEqual(parsedConfidence.confidence, 'low');
    const fence = String.fromCharCode(96) + String.fromCharCode(96) + String.fromCharCode(96);
    const fenced = fence + 'json\n{"reply":"婚礼堂下午光线好","confidence":"medium","signal":null}\n' + fence;
    const parsedFenced = kb.parseModelReply(fenced);
    assert.ok(parsedFenced && parsedFenced.reply === '婚礼堂下午光线好');
    const prose = '好的，我看看：{"reply":"岛上风大记得带外套","confidence":"high","signal":null} 就这些';
    const parsedProse = kb.parseModelReply(prose);
    assert.ok(parsedProse && parsedProse.reply === '岛上风大记得带外套');
  });

  // ---------- 实体 / 意图 / 画像 / 清洗 / prompt ----------

  check('别名表：15 个固定别名命中 65 点位里的正式名（长名优先）', function () {
    const cases = [
      ['万豪住一晚多少钱', '珠海东澳岛万豪度假酒店'],
      ['阿丽拉适合带娃吗', '阿丽拉珠海东澳岛'],
      ['安麓酒店贵不贵', '珠海东澳岛安麓酒店'],
      ['可域度假村看日落怎么样', '珠海东澳岛可域度假村'],
      ['格力东澳大酒店有泳池吗', '格力东澳大酒店'],
      ['婚礼堂几点拍照最好看', '婚礼堂'],
      ['蜜月阁要爬多久', '蜜月阁'],
      ['南沙湾沙滩适合下午去吗', '南沙湾沙滩'],
      ['月牙环在哪', '月牙环'],
      ['铳城开放了吗', '铳城'],
      ['风车山值得去吗', '风车山'],
      ['求子泉在哪', '求子泉'],
      ['万觅书店怎么走', '万觅书店'],
      ['科普馆值得去吗', '万山海洋生物科普馆'],
      ['游客服务中心在哪', '东澳岛游客服务中心'],
    ];
    cases.forEach(function (item) {
      const entities = kb.extractEntities(item[0], INDEX_JSON);
      assert.strictEqual(entities.spots[0], item[1], item[0] + ' 期望 ' + item[1] + ' 实际 ' + entities.spots.join(','));
    });
    const bookstore = kb.extractEntities('万觅书店怎么走', INDEX_JSON);
    assert.strictEqual(bookstore.spots.indexOf('万觅餐吧'), -1, '万觅书店不能误命中万觅餐吧');
    const science = kb.extractEntities('万山海洋生物科普馆在哪', INDEX_JSON);
    assert.deepStrictEqual(science.spots, ['万山海洋生物科普馆'], '长名优先去重后应只留正式名');
  });

  check('片区名：6 个片区名 + 去「片」写法都能命中', function () {
    assert.deepStrictEqual(kb.extractEntities('蜜月山片有什么好玩的', INDEX_JSON).areas, ['蜜月山片']);
    assert.deepStrictEqual(kb.extractEntities('蜜月山怎么玩', INDEX_JSON).areas, ['蜜月山片']);
    assert.deepStrictEqual(kb.extractEntities('南沙湾片吃饭', INDEX_JSON).areas, ['南沙湾片']);
    assert.deepStrictEqual(kb.extractEntities('东澳湾码头片附近吃什么', INDEX_JSON).areas, ['东澳湾码头片']);
    assert.deepStrictEqual(kb.extractEntities('风车山片怎么去', INDEX_JSON).areas, ['风车山片']);
    assert.deepStrictEqual(kb.extractEntities('北岸东片怎么玩', INDEX_JSON).areas, ['北岸东片']);
  });

  check('意图规则：船班看强词，单独"几点"不判 ferry', function () {
    function intents(question) { return kb.extractEntities(question, INDEX_JSON).intents; }
    assert.ok(intents('几点有船').indexOf('ferry') > -1, '几点有船应判 ferry');
    assert.ok(intents('船班几点').indexOf('ferry') > -1);
    assert.strictEqual(intents('日落几点最好看').indexOf('ferry'), -1, '日落几点不能判 ferry');
    assert.ok(intents('日落几点最好看').indexOf('sunset') > -1, '日落几点应判 sunset');
    assert.ok(intents('岛上厕所在哪里').indexOf('toilet') > -1);
    assert.ok(intents('怎么去婚礼堂').indexOf('transport') > -1);
    assert.ok(intents('吃什么').indexOf('food') > -1);
    assert.ok(intents('住哪').indexOf('stay') > -1);
    assert.ok(intents('多少钱').indexOf('price') > -1);
    assert.ok(intents('下雨了还能玩吗').indexOf('weather') > -1);
    assert.ok(intents('带娃去哪').indexOf('kids') > -1);
    assert.ok(intents('赶海要等退潮吗').indexOf('tide') > -1);
    assert.ok(intents('拍照怎么拍').indexOf('photo') > -1);
    assert.ok(intents('受伤了找谁').indexOf('emergency') > -1);
    assert.ok(intents('观光车几号线').indexOf('transport') > -1);
    assert.ok(intents('岛上有什么好玩的').indexOf('play') > -1);
  });

  check('normalizeProfile / buildProfileLine：非法字段静默丢弃', function () {
    assert.strictEqual(kb.normalizeProfile(null), null);
    assert.strictEqual(kb.normalizeProfile({}), null);
    assert.strictEqual(kb.normalizeProfile({ primary: 'superman', needs: ['吃'], energy: 9, duration: 'x' }), null);
    const profile = kb.normalizeProfile({ primary: 'family', needs: ['出片', '科普', '挑战'], energy: '1', duration: 2 });
    assert.deepStrictEqual(profile, { primary: 'family', needs: ['出片', '科普'], energy: null, duration: 2 });
    const line = kb.buildProfileLine({ primary: 'family', needs: ['出片'], energy: 1, duration: 2 });
    assert.ok(line.indexOf('带娃家庭') > -1 && line.indexOf('出片') > -1 && line.indexOf('尽量少走') > -1 && line.indexOf('半天') > -1, line);
    assert.strictEqual(kb.buildProfileLine({}), '');
    assert.strictEqual(kb.buildProfileLine(null), '');
  });

  check('sanitizeText：去电话与营销标签', function () {
    const cleaned = kb.sanitizeText('【亲子】联系电话 0756-8855888，手机 13800138000 欢迎来玩');
    assert.strictEqual(cleaned.indexOf('0756'), -1, '电话未清除');
    assert.strictEqual(cleaned.indexOf('13800138000'), -1, '手机号未清除');
    assert.strictEqual(cleaned.indexOf('【'), -1, '营销标签未清除');
    assert.ok(cleaned.indexOf('欢迎来玩') > -1, '正文被误删');
  });

  check('buildPrompt：纯文本输出要求 + 资料/历史/画像/mission 场景', function () {
    const context = buildCtx('婚礼堂几点拍照最好看');
    const prompt = kb.buildPrompt({
      question: '婚礼堂几点拍照最好看',
      context: context,
      messages: [{ role: 'user', content: '你好' }, { role: 'assistant', content: '你好呀' }],
      profile: { primary: 'family', needs: ['出片'] },
      entry: 'mission',
      spotName: '婚礼堂',
      mission: '在婚礼堂找一处最像明信片的白色角落',
    });
    assert.ok(prompt.systemPrompt.indexOf('遛遛') > -1);
    assert.ok(prompt.systemPrompt.indexOf('导览助手') > -1, '人设必须是导览助手（合规口径）');
    assert.ok(prompt.systemPrompt.indexOf('只回答东澳岛') > -1, '必须限定只答东澳岛问题');
    assert.ok(prompt.systemPrompt.indexOf('不陪聊') > -1, '必须明确不陪聊/不提供情感陪伴');
    assert.strictEqual(prompt.systemPrompt.indexOf('陪游客聊天'), -1, '不能出现拟人化陪聊口径');
    assert.ok(prompt.systemPrompt.indexOf('不要 JSON') > -1, 'system prompt 必须改纯文本口径');
    assert.strictEqual(prompt.systemPrompt.indexOf('"signal"'), -1, 'system prompt 不应再要求模型给 signal');
    assert.ok(prompt.systemPrompt.indexOf('不提供情感陪伴') > -1, '必须保留"不提供情感陪伴"的合规条款');
    assert.ok(prompt.systemPrompt.indexOf('1-3 句') > -1, '人格应为 1-3 句短句，不再要求一句话');
    assert.ok(prompt.systemPrompt.indexOf('熟人') > -1, '语气应是岛上熟人在指路');
    assert.strictEqual(prompt.systemPrompt.indexOf('只回一句话'), -1, '去掉"必须一句话"的死板口径');
    assert.ok(prompt.userPrompt.indexOf('不超过 80 字') > -1, 'mission 入口输出要求应写 80 字上限');
    assert.ok(prompt.userPrompt.indexOf('1-3 句') > -1, '输出要求允许 1-3 句');
    const tabPrompt = kb.buildPrompt({ question: '婚礼堂几点拍照最好看', context: context });
    assert.ok(tabPrompt.userPrompt.indexOf('不超过 160 字') > -1, 'tab 入口输出要求应写 160 字上限');
    assert.ok(prompt.userPrompt.indexOf('婚礼堂') > -1);
    assert.ok(prompt.userPrompt.indexOf('【最近对话】') > -1);
    assert.ok(prompt.userPrompt.indexOf('游客画像') > -1);
    assert.ok(prompt.userPrompt.indexOf('当前任务') > -1);
    assert.ok(prompt.userPrompt.indexOf('不要 JSON') > -1);
    const longHistory = [];
    for (let i = 0; i < 10; i += 1) longHistory.push({ role: 'user', content: '第' + i + '条' + new Array(300).join('话') });
    const promptLong = kb.buildPrompt({ question: '婚礼堂', context: context, messages: longHistory });
    const historyAt = promptLong.userPrompt.indexOf('【最近对话】');
    const questionAt = promptLong.userPrompt.indexOf('【用户问题】');
    const historyBlock = promptLong.userPrompt.slice(historyAt, questionAt);
    assert.strictEqual(historyBlock.split('游客：').length - 1, 6, '历史最多 6 条');
    assert.ok(historyBlock.length <= 6 * 250, '单条历史应截断到 240 字');
  });

  check('confidenceFromHit / detectSignal：规则产出（"拍照好看吗"不算信号）', function () {
    assert.strictEqual(kb.confidenceFromHit('L0'), 'high');
    assert.strictEqual(kb.confidenceFromHit('L1'), 'high');
    assert.strictEqual(kb.confidenceFromHit('L2'), 'medium');
    assert.strictEqual(kb.confidenceFromHit('none'), 'low');
    // gap 口径（船班 / 厕所 / 应急专线）不能标"有据可查"，否则 UI 会出现"我说不准 + 有据可查"的矛盾
    assert.strictEqual(kb.resolveConfidence('L0', ['ferry']), 'medium');
    assert.strictEqual(kb.resolveConfidence('L0', []), 'high');
    assert.strictEqual(kb.resolveConfidence('L1', ['toilets']), 'medium');
    assert.strictEqual(kb.resolveConfidence('none', ['ferry']), 'low');
    assert.strictEqual(kb.detectSignal('拍照好看吗'), null, '问句不算长期偏好');
    assert.deepStrictEqual(kb.detectSignal('我就想拍出好看的照片'), { need: '出片', delta: 1 });
    assert.deepStrictEqual(kb.detectSignal('带娃想让他学点东西'), { need: '科普', delta: 1 });
    assert.deepStrictEqual(kb.detectSignal('想轻松点'), { need: '省心', delta: 1 });
    assert.deepStrictEqual(kb.detectSignal('想玩刺激的'), { need: '挑战', delta: 1 });
    assert.strictEqual(kb.detectSignal('几点有船'), null);
  });

  // ---------- §1.6.3 resolveProviderOrder ----------

  check('§1.6.3 resolveProviderOrder：默认/环境变量优先/非法值忽略/直连默认关闭', function () {
    clearEnv();
    assert.deepStrictEqual(llm.resolveProviderOrder({ allowDirectProvider: false }), ['cloudbase']);
    assert.deepStrictEqual(llm.resolveProviderOrder({ allowDirectProvider: true }), ['cloudbase', 'deepseek']);
    process.env.DONGAO_CHAT_PROVIDER = 'cloudbase';
    assert.deepStrictEqual(llm.resolveProviderOrder({ allowDirectProvider: false }), ['cloudbase']);
    process.env.DONGAO_CHAT_PROVIDER = 'deepseek';
    assert.deepStrictEqual(llm.resolveProviderOrder({ allowDirectProvider: false }), ['deepseek', 'cloudbase']);
    process.env.DONGAO_CHAT_PROVIDER = 'not-a-provider';
    assert.deepStrictEqual(llm.resolveProviderOrder({ allowDirectProvider: false }), ['cloudbase'], '非法值应忽略');
    delete process.env.DONGAO_CHAT_PROVIDER;
    process.env.DONGAO_CHAT_ALLOW_DIRECT = '1';
    assert.deepStrictEqual(llm.resolveProviderOrder({ allowDirectProvider: false }), ['cloudbase', 'deepseek']);
    clearEnv();
    assert.ok(llm.PROVIDERS.indexOf('cloudbase') > -1 && llm.PROVIDERS.indexOf('deepseek') > -1);
  });

  // ---------- 云函数分支 ----------

  await checkAsync('⑨+§1.6.3 云开发分支成功：provider=cloudbase、reply 落地、不发 https', async function () {
    resetAll();
    const result = await ask('婚礼堂几点拍照最好看');
    assertShape(result);
    assert.strictEqual(result.fallback, false);
    assert.strictEqual(result.provider, 'cloudbase');
    assert.strictEqual(result.model, 'hy3');
    assert.strictEqual(result.reply, aiState.text);
    assert.strictEqual(result.confidence, 'high', 'L1 命中 confidence 应为 high');
    assert.ok(result.sources.indexOf('婚礼堂') > -1, 'sources 应带婚礼堂');
    assert.strictEqual(httpsState.requests, 0, '云开发分支不应发 https 请求');
    assert.deepStrictEqual(aiState.createCalls, ['cloudbase']);
    assert.strictEqual(aiState.generateCalls[0].model, 'hy3');
    assert.strictEqual(aiState.generateCalls[0].options.timeout, 12000, '请求级超时应为 12000ms');
    assert.strictEqual(result.used, 1);
  });

  await checkAsync('§1.6.4 主模型失败 → 同组备用模型', async function () {
    resetAll();
    resetAi('primaryThrows');
    const result = await ask('婚礼堂几点拍照最好看');
    assertShape(result);
    assert.strictEqual(result.fallback, false);
    assert.strictEqual(result.provider, 'cloudbase');
    assert.strictEqual(result.model, 'hy4-flash');
    assert.deepStrictEqual(aiState.generateCalls.map(function (item) { return item.model; }), ['hy3', 'hy4-flash']);
    assert.deepStrictEqual(aiState.createCalls, ['cloudbase', 'cloudbase']);
  });

  await checkAsync('§1.6.4 cloudbase 分组抛错 → hunyuan-v3/备用模型', async function () {
    resetAll();
    resetAi('cloudbaseThrows');
    const result = await ask('婚礼堂几点拍照最好看');
    assertShape(result);
    assert.strictEqual(result.fallback, false);
    assert.strictEqual(result.provider, 'cloudbase');
    assert.strictEqual(result.model, 'hy4-flash');
    assert.deepStrictEqual(aiState.createCalls, ['cloudbase', 'cloudbase', 'hunyuan-v3']);
    assert.strictEqual(aiState.generateCalls.length, 1);
    assert.strictEqual(aiState.generateCalls[0].group, 'hunyuan-v3');
  });

  await checkAsync('§1.6.3 cloudbase 全失败 + 允许直连 → DeepSeek 直连成功', async function () {
    resetAll();
    process.env.DONGAO_CHAT_ALLOW_DIRECT = '1';
    process.env.DEEPSEEK_API_KEY = 'sk-verify-direct';
    resetAi('allFail');
    httpsState.mode = 'success';
    const result = await ask('岛上观光车有几条线');
    assertShape(result);
    assert.strictEqual(result.fallback, false);
    assert.strictEqual(result.provider, 'deepseek');
    assert.strictEqual(result.model, 'deepseek-flash');
    assert.strictEqual(httpsState.requests, 1);
    assert.ok(result.reply.indexOf('接驳车') > -1, '直连回复未落地: ' + result.reply);
    clearEnv();
  });

  await checkAsync('§1.6.3 全部 provider 失败 → fallback:true + kb 兜底非空', async function () {
    resetAll();
    process.env.DONGAO_CHAT_ALLOW_DIRECT = '1';
    process.env.DEEPSEEK_API_KEY = 'sk-verify-direct';
    resetAi('allFail');
    httpsState.mode = 'error';
    const result = await ask('婚礼堂几点拍照最好看');
    assertShape(result);
    assert.strictEqual(result.fallback, true);
    assert.strictEqual(result.provider, 'fallback');
    assert.ok(result.reply.length > 0);
    assert.strictEqual(result.reply.indexOf('http_'), -1, '不能把错误码抛给用户');
    clearEnv();
  });

  await checkAsync('⑦ 模型故障（超时 / HTTP 500 / 非法 JSON / 空回复）→ fallback 且 reply 非空', async function () {
    const modes = ['timeout', 'http500', 'badjson', 'emptyContent'];
    for (let i = 0; i < modes.length; i += 1) {
      resetAll();
      process.env.DONGAO_CHAT_ALLOW_DIRECT = '1';
      process.env.DEEPSEEK_API_KEY = 'sk-verify-direct';
      resetAi('allFail');
      httpsState.mode = modes[i];
      const result = await ask('岛上观光车有几条线');
      assertShape(result);
      assert.strictEqual(result.fallback, true, modes[i] + ' 应走兜底');
      assert.ok(result.reply.length > 0, modes[i] + ' 兜底 reply 为空');
      clearEnv();
    }
    resetAll();
    resetAi('generateThrows');
    const cloudFail = await ask('婚礼堂几点拍照最好看');
    assert.strictEqual(cloudFail.fallback, true, '云开发 AI 抛错应走兜底');
    assert.ok(cloudFail.reply.length > 0);
  });

  await checkAsync('⑩ 无 key + 未开直连 → 不发 https 且安静降级', async function () {
    resetAll();
    resetAi('allFail');
    httpsState.mode = 'success';
    const result = await ask('岛上观光车有几条线');
    assertShape(result);
    assert.strictEqual(result.fallback, true);
    assert.strictEqual(httpsState.requests, 0, '默认顺序不应启用 DeepSeek 直连');
    assert.ok(result.reply.length > 0);
    clearEnv();
  });

  await checkAsync('§1.6.3 DeepSeek 直连返回 JSON → parseModelReply 容错', async function () {
    resetAll();
    process.env.DONGAO_CHAT_ALLOW_DIRECT = '1';
    process.env.DEEPSEEK_API_KEY = 'sk-verify-direct';
    resetAi('allFail');
    httpsState.mode = 'jsonReply';
    const result = await ask('婚礼堂几点拍照最好看');
    assertShape(result);
    assert.strictEqual(result.provider, 'deepseek');
    assert.strictEqual(result.reply, '婚礼堂下午光线最好。');
    assert.strictEqual(result.signal, null);
    clearEnv();
  });

  await checkAsync('§1.6.3 出参不含 apiKey（全量字符串检查）', async function () {
    resetAll();
    process.env.DONGAO_CHAT_ALLOW_DIRECT = '1';
    process.env.DEEPSEEK_API_KEY = 'sk-dongao-secret-should-not-leak';
    resetAi('allFail');
    httpsState.mode = 'success';
    const result = await ask('岛上观光车有几条线');
    const serialized = JSON.stringify(result);
    assert.strictEqual(serialized.indexOf('sk-dongao-secret-should-not-leak'), -1, '出参泄漏了 apiKey');
    assert.strictEqual(serialized.indexOf('Bearer'), -1, '出参泄漏了鉴权头');
    clearEnv();
  });

  await checkAsync('内容安全：接口不可用/未知异常跳过；输入命中风险给安全话术', async function () {
    resetAll();
    secState.mode = 'unsupported';
    const passed = await ask('婚礼堂几点拍照最好看');
    assertShape(passed);
    assert.strictEqual(passed.fallback, false, '安全接口不可用不应打死对话');
    assert.strictEqual(passed.provider, 'cloudbase');

    resetAll();
    secState.mode = 'unknown';
    const unknown = await ask('婚礼堂几点拍照最好看');
    assert.strictEqual(unknown.fallback, false, '安全接口未知异常应跳过检查');

    resetAll();
    secState.mode = 'rejectAll';
    resetAi('ok');
    const rejected = await ask('婚礼堂几点拍照最好看');
    assertShape(rejected);
    assert.strictEqual(rejected.fallback, true);
    assert.ok(rejected.reply.indexOf('不太方便聊') > -1, '应为安全话术: ' + rejected.reply);
    assert.strictEqual(aiState.generateCalls.length, 0, '输入命中风险不应调模型');
  });

  await checkAsync('内容安全：模型回复命中风险 → 丢弃回复走兜底', async function () {
    resetAll();
    secState.mode = 'rejectReply';
    resetAi('ok');
    const result = await ask('婚礼堂几点拍照最好看');
    assertShape(result);
    assert.strictEqual(result.fallback, true);
    assert.notStrictEqual(result.reply, aiState.text, '不应复用被风险命中的模型回复');
    assert.strictEqual(result.provider, 'fallback');
  });

  await checkAsync('⑥ 限流：第 1..60 次正常递增，第 61 次 rateLimited 且不调模型', async function () {
    resetAll();
    wxContextState = { OPENID: 'openid-limit' };
    for (let i = 0; i < 60; i += 1) {
      const result = await ask('岛上观光车有几条线');
      assertShape(result);
      assert.strictEqual(result.rateLimited, undefined, '第 ' + (i + 1) + ' 次不应限流');
      assert.strictEqual(result.used, i + 1, 'used 递增错误');
    }
    const callsBefore = aiState.generateCalls.length;
    const blocked = await ask('岛上观光车有几条线');
    assertShape(blocked);
    assert.strictEqual(blocked.rateLimited, true);
    assert.strictEqual(blocked.used, 61);
    assert.ok(blocked.reply.length > 0);
    assert.strictEqual(aiState.generateCalls.length, callsBefore, '限流分支不应调模型');
    assert.strictEqual(dbState.store['openid-limit'].dongaoChat.count, 60);
    assert.strictEqual(dbState.store['openid-limit'].openid, 'openid-limit', '新用户文档应带 openid 字段');
  });

  await checkAsync('⑥ 跨天重置：昨天 60 次，今天从 1 开始', async function () {
    resetAll();
    wxContextState = { OPENID: 'openid-day' };
    dbState.store['openid-day'] = { _id: 'openid-day', openid: 'openid-day', dongaoChat: { date: '2000-01-01', count: 60 } };
    const result = await ask('岛上观光车有几条线');
    assertShape(result);
    assert.strictEqual(result.rateLimited, undefined);
    assert.strictEqual(result.used, 1);
    assert.strictEqual(dbState.store['openid-day'].dongaoChat.count, 1);
    assert.strictEqual(dbState.store['openid-day'].openid, 'openid-day', '老文档不应被覆盖丢失 openid');
  });

  await checkAsync('⑥ 限流写库失败不阻断回答', async function () {
    resetAll();
    wxContextState = { OPENID: 'openid-writefail' };
    dbState.failWrites = true;
    const result = await ask('婚礼堂几点拍照最好看');
    assertShape(result);
    assert.strictEqual(result.fallback, false);
    assert.strictEqual(result.used, 1);
    assert.ok(result.reply.length > 0);
  });

  await checkAsync('⑧ 无 OPENID：跳过限流、不写库、不报错（连续 61 次）', async function () {
    resetAll();
    wxContextState = {};
    const beforeReads = dbState.reads;
    const beforeWrites = dbState.writes;
    for (let i = 0; i < 61; i += 1) {
      const result = await ask('岛上观光车有几条线');
      assertShape(result);
      assert.strictEqual(result.rateLimited, undefined, '无 OPENID 不应限流');
    }
    assert.strictEqual(dbState.reads, beforeReads, '无 OPENID 不应读 users');
    assert.strictEqual(dbState.writes, beforeWrites, '无 OPENID 不应写 users');
  });

  await checkAsync('空 messages → 引导话术，不限流 / 不调模型', async function () {
    resetAll();
    const result = await chat.main({ messages: [], context: { entry: 'tab' } });
    assertShape(result);
    assert.strictEqual(result.confidence, 'low');
    assert.ok(result.reply.indexOf('想问我点什么') > -1, '引导话术缺失: ' + result.reply);
    assert.strictEqual(aiState.generateCalls.length, 0);
    assert.strictEqual(dbState.writes, 0);
  });

  await checkAsync('⑨ 出参字段齐全（模型 / 兜底 / 限流 / 安全四条分支）', async function () {
    resetAll();
    const model = await ask('婚礼堂几点拍照最好看');
    assertShape(model);
    resetAll();
    process.env.DONGAO_CHAT_ALLOW_DIRECT = '1';
    process.env.DEEPSEEK_API_KEY = 'sk-x';
    resetAi('allFail');
    httpsState.mode = 'error';
    const fallback = await ask('婚礼堂几点拍照最好看');
    assertShape(fallback);
    assert.strictEqual(fallback.fallback, true);
    clearEnv();
    resetAll();
    secState.mode = 'rejectAll';
    const safe = await ask('你好');
    assertShape(safe);
    resetAll();
    wxContextState = { OPENID: 'openid-shape' };
    dbState.store['openid-shape'] = { dongaoChat: { date: chinaDateString(), count: 60 } };
    const limited = await ask('岛上观光车有几条线');
    assert.strictEqual(limited.rateLimited, true);
    assertShape(limited);
  });

  await checkAsync('入口上下文：mission 入口把当前点位传进知识库，命中的档案带当前点位', async function () {
    resetAll();
    resetAi('ok', '这个点适合慢慢看，留二十分钟就够。');
    const result = await chat.main({
      messages: [{ role: 'user', content: '这个点有什么讲究' }],
      context: { entry: 'mission', spotName: '婚礼堂', mission: '在婚礼堂找一处最像明信片的白色角落' },
    });
    assertShape(result);
    assert.strictEqual(result.provider, 'cloudbase');
    assert.ok(result.sources.indexOf('婚礼堂') > -1, 'mission 入口应命中当前点位档案');
    assert.strictEqual(result.confidence, 'high');
  });

  await checkAsync('分入口长度：模型回复按 entry 截断（tab <=160 / mission <=80）', async function () {
    const longReply = new Array(300).join('岛');
    resetAll();
    resetAi('ok', longReply);
    const tabResult = await ask('婚礼堂几点拍照最好看');
    assertShape(tabResult);
    assert.ok(tabResult.reply.length > kb.MAX_REPLY_CHARS_MISSION, 'tab 回复不应再被 80 字卡死: ' + tabResult.reply.length);
    assert.ok(tabResult.reply.length <= kb.MAX_REPLY_CHARS_TAB, 'tab 回复超 160 字: ' + tabResult.reply.length);
    resetAll();
    resetAi('ok', longReply);
    const missionResult = await chat.main({
      messages: [{ role: 'user', content: '这个点有什么讲究' }],
      context: { entry: 'mission', spotName: '婚礼堂' },
    });
    assertShape(missionResult);
    assert.ok(missionResult.reply.length <= kb.MAX_REPLY_CHARS_MISSION, 'mission 回复超 80 字: ' + missionResult.reply.length);
  });

  await checkAsync('语料缓存：index / island / L1 在 5 分钟内复用（同点位两次调用只下载一次）', async function () {
    resetAll();
    chat = freshChat();
    await ask('婚礼堂几点拍照最好看');
    await ask('婚礼堂几点拍照最好看');
    function countOf(suffix) {
      return downloadState.calls.filter(function (item) { return item === suffix; }).length;
    }
    assert.strictEqual(countOf('dongao-corpus/_index.json'), 1, 'index 未走 5 分钟缓存');
    assert.strictEqual(countOf('dongao-corpus/_island.json'), 1, 'island 未走 5 分钟缓存');
    assert.strictEqual(countOf('dongao-corpus/婚礼堂.json'), 1, 'L1 未按点位缓存');
    chat = freshChat();
  });

  await checkAsync('island 缺失：L0 留空，L1 仍命中；L0-only 问题给 gap 口径兜底', async function () {
    resetAll();
    downloadState.islandMissing = true;
    chat = freshChat();
    const result = await ask('婚礼堂几点拍照最好看');
    assertShape(result);
    assert.strictEqual(result.fallback, false);
    assert.ok(result.sources.indexOf('婚礼堂') > -1);
    const context = buildCtx('婚礼堂几点拍照最好看', { island: null });
    assert.strictEqual(context.hit, 'L1', 'island 缺失时 L1 仍应命中');
    const ferryContext = buildCtx('最早一班船几点', { island: null });
    assert.strictEqual(ferryContext.hit, 'none', 'island 缺失时 L0-only 问题应 none');
    const ferryFallback = kb.buildFallbackReply({ question: '最早一班船几点', index: INDEX_JSON, island: null, spotProfiles: LOCAL_PROFILES, context: ferryContext });
    assert.ok(ferryFallback.indexOf('官方') > -1, '船班兜底仍要给官方渠道');
    chat = freshChat();
  });

  await checkAsync('index 缺失：仍可用别名 + island 回答', async function () {
    const l1 = buildCtx('婚礼堂几点拍照最好看', { index: null });
    assert.strictEqual(l1.hit, 'L1', 'index 缺失时别名仍应命中 L1');
    const l0 = buildCtx('岛上厕所在哪里', { index: null });
    assert.strictEqual(l0.hit, 'L0', 'index 缺失时 island 仍应给出 L0');
    assert.ok(l0.gaps.indexOf('toilets') > -1);
  });

  // ---------- 兜底直答 ----------

  check('兜底直答：L1 命中只复述档案字段（mission <=80 / tab <=160，不编价格）', function () {
    const context = buildCtx('婚礼堂几点拍照最好看');
    const reply = kb.buildFallbackReply({ question: '婚礼堂几点拍照最好看', index: INDEX_JSON, island: ISLAND_JSON, spotProfiles: LOCAL_PROFILES, context: context, entry: 'mission' });
    assert.ok(reply.length > 0 && reply.length <= kb.MAX_REPLY_CHARS_MISSION);
    const tabReply = kb.buildFallbackReply({ question: '婚礼堂几点拍照最好看', index: INDEX_JSON, island: ISLAND_JSON, spotProfiles: LOCAL_PROFILES, context: context, entry: 'tab' });
    assert.ok(tabReply.length > 0 && tabReply.length <= kb.MAX_REPLY_CHARS_TAB);
    assert.ok(reply.indexOf('婚礼堂') > -1, '兜底应带点位名: ' + reply);
    assert.strictEqual(/¥|￥|\d+\s*元/.test(reply), false, '兜底不应报价格');
  });

  check('兜底直答：L2 命中用片区玩法（mission <=80 / tab <=160）', function () {
    const context = buildCtx('南岸片值得去吗');
    const reply = kb.buildFallbackReply({ question: '南岸片值得去吗', index: INDEX_JSON, island: ISLAND_JSON, spotProfiles: LOCAL_PROFILES, context: context, entry: 'mission' });
    assert.ok(reply.length > 0 && reply.length <= kb.MAX_REPLY_CHARS_MISSION);
    const tabReply = kb.buildFallbackReply({ question: '南岸片值得去吗', index: INDEX_JSON, island: ISLAND_JSON, spotProfiles: LOCAL_PROFILES, context: context, entry: 'tab' });
    assert.ok(tabReply.length > 0 && tabReply.length <= kb.MAX_REPLY_CHARS_TAB);
    assert.ok(reply.indexOf('南岸片') > -1, '兜底应带片区名: ' + reply);
  });

  clearEnv();
  console.log('');
  console.log('passed (' + checks.length + ' checks).');
})().catch(function (error) {
  console.error('');
  console.error('FAILED: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
});
