// M1 画像纯函数自检：4 题权重表 / 归一化评分 / primary·secondary / needs / 7 天 TTL / 脏数据兜底。
// 契约：.tmp/m1-contract.md §1。纯 node 断言，不依赖微信运行时。
const assert = require('assert');

const {
  PROFILE_STORAGE_KEY,
  PROFILE_VERSION,
  PROFILE_TTL_MS,
  AUDIENCE_KEYS,
  NEED_KEYS,
  ENERGY_LABELS,
  DURATION_LABELS,
  AUDIENCE_LABELS,
  getQuestions,
  createEmptyProfile,
  scoreProfile,
  sanitizeProfile,
  deferProfile,
  shouldAskProfile,
  isProfileFresh,
  isProfileComplete,
  applyChatSignal,
  describeProfile,
  readProfile,
  writeProfile,
  clearProfile,
  buildProfileView,
  removeNeed,
} = require('../miniprogram/utils/dongao-profile');

let assertions = 0;
function ok(condition, message) {
  assertions += 1;
  assert.ok(condition, message);
}
function eq(actual, expected, message) {
  assertions += 1;
  assert.deepStrictEqual(actual, expected, message);
}

const FIXED_NOW = 1730000000000;
const EMPTY_PROFILE = {
  version: 1,
  answeredAt: 0,
  expiresAt: 0,
  deferredAt: 0,
  skipped: [],
  answers: {},
  scores: { couple: 0, family: 0, elder: 0, hardcore: 0 },
  primary: 'general',
  secondary: '',
  needs: [],
  energy: 2,
  duration: 2,
  signalCount: 0,
  signals: {},
};

// ---------- 常量 ----------
eq(PROFILE_STORAGE_KEY, 'dongao_profile_v1', 'storage key');
eq(PROFILE_VERSION, 1, 'version');
eq(PROFILE_TTL_MS, 7 * 24 * 60 * 60 * 1000, 'TTL 必须正好 7 天');
eq(AUDIENCE_KEYS, ['couple', 'family', 'elder', 'hardcore'], '客群枚举顺序');
eq(NEED_KEYS, ['出片', '科普', '省心', '挑战'], 'needs 枚举顺序');
eq(ENERGY_LABELS, { 1: '尽量少走', 2: '走走停停', 3: '能爬山走远' }, '体力文案');
eq(DURATION_LABELS, { 1: '两三小时', 2: '半天', 3: '一整天以上' }, '时长文案');
eq(AUDIENCE_LABELS, {
  couple: '情侣 / 朋友',
  family: '带娃家庭',
  elder: '带长辈',
  hardcore: '硬核探索',
  general: '通用',
}, '客群文案');

// ---------- 题目与权重表（冻结契约，逐项断言） ----------
const questions = getQuestions();
eq(questions.map((q) => q.id), ['companion', 'goal', 'energy', 'duration', 'source'], '题目顺序固定（前 4 题计分，第 5 题只采集渠道）');
eq(questions.map((q) => q.defaultAnswer), [1, 0, 1, 1, -1], 'defaultAnswer 表（source 无默认）');
eq(questions.map((q) => q.title), ['这次和谁一起？', '最想要什么？', '体力节奏？', '在岛上多久？', '从哪儿知道东澳岛的？'], '题目文案');
eq(questions[0].options.map((o) => o.label), ['一个人', '伴侣或朋友', '带孩子', '带长辈'], 'Q1 选项顺序');
eq(questions[0].options.map((o) => o.weights), [
  { couple: 10, hardcore: 25 },
  { couple: 40, hardcore: 10 },
  { family: 40, couple: 5 },
  { elder: 40, family: 5 },
], 'Q1 权重表');

eq(questions[1].options.map((o) => o.label), ['好看好拍', '孩子有收获', '轻松省心', '玩点有意思的'], 'Q2 选项顺序');
eq(questions[1].options.map((o) => o.weights), [
  { couple: 20 },
  { family: 20 },
  { elder: 20 },
  { hardcore: 20 },
], 'Q2 权重表');
eq(questions[1].options.map((o) => o.need), ['出片', '科普', '省心', '挑战'], 'Q2 need 表');

eq(questions[2].options.map((o) => o.label), ['能爬山走远', '走走停停', '尽量少走'], 'Q3 选项顺序');
eq(questions[2].options.map((o) => o.energy), [3, 2, 1], 'Q3 energy 表');
eq(questions[2].options.map((o) => o.weights || null), [
  { hardcore: 15 },
  null,
  { elder: 15, family: 5 },
], 'Q3 权重表');

