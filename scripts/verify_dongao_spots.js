// 点位目录与语料 _index.json 的一致性校验：防止片区 / 点位改名后客户端目录静默过期。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const index = JSON.parse(fs.readFileSync(path.join(ROOT, '东澳岛/data/corpus/_index.json'), 'utf8'));
const catalog = require(path.join(ROOT, 'miniprogram/utils/dongao-spots'));

const catalogAreas = catalog.listAreas();
assert.strictEqual(catalogAreas.length, index.areas.length, '片区数量不一致');

const indexSpots = index.areas.reduce((list, area) => list.concat(area.spots), []);
const catalogSpots = catalog.listAllSpots();
assert.strictEqual(catalogSpots.length, indexSpots.length, '点位总数不一致');

index.areas.forEach((area) => {
  const matched = catalogAreas.find((item) => item.id === area.id);
  assert.ok(matched, '缺少片区 ' + area.id);
  assert.strictEqual(matched.name, area.name, '片区名不一致: ' + area.id);
  assert.deepStrictEqual(matched.spots.map((spot) => spot.name), area.spots.slice(), '点位顺序/名称不一致: ' + area.id);
});

catalogSpots.forEach((spot) => {
  assert.ok(Number.isFinite(spot.latitude) && Number.isFinite(spot.longitude), '坐标非法: ' + spot.name);
  assert.ok(Math.abs(spot.latitude - 22.0193) < 0.05, '纬度超出东澳岛范围: ' + spot.name);
  assert.ok(Math.abs(spot.longitude - 113.7129) < 0.05, '经度超出东澳岛范围: ' + spot.name);
});

assert.ok(catalog.DONGAO_ISLAND_CENTER.latitude, '缺少中心点');
console.log('Dongao spot catalog verification passed (' + catalogSpots.length + ' spots / ' + catalogAreas.length + ' areas).');
