#!/usr/bin/env node
'use strict';

// M1 云函数画像入参自检：只 require 零依赖的 corpus.js 纯函数，不 mock 云环境、不调模型。
// 覆盖契约 §3.2：needs 白名单 / 去重 / 截断，energy / duration 非法值，buildProfileLine 组合，
// 以及 energy=1 时硬核玩法被剔除、energy=2/3/缺省时行为与改动前一致。
// 用法：node scripts/verify_dongao_profile_prompt.js

const assert = require('assert');
const corpus = require('../cloudfunctions/dongaoGenerate/corpus');

// ---------- 1. normalizeNeeds：白名单 + 去重 + 最多 2 项 + 单项 <= 6 字 ----------
assert.deepStrictEqual(corpus.normalizeNeeds(['出片', '出片', '科普', '省心']), ['出片', '科普'], '应去重并截断到 2 项');
assert.deepStrictEqual(corpus.normalizeNeeds(['挑战', '出片', '科普']), ['挑战', '出片'], '应按输入顺序取前 2 项');
assert.deepStrictEqual(corpus.normalizeNeeds([' 科普 ']), ['科普'], '应 trim');
assert.deepStrictEqual(corpus.normalizeNeeds(['出片', '不存在的偏好']), ['出片'], '白名单外应丢弃');
assert.deepStrictEqual(corpus.normalizeNeeds(['不存在的偏好']), [], '白名单外应全部丢弃');
assert.deepStrictEqual(corpus.normalizeNeeds(['一二三四五六七']), [], '单项超过 6 字应丢弃');
assert.deepStrictEqual(corpus.normalizeNeeds([null, 1, '', '省心']), ['省心'], '非字符串与空串应丢弃');
assert.deepStrictEqual(corpus.normalizeNeeds('出片'), [], '非数组应返回空数组');
assert.deepStrictEqual(corpus.normalizeNeeds(undefined), [], '缺省应返回空数组');

// ---------- 2. normalizeEnergy / normalizeDuration：非法值静默丢弃 ----------
assert.strictEqual(corpus.normalizeEnergy(1), 1);
assert.strictEqual(corpus.normalizeEnergy(3), 3);
assert.strictEqual(corpus.normalizeEnergy('2'), 2);
assert.strictEqual(corpus.normalizeEnergy(' 1 '), 1);
assert.strictEqual(corpus.normalizeEnergy(0), null, '0 非法');
assert.strictEqual(corpus.normalizeEnergy(4), null, '4 非法');
assert.strictEqual(corpus.normalizeEnergy(2.5), null, '小数非法');
assert.strictEqual(corpus.normalizeEnergy('abc'), null);
assert.strictEqual(corpus.normalizeEnergy(true), null, '布尔非法');
assert.strictEqual(corpus.normalizeEnergy(null), null);
assert.strictEqual(corpus.normalizeEnergy(undefined), null);

assert.strictEqual(corpus.normalizeDuration(1), 1);
assert.strictEqual(corpus.normalizeDuration('3'), 3);
assert.strictEqual(corpus.normalizeDuration(0), null, '0 非法');
assert.strictEqual(corpus.normalizeDuration(4), null, '4 非法');
assert.strictEqual(corpus.normalizeDuration('半天'), null);
assert.strictEqual(corpus.normalizeDuration(null), null);

// ---------- 3. buildProfileLine：四种组合 + 全缺省不追加 ----------
assert.strictEqual(corpus.buildProfileLine(), '', '无入参应返回空串');
assert.strictEqual(corpus.buildProfileLine({}), '', '全缺省应返回空串');
assert.strictEqual(
  corpus.buildProfileLine({ needs: ['出片', '科普'], energy: 2, duration: 2 }),
  '游客画像：偏好 出片、科普；体力走走停停；在岛时长半天',
  '三项齐全时文案应与契约 §3.2 一致'
);
assert.strictEqual(corpus.buildProfileLine({ needs: ['省心'] }), '游客画像：偏好 省心', '仅 needs');
assert.strictEqual(corpus.buildProfileLine({ energy: 1 }), '游客画像：体力尽量少走', '仅 energy');
assert.strictEqual(corpus.buildProfileLine({ duration: 3 }), '游客画像：在岛时长一整天以上', '仅 duration');
assert.strictEqual(corpus.buildProfileLine({ energy: 3, duration: 1 }), '游客画像：体力能爬山走远；在岛时长两三小时', 'energy + duration');
assert.strictEqual(corpus.buildProfileLine({ needs: ['乱写'], energy: 9, duration: 0 }), '', '全非法应返回空串');
assert.strictEqual(corpus.buildProfileLine({ needs: '出片', energy: 2, duration: 2 }), '游客画像：体力走走停停；在岛时长半天', 'needs 非数组应丢弃');