eq(questions[3].options.map((o) => o.label), ['两三小时', '半天', '一整天', '住一晚'], 'Q4 选项顺序');
eq(questions[3].options.map((o) => o.duration), [1, 2, 3, 3], 'Q4 duration 表');
eq(questions[3].options.map((o) => o.weights || null), [
  null,
  null,
  null,
  { couple: 5, elder: 5 },
], 'Q4 权重表');

// Q5 只采集渠道：不参与评分，跳过也不能替用户编一条渠道
ok(questions[4].collectOnly === true, 'Q5 标记 collectOnly');
eq(questions[4].options.length, 4, 'Q5 四个渠道选项');
eq(questions[4].options.map((o) => o.weights || null), [null, null, null, null], 'Q5 无权重');
eq(scoreProfile({ source: 2 }).answers, { source: 2 }, 'Q5 答案会被存下来');
eq(scoreProfile({ source: 2 }).scores, { couple: 0, family: 0, elder: 0, hardcore: 0 }, 'Q5 不影响客群分数');
eq(scoreProfile({}, { skipped: ['source'] }).answers, {}, 'Q5 跳过不写默认渠道');

// 非对称项：同样"一个人"和"伴侣"不能互相替代
ok(questions[0].options[0].weights.hardcore > questions[0].options[0].weights.couple, '一个人偏硬核');
ok(questions[0].options[1].weights.couple > questions[0].options[1].weights.hardcore, '伴侣或朋友偏情侣');
ok(questions[3].options[3].duration === 3, '住一晚也按一整天时长');
ok(questions[3].options[3].weights.couple === 5 && questions[3].options[3].weights.elder === 5, '住一晚同时偏情侣与长辈');

// getQuestions 必须返回副本，页面改了不能污染权重表
const questionCopy = getQuestions();
questionCopy[0].title = '改坏了';
questionCopy[0].options[0].weights.couple = 999;
ok(getQuestions()[0].title === '这次和谁一起？', 'getQuestions 返回副本（title）');
ok(getQuestions()[0].options[0].weights.couple === 10, 'getQuestions 返回副本（weights）');

// 图片选项素材必须真的存在：wxml 直接引用 option.img，缺文件就是线上裂图。
const fs = require('fs');
const path = require('path');
const MP_ROOT = path.resolve(__dirname, '..', 'miniprogram');
questions.forEach((question) => {
  question.options.forEach((option) => {
    if (!option.img) return;
    assert.ok(option.img.charAt(0) === '/', '选项图应是 / 开头的包内路径：' + option.img);
    assert.ok(fs.existsSync(path.join(MP_ROOT, option.img)), '选项图素材缺失：' + option.img);
  });
});

// ---------- 空画像 ----------
eq(createEmptyProfile(), EMPTY_PROFILE, 'createEmptyProfile 字段');
eq(createEmptyProfile(FIXED_NOW), EMPTY_PROFILE, 'createEmptyProfile 的 now 不影响空画像');

// ---------- 评分：Q1 逐项 ----------
eq(scoreProfile({ companion: 0 }).scores, { couple: 40, family: 0, elder: 0, hardcore: 100 }, 'Q1-0 评分');
eq(scoreProfile({ companion: 1 }).scores, { couple: 100, family: 0, elder: 0, hardcore: 25 }, 'Q1-1 评分');
eq(scoreProfile({ companion: 2 }).scores, { couple: 13, family: 100, elder: 0, hardcore: 0 }, 'Q1-2 评分');
eq(scoreProfile({ companion: 3 }).scores, { couple: 0, family: 13, elder: 100, hardcore: 0 }, 'Q1-3 评分');
ok(scoreProfile({ companion: 0 }).primary === 'hardcore', '一个人 → primary hardcore');
ok(scoreProfile({ companion: 1 }).primary === 'couple', '伴侣/朋友 → primary couple');
ok(scoreProfile({ companion: 2 }).primary === 'family', '带孩子 → primary family');
ok(scoreProfile({ companion: 3 }).primary === 'elder', '带长辈 → primary elder');

// ---------- 评分：Q2 逐项（分数 + need） ----------
eq(scoreProfile({ goal: 0 }).scores, { couple: 100, family: 0, elder: 0, hardcore: 0 }, 'Q2-0 评分');
eq(scoreProfile({ goal: 0 }).needs, ['出片'], 'Q2-0 need');
eq(scoreProfile({ goal: 1 }).scores, { couple: 0, family: 100, elder: 0, hardcore: 0 }, 'Q2-1 评分');
eq(scoreProfile({ goal: 1 }).needs, ['科普'], 'Q2-1 need');
eq(scoreProfile({ goal: 2 }).scores, { couple: 0, family: 0, elder: 100, hardcore: 0 }, 'Q2-2 评分');
eq(scoreProfile({ goal: 2 }).needs, ['省心'], 'Q2-2 need');
eq(scoreProfile({ goal: 3 }).scores, { couple: 0, family: 0, elder: 0, hardcore: 100 }, 'Q2-3 评分');
eq(scoreProfile({ goal: 3 }).needs, ['挑战'], 'Q2-3 need');

