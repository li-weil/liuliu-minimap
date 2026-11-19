// M2-A（island 主题卡片）自检：默认明信片逐调用不变 + island 五类 canvas 矢量 + 统计行高度预算。
// 契约：.tmp/m2-contract.md §2；口径：docs/遛遛东澳二期设计说明.md §4.8。
// 不用 canvas 库：stub Component / wx 后 require 组件，再用记录调用的假 ctx 逐步对比。
// 用法：
//   node scripts/verify_dongao_card.js                             # 正常自检
//   node scripts/verify_dongao_card.js <checkin-card.js> --digest  # 打印默认分支基线指纹（重建基线时用）
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_COMPONENT = path.join(ROOT, 'miniprogram/components/checkin-card/checkin-card.js');
const CARD_LIB_PATH = path.join(ROOT, 'miniprogram/utils/dongao-card.js');

const argv = process.argv.slice(2);
const PRINT_DIGEST = argv.includes('--digest');
const componentArg = argv.find((item) => item.indexOf('--') !== 0);
const COMPONENT_PATH = componentArg ? path.resolve(process.cwd(), componentArg) : DEFAULT_COMPONENT;

// 默认分支指纹：改动前用 --digest 生成后写死；默认外观/文案/调用顺序一变就失配。
const EXPECTED_PAPER_HEADER_TRACE = 'f2a38b5575574640';
const EXPECTED_FULL_RENDER_TRACE = 'cce6a4dac0468672';

const CARD_WIDTH = 327;
const ISLAND_METHODS = [
  'drawIslandWaveLines',
  'drawIslandShortWave',
  'drawIslandLighthouse',
  'drawIslandCoordinate',
  'drawIslandStats',
];
// island header 额外海图带高度（契约复核：148 + 40）。
const ISLAND_HEADER_EXTRA = 40;
const ISLAND_HEADER_HEIGHT = 148 + ISLAND_HEADER_EXTRA;

const DEFAULT_RENDER_DATA = {
  mission: '找到一扇朝海的窗',
  themeTitle: '傍晚的窗',
  locationName: '婚礼堂',
  dateLabel: '2026.11.19',
  assets: {
    noteText: '风从海面吹过来，窗玻璃上有一层薄雾。',
    companionNote: '66 在门口安静等你。',
    photoList: [],
  },
};

const ISLAND_CARD_DATA = {
  theme: 'island',
  spotName: '蜜月山片',
  duration: 72 * 60 * 1000,
  distance: 3400,
  checkedCount: 4,
  missionTotal: 6,
  period: 'day',
  coordinateLabel: '22.0193°N 113.7129°E',
};

// 无统计 / 无坐标 / 无 locationName 的退化投影：验证省略分支与 spotName 兜底。
const ISLAND_PLAIN_DATA = {
  theme: 'island',
  spotName: '蜜月山片',
  duration: 0,
  distance: 0,
  checkedCount: 0,
  missionTotal: 0,
  period: 'night',
  coordinateLabel: '',
  locationName: '',
};

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
  console.log('ok   ' + name);
}

function formatArg(value) {
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  return String(value);
}

// 假 ctx：记录每一次调用与样式赋值，measureText 用 text.length * 6 固定返回。
function createFakeCtx() {
  const ops = [];
  const trace = [];
  const record = (name, args) => {
    ops.push({ name, args });
    trace.push(name + '(' + args.map(formatArg).join(',') + ')');
  };
  const ctx = {};
  const state = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    font: '10px sans-serif',
    lineWidth: 1,
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
  };
  Object.keys(state).forEach((prop) => {
    Object.defineProperty(ctx, prop, {
      enumerable: true,
      get() {
        return state[prop];
      },
      set(value) {
        state[prop] = value;
        record('set', [prop, value]);
      },
    });
  });
  [
    'save', 'restore', 'beginPath', 'closePath', 'fill', 'stroke', 'clip',
    'clearRect', 'translate', 'rotate', 'scale', 'setTransform', 'setLineDash',
    'drawImage', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'arc',
    'fillRect', 'strokeRect', 'rect', 'fillText',
  ].forEach((name) => {
    ctx[name] = (...args) => record(name, args);
  });
  ctx.measureText = (text) => {
    record('measureText', [text]);
    return { width: String(text).length * 6 };
  };
  ctx.createLinearGradient = (...args) => {
    record('createLinearGradient', args);
    const label = 'linearGradient(' + args.join(',') + ')';
    return {
      addColorStop(stop, color) {
        record('addColorStop', [stop, color]);
      },
      toString() {
        return label;
      },
    };
  };
  ctx.ops = ops;
  ctx.trace = trace;
  return ctx;
}

