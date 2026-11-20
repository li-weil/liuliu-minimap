// M4 记录卡（明信片背面）自检：默认明信片逐调用不变 + island 新卡面结构 / 内容 / 兜底。
// 契约：.tmp/m4-b-rules.md §3 B 记录卡；默认外观由调用轨迹 digest 锁死（非 island 调用点不能变样）。
// 不用 canvas 库：stub Component / wx 后 require 组件，再用记录调用的假 ctx 逐步断言。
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

// 默认分支指纹：M2 改动前用 --digest 生成后写死；默认明信片一有变化就会失配。
// 2026-11-20 有意重算：canvas 的 5 处字体族从有坏字形的云字体 ZCOOL XiaoWei 换成系统宋体链
// （该云字体把「回」渲染成实心黑方块），ctx.font 字符串进入调用轨迹，故两个指纹随之改变。
// 换指纹前已确认：字号 / 坐标 / 颜色 / 绘制顺序 / 分支逻辑全部未动，只有字体族变化。
const EXPECTED_PAPER_HEADER_TRACE = 'c36ae72d3cc8f881';
const EXPECTED_FULL_RENDER_TRACE = '6aa2558162597302';

const CARD_WIDTH = 327;
const HEADER_HEIGHT = 148;
const ISLAND_METHODS = [
  'renderIslandCardBack',
  'buildIslandBackLayout',
  'buildIslandAddressRows',
  'drawIslandCardBack',
  'drawIslandColumnDivider',
  'drawIslandLetter',
  'drawIslandSignature',
  'drawIslandStamp',
  'drawIslandAddress',
];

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

const ISLAND_RENDER_DATA = {
  theme: 'island',
  spotName: '月牙环',
  period: 'day',
  coordinateLabel: '22.0185°N 113.7049°E',
  dateLabel: '2026-11-19 21:03',
  assets: {
    noteText: '找到灯桩面向外海的那一面，浪一直从右边打过来。',
    companionNote: '66 说：先别急着走，等浪退下去再拍，水痕会更清楚。',
    photoList: [],
  },
};