// ---------- 评分：Q3 / Q4 逐项 ----------
eq(scoreProfile({ energy: 0 }).energy, 3, 'Q3-0 energy');
ok(scoreProfile({ energy: 0 }).primary === 'hardcore', 'Q3-0 加权 hardcore');
eq(scoreProfile({ energy: 1 }).energy, 2, 'Q3-1 energy');
ok(scoreProfile({ energy: 1 }).primary === 'general', '只答走走停停不足以判定客群');
eq(scoreProfile({ energy: 2 }).energy, 1, 'Q3-2 energy');
eq(scoreProfile({ energy: 2 }).scores, { couple: 0, family: 33, elder: 100, hardcore: 0 }, 'Q3-2 评分');

eq(scoreProfile({ duration: 0 }).duration, 1, 'Q4-0 duration');
eq(scoreProfile({ duration: 1 }).duration, 2, 'Q4-1 duration');
eq(scoreProfile({ duration: 2 }).duration, 3, 'Q4-2 duration');
eq(scoreProfile({ duration: 3 }).duration, 3, 'Q4-3 duration');
eq(scoreProfile({ duration: 3 }).scores, { couple: 100, family: 0, elder: 100, hardcore: 0 }, '住一晚的客群权重');
ok(scoreProfile({ duration: 3 }).primary === 'couple' && scoreProfile({ duration: 3 }).secondary === 'elder', '住一晚 → couple + secondary elder');

// 缺省维度
ok(scoreProfile({}).energy === 2 && scoreProfile({}).duration === 2, 'energy/duration 缺省 2');

// ---------- primary 并列取序 ----------
const tieCoupleHardcore = scoreProfile({ companion: 1, goal: 3, energy: 0, duration: 3 });
eq(tieCoupleHardcore.scores, { couple: 100, family: 0, elder: 11, hardcore: 100 }, '并列 100 的评分');
ok(tieCoupleHardcore.primary === 'couple', '并列时 couple 先于 hardcore');
ok(tieCoupleHardcore.secondary === 'hardcore', '并列时第二大取 hardcore');
eq(tieCoupleHardcore.energy, 3, '并列样本 energy');
eq(tieCoupleHardcore.duration, 3, '并列样本 duration');

const tieFamilyHardcore = scoreProfile({ companion: 0, goal: 1, energy: 2 });
eq(tieFamilyHardcore.scores, { couple: 40, family: 100, elder: 60, hardcore: 100 }, 'family/hardcore 并列评分');
ok(tieFamilyHardcore.primary === 'family', '并列时 family 先于 hardcore');

// ---------- score < 30 → general ----------
const weak = scoreProfile({});
ok(weak.primary === 'general' && weak.secondary === '', '空答案 → general 且无 secondary');
eq(weak.scores, { couple: 0, family: 0, elder: 0, hardcore: 0 }, '空答案四项 0 分');
eq(weak.needs, [], '空答案无 needs');
eq(weak.answers, {}, '空答案不写 answers');
const invalidIndex = scoreProfile({ companion: 9 });
ok(invalidIndex.primary === 'general', '非法选项下标 → general');
eq(invalidIndex.answers, {}, '非法选项下标不落 answers');

// ---------- secondary 0.6 阈值 ----------
ok(scoreProfile({ companion: 1 }).secondary === '', '25 < 60 不给 secondary');
ok(scoreProfile({ companion: 0, goal: 0 }).secondary === 'hardcore', '83 >= 60 给 secondary');
ok(scoreProfile({ companion: 2 }).secondary === '', '13 < 60 不给 secondary');
ok(scoreProfile({ companion: 1, goal: 0 }).secondary === '', 'single primary 无 secondary');

// ---------- 跳过题按 defaultAnswer 计分 ----------
const skippedGoal = scoreProfile({}, { skipped: ['goal'] });
eq(skippedGoal.answers, { goal: 0 }, '跳过题也落默认选项');
eq(skippedGoal.needs, ['出片'], '跳过 Q2 用默认 need');
eq(skippedGoal.skipped, ['goal'], 'skipped 记录');
eq(skippedGoal.scores, { couple: 100, family: 0, elder: 0, hardcore: 0 }, '跳过 Q2 的权重');
ok(skippedGoal.primary === 'couple', '跳过 Q2 后 primary couple');

