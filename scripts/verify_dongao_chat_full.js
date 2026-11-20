'use strict';

// 校验「全量语料模式」：语料生成物 + 输出分档 + 旧链路不被破坏。
// 运行：node scripts/verify_dongao_chat_full.js
// 覆盖：corpus-full.js 内容与体积、detectPlan、buildFullPrompt 两种输出规格、sanitizeReply 上限、
//       老 resolveReplyLimit 语义、老 buildContext 在排行程问题上的原始表现（回滚基线）。

const path = require('path');
const ROOT = path.join(__dirname, '..');
const kb = require(path.join(ROOT, 'cloudfunctions', 'dongaoChat', 'kb.js'));
const corpusFull = require(path.join(ROOT, 'cloudfunctions', 'dongaoChat', 'corpus-full.js'));

let pass = 0;
let fail = 0;
function ok(name, condition, extra) {
  if (condition) {
    pass += 1;
    return;
  }
  fail += 1;
  console.log('FAIL ' + name + (extra ? ' -> ' + JSON.stringify(extra) : ''));
}

// === 1. 语料生成物 ===
ok('语料长度在 3000-12000 字', corpusFull.chars >= 3000 && corpusFull.chars <= 12000, corpusFull.chars);
ok('语料字数与 text 一致', corpusFull.text.length === corpusFull.chars);
ok('点位档案 25 份', corpusFull.spotCount === 25, corpusFull.spotCount);
ok('片区 6 片', corpusFull.areaCount === 6, corpusFull.areaCount);
['婚礼堂', '蜜月阁', '南沙湾沙滩', '万山海洋生物科普馆', '山海经书屋', '阿丽拉珠海东澳岛', '观光车', '3 号线', '东澳顶线', '未采集']
  .forEach(function (token) {
    ok('语料含「' + token + '」', corpusFull.text.indexOf(token) > -1);
  });
ok('语料带停留时长', corpusFull.text.indexOf('停留 30分钟') > -1);
ok('语料带最佳时段', corpusFull.text.indexOf('最佳 15:00-18:00') > -1);
ok('语料无手机号', !/1[3-9]\d{9}/.test(corpusFull.text));
ok('语料无 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(corpusFull.text));

// === 2. 排行程识别 ===
const PLAN_QUESTIONS = [
  '下雨天一夜两天怎么排',
  '两天一夜的行程怎么规划',
  '帮我安排一天',
  '岛上半天怎么安排',
  '住一晚，第二天怎么走',
  '3日游路线怎么走',
];
PLAN_QUESTIONS.forEach(function (question) {
  ok('识别为排行程：' + question, kb.detectPlan(question) === true);
});
const NON_PLAN_QUESTIONS = ['厕所在哪', '船班几点', '婚礼堂什么时候拍照最好', '你好', '岛上有什么好吃的'];
NON_PLAN_QUESTIONS.forEach(function (question) {
  ok('不当作排行程：' + question, kb.detectPlan(question) === false);
});

// === 3. 全量语料 prompt：两种输出规格 ===
const planPrompt = kb.buildFullPrompt({
  question: '下雨天一夜两天怎么排',
  corpusText: corpusFull.text,
  envText: '天气：小雨，24°C',
  profile: { primary: 'family', needs: ['省心'], energy: 1, duration: 3 },
  entry: 'tab',
});
ok("行程问题 replyLimit=300", planPrompt.replyLimit === 300, planPrompt.replyLimit);
ok('行程问题 plan=true', planPrompt.plan === true);
ok('prompt 带整份语料', planPrompt.userPrompt.indexOf('婚礼堂') > -1 && planPrompt.userPrompt.indexOf('阿丽拉珠海东澳岛') > -1);
ok('prompt 带此刻环境', planPrompt.userPrompt.indexOf('天气：小雨') > -1);
ok('prompt 带游客画像', planPrompt.userPrompt.indexOf('【游客画像】') > -1);
ok('prompt 要求按天给动线', planPrompt.userPrompt.indexOf('第一天……；第二天……') > -1);
ok('prompt 要求不换行', planPrompt.userPrompt.indexOf('不要换行') > -1);
ok('prompt 要求不编价格时刻', planPrompt.userPrompt.indexOf('船班时刻') > -1);
ok('prompt 总长 < 12000', planPrompt.userPrompt.length + planPrompt.systemPrompt.length < 12000, planPrompt.userPrompt.length);
ok('system 自称岛上熟人', planPrompt.systemPrompt.indexOf('岛上的熟人') > -1);
ok('system 不含陪伴口径', planPrompt.systemPrompt.indexOf('陪伴') > -1 && planPrompt.systemPrompt.indexOf('不提供情感陪伴') > -1);

const factPrompt = kb.buildFullPrompt({ question: '厕所在哪', corpusText: corpusFull.text, entry: 'tab' });
ok('事实问题 replyLimit=160', factPrompt.replyLimit === 160, factPrompt.replyLimit);
ok('事实问题 plan=false', factPrompt.plan === false);
ok('事实问题提示缺口', factPrompt.userPrompt.indexOf('厕所位置') > -1);

const missionPrompt = kb.buildFullPrompt({ question: '这一站怎么玩', corpusText: corpusFull.text, entry: 'mission', spotName: '婚礼堂', mission: '拍一张有光线的照片' });
ok('mission 事实问题 replyLimit=80', missionPrompt.replyLimit === 80, missionPrompt.replyLimit);
ok('mission prompt 带当前场景', missionPrompt.userPrompt.indexOf('【当前场景】') > -1);

const missionPlan = kb.buildFullPrompt({ question: '剩下半天怎么安排', corpusText: corpusFull.text, entry: 'mission' });
ok('mission 行程问题 replyLimit=140', missionPlan.replyLimit === 140, missionPlan.replyLimit);

// === 4. 回复截断 ===
const longText = '甲'.repeat(500);
ok('sanitizeReply 默认 160', kb.sanitizeReply(longText, 'tab').length === 160);
ok('sanitizeReply 行程上限 300', kb.sanitizeReply(longText, 'tab', 300).length === 300);
ok('sanitizeReply 超限带省略号', kb.sanitizeReply(longText, 'tab', 300).slice(-1) === '…');
ok('sanitizeReply 短文本不动', kb.sanitizeReply('岛上风大，记得戴帽子。', 'tab', 300) === '岛上风大，记得戴帽子。');

// === 5. 旧链路不变（回滚基线） ===
ok('老 resolveReplyLimit(tab)=160', kb.resolveReplyLimit('tab') === 160);
ok('老 resolveReplyLimit(mission)=80', kb.resolveReplyLimit('mission') === 80);
ok('老 resolveReplyLimit()=160', kb.resolveReplyLimit() === 160);
const ctx = kb.buildContext({ question: '一夜两天怎么排', index: null, island: null, spotProfiles: {} });
ok('老检索对排行程问题仍然空上下文（说明全量模式确实绕开了它）', ctx.hit === 'none' && ctx.text === '');

console.log('\n[verify_dongao_chat_full] pass=' + pass + ' fail=' + fail);
if (fail) process.exit(1);