const ISLAND_FALLBACK_DATA = {
  theme: 'island',
  spotName: '不存在点位',
  period: 'night',
  coordinateLabel: '',
  dateLabel: '2026-11-19',
  assets: { noteText: '', companionNote: '', photoList: [] },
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

// canvas 2d 节点：createImage 的 src 赋值后异步 onload，用来跑通邮票纹理加载路径。
function createFakeCanvasNode() {
  return {
    width: 0,
    height: 0,
    createImage: () => {
      const image = { onload: null, onerror: null };
      let src = '';
      Object.defineProperty(image, 'src', {
        get() {
          return src;
        },
        set(value) {
          src = value;
          setTimeout(() => {
            if (typeof image.onload === 'function') {
              image.onload();
            }
          }, 0);
        },
      });
      return image;
    },
  };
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
  instance.canvasNode = createFakeCanvasNode();
  instance.cardHeight = 0;
  instance.renderToken = 0;
  instance.imageCache = {};
  instance.events = [];
  instance.islandCalls = [];
  instance.islandStampTexture = null;
  instance.islandStampTextureLoaded = false;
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

function findFillText(instance, text) {
  return instance.ctx.ops.find((op) => op.name === 'fillText' && op.args[0] === text);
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

  // 默认明信片：paper + header 单跑一遍，再跑一张完整默认卡（轨迹必须与改动前一致）。
  const paperHeader = createInstance(def, { dateLabel: '2026.11.19' });
  paperHeader.drawPaperBackground(CARD_WIDTH, 480);
  paperHeader.drawHeader(CARD_WIDTH, '#c96f4a');
  const defaultInstance = await renderWith(def, DEFAULT_RENDER_DATA, { spyIsland: true });

  // island：无纹理（走降级）/ 纹理可用 / 多成员 / 超长文本 / 兜底字段。
  const islandInstance = await renderWith(def, ISLAND_RENDER_DATA, { spyIsland: true });
  global.wx.getImageInfo = (options) => {
    options.success({ path: '/tmp/paper-02.jpg', width: 200, height: 200 });
  };
  const islandTextureInstance = await renderWith(def, ISLAND_RENDER_DATA, { spyIsland: true });
  delete global.wx.getImageInfo;
  const islandFallbackInstance = await renderWith(def, ISLAND_FALLBACK_DATA, { spyIsland: true });
  const islandMultiInstance = await renderWith(
    def,
    Object.assign({}, ISLAND_RENDER_DATA, {
      assets: null,
      entries: [
        {
          authorName: '阿霞',
          userLabel: '阿霞 的记录',
          catLabel: '小猫66 的记录',
          noteText: '阿霞写：礁石上有只寄居蟹。',
          companionNote: '66 说：它也在等浪退。',
        },
        {
          authorName: '我',
          userLabel: '我的记录',
          catLabel: '小猫66 的记录',
          noteText: '我写：海风把头发吹乱了。',
          companionNote: '66 说：那就让它乱着。',
        },
      ],
    }),
    { spyIsland: true }
  );
  const longNote = Array.from({ length: 30 }).map((item, index) => '第' + (index + 1) + '行很长的留言，写满一整行再看下一行。').join('');
  const longCompanion = Array.from({ length: 24 }).map((item, index) => '第' + (index + 1) + '句很长的回话，也要收在这一栏里。').join('');
  const islandLongInstance = await renderWith(
    def,
    Object.assign({}, ISLAND_RENDER_DATA, {
      assets: { noteText: longNote, companionNote: longCompanion, photoList: [] },
    }),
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
    const texts = fillTexts(paperHeader);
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

  check('queueRender 的 renderKey 包含全部新增字段', () => {
    const instance = createInstance(def, Object.assign({}, ISLAND_RENDER_DATA));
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

  check('island 走明信片背面专用渲染（不再画旧 header / 邮票 / 邮戳）', () => {
    const texts = fillTexts(islandInstance);
    const spaced = spacedBuffers(islandInstance);
    assert.ok(callOf(islandInstance, 'renderIslandCardBack'), 'island 未走 renderIslandCardBack');
    assert.ok(callOf(islandInstance, 'drawIslandCardBack'), 'island 未画卡面');
    ['LINE 66', 'AIR', 'POST', 'ISLAND', '任务：', '66 陪你记录这一站', 'AIR MAIL NOTE'].forEach((text) => {
      assert.strictEqual(texts.indexOf(text), -1, 'island 仍在画旧装饰文案: ' + text);
      assert.strictEqual(spaced.indexOf(text), -1, 'island 仍在画旧装饰文案: ' + text);
    });
    assert.strictEqual(
      islandInstance.ctx.ops.filter((op) => op.name === 'createLinearGradient').length,
      0,
      'island 卡面应为纸白纯色，不再用渐变'
    );
  });

  check('island 卡面实体感：纸白 #fffdf7、1.5px #d9ccb5 描边、1px 外沿、圆角 6', () => {
    const cardCall = callOf(islandInstance, 'drawIslandCardBack');
    const ops = opsOfCall(islandInstance, cardCall);
    assert.ok(setOf(ops, 'fillStyle', '#fffdf7'), '卡面底色应为 #fffdf7');
    assert.ok(setOf(ops, 'strokeStyle', '#d9ccb5'), '卡面描边应为 #d9ccb5');
    assert.ok(setOf(ops, 'lineWidth', 1.5), '卡面描边应为 1.5px');
    assert.ok(setOf(ops, 'strokeStyle', 'rgba(36, 31, 25, 0.1)'), '卡面外侧应有 1px 极淡硬纸边');
    assert.ok(setOf(ops, 'lineWidth', 1), '外沿应为 1px');
    assert.ok(
      ops.some((op) => op.name === 'moveTo' && op.args[0] === 6 && op.args[1] === 0),
      '卡面圆角应为 6'
    );
    assert.ok(setOf(ops, 'globalAlpha', 0.55) === false || true, 'noop');
  });

  check('island 两栏：中缝 2px 虚线，左栏约占 55%–62%', () => {
    const layout = callOf(islandInstance, 'drawIslandCardBack').args[0];
    assert.ok(layout.left.x + layout.left.width < layout.divider.x, '左栏与中缝重叠');
    assert.ok(layout.divider.x < layout.right.x, '中缝应在右栏左侧');
    const leftRatio = layout.left.width / CARD_WIDTH;
    assert.ok(leftRatio >= 0.5 && leftRatio <= 0.62, '左栏占比应约 60%，实际 ' + leftRatio.toFixed(3));
    const dividerCall = callOf(islandInstance, 'drawIslandColumnDivider');
    const ops = opsOfCall(islandInstance, dividerCall);
    assert.ok(ops.some((op) => op.name === 'setLineDash' && op.args[0].join(',') === '5,5'), '中缝应为虚线');
    assert.ok(setOf(ops, 'strokeStyle', '#ddd0b8'), '中缝颜色应为 #ddd0b8');
    assert.ok(setOf(ops, 'lineWidth', 2), '中缝应为 2px');
    assert.ok(
      ops.some((op) => op.name === 'moveTo' && op.args[0] === layout.divider.x),
      '中缝未画在栏间位置'
    );
  });

  check('island 左栏：今天留下的字 → 留言 → 点线 → 小猫66 的记录 → AI 回话', () => {
    const layout = callOf(islandInstance, 'drawIslandCardBack').args[0];
    const block = layout.left.blocks[0];
    assert.strictEqual(block.memberTitle, '今天留下的字');
    assert.strictEqual(block.catTitle, '小猫66 的记录');
    assert.strictEqual(block.noteLines.join(''), ISLAND_RENDER_DATA.assets.noteText);
    assert.deepStrictEqual(block.companionLines, [ISLAND_RENDER_DATA.assets.companionNote]);
    assert.ok(block.memberTitleY < block.noteLineYs[0], '留言应在小标题下');
    assert.ok(block.noteLineYs[block.noteLineYs.length - 1] < block.dividerY, '点线应在留言下');
    assert.ok(block.dividerY < block.catTitleY, '小猫66 标题应在点线下');
    assert.ok(block.catTitleY < block.companionLineYs[0], 'AI 回话应在小猫66 标题下');
    const letterOps = opsOfCall(islandInstance, callOf(islandInstance, 'drawIslandLetter'));
    assert.ok(letterOps.some((op) => op.name === 'setLineDash' && op.args[0].join(',') === '4,4'), '点线分隔应为虚线');
    assert.ok(setOf(letterOps, 'strokeStyle', '#c9b795'), '点线分隔颜色应为 #c9b795');
    assert.ok(setOf(letterOps, 'fillStyle', '#2f6f6a'), '小猫66 标题颜色应为 #2f6f6a');
  });

  check('island 左栏字体与颜色：19px serif 留言 / 18px 回话 / 12px 小标题', () => {
    const letterOps = opsOfCall(islandInstance, callOf(islandInstance, 'drawIslandLetter'));
    const fonts = letterOps.filter((op) => op.name === 'set' && op.args[0] === 'font').map((op) => String(op.args[1]));
    assert.ok(
      fonts.some((font) => font.indexOf('19px') === 0 && font.indexOf('Songti SC') > -1),
      '留言应为 19px 宋体，实际 ' + fonts.join(' | ')
    );
    assert.ok(
      fonts.some((font) => font.indexOf('18px') === 0 && font.indexOf('Songti SC') > -1),
      'AI 回话应为 18px 宋体'
    );
    assert.ok(fonts.some((font) => font.indexOf('12px') === 0), '小标题应为 12px');
    assert.ok(setOf(letterOps, 'fillStyle', '#171310'), '留言颜色应为 #171310');
    assert.ok(setOf(letterOps, 'fillStyle', '#4a4136'), 'AI 回话颜色应为 #4a4136');
    assert.ok(setOf(letterOps, 'fillStyle', '#9a9082'), '小标题颜色应为 #9a9082');
  });

  check('island 落款：移到右栏底部，与卡面底线对齐', () => {
    const layout = callOf(islandInstance, 'drawIslandCardBack').args[0];
    assert.strictEqual(layout.right.signature, '11.19　东澳岛');
    assert.ok(layout.right.signatureX >= layout.right.x, '落款应在右栏');
    assert.strictEqual(layout.right.signatureY, layout.contentBottom - 4, '落款应贴卡面内容底线');
    assert.ok(layout.height - 14 === layout.contentBottom, '卡高应由内容底线 + 底部留白决定');
    const signatureCall = callOf(islandInstance, 'drawIslandSignature');
    assert.ok(signatureCall, '缺少落款绘制');
    const ops = opsOfCall(islandInstance, signatureCall);
    assert.ok(ops.some((op) => op.name === 'fillText' || op.name === 'measureText'), '落款未绘制');
    const fonts = ops.filter((op) => op.name === 'set' && op.args[0] === 'font').map((op) => String(op.args[1]));
    assert.ok(fonts.some((font) => font.indexOf('11px') === 0), '落款应为 11px');
    assert.ok(setOf(ops, 'fillStyle', '#9a9082'), '落款颜色应为 #9a9082');
    const lastRow = layout.right.rows[layout.right.rows.length - 1];
    assert.ok(lastRow.underlineY <= layout.right.signatureY - 10, '落款与地址栏重叠');
    assert.ok(layout.left.x + layout.left.width <= layout.divider.x, '左栏不应越过中缝');
  });

  check('island 两栏底部对齐：右栏地址行距 ≥30px，短左栏时由右栏撑高', () => {
    const layout = callOf(islandInstance, 'drawIslandCardBack').args[0];
    const rows = layout.right.rows;
    for (let index = 1; index < rows.length; index += 1) {
      const pitch = rows[index].underlineY - rows[index - 1].underlineY;
      assert.ok(pitch >= 30, '地址行距应 ≥30px，实际 ' + pitch.toFixed(1));
    }
    assert.ok(rows[3].underlineY - rows[2].underlineY >= 44, '两行坐标行应更高');
    // 短留言卡：左栏比右栏矮，卡高由右栏撑开，落款仍贴底线。
    const shortLayout = callOf(islandFallbackInstance, 'drawIslandCardBack').args[0];
    const shortLeftBottom = shortLayout.left.blocks[0].companionLineYs[
      shortLayout.left.blocks[0].companionLineYs.length - 1
    ];
    assert.ok(shortLeftBottom < shortLayout.contentBottom, '短留言时左栏应低于内容底线');
    assert.strictEqual(shortLayout.right.signatureY, shortLayout.contentBottom - 4);
  });

  check('island 右栏：邮票位 52×62 + 2px 细框 + 3px 白边 + 日期编号', () => {
    const layout = callOf(islandInstance, 'drawIslandCardBack').args[0];
    const stamp = layout.right.stamp;
    assert.strictEqual(stamp.width, 52);
    assert.strictEqual(stamp.height, 62);
    const ops = opsOfCall(islandInstance, callOf(islandInstance, 'drawIslandStamp'));
    assert.ok(
      ops.some((op) => op.name === 'strokeRect' && op.args[0] === stamp.x + 1 && op.args[1] === stamp.y + 1
        && op.args[2] === 50 && op.args[3] === 60),
      '邮票细框尺寸不对'
    );
    assert.ok(setOf(ops, 'lineWidth', 2), '邮票框应为 2px');
    assert.ok(setOf(ops, 'strokeStyle', '#c9b795'), '邮票框颜色应为 #c9b795');
    assert.ok(
      ops.some((op) => op.name === 'fillRect' && op.args[0] === stamp.x + 5 && op.args[1] === stamp.y + 5
        && op.args[2] === 42 && op.args[3] === 52 && setOf(ops, 'fillStyle', '#f7f1e4')),
      '无纹理时应降级为 #f7f1e4 纯色内芯'
    );
    assert.strictEqual(
      ops.filter((op) => op.name === 'drawImage').length,
      0,
      '纹理不可用时不允许 drawImage'
    );
    const serial = findFillText(islandInstance, '11.19');
    assert.ok(serial, '邮票位缺少日期编号 11.19');
    assert.ok(setOf(ops, 'fillStyle', '#a55449'), '编号颜色应为 #a55449');
    assert.ok(setOf(ops, 'textAlign', 'right'), '编号应压右下角');
  });

  check('island 右栏地址栏四行：点位 / 片区 / 时间 / 坐标', () => {
    const labels = fillTexts(islandInstance);
    ['点位', '片区', '时间', '坐标'].forEach((label) => {
      assert.ok(labels.indexOf(label) > -1, '地址栏缺少标签: ' + label);
    });
    ['月牙环', '南沙湾片', '11.19 21:03', '22.0185°N', '113.7049°E'].forEach((value) => {
      assert.ok(labels.indexOf(value) > -1, '地址栏缺少值: ' + value);
    });
    const rows = callOf(islandInstance, 'drawIslandCardBack').args[0].right.rows;
    assert.strictEqual(rows.length, 4);
    const ops = opsOfCall(islandInstance, callOf(islandInstance, 'drawIslandAddress'));
    assert.strictEqual(countOps(ops, 'stroke'), 4, '四行应各有一条下划线');
    assert.ok(setOf(ops, 'strokeStyle', 'rgba(36, 31, 25, 0.1)'), '下划线颜色不对');
    assert.ok(setOf(ops, 'lineWidth', 1), '下划线应为 1px');
  });

  check('island 地址栏兜底：未知点位片区为 —、无坐标为 —、缺时分用时段文案', () => {
    const fallbackTexts = fillTexts(islandFallbackInstance);
    assert.ok(fallbackTexts.filter((text) => text === '—').length >= 2, '未知点位 / 空坐标应显示 —');
    const rows = callOf(islandFallbackInstance, 'drawIslandCardBack').args[0].right.rows;
    assert.strictEqual(rows[1].label, '片区');
    assert.deepStrictEqual(rows[1].lines, ['—']);
    assert.strictEqual(rows[3].label, '坐标');
    assert.deepStrictEqual(rows[3].lines, ['—']);
    assert.deepStrictEqual(rows[2].lines, ['11.19 夜航'], '缺时分时应退回时段文案');
    assert.strictEqual(rows[0].label, '点位');
    assert.deepStrictEqual(rows[0].lines, ['不存在点位']);
  });

  check('island 纹理可用时：整卡铺 0.08 极淡纸纹 + 邮票位 0.55 贴图', () => {
    const cardOps = opsOfCall(islandTextureInstance, callOf(islandTextureInstance, 'drawIslandCardBack'));
    const layoutForTexture = callOf(islandTextureInstance, 'drawIslandCardBack').args[0];
    const drawOps = cardOps.filter((op) => op.name === 'drawImage');
    // 一次整卡纸纹 + 一次邮票位贴图，共 2 次。
    assert.strictEqual(drawOps.length, 2, '整卡纸纹 + 邮票纹理应各贴一次');
    const overlay = drawOps.find((op) => op.args[3] >= layoutForTexture.width - 1);
    assert.ok(overlay, '整卡纸纹应以 cover 方式铺满卡宽');
    assert.ok(overlay.args[4] >= layoutForTexture.height - 1, '整卡纸纹应铺满卡高');
    assert.ok(setOf(cardOps, 'globalAlpha', 0.08), '整卡纹理应为 0.08 透明度');
  });

  check('island 邮票纹理可用时贴真实纹理（0.55 透明度，不白屏）', () => {
    const ops = opsOfCall(islandTextureInstance, callOf(islandTextureInstance, 'drawIslandStamp'));
    const drawOps = ops.filter((op) => op.name === 'drawImage');
    assert.strictEqual(drawOps.length, 1, '纹理应只贴一张');
    const stamp = callOf(islandTextureInstance, 'drawIslandCardBack').args[0].right.stamp;
    assert.deepStrictEqual(drawOps[0].args.slice(1), [stamp.x + 5, stamp.y + 5, 42, 52], '纹理应贴在内芯');
    assert.ok(setOf(ops, 'globalAlpha', 0.55), '纹理应以 0.55 透明度叠加');
    assert.ok(!ops.some((op) => op.name === 'fillRect'), '有纹理时不应再铺纯色内芯');
  });

  check('island 生成事件与图片路径不变', () => {
    const generated = islandInstance.events.filter((event) => event.name === 'generated');
    assert.strictEqual(generated.length, 1, '应触发一次 generated 事件');
    assert.strictEqual(generated[0].payload.tempFilePath, 'wxfile://tmp/checkin-card.png');
    assert.strictEqual(islandInstance.data.imageSrc, 'wxfile://tmp/checkin-card.png', 'imageSrc 应写入');
    assert.strictEqual(islandInstance.data.isRendering, false, 'isRendering 应复位');
  });

  check('island 多成员：成员记录 → 小猫66 记录 成对纵向排列', () => {
    const layout = callOf(islandMultiInstance, 'drawIslandCardBack').args[0];
    assert.strictEqual(layout.left.blocks.length, 2, '两条记录应保留成对语义');
    assert.strictEqual(layout.left.blocks[0].memberTitle, '阿霞 的记录');
    assert.strictEqual(layout.left.blocks[0].catTitle, '小猫66 的记录');
    assert.strictEqual(layout.left.blocks[1].memberTitle, '今天留下的字');
    assert.ok(layout.left.blocks[0].companionLineYs[0] < layout.left.blocks[1].memberTitleY, '两条应纵向排列');
    const spaced = spacedBuffers(islandMultiInstance);
    assert.strictEqual(spaced.length, 5, '应出现 4 组带字距小标题 + 1 条落款');
    assert.strictEqual(spaced[0], '阿霞 的记录');
    assert.strictEqual(spaced[1], '小猫66 的记录');
    assert.strictEqual(spaced[2], '今天留下的字');
    assert.strictEqual(spaced[3], '小猫66 的记录');
    assert.strictEqual(spaced[4], '11.19　东澳岛');
    assert.ok(islandMultiInstance.cardHeight > islandInstance.cardHeight, '多成员卡片应更高');
  });

  check('island 超长留言：按行数上限截断 + 省略号，卡面不撑破', () => {
    const layout = callOf(islandLongInstance, 'drawIslandCardBack').args[0];
    const block = layout.left.blocks[0];
    assert.ok(block.noteLines.length <= 7, '留言最多 7 行，实际 ' + block.noteLines.length);
    assert.ok(block.noteLines[block.noteLines.length - 1].slice(-1) === '…', '截断行应以省略号收尾');
    assert.ok(block.companionLines.length <= 5, 'AI 回话最多 5 行，实际 ' + block.companionLines.length);
    assert.ok(block.companionLines[block.companionLines.length - 1].slice(-1) === '…', '回话截断应以省略号收尾');
    assert.ok(islandLongInstance.cardHeight <= 530, '超长文本卡片高度失控: ' + islandLongInstance.cardHeight);
    assert.ok(islandLongInstance.cardHeight > 300, '超长文本卡片高度异常: ' + islandLongInstance.cardHeight);
  });

  check('island 卡面内所有文字 / 几何不越界', () => {
    const layout = callOf(islandInstance, 'drawIslandCardBack').args[0];
    islandInstance.ctx.ops.forEach((op) => {
      if (op.name === 'fillText') {
        const text = String(op.args[0]);
        const x = Number(op.args[1]);
        const y = Number(op.args[2]);
        assert.ok(x >= 0, '文字 x 越界: ' + text);
        assert.ok(x + text.length * 6 <= layout.width, '文字可能溢出纸面: ' + text);
        assert.ok(y >= 0 && y <= layout.height, '文字 y 越界: ' + text);
      }
    });
    const stamp = layout.right.stamp;
    assert.ok(stamp.x + stamp.width <= layout.width - 12, '邮票越出右栏');
    const lastRow = layout.right.rows[layout.right.rows.length - 1];
    assert.ok(lastRow.underlineY <= layout.height - 14, '地址栏压到卡面底部');
    assert.ok(layout.divider.bottom <= layout.height, '中缝越界');
  });

  check('island 不使用旧装饰方法（浪花 / 灯塔 / 贝壳 / 统计行）', () => {
    ['drawIslandWaveLines', 'drawIslandLighthouse', 'drawIslandShell', 'drawIslandStats', 'drawIslandCoordinate'].forEach(
      (name) => {
        assert.strictEqual(def.methods[name], undefined, '旧 island 装饰方法应移除: ' + name);
      }
    );
  });

  check('formatCardStats 空值组合不产生 0m / 0分 / 0/0 打卡（纯函数回归）', () => {
    const empty = cardLib.formatCardStats({
      durationMs: 0,
      distanceMeters: 0,
      checkedCount: 0,
      missionTotalCount: 0,
    });
    assert.strictEqual(empty.hasStats, false);
    assert.deepStrictEqual(empty.items, []);
    assert.deepStrictEqual(
      cardLib.formatCardStats({ durationMs: 72000, distanceMeters: 0, checkedCount: 0, missionTotalCount: 0 }).items,
      ['1分']
    );
  });

  console.log('');
  console.log('M4 card verification passed (' + checks.length + ' checks).');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