const partialSkipped = scoreProfile({ goal: 1 }, { skipped: ['companion', 'energy', 'duration'] });
eq(partialSkipped.answers, { companion: 1, goal: 1, energy: 1, duration: 1 }, '三题跳过都补默认下标');
eq(partialSkipped.scores, { couple: 100, family: 50, elder: 0, hardcore: 25 }, '跳过题的默认权重参与计分');
eq(partialSkipped.needs, ['科普'], '已答的 Q2 覆盖默认 need');
ok(partialSkipped.secondary === '', 'family 50 < 60 不给 secondary');
ok(partialSkipped.energy === 2 && partialSkipped.duration === 2, '跳过题取默认 energy/duration');

eq(scoreProfile({}, { skipped: ['goal', 'goal', 'nope'] }).skipped, ['goal'], 'skipped 去重且过滤非法 id');
const answerWins = scoreProfile({ goal: 1 }, { skipped: ['goal'] });
eq(answerWins.needs, ['科普'], '答案优先于 skipped 默认值');

// ---------- answeredAt / expiresAt ----------
const stamped = scoreProfile({ companion: 1 }, { answeredAt: FIXED_NOW });
eq(stamped.answeredAt, FIXED_NOW, 'answeredAt 可注入');
eq(stamped.expiresAt, FIXED_NOW + PROFILE_TTL_MS, 'expiresAt = answeredAt + 7 天');
const autoStamped = scoreProfile({ companion: 1 });
ok(autoStamped.answeredAt > 0, 'answeredAt 缺省为当前时间');
eq(autoStamped.expiresAt - autoStamped.answeredAt, PROFILE_TTL_MS, '缺省 answeredAt 也算满 7 天');

// ---------- signals 带入评分 ----------
const withSignals = scoreProfile({ companion: 1, goal: 0 }, {
  answeredAt: FIXED_NOW,
  profile: { signalCount: 2, signals: { 出片: 4, 省心: 3, 挑战: 2 } },
});
eq(withSignals.signals, { 出片: 4, 省心: 3, 挑战: 2 }, 'signals 原样带入');
eq(withSignals.signalCount, 2, 'signalCount 原样带入');
eq(withSignals.needs, ['出片', '省心'], 'Q2 need + 累计 ≥3 的 signal 取 top2');
const cappedSignals = scoreProfile({ companion: 1 }, { profile: { signals: { 出片: 9 } } });
eq(cappedSignals.signals, { 出片: 5 }, 'signals 单项上限 5');
eq(cappedSignals.needs, ['出片'], 'signal 单项 ≥3 进 needs');

// ---------- sanitizeProfile 脏数据兜底 ----------
eq(sanitizeProfile(null), EMPTY_PROFILE, 'null → 空画像');
eq(sanitizeProfile(undefined), EMPTY_PROFILE, 'undefined → 空画像');
eq(sanitizeProfile('bad'), EMPTY_PROFILE, '字符串 → 空画像');
eq(sanitizeProfile([]), EMPTY_PROFILE, '数组 → 空画像');
eq(sanitizeProfile({ version: 2, answers: { companion: 1 } }), EMPTY_PROFILE, '版本不符 → 空画像');
eq(sanitizeProfile({ version: 1, answers: [] }), EMPTY_PROFILE, 'answers 非对象 → 空画像');

const dirty = sanitizeProfile({
  version: 1,
  answeredAt: FIXED_NOW,
  expiresAt: 999,
  answers: { companion: 1, goal: 9, bogus: 1 },
  skipped: ['energy', 'nope', 'energy'],
  scores: { couple: 200, family: -5, elder: 'x' },
  primary: 'alien',
  secondary: 'bogus',
  needs: ['出片', '幽灵', '出片', '科普', '挑战'],
  energy: 9,
  duration: 0,
  signalCount: 'x',
  signals: { 出片: 9, 幽灵: 3 },
});
eq(dirty.expiresAt, FIXED_NOW + PROFILE_TTL_MS, '过期时间由 answeredAt 重新推导');
eq(dirty.answers, { companion: 1 }, '非法选项下标被丢弃');
eq(dirty.skipped, ['energy'], 'skipped 过滤非法 id');
eq(dirty.scores, { couple: 100, family: 0, elder: 0, hardcore: 0 }, 'scores 夹到 0–100 整数');
ok(dirty.primary === 'general' && dirty.secondary === '', '非法 primary/secondary 归位');
eq(dirty.needs, ['出片', '科普'], 'needs 只留白名单且最多 2 个');
ok(dirty.energy === 2 && dirty.duration === 2, '非法 energy/duration 回落到 2');
ok(dirty.signalCount === 0, '非法 signalCount 归 0');
eq(dirty.signals, { 出片: 5 }, 'signals 过滤白名单 + 上限 5');
eq(sanitizeProfile({ version: 1, answers: {}, deferredAt: FIXED_NOW }).deferredAt, FIXED_NOW, 'deferredAt 原样保留');
eq(sanitizeProfile({ version: 1, answers: {}, deferredAt: 'x' }).deferredAt, 0, '非法 deferredAt 归 0');