let capturedComponent = null;
function loadComponent(componentPath) {
  capturedComponent = null;
  global.Component = (options) => {
    capturedComponent = options;
  };
  global.wx = {
    canvasToTempFilePath: (options) => {
      options.success({ tempFilePath: 'wxfile://tmp/checkin-card.png' });
    },
  };
  delete require.cache[require.resolve(componentPath)];
  require(componentPath);
  assert.ok(capturedComponent, '组件文件没有调用 Component()');
  return capturedComponent;
}

function defaultData(def) {
  const data = Object.assign({}, def.data || {});
  Object.keys(def.properties || {}).forEach((key) => {
    data[key] = def.properties[key].value;
  });
  return data;
}

function createInstance(def, dataOverrides, options) {
  const ctx = createFakeCtx();
  const instance = {};
  Object.keys(def.methods || {}).forEach((name) => {
    instance[name] = def.methods[name];
  });
  instance.data = Object.assign(defaultData(def), dataOverrides || {});
  instance.ctx = ctx;
  instance.canvasWidth = CARD_WIDTH;
  instance.dpr = 2;
  instance.canvasReady = true;
  instance.canvasNode = { width: 0, height: 0, createImage: () => { throw new Error('卡片不应加载图片素材'); } };
  instance.cardHeight = 0;
  instance.renderToken = 0;
  instance.imageCache = {};
  instance.events = [];
  instance.islandCalls = [];
  instance.setData = (patch) => Object.assign(instance.data, patch);
  instance.triggerEvent = (name, payload) => {
    instance.events.push({ name, payload });
  };
  if (options && options.spyIsland) {
    ISLAND_METHODS.forEach((name) => {
      const original = instance[name];
      if (typeof original !== 'function') {
        return;
      }
      instance[name] = function islandSpy(...callArgs) {
        const call = { name, args: callArgs, from: ctx.ops.length, to: ctx.ops.length };
        instance.islandCalls.push(call);
        const result = original.apply(instance, callArgs);
        call.to = ctx.ops.length;
        return result;
      };
    });
  }
  return instance;
}

async function renderWith(def, dataOverrides, options) {
  const instance = createInstance(def, dataOverrides, options);
  await instance.renderCard();
  return instance;
}

function traceDigest(trace) {
  return crypto.createHash('sha256').update(trace.join('\n')).digest('hex').slice(0, 16);
}

function callOf(instance, name) {
  return (instance.islandCalls || []).find((call) => call.name === name);
}

function opsOfCall(instance, call) {
  return instance.ctx.ops.slice(call.from, call.to);
}

function countOps(ops, name) {
  return ops.filter((op) => op.name === name).length;
}

function fillTexts(instance) {
  return instance.ctx.ops.filter((op) => op.name === 'fillText').map((op) => op.args[0]);
}

// fillTextWithSpacing 会逐字符 fillText，这里把连续的单字符调用还原成整句。
function spacedBuffers(instance) {
  const buffers = [];
  let buffer = '';
  instance.ctx.ops.forEach((op) => {
    if (op.name !== 'fillText') {
      return;
    }
    const text = String(op.args[0]);
    if ([...text].length === 1) {
      buffer += text;
      return;
    }
    if (buffer) {
      buffers.push(buffer);
      buffer = '';
    }
  });
  if (buffer) {
    buffers.push(buffer);
  }
  return buffers;
}