// ---------- 3b. 画像行落位：在【生成要求】之前、输出协议之前；空画像不追加 ----------
const profileLine = corpus.buildProfileLine({ needs: ['出片'], energy: 2 });
const spotPrompt = corpus.buildPromptV2({ mapName: '测试海滩', corpusText: '资料', profileLine });
const spotProfileAt = spotPrompt.userPrompt.indexOf('游客画像：');
const spotRequireAt = spotPrompt.userPrompt.indexOf('【生成要求】');
assert.ok(spotProfileAt > -1, '景点 prompt 应包含画像行');
assert.ok(spotProfileAt < spotRequireAt, '画像行应在【生成要求】之前');
assert.ok(spotProfileAt < spotPrompt.userPrompt.indexOf('只返回 JSON'), '画像行不应压到输出协议之后');
assert.strictEqual(corpus.buildPromptV2({ mapName: '测试海滩', corpusText: '资料' }).userPrompt.indexOf('游客画像'), -1, '空画像不应追加行');
const foodPrompt = corpus.buildPromptFoodV2({ mapName: '测试餐厅', corpusText: '资料', profileLine });
assert.ok(foodPrompt.userPrompt.indexOf('游客画像：') > -1, '餐饮 prompt 应包含画像行');
assert.ok(foodPrompt.userPrompt.indexOf('游客画像：') < foodPrompt.userPrompt.indexOf('【生成要求】'), '餐饮画像行位置应一致');
assert.strictEqual(corpus.buildPromptFoodV2({ mapName: '测试餐厅', corpusText: '资料' }).userPrompt.indexOf('游客画像'), -1, '餐饮空画像不应追加行');
// ---------- 4. energy=1 过滤硬核玩法，energy=2/3/缺省保持原行为 ----------
const fakeIndex = {
  areas: [{
    name: '测试片区',
    spots: ['测试海滩'],
    plays: [
      { text: '悬崖边看日落', audiences: ['couple'] },
      { text: '夜里下水探险', audiences: ['couple', 'hardcore'] },
      { text: '沙滩发呆', audiences: ['couple'] },
    ],
  }],
  spotCategories: { 测试海滩: 'spot' },
  styleSamples: [],
};
const fakeSpot = { mapName: '测试海滩', audiences: ['couple'], plays: ['安静听浪'] };
const baseOptions = { mapName: '测试海滩', spot: fakeSpot, index: fakeIndex, preference: 'couple' };

const relaxed = corpus.buildCorpusContext(Object.assign({}, baseOptions, { energy: 2 }));
const easy = corpus.buildCorpusContext(Object.assign({}, baseOptions, { energy: 1 }));
const defaulted = corpus.buildCorpusContext(baseOptions);
const highEnergy = corpus.buildCorpusContext(Object.assign({}, baseOptions, { energy: 3 }));
const invalidEnergy = corpus.buildCorpusContext(Object.assign({}, baseOptions, { energy: 9 }));

assert.deepStrictEqual(Object.keys(relaxed).sort(), ['mode', 'picks', 'stats', 'text'], 'buildCorpusContext 返回结构不能变');
assert.ok(relaxed.text.indexOf('悬崖边看日落') >= 0, 'energy=2 不应剔除文本命中硬核关键词的玩法');
assert.ok(relaxed.text.indexOf('夜里下水探险') >= 0, 'energy=2 不应剔除 audiences 含 hardcore 的玩法');
assert.ok(easy.text.indexOf('悬崖边看日落') < 0, 'energy=1 应剔除文本命中硬核关键词的玩法');
assert.ok(easy.text.indexOf('夜里下水探险') < 0, 'energy=1 应剔除 audiences 含 hardcore 的玩法');
assert.ok(easy.text.indexOf('安静听浪') >= 0, 'energy=1 不应误删普通玩法');
assert.strictEqual(defaulted.text, relaxed.text, 'energy 缺省时行为必须与 energy=2 完全一致');
assert.strictEqual(highEnergy.text, relaxed.text, 'energy=3 时行为必须与改动前一致');
assert.strictEqual(invalidEnergy.text, relaxed.text, '非法 energy 应静默忽略，行为与缺省一致');

// ---------- 5. 餐饮点位不受体力过滤影响：玩法是「这家店的特点」，砍掉会整块丢档 ----------
const foodIndex = {
  areas: [{ name: '测试片区', spots: ['测试餐厅'], plays: [] }],
  spotCategories: { 测试餐厅: 'food' },
  styleSamples: [],
};
const foodSpot = {
  mapName: '测试餐厅',
  category: 'food',
  plays: ['日落海景晚餐'],
  menu: { dishes: [{ name: '清蒸海鱼' }] },
};
const foodEasy = corpus.buildCorpusContext({ mapName: '测试餐厅', spot: foodSpot, index: foodIndex, preference: 'couple', energy: 1 });
assert.strictEqual(foodEasy.mode, 'food', '餐饮点位应走 food 模式');
assert.ok(foodEasy.text.indexOf('日落海景晚餐') >= 0, 'energy=1 不应剔除餐饮玩法');
console.log('Dongao profile prompt verification passed.');