// ---------- deferProfile / shouldAskProfile（「稍后再说」口径） ----------
const emptyProfile = createEmptyProfile();
ok(shouldAskProfile(emptyProfile, FIXED_NOW), '空画像要出问卷');
const deferred = deferProfile(emptyProfile, FIXED_NOW);
eq(deferred.deferredAt, FIXED_NOW, 'deferProfile 写入 deferredAt');
eq(deferred.answeredAt, 0, '稍后再说不能写 answeredAt（否则会被当成答过题）');
eq(deferred.expiresAt, 0, '稍后再说不能刷新 expiresAt');
ok(!shouldAskProfile(deferred, FIXED_NOW + 1), '刚跳过不再追问');
ok(!shouldAskProfile(deferred, FIXED_NOW + PROFILE_TTL_MS - 1), '跳过后的 7 天内不追问');
ok(shouldAskProfile(deferred, FIXED_NOW + PROFILE_TTL_MS), '跳过满 7 天后重新出问卷');
const freshForAsk = scoreProfile({ companion: 1 }, { answeredAt: FIXED_NOW });
ok(!shouldAskProfile(freshForAsk, FIXED_NOW), '画像新鲜时不出问卷');
eq(shouldAskProfile(null, FIXED_NOW), true, 'null 画像要出问卷');
ok(deferProfile(null, FIXED_NOW).deferredAt === FIXED_NOW, 'deferProfile 容忍脏入参');
eq(emptyProfile.deferredAt, 0, 'deferProfile 不改入参');

const secondarySame = sanitizeProfile({
  version: 1,
  answers: { companion: 1 },
  primary: 'couple',
  secondary: 'couple',
});
ok(secondarySame.secondary === '', 'secondary 不能等于 primary');

const keepsValid = sanitizeProfile({
  version: 1,
  answeredAt: FIXED_NOW,
  expiresAt: FIXED_NOW + PROFILE_TTL_MS,
  answers: { companion: 1, goal: 0, energy: 1, duration: 1 },
  scores: { couple: 60, family: 20, elder: 10, hardcore: 10 },
  primary: 'couple',
  secondary: 'family',
  needs: ['出片'],
  energy: 1,
  duration: 1,
  signalCount: 2,
  signals: { 出片: 3 },
});
ok(keepsValid.primary === 'couple' && keepsValid.secondary === 'family', '合法字段原样保留');
eq(keepsValid.expiresAt, FIXED_NOW + PROFILE_TTL_MS, '合法 expiresAt 与 answeredAt 一致');

// ---------- isProfileFresh ----------
const fresh = scoreProfile({ companion: 1 }, { answeredAt: FIXED_NOW });
ok(isProfileFresh(fresh, FIXED_NOW), '刚开始新鲜');
ok(isProfileFresh(fresh, FIXED_NOW + PROFILE_TTL_MS - 1), '过期前一毫秒仍新鲜');
ok(!isProfileFresh(fresh, FIXED_NOW + PROFILE_TTL_MS), 'expiresAt == now 视为过期');
ok(!isProfileFresh(fresh, FIXED_NOW + PROFILE_TTL_MS + 1), '过期后不新鲜');
ok(!isProfileFresh({ ...fresh, version: 2 }, FIXED_NOW), '版本不符不新鲜');
ok(!isProfileFresh(createEmptyProfile(), FIXED_NOW), '空 answers 不新鲜');
ok(!isProfileFresh({ ...fresh, answers: {} }, FIXED_NOW), 'answers 为空不新鲜');
ok(!isProfileFresh(null, FIXED_NOW), '非对象不新鲜');
ok(isProfileFresh({ ...fresh, expiresAt: Date.now() + 60000 }, Date.now()), 'now 缺省用当前时间');
ok(!isProfileFresh({ ...fresh, expiresAt: Date.now() - 1000 }, Date.now()), 'now 缺省可判过期');