function setOf(ops, prop, value) {
  return ops.some((op) => op.name === 'set' && op.args[0] === prop && op.args[1] === value);
}

function fontOf(ops) {
  const op = ops.find((item) => item.name === 'set' && item.args[0] === 'font');
  return op ? String(op.args[1]) : '';
}

// 取一段调用里所有几何点（坐标 / 曲线控制点 / 圆上下沿 / 文字基线），用于海图带边界断言。
function geometryPoints(ops) {
  const points = [];
  ops.forEach((op) => {
    if (op.name === 'moveTo' || op.name === 'lineTo') {
      points.push([op.args[0], op.args[1]]);
    } else if (op.name === 'quadraticCurveTo') {
      points.push([op.args[0], op.args[1]], [op.args[2], op.args[3]]);
    } else if (op.name === 'arc') {
      points.push([op.args[0], op.args[1] - op.args[2]], [op.args[0], op.args[1] + op.args[2]]);
    } else if (op.name === 'fillText') {
      points.push([op.args[1], op.args[2]]);
    }
  });
  return points;
}

// 文字 bbox 按假 ctx 的 measureText（text.length * 6）估算，字号 9–11 时上沿约在基线上 9px。
function textBox(ops, text) {
  const op = ops.find((item) => item.name === 'fillText' && item.args[0] === text);
  if (!op) {
    return null;
  }
  const width = String(text).length * 6;
  return { x1: op.args[1], y1: op.args[2] - 9, x2: op.args[1] + width, y2: op.args[2] };
}

function boxesIntersect(a, b) {
  return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
}

// CJK 按 11px、其它按 6px 估宽：比假 ctx 的 6px 更保守，用来兜住长文本溢出。
function estimateTextWidth(text) {
  let width = 0;
  [...String(text)].forEach((char) => {
    width += /[\u3000-\u9fff]/.test(char) ? 11 : 6;
  });
  return width;
}

