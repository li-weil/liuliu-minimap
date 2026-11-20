'use strict';

// 生成 cloudfunctions/dongaoChat/corpus-full.js：把东澳岛已采集语料压成一份可「全量注入」的纯文本。
// 目的：对话不再按关键词切片检索，模型拿到整份资料自己组合（demo 版）。
// 用法：node scripts/build_dongao_chat_corpus.js
// 口径：只搬事实字段，不带 raw/source/version；未采集项单列，让模型知道哪些必须说「没收录」。

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CORPUS_DIR = path.join(ROOT, '东澳岛', 'data', 'corpus');
const OUT_FILE = path.join(ROOT, 'cloudfunctions', 'dongaoChat', 'corpus-full.js');
const MAX_CHARS = 12000;

const SECTION_ORDER = ['arrival', 'transport', 'emergency', 'facilities', 'pitfalls'];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function clean(value) {
  return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
}

function joinList(list, max) {
  const items = (Array.isArray(list) ? list : [])
    .map(function (item) {
      if (item && typeof item === 'object') return clean(item.text !== undefined ? item.text : item.name);
      return clean(item);
    })
    .filter(Boolean);
  return items.slice(0, max).join('、');
}

function buildIslandBlock(island) {
  const lines = ['【岛级档案】'];
  SECTION_ORDER.forEach(function (key) {
    const section = island.sections && island.sections[key];
    if (!section || !Array.isArray(section.items)) return;
    section.items.forEach(function (item) {
      const text = clean(item && item.text);
      if (text) lines.push(section.title + '：' + text);
    });
  });
  return lines;
}

function buildAreaBlock(index) {
  const lines = ['【片区与点位（共 ' + index.areas.length + ' 片）】'];
  index.areas.forEach(function (area) {
    const spots = (Array.isArray(area.spots) ? area.spots : []).map(clean).filter(Boolean);
    let line = clean(area.name) + '：点位 ' + spots.join('、');
    const plays = joinList(area.plays, 6);
    if (plays) line += '；玩法 ' + plays;
    if (Array.isArray(area.food) && area.food.length) {
      const food = area.food.map(function (item) { return clean(item && item.name); }).filter(Boolean).slice(0, 5);
      if (food.length) line += '；吃 ' + food.join('、');
    }
    lines.push(line);
  });
  return lines;
}

function buildSpotBlock(spotProfiles) {
  const lines = ['【点位档案（停留时长 / 最佳时段 / 花费 / 位置）】'];
  Object.keys(spotProfiles).sort().forEach(function (name) {
    const spot = spotProfiles[name] || {};
    const parts = [];
    const duration = clean(spot.duration);
    if (duration) parts.push('停留 ' + duration);
    const bestTime = clean(spot.bestTime);
    if (bestTime) parts.push('最佳 ' + bestTime);
    const budget = clean(spot.budget);
    if (budget) parts.push('花费 ' + budget);
    const audiences = joinList(spot.audiences, 4);
    if (audiences) parts.push('适合 ' + audiences);
    const location = clean(spot.location);
    if (location) parts.push('位置 ' + location);
    const surroundings = (Array.isArray(spot.surroundings) ? spot.surroundings : []).map(clean).filter(Boolean).slice(0, 3);
    if (surroundings.length) parts.push('周边 ' + surroundings.join('、'));
    const plays = joinList(spot.plays, 6);
    if (plays) parts.push('玩法 ' + plays);
    if (parts.length) lines.push(name + '：' + parts.join('；'));
  });
  return lines;
}

function buildGapBlock(island) {
  const gaps = Array.isArray(island.gaps) ? island.gaps : [];
  if (!gaps.length) return [];
  const lines = ['【未采集（问到必须说没收录，并给官方渠道或游客服务中心）】'];
  gaps.forEach(function (gap) {
    const reason = clean(gap && gap.reason);
    if (reason) lines.push(reason);
  });
  return lines;
}

function build() {
  const index = readJson(path.join(CORPUS_DIR, '_index.json'));
  const island = readJson(path.join(CORPUS_DIR, '_island.json'));
  const spotProfiles = {};
  fs.readdirSync(CORPUS_DIR)
    .filter(function (file) { return /\.json$/.test(file) && file.charAt(0) !== '_'; })
    .forEach(function (file) {
      const name = file.replace(/\.json$/, '');
      try {
        spotProfiles[name] = readJson(path.join(CORPUS_DIR, file));
      } catch (error) {
        // 单个档案坏掉不影响整份语料
      }
    });

  const blocks = []
    .concat(buildIslandBlock(island))
    .concat([''])
    .concat(buildSpotBlock(spotProfiles))
    .concat([''])
    .concat(buildAreaBlock(index))
    .concat([''])
    .concat(buildGapBlock(island));
  const text = blocks.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  if (text.length > MAX_CHARS) {
    throw new Error('语料超过 ' + MAX_CHARS + ' 字（实际 ' + text.length + '），需要先裁剪再全量注入');
  }

  const output = [
    "'use strict';",
    '',
    '// 自动生成，不要手改：改语料请改 东澳岛/data/corpus/ 后执行',
    '//   node scripts/build_dongao_chat_corpus.js',
    '// 生成时间：' + new Date().toISOString(),
    '// 字数：' + text.length,
    '',
    'module.exports = {',
    '  chars: ' + text.length + ',',
    '  spotCount: ' + Object.keys(spotProfiles).length + ',',
    '  areaCount: ' + index.areas.length + ',',
    '  text: ' + JSON.stringify(text) + ',',
    '};',
    '',
  ].join('\n');

  fs.writeFileSync(OUT_FILE, output, 'utf8');
  console.log('[corpus-full] ' + OUT_FILE);
  console.log('[corpus-full] chars=' + text.length + ' spots=' + Object.keys(spotProfiles).length + ' areas=' + index.areas.length);
}

build();