// ---------- isProfileComplete ----------
// 完整判据覆盖全部 5 题：来源题要么答、要么明确跳过。
ok(isProfileComplete(scoreProfile({ companion: 1, goal: 0, energy: 1, duration: 1, source: 0 })), '五题答完即完整');
ok(isProfileComplete(scoreProfile({ companion: 1, goal: 0, energy: 1, duration: 1 }, { skipped: ['source'] })), '来源题跳过也算已处理');
ok(!isProfileComplete(scoreProfile({ companion: 1, goal: 0, energy: 1, duration: 1 })), '来源题没答没跳过不算完整');
ok(!isProfileComplete(scoreProfile({ companion: 1, goal: 0, energy: 1 }, { skipped: ['source'] })), '缺一题不完整');
ok(isProfileComplete(scoreProfile({ companion: 1, goal: 0, energy: 1 }, { skipped: ['duration', 'source'] })), 'skipped 题算已处理');
ok(!isProfileComplete({ answers: { companion: 1, goal: 0, energy: 1, duration: 9 }, skipped: [] }), '非法下标不算完整');
ok(!isProfileComplete(null), 'null 不完整');

// ---------- applyChatSignal ----------
const base = scoreProfile({ companion: 1, goal: 0 }, { answeredAt: FIXED_NOW });
eq(base.needs, ['出片'], 'base needs');

const badNeed = applyChatSignal(base, { need: '好看', delta: 1 });
ok(badNeed.changed === false && badNeed.profile === base, '非法 need 原样返回');
[0, -1, NaN, '1', null, undefined].forEach((delta) => {
  const result = applyChatSignal(base, { need: '科普', delta });
  ok(result.changed === false, '非法 delta 原样返回: ' + String(delta));
});
ok(applyChatSignal(null, { need: '科普', delta: 1 }).changed === false, '非法 profile 原样返回');

const firstSignal = applyChatSignal(base, { need: '科普', delta: 1 });
ok(firstSignal.changed === true, '首次 signal 生效');
eq(firstSignal.profile.signals, { 科普: 1 }, '单项计数 +1');
eq(firstSignal.profile.signalCount, 1, 'signalCount +1');
ok(firstSignal.profile.needs.indexOf('科普') === -1, '累计 1 次不进 needs');

const secondSignal = applyChatSignal(firstSignal.profile, { need: '科普', delta: 1 });
ok(secondSignal.profile.needs.indexOf('科普') === -1, '累计 2 次不进 needs');

const thirdSignal = applyChatSignal(secondSignal.profile, { need: '科普', delta: 1 });
eq(thirdSignal.profile.signals, { 科普: 3 }, '累计 3 次');
eq(thirdSignal.profile.needs, ['科普', '出片'], '累计 3 次才并入 needs，并按频次降序');
eq(thirdSignal.profile.signalCount, 3, 'signalCount 累计');
eq(thirdSignal.profile.primary, base.primary, '不改 primary');
eq(thirdSignal.profile.secondary, base.secondary, '不改 secondary');
eq(thirdSignal.profile.scores, base.scores, '不改 scores');
eq(thirdSignal.profile.answers, base.answers, '不改 answers');
eq(base.signals, {}, 'applyChatSignal 不改入参 signals');
eq(base.needs, ['出片'], 'applyChatSignal 不改入参 needs');
ok(base.signalCount === 0, 'applyChatSignal 不改入参 signalCount');

let top2 = applyChatSignal(thirdSignal.profile, { need: '省心', delta: 1 });
top2 = applyChatSignal(top2.profile, { need: '省心', delta: 1 });
top2 = applyChatSignal(top2.profile, { need: '省心', delta: 1 });
eq(top2.profile.signals, { 科普: 3, 省心: 3 }, '两个 signal 同频次');
eq(top2.profile.needs, ['科普', '省心'], 'needs top2，同频次按 NEED_KEYS 顺序');

let capped = base;
for (let i = 0; i < 7; i += 1) {
  capped = applyChatSignal(capped, { need: '出片', delta: 1 }).profile;
}
eq(capped.signals, { 出片: 5 }, '单项计数上限 5');
ok(capped.signalCount === 7, '到上限后 signalCount 仍累计');
ok(capped.needs.indexOf('出片') > -1, '到上限后仍在 needs');

// ---------- describeProfile ----------
const described = describeProfile(scoreProfile({ companion: 1, goal: 0, energy: 0, duration: 0 }, { answeredAt: FIXED_NOW }));
eq(described, {
  primaryLabel: '情侣 / 朋友',
  secondaryLabel: '',
  needsLabels: ['出片'],
  energyLabel: '能爬山走远',
  durationLabel: '两三小时',
}, 'describeProfile 文案');