(async () => {
  const def = loadComponent(COMPONENT_PATH);
  const cardLib = require(CARD_LIB_PATH);

  if (PRINT_DIGEST) {
    const paperHeader = createInstance(def, { dateLabel: '2026.11.19' });
    paperHeader.drawPaperBackground(CARD_WIDTH, 480);
    paperHeader.drawHeader(CARD_WIDTH, '#c96f4a');
    const defaultInstance = await renderWith(def, DEFAULT_RENDER_DATA);
    console.log('paper+header digest: ' + traceDigest(paperHeader.ctx.trace));
    console.log('full render digest:  ' + traceDigest(defaultInstance.ctx.trace));
    return;
  }

  // 默认分支：paper + header 单独跑一遍（与渲染整卡无关），再跑一张完整默认卡。
  const paperHeader = createInstance(def, { dateLabel: '2026.11.19' });
  paperHeader.drawPaperBackground(CARD_WIDTH, 480);
  paperHeader.drawHeader(CARD_WIDTH, '#c96f4a');
  const defaultInstance = await renderWith(def, DEFAULT_RENDER_DATA, { spyIsland: true });
  const islandInstance = await renderWith(
    def,
    Object.assign({}, DEFAULT_RENDER_DATA, ISLAND_CARD_DATA),
    { spyIsland: true }
  );
  const islandPlainInstance = await renderWith(
    def,
    Object.assign({}, DEFAULT_RENDER_DATA, ISLAND_PLAIN_DATA),
    { spyIsland: true }
  );

  check('新增 properties 齐全且默认值不改变旧行为', () => {
    const expected = [
      ['theme', String, ''],
      ['spotName', String, ''],
      ['duration', Number, 0],
      ['distance', Number, 0],
      ['checkedCount', Number, 0],
      ['missionTotal', Number, 0],
      ['period', String, ''],
      ['coordinateLabel', String, ''],
      ['accentColor', String, ''],
    ];
    expected.forEach(([key, type, value]) => {
      const prop = def.properties && def.properties[key];
      assert.ok(prop, '缺少 property: ' + key);
      assert.strictEqual(prop.type, type, key + ' 类型应为 ' + type.name);
      assert.strictEqual(prop.value, value, key + ' 默认值应为 ' + JSON.stringify(value));
    });
  });

  check('默认主题 accentColor 为空时仍回退 #c96f4a', () => {
    const instance = createInstance(def, { theme: '', accentColor: '' });
    assert.strictEqual(typeof instance.resolveCardAccent, 'function', '缺少 resolveCardAccent');
    assert.strictEqual(instance.resolveCardAccent(), '#c96f4a');
    assert.ok(
      paperHeader.ctx.trace.indexOf('addColorStop(0,"#c96f4a")') > -1,
      '默认 header 的印章渐变未使用 #c96f4a'
    );
  });

  check('默认纸底保留原三个渐变 stop 与顶部高光', () => {
    const trace = paperHeader.ctx.trace.join('\n');
    ['addColorStop(0,"#fff6e8")', 'addColorStop(0.5,"#f8e8ca")', 'addColorStop(1,"#f3d9ae")'].forEach(
      (line) => assert.ok(trace.indexOf(line) > -1, '纸底渐变 stop 丢失: ' + line)
    );
    assert.ok(trace.indexOf('set("fillStyle","rgba(255,255,255,0.38)")') > -1, '纸底顶部高光丢失');
    assert.ok(trace.indexOf('addColorStop(0,"rgba(255,255,255,0.72)")') > -1, 'header 渐变 stop 丢失');
    assert.ok(trace.indexOf('addColorStop(1,"rgba(255,241,214,0.46)")') > -1, 'header 渐变 stop 丢失');
  });

  check('默认 header 保留 LINE 66 / AIR / POST 文案', () => {
    const texts = paperHeader.ctx.ops.filter((op) => op.name === 'fillText').map((op) => op.args[0]);
    ['LINE 66', 'AIR', 'POST', '66 陪你记录这一站', '任务：'].forEach((text) => {
      assert.ok(texts.indexOf(text) > -1, '默认 header 文案丢失: ' + text);
    });
  });

  check('默认纸底 + header 调用轨迹与改动前基线一致', () => {
    assert.strictEqual(traceDigest(paperHeader.ctx.trace), EXPECTED_PAPER_HEADER_TRACE);
  });

  check('默认整卡渲染轨迹与改动前基线一致（含正文 / 印章 / footer）', () => {
    assert.strictEqual(traceDigest(defaultInstance.ctx.trace), EXPECTED_FULL_RENDER_TRACE);
  });

  check('默认渲染不调用任何 island 专属方法', () => {
    ISLAND_METHODS.forEach((name) => {
      assert.strictEqual(typeof def.methods[name], 'function', '缺少 island 方法: ' + name);
    });
    assert.deepStrictEqual(defaultInstance.islandCalls, [], '默认主题不应调用 island 绘制方法');
  });

  check('island 纸底换海绿末段且保留顶部高光', () => {
    const trace = islandInstance.ctx.trace.join('\n');
    ['addColorStop(0,"#fdf7ec")', 'addColorStop(0.5,"#f6ecdb")', 'addColorStop(1,"#e7efe9")'].forEach(
      (line) => assert.ok(trace.indexOf(line) > -1, 'island 纸底渐变 stop 缺失: ' + line)
    );
    assert.ok(trace.indexOf('set("fillStyle","rgba(255,255,255,0.38)")') > -1, 'island 顶部高光丢失');
  });

  check('island header 高度：默认 148 / island 188，同一个 resolveHeaderHeight 出口', () => {
    const defaultInstanceForHeight = createInstance(def, {});
    const islandInstanceForHeight = createInstance(def, { theme: 'island' });
    assert.strictEqual(typeof defaultInstanceForHeight.resolveHeaderHeight, 'function', '缺少 resolveHeaderHeight');
    assert.strictEqual(defaultInstanceForHeight.resolveHeaderHeight(), 148, '默认 header 高度应为 148');
    assert.strictEqual(islandInstanceForHeight.resolveHeaderHeight(), ISLAND_HEADER_HEIGHT, 'island header 高度应为 188');
    const defaultHeader = createInstance(def, {});
    defaultHeader.drawHeader(CARD_WIDTH, '#c96f4a');
    assert.ok(
      defaultHeader.ctx.ops.some(
        (op) => op.name === 'createLinearGradient' && op.args[0] === 18 && op.args[1] === 18 && op.args[3] === 148
      ),
      '默认 header 渐变高度应为 148'
    );
    const islandHeader = createInstance(def, { theme: 'island', period: 'day' });
    islandHeader.drawHeader(CARD_WIDTH, '#2f6f6a');
    assert.ok(
      islandHeader.ctx.ops.some(
        (op) =>
          op.name === 'createLinearGradient' &&
          op.args[0] === 18 &&
          op.args[1] === 18 &&
          op.args[3] === ISLAND_HEADER_HEIGHT
      ),
      'island header 渐变高度应为 188（海图带同步）'
    );
  });

  check('island 浪花线：底部 2 条弧形 + 海图带 1 条短浪花', () => {
    const bottomWave = callOf(islandInstance, 'drawIslandWaveLines');
    const headerWave = callOf(islandInstance, 'drawIslandShortWave');
    assert.ok(bottomWave, '缺少底部浪花线');
    assert.ok(headerWave, '缺少海图带短浪花');
    assert.ok(
      countOps(opsOfCall(islandInstance, bottomWave), 'quadraticCurveTo') >= 4,
      '底部应为 2 条 quadraticCurveTo 弧形波浪'
    );
    assert.ok(countOps(opsOfCall(islandInstance, bottomWave), 'stroke') >= 2, '底部浪花应描边');
    assert.ok(
      countOps(opsOfCall(islandInstance, headerWave), 'quadraticCurveTo') >= 3,
      '海图带短浪花曲线不足'
    );
    geometryPoints(opsOfCall(islandInstance, headerWave)).forEach(([x]) => {
      assert.ok(x >= 150 && x <= 240, '海图带短浪花应只占 x 150..240，实际 x=' + x);
    });
  });

  check('island 灯塔：梯形塔身 + 塔顶横条 + 灯室 + 右上光束，高 30–34', () => {
    const lighthouse = callOf(islandInstance, 'drawIslandLighthouse');
    assert.ok(lighthouse, '缺少灯塔');
    const height = Number(lighthouse.args[2]);
    assert.ok(height >= 30 && height <= 34, '灯塔高度应在 30–34，实际 ' + height);
    const ops = opsOfCall(islandInstance, lighthouse);
    assert.ok(countOps(ops, 'lineTo') >= 8, '灯塔几何线条不足（梯形 / 横条 / 灯室 / 塔基）');
    assert.ok(countOps(ops, 'stroke') >= 3, '灯塔应描边');
    assert.ok(countOps(ops, 'fill') >= 1, '灯塔应有一道朝右上的光束');
    // 地址块（x width-134..width-38、y 34..88）不许被灯塔压住。
    const points = geometryPoints(ops);
    assert.ok(points.length > 0, '灯塔无几何点');
    points.forEach(([x, y]) => {
      assert.ok(y > 88, '灯塔压到地址块：y=' + y);
      assert.ok(x >= 0 && x <= CARD_WIDTH, '灯塔横向越界：x=' + x);
    });
  });

  check('island 海图带：坐标 / 浪花 / 灯塔都在 40px 带内且互不压住圆章', () => {
    const bandTop = ISLAND_HEADER_HEIGHT - ISLAND_HEADER_EXTRA;
    const bandBottom = ISLAND_HEADER_HEIGHT;
    [
      ['drawIslandCoordinate', '坐标标记'],
      ['drawIslandShortWave', '短浪花'],
      ['drawIslandLighthouse', '灯塔'],
    ].forEach(([name, label]) => {
      const call = callOf(islandInstance, name);
      assert.ok(call, '缺少 ' + label);
      geometryPoints(opsOfCall(islandInstance, call)).forEach(([x, y]) => {
        assert.ok(y >= bandTop && y <= bandBottom, label + ' 超出海图带：y=' + y);
        assert.ok(x >= 0 && x <= CARD_WIDTH, label + ' 横向越界：x=' + x);
      });
    });
    // 坐标文字 bbox 与 DONGAO 圆章 bbox（圆心 116,40、r=21）不相交。
    const coordinateBox = textBox(islandInstance.ctx.ops, '22.0193°N 113.7129°E');
    assert.ok(coordinateBox, '坐标文案未绘制');
    const donGaoBox = { x1: 116 - 21, y1: 40 - 21, x2: 116 + 21, y2: 40 + 21 };
    assert.ok(!boxesIntersect(coordinateBox, donGaoBox), '坐标文案穿过 DONGAO 圆章');
    assert.ok(coordinateBox.x2 <= 150, '坐标文案压到短浪花：x2=' + coordinateBox.x2);
    assert.ok(coordinateBox.y1 >= bandTop && coordinateBox.y2 <= bandBottom, '坐标文字 bbox 超出海图带');
  });

  check('island 不再绘制贝壳（header 已满，不硬塞）', () => {
    assert.strictEqual(def.methods.drawIslandShell, undefined, 'drawIslandShell 应删除');
    assert.ok(!callOf(islandInstance, 'drawIslandShell'), 'island 仍在调用贝壳绘制');
  });

  check('island 坐标标记：海图带左侧、9–10px monospace、文案来自 coordinateLabel', () => {
    const coordinate = callOf(islandInstance, 'drawIslandCoordinate');
    assert.ok(coordinate, '缺少坐标标记');
    assert.ok(Math.abs(Number(coordinate.args[0]) - 22) <= 2, '坐标标记 x 应从 22 起');
    assert.ok(
      Math.abs(Number(coordinate.args[1]) - (ISLAND_HEADER_HEIGHT - 14)) <= 2,
      '坐标标记基线应在 headerHeight-14'
    );
    const ops = opsOfCall(islandInstance, coordinate);
    const font = fontOf(ops);
    assert.ok(/^(9|10)px /.test(font) && font.indexOf('monospace') > -1, '坐标字号应为 9–10 monospace，实际 ' + font);
    assert.ok(
      ops.some((op) => op.name === 'fillText' && op.args[0] === '22.0193°N 113.7129°E'),
      '坐标文案未绘制'
    );
  });

  check('island 无 coordinateLabel 时不画坐标标记', () => {
    assert.ok(!callOf(islandPlainInstance, 'drawIslandCoordinate'), '坐标为空仍调用了坐标绘制');
    assert.ok(!fillTexts(islandPlainInstance).some((text) => String(text).indexOf('°') > -1), '坐标为空仍画了经纬度');
  });

  check('island 统计行：formatCardStats items 拼接、字号 10–11、accent 着色', () => {
    const expected = cardLib.formatCardStats({
      durationMs: 72 * 60 * 1000,
      distanceMeters: 3400,
      checkedCount: 4,
      missionTotalCount: 6,
    });
    assert.deepStrictEqual(expected.items, ['1小时12分', '3.4km', '4/6 打卡']);
    const stats = callOf(islandInstance, 'drawIslandStats');
    assert.ok(stats, '缺少统计行');
    assert.deepStrictEqual(stats.args[1], expected.items, '统计行入参应为 formatCardStats.items');
    const ops = opsOfCall(islandInstance, stats);
    const text = expected.items.join('  ·  ');
    assert.ok(ops.some((op) => op.name === 'fillText' && op.args[0] === text), '统计行文案未绘制');
    const font = fontOf(ops);
    assert.ok(/^(10|11)px /.test(font), '统计行字号应为 10–11，实际 ' + font);
    assert.ok(setOf(ops, 'fillStyle', '#2f6f6a'), '统计行应使用当前时段 accent 着色');
  });

  check('island 统计行有高度预算：header +40、统计行 +30，且位于正文与 footer 之间', () => {
    assert.strictEqual(
      islandInstance.cardHeight,
      defaultInstance.cardHeight + ISLAND_HEADER_EXTRA + 30,
      'island 卡片应 = 默认 + 40（海图带）+ 30（统计行）'
    );
    assert.strictEqual(
      islandPlainInstance.cardHeight,
      defaultInstance.cardHeight + ISLAND_HEADER_EXTRA,
      '无统计行只应加海图带 40 高度'
    );
    assert.ok(!callOf(islandPlainInstance, 'drawIslandStats'), 'hasStats=false 仍绘制统计行');
    const expected = cardLib.formatCardStats({
      durationMs: 72 * 60 * 1000,
      distanceMeters: 3400,
      checkedCount: 4,
      missionTotalCount: 6,
    });
    const statsText = expected.items.join('  ·  ');
    const ops = islandInstance.ctx.ops;
    const statsIndex = ops.findIndex((op) => op.name === 'fillText' && op.args[0] === statsText);
    const footerIndex = ops.findIndex((op) => op.name === 'fillText' && op.args[0] === '2026.11.19');
    assert.ok(statsIndex > -1 && footerIndex > -1, '统计行或 footer 日期未绘制');
    assert.ok(statsIndex < footerIndex, '统计行应在 footer 之前绘制');
    const statsY = Number(ops[statsIndex].args[2]);
    const footerY = Number(ops[footerIndex].args[2]) - 4;
    const bodyBottom = islandInstance.cardHeight - 86;
    assert.ok(statsY > bodyBottom + 4, '统计行压住正文：y=' + statsY + '，正文底部 ' + bodyBottom);
    assert.ok(statsY < footerY - 12, '统计行压住 footer：y=' + statsY + '，footer 顶部 ' + (footerY - 12));
  });

  check('island 头部徽章换 东澳 / ISLAND，圆章换 DONGAO', () => {
    const texts = fillTexts(islandInstance);
    ['东澳', 'ISLAND', 'DONGAO'].forEach((text) => {
      assert.ok(texts.indexOf(text) > -1, 'island 头部缺少文案: ' + text);
    });
    assert.strictEqual(texts.indexOf('LINE 66'), -1, 'island 不应再出现 LINE 66');
    assert.strictEqual(texts.indexOf('AIR'), -1, 'island 不应再出现 AIR 徽章');
  });

  check('island footer：东澳岛 / 遛遛东澳 · 漫步记录 / 地点优先 locationName', () => {
    const texts = fillTexts(islandInstance);
    const spaced = spacedBuffers(islandInstance);
    ['东澳岛', '婚礼堂'].forEach((text) => {
      assert.ok(texts.indexOf(text) > -1, 'island footer 缺少文案: ' + text);
    });
    assert.ok(spaced.indexOf('遛遛东澳 · 漫步记录') > -1, 'island footer 签名未替换');
    assert.strictEqual(texts.indexOf('BY AIR'), -1, 'island footer 不应再出现 BY AIR');
    assert.strictEqual(spaced.indexOf('66 陪伴记录卡'), -1, 'island footer 不应再出现 66 陪伴记录卡');
    assert.strictEqual(texts.indexOf('蜜月山片'), -1, 'locationName 存在时不应回退 spotName');
    assert.strictEqual(texts.indexOf('城市街角'), -1, 'island footer 不应回退城市街角');
    const plainTexts = fillTexts(islandPlainInstance);
    assert.ok(plainTexts.indexOf('蜜月山片') > -1, 'locationName 为空时应回退 spotName');
    assert.strictEqual(plainTexts.indexOf('城市街角'), -1, 'island footer 不应回退城市街角');
  });

  check('三个 period 取到契约 accent，且 island 渲染使用当前 accent', () => {
    [['day', '#2f6f6a'], ['dusk', '#b4603c'], ['night', '#3f4a6b']].forEach(([period, accent]) => {
      const instance = createInstance(def, { theme: 'island', period });
      assert.strictEqual(instance.resolveCardAccent(), accent, period + ' accent 不符');
    });
    const overridden = createInstance(def, { theme: 'island', period: 'day', accentColor: '#123456' });
    assert.strictEqual(overridden.resolveCardAccent(), '#123456', '调用方显式 accentColor 应优先');
    assert.strictEqual(cardLib.resolveIslandAccent('unknown').accent, '#2f6f6a');
    assert.strictEqual(cardLib.resolveIslandAccent('').accent, '#2f6f6a');
    assert.ok(
      islandInstance.ctx.ops.some((op) => op.name === 'set' && op.args[0] === 'fillStyle' && op.args[1] === '#2f6f6a'),
      'island 渲染未使用 period accent'
    );
  });

  check('queueRender 的 renderKey 包含全部新增字段', () => {
    const instance = createInstance(def, ISLAND_CARD_DATA);
    instance.renderCard = () => Promise.resolve();
    instance.queueRender();
    const key = JSON.parse(instance.lastRenderKey);
    ['theme', 'spotName', 'duration', 'distance', 'checkedCount', 'missionTotal', 'period', 'coordinateLabel'].forEach(
      (field) => {
        assert.ok(Object.prototype.hasOwnProperty.call(key, field), 'renderKey 缺少字段: ' + field);
        assert.deepStrictEqual(key[field], instance.data[field], 'renderKey 字段值不一致: ' + field);
      }
    );
    if (instance.renderTimer) {
      clearTimeout(instance.renderTimer);
    }
  });

  check('formatCardStats 空值组合不产生 0m / 0分 / 0/0 打卡', () => {
    const empty = cardLib.formatCardStats({
      durationMs: 0,
      distanceMeters: 0,
      checkedCount: 0,
      missionTotalCount: 0,
    });
    assert.strictEqual(empty.hasStats, false);
    assert.deepStrictEqual(empty.items, []);
    const text = empty.items.join('  ·  ');
    assert.strictEqual(text.indexOf('0 m'), -1);
    assert.strictEqual(text.indexOf('0分'), -1);
    assert.strictEqual(text.indexOf('0/0'), -1);
    assert.deepStrictEqual(
      cardLib.formatCardStats({ durationMs: 72000, distanceMeters: 0, checkedCount: 0, missionTotalCount: 0 }).items,
      ['1分']
    );
    assert.deepStrictEqual(
      cardLib.formatCardStats({ durationMs: 0, distanceMeters: 0, checkedCount: 0, missionTotalCount: 3 }).items,
      ['0/3 打卡']
    );
  });

  check('island 元素全部 canvas 矢量：无图片、无 emoji、不溢出纸面', () => {
    const source = fs.readFileSync(COMPONENT_PATH, 'utf8');
    assert.ok(source.indexOf('const CARD_WIDTH = 327;') > -1, '卡片宽度应保持 327');
    assert.ok(!/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(source), '组件源码不允许 emoji');
    assert.strictEqual(
      islandInstance.ctx.ops.filter((op) => op.name === 'drawImage').length,
      0,
      'island 主题不允许 drawImage（不引入图片素材）'
    );
    const expected = cardLib.formatCardStats({
      durationMs: 72 * 60 * 1000,
      distanceMeters: 3400,
      checkedCount: 4,
      missionTotalCount: 6,
    });
    const islandTextBlob = fillTexts(islandInstance).join('\n') + '\n' + spacedBuffers(islandInstance).join('\n');
    [
      '22.0193°N 113.7129°E',
      expected.items.join('  ·  '),
      '东澳岛',
      '遛遛东澳 · 漫步记录',
      '婚礼堂',
    ].forEach((text) => {
      assert.ok(islandTextBlob.indexOf(text) > -1, 'island 文案缺失: ' + text);
      const estimate = estimateTextWidth(text);
      if (text === expected.items.join('  ·  ')) {
        assert.ok(estimate <= CARD_WIDTH - 44, '统计行过长可能溢出纸面: ' + estimate);
      } else {
        assert.ok(estimate <= CARD_WIDTH - 44, '文案过长可能溢出纸面: ' + text + ' (' + estimate + ')');
      }
    });
  });

  console.log('');
  console.log('M2 card verification passed (' + checks.length + ' checks).');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