const describedSecondary = describeProfile(scoreProfile({ duration: 3 }, { answeredAt: FIXED_NOW }));
eq(describedSecondary, {
  primaryLabel: '情侣 / 朋友',
  secondaryLabel: '带长辈',
  needsLabels: [],
  energyLabel: '走走停停',
  durationLabel: '一整天以上',
}, 'describeProfile secondary 文案');

eq(describeProfile(null), {
  primaryLabel: '通用',
  secondaryLabel: '',
  needsLabels: [],
  energyLabel: '走走停停',
  durationLabel: '半天',
}, 'describeProfile 空画像兜底');

// ---------- M5-A storage 适配器：readProfile / writeProfile / clearProfile ----------
function createMemoryStorage() {
  const store = Object.create(null);
  return {
    store,
    getStorageSync(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? JSON.parse(JSON.stringify(store[key])) : '';
    },
    setStorageSync(key, value) {
      store[key] = JSON.parse(JSON.stringify(value));
    },
    removeStorageSync(key) {
      delete store[key];
    },
  };
}

// 坏 storage：三个方法都抛错。画像块是首屏可选内容，任何 storage 异常都不能把页面打白。
const badStorage = {
  getStorageSync() { throw new Error('get fail'); },
  setStorageSync() { throw new Error('set fail'); },
  removeStorageSync() { throw new Error('remove fail'); },
};

eq(readProfile(null), createEmptyProfile(), 'readProfile 无 storage 返回空画像');
eq(readProfile({}), createEmptyProfile(), 'readProfile 缺方法返回空画像');
eq(readProfile(badStorage), createEmptyProfile(), 'readProfile 读抛错返回空画像，不抛');
ok(writeProfile(null, createEmptyProfile()) === null, 'writeProfile 无 storage 返回 null');
ok(writeProfile({}, createEmptyProfile()) === null, 'writeProfile 缺方法返回 null');
ok(writeProfile(badStorage, createEmptyProfile()) === null, 'writeProfile 写抛错返回 null，不抛');
ok(writeProfile(createMemoryStorage(), null) === null, 'writeProfile 非法 profile 返回 null');
ok(writeProfile(createMemoryStorage(), 'not-an-object') === null, 'writeProfile 非对象 profile 返回 null');
ok(clearProfile(null) === false, 'clearProfile 无 storage 返回 false');
ok(clearProfile({}) === false, 'clearProfile 缺方法返回 false');
ok(clearProfile(badStorage) === false, 'clearProfile 删抛错返回 false，不抛');

const memoryStorage = createMemoryStorage();
const storedProfile = scoreProfile({ companion: 1, goal: 0, energy: 0, duration: 3 }, { answeredAt: FIXED_NOW });
eq(writeProfile(memoryStorage, storedProfile), storedProfile, 'writeProfile 返回实际写入的 profile');
eq(readProfile(memoryStorage), sanitizeProfile(storedProfile), '注入 storage 写入后读出一致');
ok(clearProfile(memoryStorage) === true, 'clearProfile 成功返回 true');
eq(readProfile(memoryStorage), createEmptyProfile(), '清除后读到空画像');
ok(clearProfile(memoryStorage) === true, '无 key 时 clearProfile 仍返回 true');

// ---------- M5-A buildProfileView ----------
const emptyView = buildProfileView(createEmptyProfile(), FIXED_NOW);
ok(emptyView.hasAnswers === false, '空画像 hasAnswers=false');
eq(emptyView.primaryLabel, '通用', '空画像 primaryLabel=通用');
eq(emptyView.secondaryLabel, '', '空画像 secondaryLabel 空串');
eq(emptyView.summaryLine, '', '空画像 summaryLine 空串');
eq(emptyView.bars.map((item) => item.key), AUDIENCE_KEYS, 'bars 固定 4 项且顺序为 AUDIENCE_KEYS');
eq(emptyView.bars.map((item) => item.label), ['情侣 / 朋友', '带娃家庭', '带长辈', '硬核探索'], 'bars label 同 AUDIENCE_LABELS 口径');
eq(emptyView.bars.map((item) => item.score), [0, 0, 0, 0], '空画像 bars 全 0');
eq(emptyView.chatNeeds, [], '空画像无对话偏好');
eq(emptyView.updatedLabel, '', 'answeredAt=0 不显示更新文案');
ok(emptyView.fresh === false, '空画像不新鲜');

const fullProfileForView = scoreProfile({ companion: 1, goal: 0, energy: 0, duration: 0 }, { answeredAt: FIXED_NOW });
const fullView = buildProfileView(fullProfileForView, FIXED_NOW);
ok(fullView.hasAnswers === true, '答过题 hasAnswers=true');
eq(fullView.summaryLine, '情侣 / 朋友 · 两三小时 · 能爬山走远', 'summaryLine 按 primary→secondary→duration→energy 拼接并跳过空项');
eq(fullView.bars.map((item) => item.score), AUDIENCE_KEYS.map((key) => fullProfileForView.scores[key]), 'bars score 取画像 scores');
ok(fullView.bars.every((item) => Number.isInteger(item.score) && item.score >= 0 && item.score <= 100), 'bars score 为 0–100 整数');
eq(fullView.updatedLabel, '今天更新', '同一自然日更新文案');
ok(fullView.fresh === true, '刚答完的画像新鲜');

const secondaryView = buildProfileView(scoreProfile({ duration: 3 }, { answeredAt: FIXED_NOW }), FIXED_NOW);
eq(secondaryView.secondaryLabel, '带长辈', 'secondaryLabel 同 AUDIENCE_LABELS 口径');
eq(secondaryView.summaryLine, '情侣 / 朋友 · 带长辈 · 一整天以上 · 走走停停', 'summaryLine 含 secondary 且顺序固定');

const DAY_MS = 24 * 60 * 60 * 1000;
eq(buildProfileView(storedProfile, FIXED_NOW).updatedLabel, '今天更新', '同日 answeredAt → 今天更新');
eq(buildProfileView({ ...storedProfile, answeredAt: FIXED_NOW - DAY_MS }, FIXED_NOW).updatedLabel, '昨天更新', '1 天前 → 昨天更新');
eq(buildProfileView({ ...storedProfile, answeredAt: FIXED_NOW - 3 * DAY_MS }, FIXED_NOW).updatedLabel, '3 天前更新', '3 天前 → 3 天前更新');

const signalView = buildProfileView({
  ...fullProfileForView,
  signals: { 省心: 2, 出片: 2, 科普: 5, 挑战: 1 },
  needs: ['科普', '出片'],
  signalCount: 10,
}, FIXED_NOW);
eq(signalView.chatNeeds, [
  { need: '科普', count: 5 },
  { need: '出片', count: 2 },
  { need: '省心', count: 2 },
  { need: '挑战', count: 1 },
], 'chatNeeds 按 count 降序、同分按 NEED_KEYS 顺序');
ok(signalView.chatNeeds.length <= 4, 'chatNeeds 最多 4 项');
eq(
  buildProfileView({ ...fullProfileForView, signals: { 好看: 9, 出片: 1 } }, FIXED_NOW).chatNeeds,
  [{ need: '出片', count: 1 }],
  '非法 signal key 不进 chatNeeds'
);

// ---------- M5-A removeNeed ----------
const needBase = {
  ...fullProfileForView,
  needs: ['科普', '出片'],
  signals: { 出片: 3, 科普: 2 },
  signalCount: 5,
};
const needSnapshot = JSON.parse(JSON.stringify(needBase));
const invalidNeedResult = removeNeed(needBase, '好看');
ok(invalidNeedResult.changed === false && invalidNeedResult.profile === needBase, '非法 need 原对象原样返回');
const absentNeedResult = removeNeed(needBase, '挑战');
ok(absentNeedResult.changed === false && absentNeedResult.profile === needBase, 'need 不在 signals/needs 时原样返回');
const removedResult = removeNeed(needBase, '出片');
ok(removedResult.changed === true, '正常移除 changed=true');
ok(removedResult.profile !== needBase, '正常移除返回新对象');
eq(removedResult.profile.signals, { 科普: 2 }, '只删 signals[need]，其它 signal 保留');
eq(removedResult.profile.needs, ['科普'], 'needs 同步过滤掉该 need');
eq(removedResult.profile.signalCount, 5, 'signalCount 不变');
eq(removedResult.profile.answers, needBase.answers, 'answers 不变');
eq(removedResult.profile.scores, needBase.scores, 'scores 不变');
eq(needBase, needSnapshot, 'removeNeed 不改入参');
eq(buildProfileView(removedResult.profile, FIXED_NOW).chatNeeds, [{ need: '科普', count: 2 }], '移除后视图 chips 同步');
ok(removeNeed(null, '出片').changed === false, '非法 profile 原样返回');
const needsOnly = { ...fullProfileForView, needs: ['省心'], signals: {} };
const needsOnlyResult = removeNeed(needsOnly, '省心');
ok(needsOnlyResult.changed === true && needsOnlyResult.profile.needs.length === 0, 'need 只在 needs 里也能清掉');

console.log('Dongao profile verification passed (' + assertions + ' assertions).');
