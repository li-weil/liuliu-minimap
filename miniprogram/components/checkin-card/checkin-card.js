const { ensureCanvasCompatibleImage } = require('../../utils/media');
const cardLib = require('../../utils/dongao-card');
const config = require('../../utils/config');

const CARD_WIDTH = 327;
const SIDE_PADDING = 22;
const HEADER_HEIGHT = 148;
const CONTENT_WIDTH = CARD_WIDTH - SIDE_PADDING * 2;
const DIALOG_WIDTH = 222;
const BUBBLE_PADDING_X = 16;
const BUBBLE_PADDING_Y = 14;
const DIALOG_LINE_HEIGHT = 22;
const PHOTO_GAP = 12;

const CARD_THEME_ISLAND = cardLib.CARD_THEME_ISLAND;
const M4_SERIF_FONT = '"Songti SC", "STSong", "SimSun", serif';
const M4_SANS_FONT = 'sans-serif';

// M4 记录卡 V2「明信片背面」：纸白卡面 + 左右两栏 + 邮票位 + 地址栏，仅 island 主题使用。
// 口径：.tmp/m4-b-rules.md §3 B 记录卡；当前形态：明信片背面（左留言 / 右小猫66 + 邮票）。
const ISLAND_BACK = {
  paper: '#fffdf7',
  paperTextureAlpha: 0.08,
  border: '#d9ccb5',
  borderWidth: 1.5,
  outerRim: 'rgba(36, 31, 25, 0.1)',
  radius: 6,
  inset: 1,
  ink: '#171310',
  noteInk: '#4a4136',
  inkSoft: '#9a9082',
  sea: '#2f6f6a',
  linePost: '#c9b795',
  midLine: '#ddd0b8',
  addressLine: 'rgba(36, 31, 25, 0.1)',
  stampFallback: '#f7f1e4',
  stampTexture: '/assets/textures/paper-02.jpg',
  seal: '#a55449',
  padLeft: 14,
  padRight: 12,
  padTop: 16,
  padBottom: 14,
  rightColumnWidth: 122,
  columnGap: 12,
  stampWidth: 52,
  stampHeight: 62,
  stampBorder: 2,
  stampPadding: 3,
  noteFontSize: 19,
  noteLineHeight: 34,
  companionFontSize: 18,
  companionLineHeight: 32,
  noteMaxLines: 7,
  companionMaxLines: 5,
  companionFallback: '66 轻轻跟在一旁，把你停下来注视的那一刻也记在了心里。',
  titleFontSize: 12,
  titleLineHeight: 16,
  titleToTextGap: 10,
  titleLetterSpacing: 1.2,
  signatureFontSize: 11,
  signatureLetterSpacing: 0.8,
  addressFontSize: 10,
  addressLineHeight: 16,
  addressMinPitch: 30,
  addressLabelWidth: 22,
  dividerDash: [4, 4],
  midDash: [5, 5],
  entryGap: 22,
  sectionGap: 14,
};


// 2 张照片的打卡记录使用「拼贴卡」模板：软木板 + 撕纸 + 双拍立得。
// 底板 / 镂空层是 miniprogram/assets/card-collage 下的两张预烘焙图，Canvas 只画照片和文字。
// 设计稿按 1076 x 1526（A5 比例）量取，渲染时统一乘 scale = width / 1076。
const COLLAGE_CARD = {
  designWidth: 1076,
  designHeight: 1526,
  background: '/assets/card-collage/bg.jpg',
  foreground: '/assets/card-collage/fg.png',
  fontFamily: {
    hand: '"MaShanZheng", "KaiTi", "STKaiti", serif',
    sans: '"PingFang SC", "Microsoft YaHei", sans-serif',
    serif: '"Songti SC", "STSong", "SimSun", serif',
  },
  color: {
    kicker: '#8a6446',
    title: '#4a3626',
    body: '#4a3b2e',
    tag: '#f9f1e2',
    companion: '#f7efe1',
    info: '#3f2f22',
    infoLine: 'rgba(63, 47, 34, 0.5)',
  },
  note: { x: 70, y: 240, w: 436, h: 540, rotate: -1.5, padLeft: 46, padRight: 30, padTop: 72, padBottom: 40, textBottom: 660 },
  kicker: { size: 22, spacing: 5, lineHeight: 1.3, gap: 10 },
  title: { sizes: [48, 44, 40, 36, 32], spacing: 2, lineHeight: 1.14, maxLines: 2, gap: 18 },
  body: { size: 28, spacing: 0.5, lineHeight: 1.5 },
  tag: { x: 656, y: 876, w: 190, h: 84, rotate: -2, size: 42, spacing: 3, text: '66 的记录' },
  block: { x: 550, y: 930, w: 460, h: 390, rotate: 0.8, padLeft: 38, padRight: 38, padTop: 88, padBottom: 46, size: 28, spacing: 0.5, lineHeight: 1.62 },
  info: { x: 576, y: 1318, size: 30, minSize: 24, pitch: 52, letterSpacing: 1, maxWidth: 282 },
  photos: [
    { x: 530, y: 230, w: 440, h: 550, rotate: 2.4 },
    { x: 100, y: 930, w: 378, h: 340, rotate: -2 },
  ],
};

function drawPerforationEdge(ctx, x, y, width, height, radius = 3.2, gap = 6.4) {
  const countX = Math.max(2, Math.floor(width / gap));
  const countY = Math.max(2, Math.floor(height / gap));
  for (let index = 0; index <= countX; index += 1) {
    const cx = x + (index * width) / countX;
    ctx.beginPath();
    ctx.arc(cx, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, y + height, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let index = 1; index < countY; index += 1) {
    const cy = y + (index * height) / countY;
    ctx.beginPath();
    ctx.arc(x, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + width, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function fillTextWithSpacing(ctx, text, x, y, spacing = 1.4) {
  const value = String(text || '');
  let cursor = x;
  [...value].forEach((char) => {
    ctx.fillText(char, cursor, y);
    cursor += ctx.measureText(char).width + spacing;
  });
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function roundRect(ctx, x, y, width, height, radius) {
  const safeRadius = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + safeRadius, y);
  ctx.lineTo(x + width - safeRadius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  ctx.lineTo(x + width, y + height - safeRadius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  ctx.lineTo(x + safeRadius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  ctx.lineTo(x, y + safeRadius);
  ctx.quadraticCurveTo(x, y, x + safeRadius, y);
  ctx.closePath();
}

function splitTextToLines(ctx, text, maxWidth) {
  const value = String(text || '').trim();
  if (!value) {
    return [];
  }
  const rawParagraphs = value.split(/\n+/).map((item) => item.trim()).filter(Boolean);
  const lines = [];
  rawParagraphs.forEach((paragraph) => {
    let current = '';
    [...paragraph].forEach((char) => {
      const next = `${current}${char}`;
      if (current && ctx.measureText(next).width > maxWidth) {
        lines.push(current);
        current = char;
        return;
      }
      current = next;
    });
    if (current) {
      lines.push(current);
    }
  });
  return lines;
}

// 单行值按可用宽度裁剪，超宽补省略号（地址栏点位 / 片区 / 时间 / 坐标用）。
function clipTextToWidth(ctx, text, maxWidth) {
  const value = String(text || '');
  if (!value || ctx.measureText(value).width <= maxWidth) {
    return value;
  }
  const chars = [...value];
  let result = '';
  for (let index = 0; index < chars.length; index += 1) {
    const next = result + chars[index];
    if (ctx.measureText(next + '…').width > maxWidth) {
      break;
    }
    result = next;
  }
  return result ? result + '…' : '';
}

// 带字距的标题 / 落款裁剪：按「字宽 + 字距」累计，避免 fillTextWithSpacing 撑出栏宽。
// font 必须显式传入，避免沿用上一步的正文大字号量出偏宽的文本（真机曾因此误截断落款）。
function clipTextWithSpacing(ctx, text, maxWidth, spacing, font) {
  const chars = [...String(text || '')];
  if (!chars.length) {
    return '';
  }
  if (font) {
    ctx.font = font;
  }
  let width = 0;
  let count = 0;
  while (count < chars.length) {
    const nextWidth = width + ctx.measureText(chars[count]).width + (count < chars.length - 1 ? spacing : 0);
    if (nextWidth > maxWidth) {
      break;
    }
    width = nextWidth;
    count += 1;
  }
  if (count === chars.length) {
    return chars.join('');
  }
  const ellipsisWidth = ctx.measureText('…').width;
  while (count > 0 && width + ellipsisWidth > maxWidth) {
    width -= ctx.measureText(chars[count - 1]).width + spacing;
    count -= 1;
  }
  return chars.slice(0, count).join('') + '…';
}

// 中文避头尾：下一行不能以这些标点开头 / 上一行不能以这些括号收尾。
const ISLAND_NO_LINE_START = '，。、；：！？）】》」』…·,.!?;:)';
const ISLAND_NO_LINE_END = '（【《「『(';

// island 留言专用折行：在默认折行上补避头点处理，默认明信片仍用 splitTextToLines。
function splitIslandLines(ctx, text, maxWidth) {
  const value = String(text || '').trim();
  if (!value) {
    return [];
  }
  const paragraphs = value.split(/\n+/).map((item) => item.trim()).filter(Boolean);
  const lines = [];
  paragraphs.forEach((paragraph) => {
    const chars = [...paragraph];
    let current = '';
    chars.forEach((char) => {
      const next = current + char;
      if (current && ctx.measureText(next).width > maxWidth) {
        if (ISLAND_NO_LINE_START.indexOf(char) > -1) {
          // 标点吊在行尾：允许这一行轻微超宽，避免下一行以标点开头。
          lines.push(next);
          current = '';
          return;
        }
        const lastChar = current[current.length - 1];
        if (ISLAND_NO_LINE_END.indexOf(lastChar) > -1) {
          lines.push(current.slice(0, -1));
          current = lastChar + char;
          return;
        }
        lines.push(current);
        current = char;
        return;
      }
      current = next;
    });
    if (current) {
      lines.push(current);
    }
  });
  return lines;
}

// 留言按行数上限截断，最后一行补省略号，不允许撑破卡面。
function layoutClippedLines(ctx, text, maxWidth, font, maxLines) {
  ctx.font = font;
  const lines = splitIslandLines(ctx, String(text || ''), maxWidth);
  if (!lines.length) {
    return [];
  }
  if (lines.length <= maxLines) {
    return lines;
  }
  const clipped = lines.slice(0, maxLines);
  let last = clipped[maxLines - 1];
  while (last && ctx.measureText(last + '…').width > maxWidth) {
    last = last.slice(0, -1);
  }
  clipped[maxLines - 1] = last + '…';
  return clipped;
}

// 点位 → 片区：island 卡片按需加载一次点位目录；目录加载失败就不显示片区，不抛错。
let islandAreaNameIndex = null;
function findIslandAreaName(spotName) {
  const name = String(spotName || '').trim();
  if (!name) {
    return '';
  }
  if (!islandAreaNameIndex) {
    islandAreaNameIndex = {};
    try {
      const spotLib = require('../../utils/dongao-spots');
      spotLib.listAllSpots().forEach((spot) => {
        islandAreaNameIndex[spot.name] = spot.areaName;
      });
    } catch (error) {
      islandAreaNameIndex = {};
    }
  }
  return islandAreaNameIndex[name] || '';
}

// dateLabel 形如「2026-11-19 21:03」：地址栏时间取时分，缺时间时退回时段文案。
function formatIslandClock(dateLabel) {
  const match = String(dateLabel || '').match(/(\d{1,2}):(\d{2})/);
  return match ? match[1].padStart(2, '0') + ':' + match[2] : '';
}

function buildFont(size, family = 'sans-serif', weight = '') {
  return `${weight ? `${weight} ` : ''}${size}px ${family}`;
}

function layoutParagraph(ctx, text, options = {}) {
  const {
    maxWidth = 180,
    preferredSize = 14,
    minSize = 11,
    maxLines = 8,
    family = 'sans-serif',
    weight = '',
    lineHeightRatio = 1.62,
  } = options;

  for (let size = preferredSize; size >= minSize; size -= 1) {
    ctx.font = buildFont(size, family, weight);
    const lines = splitTextToLines(ctx, text, maxWidth);
    if (lines.length <= maxLines) {
      return {
        font: buildFont(size, family, weight),
        fontSize: size,
        lineHeight: Math.round(size * lineHeightRatio),
        lines,
      };
    }
  }

  ctx.font = buildFont(minSize, family, weight);
  const lines = splitTextToLines(ctx, text, maxWidth).slice(0, maxLines);
  return {
    font: buildFont(minSize, family, weight),
    fontSize: minSize,
    lineHeight: Math.round(minSize * lineHeightRatio),
    lines,
  };
}

function formatCardDate(rawValue) {
  if (rawValue instanceof Date && !Number.isNaN(rawValue.getTime())) {
    const year = rawValue.getFullYear();
    const month = `${rawValue.getMonth() + 1}`.padStart(2, '0');
    const day = `${rawValue.getDate()}`.padStart(2, '0');
    return `${year}.${month}.${day}`;
  }
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const date = new Date(rawValue);
    if (!Number.isNaN(date.getTime())) {
      const year = date.getFullYear();
      const month = `${date.getMonth() + 1}`.padStart(2, '0');
      const day = `${date.getDate()}`.padStart(2, '0');
      return `${year}.${month}.${day}`;
    }
  }
  if (rawValue) {
    const normalized = String(rawValue).trim().replace(/\//g, '.').replace(/-/g, '.');
    const fullDateMatch = normalized.match(/(\d{4})\.(\d{2})\.(\d{2})/);
    if (fullDateMatch) {
      return `${fullDateMatch[1]}.${fullDateMatch[2]}.${fullDateMatch[3]}`;
    }
    const monthDayMatch = normalized.match(/(\d{2})\.(\d{2})/);
    if (monthDayMatch) {
      const year = new Date().getFullYear();
      return `${year}.${monthDayMatch[1]}.${monthDayMatch[2]}`;
    }
  }
  const now = new Date();
  const year = now.getFullYear();
  const month = `${now.getMonth() + 1}`.padStart(2, '0');
  const day = `${now.getDate()}`.padStart(2, '0');
  return `${year}.${month}.${day}`;
}

function getImageInfo(src) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src,
      success: resolve,
      fail: reject,
    });
  });
}

function canvasToTempFilePath(component, canvas, width, height) {
  return new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      fileType: 'png',
      quality: 1,
      x: 0,
      y: 0,
      width,
      height,
      destWidth: width * 2,
      destHeight: height * 2,
      success: resolve,
      fail: reject,
    }, component);
  });
}

Component({
  properties: {
    mission: {
      type: String,
      value: '',
    },
    assets: {
      type: Object,
      value: null,
    },
    entries: {
      type: Array,
      value: [],
    },
    locationName: {
      type: String,
      value: '',
    },
    themeTitle: {
      type: String,
      value: '',
    },
    dateLabel: {
      type: String,
      value: '',
    },
    accentColor: {
      type: String,
      value: '',
    },
    placeholderText: {
      type: String,
      value: '今天先把这一刻留给自己。',
    },
    renderVersion: {
      type: Number,
      value: 0,
    },
    autoRender: {
      type: Boolean,
      value: false,
    },
    theme: {
      type: String,
      value: '',
    },
    spotName: {
      type: String,
      value: '',
    },
    duration: {
      type: Number,
      value: 0,
    },
    distance: {
      type: Number,
      value: 0,
    },
    checkedCount: {
      type: Number,
      value: 0,
    },
    missionTotal: {
      type: Number,
      value: 0,
    },
    period: {
      type: String,
      value: '',
    },
    coordinateLabel: {
      type: String,
      value: '',
    },
  },

  data: {
    imageSrc: '',
    isRendering: false,
  },

  observers: {
    renderVersion(renderVersion) {
      if (renderVersion > 0) {
        this.queueRender(true);
      }
    },
  },

  lifetimes: {
    attached() {
      this.imageCache = {};
      this.renderTimer = null;
      this.renderToken = 0;
      this.lastRenderKey = '';
      this.islandStampTexture = null;
      this.islandStampTextureLoaded = false;
      this.collageFontReady = false;
      this.collageFontPromise = null;
      this.collageImageCache = {};
      // 2 图拼贴卡需要手写体，组件挂载就先拉，真正出图时大概率已经就绪。
      this.ensureCollageFont();
    },
    ready() {
      this.initCanvas();
    },
    detached() {
      if (this.renderTimer) {
        clearTimeout(this.renderTimer);
      }
    },
  },

  methods: {
    queueRender() {
      const renderKey = JSON.stringify({
        mission: this.data.mission || '',
        noteText: this.data.assets && this.data.assets.noteText ? this.data.assets.noteText : '',
        companionNote: this.data.assets && this.data.assets.companionNote ? this.data.assets.companionNote : '',
        photoList: this.data.assets && Array.isArray(this.data.assets.photoList) ? this.data.assets.photoList : [],
        entries: Array.isArray(this.data.entries) ? this.data.entries : [],
        locationName: this.data.locationName || '',
        themeTitle: this.data.themeTitle || '',
        dateLabel: this.data.dateLabel || '',
        accentColor: this.data.accentColor || '',
        theme: this.data.theme || '',
        spotName: this.data.spotName || '',
        duration: this.data.duration || 0,
        distance: this.data.distance || 0,
        checkedCount: this.data.checkedCount || 0,
        missionTotal: this.data.missionTotal || 0,
        period: this.data.period || '',
        coordinateLabel: this.data.coordinateLabel || '',
        renderVersion: this.data.renderVersion || 0,
      });
      if (renderKey === this.lastRenderKey && this.data.imageSrc) {
        return;
      }
      this.lastRenderKey = renderKey;
      if (this.renderTimer) {
        clearTimeout(this.renderTimer);
      }
      this.renderTimer = setTimeout(() => {
        this.renderCard().catch(() => {
          if (this.ctx) {
            this.ctx.setTransform(1, 0, 0, 1, 0, 0);
          }
          this.setData({ isRendering: false });
        });
      }, 80);
    },

    isIslandTheme() {
      return this.data.theme === CARD_THEME_ISLAND;
    },

    initCanvas() {
      if (this.canvasReady) {
        if (this.data.autoRender && this.data.renderVersion > 0) {
          this.queueRender();
        }
        return;
      }
      const query = this.createSelectorQuery();
      query.select('#cardCanvas').fields({ node: true, size: true }).exec((result) => {
        const target = result && result[0];
        if (!target || !target.node) {
          return;
        }
        this.canvasNode = target.node;
        this.ctx = this.canvasNode.getContext('2d');
        this.canvasWidth = Math.round(target.width || CARD_WIDTH);
        this.dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : (wx.getSystemInfoSync().pixelRatio || 2);
        this.canvasReady = true;
        if (this.data.autoRender && this.data.renderVersion > 0) {
          this.queueRender();
        }
      });
    },

    async resolveSource(src) {
      if (!src) {
        return '';
      }
      if (this.imageCache[src]) {
        return this.imageCache[src];
      }
      let finalSrc = src;
      if (String(src).startsWith('cloud://') && wx.cloud && wx.cloud.getTempFileURL) {
        const tempResult = await wx.cloud.getTempFileURL({ fileList: [src] });
        const file = tempResult.fileList && tempResult.fileList[0];
        finalSrc = file && file.tempFileURL ? file.tempFileURL : '';
      }
      this.imageCache[src] = finalSrc;
      return finalSrc;
    },

    async loadCanvasImage(src) {
      const resolved = await this.resolveSource(src);
      if (!resolved) {
        return null;
      }
      const compatibleSrc = await ensureCanvasCompatibleImage(resolved).catch(() => resolved);
      const info = await getImageInfo(compatibleSrc);
      const image = this.canvasNode.createImage();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = info.path || compatibleSrc;
      });
      return {
        image,
        width: info.width,
        height: info.height,
      };
    },

    drawPaperBackground(width, height) {
      const ctx = this.ctx;
      ctx.save();
      roundRect(ctx, 0, 0, width, height, 24);
      ctx.clip();

      const baseGradient = ctx.createLinearGradient(0, 0, width, height);
      baseGradient.addColorStop(0, '#fff6e8');
      baseGradient.addColorStop(0.5, '#f8e8ca');
      baseGradient.addColorStop(1, '#f3d9ae');
      ctx.fillStyle = baseGradient;
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = 'rgba(255,255,255,0.38)';
      ctx.fillRect(0, 0, width, 56);
      ctx.restore();
    },

    drawPaw(x, y, scale, color) {
      const ctx = this.ctx;
      ctx.save();
      ctx.fillStyle = color;
      const dots = [
        { x: 0, y: 0, r: 4 * scale },
        { x: -9 * scale, y: -8 * scale, r: 2.9 * scale },
        { x: -2 * scale, y: -13 * scale, r: 2.7 * scale },
        { x: 5 * scale, y: -12 * scale, r: 2.7 * scale },
        { x: 11 * scale, y: -6 * scale, r: 2.8 * scale },
      ];
      dots.forEach((dot) => {
        ctx.beginPath();
        ctx.arc(x + dot.x, y + dot.y, dot.r, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    },

    drawSparkle(x, y, size, color) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.1;
      [[0, -size, 0, size], [-size, 0, size, 0], [-size * 0.65, -size * 0.65, size * 0.65, size * 0.65], [-size * 0.65, size * 0.65, size * 0.65, -size * 0.65]].forEach((line) => {
        ctx.beginPath();
        ctx.moveTo(line[0], line[1]);
        ctx.lineTo(line[2], line[3]);
        ctx.stroke();
      });
      ctx.restore();
    },

    drawTape(x, y, width, height, rotation, color) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      roundRect(ctx, -width / 2, -height / 2, width, height, 4);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.stroke();
      ctx.restore();
    },

    drawFishbone(x, y, color) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(10, 0);
      ctx.stroke();
      [[-8, 0, -13, -5], [-1, 0, -6, -6], [-8, 0, -13, 5], [-1, 0, -6, 6]].forEach((line) => {
        ctx.beginPath();
        ctx.moveTo(line[0], line[1]);
        ctx.lineTo(line[2], line[3]);
        ctx.stroke();
      });
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(16, -4);
      ctx.lineTo(16, 4);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-15.5, 0, 2.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    },

    drawAirmailString(width) {
      const ctx = this.ctx;
      const y = 138;
      ctx.save();
      ctx.lineWidth = 2;
      const segments = 22;
      for (let index = 0; index < segments; index += 1) {
        const startX = 20 + ((width - 40) / segments) * index;
        const endX = 20 + ((width - 40) / segments) * (index + 1);
        ctx.strokeStyle = index % 2 === 0 ? 'rgba(203, 86, 63, 0.72)' : 'rgba(72, 118, 184, 0.72)';
        ctx.beginPath();
        ctx.moveTo(startX, y + (index % 2 === 0 ? 0 : 1.5));
        ctx.lineTo(endX, y + (index % 2 === 0 ? 1.5 : 0));
        ctx.stroke();
      }
      ctx.restore();
    },

    drawRoutingMarks(width) {
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = 'rgba(131, 95, 62, 0.42)';
      ctx.lineWidth = 1.2;
      [[22, 112, 42, 112], [22, 118, 38, 118], [width - 52, 122, width - 22, 122]].forEach((line) => {
        ctx.beginPath();
        ctx.moveTo(line[0], line[1]);
        ctx.lineTo(line[2], line[3]);
        ctx.stroke();
      });
      ctx.restore();
    },

    drawMailBadge({ x, y, text, color = '#4e79b5', rotation = -0.18, width = 70, height = 28 }) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      roundRect(ctx, -width / 2, -height / 2, width, height, 6);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = `${color}18`;
      ctx.fill();
      ctx.fillStyle = color;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 0, 1);
      ctx.restore();
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    },

    drawAddressBlock(width) {
      const ctx = this.ctx;
      ctx.save();
      const blockX = width - 134;
      const blockY = 34;
      roundRect(ctx, blockX, blockY, 96, 54, 10);
      ctx.fillStyle = 'rgba(255, 249, 238, 0.42)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(147, 111, 76, 0.18)';
      ctx.stroke();
      ctx.strokeStyle = 'rgba(138, 105, 74, 0.26)';
      ctx.lineWidth = 1;
      [blockY + 17, blockY + 28, blockY + 39].forEach((lineY) => {
        ctx.beginPath();
        ctx.moveTo(blockX + 12, lineY);
        ctx.lineTo(blockX + 84, lineY);
        ctx.stroke();
      });
      ctx.fillStyle = 'rgba(112, 85, 59, 0.58)';
      ctx.font = '10px monospace';
      ctx.fillText('AIR MAIL NOTE', blockX + 12, blockY + 52);
      ctx.restore();
    },

    drawStampWithPerforation(x, y, accentColor) {
      const ctx = this.ctx;
      const stampWidth = 56;
      const stampHeight = 72;
      ctx.save();
      ctx.fillStyle = 'rgba(255, 245, 227, 0.86)';
      drawPerforationEdge(ctx, x, y, stampWidth, stampHeight, 2.5, 7);
      roundRect(ctx, x, y, stampWidth, stampHeight, 4);
      ctx.fillStyle = '#a7c7df';
      ctx.fill();

      roundRect(ctx, x + 8, y + 7, 40, 56, 4);
      const stampGradient = ctx.createLinearGradient(x + 8, y + 7, x + 48, y + 63);
      stampGradient.addColorStop(0, accentColor);
      stampGradient.addColorStop(1, '#bb5131');
      ctx.fillStyle = stampGradient;
      ctx.fill();

      ctx.fillStyle = '#fff8ef';
      ctx.font = 'bold 8px sans-serif';
      ctx.fillText('POST', x + 15, y + 28);
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText('66', x + 15, y + 50);
      ctx.font = 'bold 10px monospace';
      ctx.fillText('84', x + 28, y + 64);
      ctx.restore();
    },

    drawInkStamp({ x, y, radius = 22, color = 'rgba(195, 87, 58, 0.72)', text = 'CITY WALK' }) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-0.28);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, radius - 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 0, 1);
      ctx.restore();
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    },

    drawHeader(width, accentColor) {
      const ctx = this.ctx;
      ctx.save();

      roundRect(ctx, 18, 18, width - 36, HEADER_HEIGHT - 20, 20);
      const headerGradient = ctx.createLinearGradient(18, 18, width - 18, HEADER_HEIGHT);
      headerGradient.addColorStop(0, 'rgba(255,255,255,0.72)');
      headerGradient.addColorStop(1, 'rgba(255,241,214,0.46)');
      ctx.fillStyle = headerGradient;
      ctx.fill();
      this.drawStampWithPerforation(28, 28, accentColor);
      this.drawAddressBlock(width);

      ctx.fillStyle = '#8e6b47';
      ctx.font = '12px "Songti SC", "STSong", "SimSun", serif';
      ctx.fillText('66 陪你记录这一站', 96, 42);

      ctx.fillStyle = '#1f1b16';
      ctx.font = 'bold 20px "ZCOOL KuaiLe", sans-serif';
      const themeLines = splitTextToLines(ctx, this.data.themeTitle || '今日漫步', 196).slice(0, 2);
      themeLines.forEach((line, index) => {
        fillTextWithSpacing(ctx, line, 96, 68 + index * 24, 1.2);
      });

      ctx.fillStyle = 'rgba(74, 57, 43, 0.74)';
      ctx.font = '12px "Songti SC", "STSong", "SimSun", serif';
      const missionLines = splitTextToLines(ctx, this.data.mission || '打卡任务', 174).slice(0, 2);
      ctx.fillText('任务：', 96, 116);
      missionLines.forEach((line, index) => {
        ctx.fillText(line, 132, 116 + index * 18);
      });

      this.drawAirmailString(width);
      this.drawRoutingMarks(width);
      this.drawPaw(108, 108, 0.7, 'rgba(207, 131, 91, 0.24)');
      this.drawPaw(132, 102, 0.55, 'rgba(207, 131, 91, 0.18)');
      this.drawSparkle(width - 26, 34, 5, 'rgba(201, 111, 74, 0.48)');
      this.drawSparkle(width - 36, 100, 4, 'rgba(141, 106, 73, 0.32)');
      this.drawTape(108, 24, 38, 12, -0.12, 'rgba(255, 243, 201, 0.72)');
      this.drawTape(width - 48, 22, 42, 12, 0.1, 'rgba(255, 238, 207, 0.68)');
      this.drawMailBadge({ x: width - 66, y: 84, text: 'LINE 66', color: '#4f80bd', rotation: -0.95, width: 76, height: 28 });
      this.drawMailBadge({ x: width - 122, y: 54, text: 'AIR', color: '#7f69ae', rotation: -0.28, width: 48, height: 24 });
      this.drawInkStamp({ x: 116, y: 40, radius: 21, text: 'POST' });

      ctx.restore();
    },

    drawCompanionAvatar(x, y, size) {
      const ctx = this.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      const avatarGradient = ctx.createLinearGradient(x, y, x + size, y + size);
      avatarGradient.addColorStop(0, '#f5d9b5');
      avatarGradient.addColorStop(1, '#e5a676');
      ctx.fillStyle = avatarGradient;
      ctx.fillRect(x, y, size, size);
      ctx.fillStyle = '#fff7ef';
      ctx.font = `bold ${Math.round(size * 0.34)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('66', x + size / 2, y + size / 2 + 1);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = 'rgba(194, 93, 57, 0.34)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x + size / 2, y + size / 2, size / 2 + 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    },

    drawDialogueBubble({ x, y, width, height, fill, stroke, align = 'left', tailColor }) {
      const ctx = this.ctx;
      ctx.save();
      roundRect(ctx, x, y, width, height, 18);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      if (align === 'left') {
        ctx.moveTo(x + 28, y + height);
        ctx.lineTo(x + 22, y + height + 12);
        ctx.lineTo(x + 42, y + height - 2);
      } else {
        ctx.moveTo(x + width - 28, y + height);
        ctx.lineTo(x + width - 18, y + height + 12);
        ctx.lineTo(x + width - 46, y + height - 2);
      }
      ctx.closePath();
      ctx.fillStyle = tailColor || fill;
      ctx.fill();
      ctx.restore();
    },

    normalizePhotoSources(photoList) {
      return Array.isArray(photoList)
        ? photoList
            .map((item) => {
              if (typeof item === 'string') {
                return item;
              }
              return item && item.tempFilePath ? item.tempFilePath : '';
            })
            .filter(Boolean)
        : [];
    },

    buildRenderEntries() {
      const providedEntries = Array.isArray(this.data.entries) ? this.data.entries : [];
      if (providedEntries.length) {
        return providedEntries.map((entry, index) => {
          const authorName = String(
            (entry && (entry.authorName || entry.nickName || entry.name)) || `队友 ${index + 1}`
          ).trim() || `队友 ${index + 1}`;
          return {
            authorName,
            authorShort: authorName.slice(0, 1) || '友',
            userLabel: String((entry && entry.userLabel) || `${authorName} 的记录`).trim() || `${authorName} 的记录`,
            catLabel: String((entry && entry.catLabel) || '小猫66 的记录').trim() || '小猫66 的记录',
            noteText: String((entry && entry.noteText) || '').trim(),
            companionNote: String((entry && entry.companionNote) || '').trim(),
            photoSources: this.normalizePhotoSources(entry && entry.photoList),
          };
        });
      }

      const assets = this.data.assets || {};
      return [{
        authorName: '我',
        authorShort: '我',
        userLabel: '我的记录',
        catLabel: '小猫66 的记录',
        noteText: String(assets.noteText || '').trim(),
        companionNote: String(assets.companionNote || '').trim(),
        photoSources: this.normalizePhotoSources(assets.photoList),
      }];
    },

    drawDialogueSection(width, startY, userLayout, companionLayout, options = {}) {
      const ctx = this.ctx;
      let y = startY;
      const userLabel = String(options.userLabel || '我的记录');
      const userSign = String(options.userSign || '我');
      const catLabel = String(options.catLabel || '小猫66 的记录');
      const catSign = String(options.catSign || '66');

      const sections = [
        {
          label: userLabel,
          sign: userSign,
          layout: userLayout,
          align: 'left',
          width: 212,
          fill: 'rgba(255, 250, 243, 0.94)',
          stroke: 'rgba(205, 172, 132, 0.65)',
          titleColor: '#9b6a3f',
          textColor: '#46372d',
        },
        {
          label: catLabel,
          sign: catSign,
          layout: companionLayout,
          align: 'right',
          width: 214,
          fill: 'rgba(255, 238, 222, 0.96)',
          stroke: 'rgba(201, 111, 74, 0.55)',
          titleColor: '#c25d39',
          textColor: '#553729',
        },
      ];

      sections.forEach((section, index) => {
        const bubbleWidth = Math.min(section.width, width - SIDE_PADDING * 2 - 18);
        const lineCount = Math.max(section.layout.lines.length, 1);
        const bubbleHeight = BUBBLE_PADDING_Y * 2 + 16 + lineCount * section.layout.lineHeight + 6;
        const bubbleX = section.align === 'left' ? SIDE_PADDING + 2 : width - SIDE_PADDING - bubbleWidth - 4;

        ctx.save();
        ctx.fillStyle = section.titleColor;
        ctx.font = 'bold 12px "ZCOOL KuaiLe", sans-serif';
        if (section.align === 'left') {
          fillTextWithSpacing(ctx, `${section.sign} ${section.label}`, bubbleX + 6, y - 8, 0.8);
        } else {
          const labelText = `${section.label} ${section.sign}`;
          const labelWidth = ctx.measureText(labelText).width + (labelText.length - 1) * 0.8;
          fillTextWithSpacing(ctx, labelText, bubbleX + bubbleWidth - labelWidth - 6, y - 8, 0.8);
        }
        ctx.restore();

        this.drawDialogueBubble({
          x: bubbleX,
          y,
          width: bubbleWidth,
          height: bubbleHeight,
          fill: section.fill,
          stroke: section.stroke,
          align: section.align,
          tailColor: section.fill,
        });

        ctx.save();
        ctx.fillStyle = section.textColor;
        ctx.font = section.layout.font;
        section.layout.lines.forEach((line, lineIndex) => {
          ctx.fillText(line, bubbleX + BUBBLE_PADDING_X, y + BUBBLE_PADDING_Y + 18 + lineIndex * section.layout.lineHeight);
        });
        ctx.restore();

        if (index === 1) {
          this.drawCompanionAvatar(bubbleX - 54, y + 18, 46);
          this.drawPaw(bubbleX + bubbleWidth - 14, y - 12, 0.42, 'rgba(194, 93, 57, 0.22)');
          this.drawSparkle(bubbleX + 18, y + bubbleHeight - 8, 3.2, 'rgba(194, 93, 57, 0.24)');
        }
        if (index === 0) {
          this.drawSparkle(width / 2 - 8, y + bubbleHeight / 2, 4.5, 'rgba(194, 93, 57, 0.18)');
          this.drawPaw(width / 2 + 14, y + bubbleHeight / 2 + 12, 0.38, 'rgba(142, 107, 71, 0.14)');
        }
        y += bubbleHeight + 34;
      });

      return y;
    },

    drawEntryDivider(width, top) {
      const ctx = this.ctx;
      ctx.save();
      ctx.setLineDash([6, 8]);
      ctx.strokeStyle = 'rgba(145, 111, 79, 0.24)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(SIDE_PADDING + 10, top);
      ctx.lineTo(width - SIDE_PADDING - 10, top);
      ctx.stroke();
      ctx.setLineDash([]);
      this.drawPaw(width / 2 - 10, top + 6, 0.34, 'rgba(142, 107, 71, 0.14)');
      this.drawSparkle(width / 2 + 16, top - 4, 3, 'rgba(194, 93, 57, 0.2)');
      ctx.restore();
    },

    drawPhoto(width, photoTop, photoHeight, photoImage) {
      const ctx = this.ctx;
      const photoWidth = width - SIDE_PADDING * 2;
      ctx.save();
      roundRect(ctx, SIDE_PADDING, photoTop, photoWidth, photoHeight, 16);
      ctx.clip();

      if (photoImage) {
        const imageRatio = photoImage.width / photoImage.height;
        const boxRatio = photoWidth / photoHeight;
        let drawWidth = photoWidth;
        let drawHeight = photoHeight;
        let dx = SIDE_PADDING;
        let dy = photoTop;
        if (imageRatio > boxRatio) {
          drawHeight = photoHeight;
          drawWidth = drawHeight * imageRatio;
          dx -= (drawWidth - photoWidth) / 2;
        } else {
          drawWidth = photoWidth;
          drawHeight = drawWidth / imageRatio;
          dy -= (drawHeight - photoHeight) / 2;
        }
        ctx.drawImage(photoImage.image, dx, dy, drawWidth, drawHeight);
      } else {
        const placeholder = ctx.createLinearGradient(SIDE_PADDING, photoTop, SIDE_PADDING, photoTop + photoHeight);
        placeholder.addColorStop(0, '#f1d8b0');
        placeholder.addColorStop(1, '#d3a37a');
        ctx.fillStyle = placeholder;
        ctx.fillRect(SIDE_PADDING, photoTop, photoWidth, photoHeight);
      }

      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(SIDE_PADDING, photoTop, photoWidth, 42);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = 'rgba(255, 252, 246, 0.88)';
      ctx.lineWidth = 6;
      roundRect(ctx, SIDE_PADDING + 3, photoTop + 3, photoWidth - 6, photoHeight - 6, 14);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(145, 111, 79, 0.18)';
      ctx.lineWidth = 1.2;
      roundRect(ctx, SIDE_PADDING + 8, photoTop + 8, photoWidth - 16, photoHeight - 16, 10);
      ctx.stroke();
      ctx.restore();
    },

    drawPhotos(width, photoTop, photoLayouts) {
      let currentTop = photoTop;
      photoLayouts.forEach((layout, index) => {
        this.drawPhoto(width, currentTop, layout.height, layout.photoImage);
        this.drawTape(SIDE_PADDING + 34, currentTop + 16, 28, 10, -0.18, 'rgba(255, 244, 214, 0.78)');
        this.drawTape(width - SIDE_PADDING - 34, currentTop + 18, 30, 10, 0.18, 'rgba(255, 236, 206, 0.72)');
        currentTop += layout.height;
        if (index < photoLayouts.length - 1) {
          currentTop += PHOTO_GAP;
        }
      });
      return currentTop;
    },

    drawFooter(width, dateText) {
      const ctx = this.ctx;
      const footerY = this.cardHeight - 34;

      ctx.save();
      roundRect(ctx, SIDE_PADDING, footerY - 12, 100, 24, 12);
      ctx.fillStyle = 'rgba(255,247,233,0.96)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(149, 112, 78, 0.24)';
      ctx.stroke();
      ctx.fillStyle = '#75573a';
      ctx.font = '10px monospace';
      ctx.fillText(dateText, SIDE_PADDING + 10, footerY + 4);

      roundRect(ctx, width - 118, footerY - 8, 56, 20, 10);
      ctx.fillStyle = 'rgba(255, 247, 233, 0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(149, 112, 78, 0.2)';
      ctx.stroke();
      ctx.fillStyle = '#7e6144';
      ctx.font = 'bold 9px monospace';
      ctx.fillText('BY AIR', width - 105, footerY + 5);

      ctx.fillStyle = 'rgba(99, 75, 54, 0.78)';
      ctx.font = '11px "Songti SC", "STSong", "SimSun", serif';
      ctx.fillText(this.data.locationName || '城市街角', SIDE_PADDING + 114, footerY + 3);
      ctx.font = '11px "ZCOOL KuaiLe", sans-serif';
      fillTextWithSpacing(ctx, '66 陪伴记录卡', SIDE_PADDING, footerY + 23, 0.7);
      this.drawFishbone(width - 112, footerY + 10, 'rgba(193, 136, 84, 0.55)');
      this.drawSparkle(width - 144, footerY + 2, 3.6, 'rgba(201, 111, 74, 0.32)');
      this.drawMailBadge({ x: width - 74, y: footerY + 8, text: 'SORT', color: '#4d78b0', rotation: -0.14, width: 42, height: 18 });

      ctx.restore();
    },

    // —— M4 记录卡 V2「明信片背面」：仅 island 主题使用，默认明信片一行都不走 ——

    resolveIslandStampSerial() {
      const dateText = formatCardDate(this.data.dateLabel);
      return dateText ? dateText.slice(5) : '';
    },

    // 邮票位纹理：直接按代码包绝对路径加载（canvas Image 不吃 getImageInfo 返回的相对路径），
    // 失败降级成纯色，不允许白屏或抛错。
    async loadIslandStampTexture() {
      if (this.islandStampTextureLoaded) {
        return this.islandStampTexture;
      }
      this.islandStampTextureLoaded = true;
      this.islandStampTexture = null;
      try {
        const info = await getImageInfo(ISLAND_BACK.stampTexture);
        const image = this.canvasNode.createImage();
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = reject;
          image.src = ISLAND_BACK.stampTexture;
        });
        this.islandStampTexture = { image, width: info.width, height: info.height };
      } catch (error) {
        this.islandStampTexture = null;
      }
      return this.islandStampTexture;
    },

    async exportCardImage(token, width) {
      if (this.renderToken !== token) {
        return;
      }
      const tempResult = await canvasToTempFilePath(this, this.canvasNode, width, this.cardHeight);
      if (this.renderToken !== token) {
        return;
      }
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.setData({
        imageSrc: tempResult.tempFilePath,
        isRendering: false,
      });
      this.triggerEvent('generated', {
        tempFilePath: tempResult.tempFilePath,
        mission: this.data.mission,
      });
    },

    async renderIslandCardBack(width, token) {
      const entries = this.buildRenderEntries();
      const texture = await this.loadIslandStampTexture();
      if (this.renderToken !== token) {
        return;
      }
      const layout = this.buildIslandBackLayout(width, entries);
      this.cardHeight = layout.height + ISLAND_BACK.inset * 2;
      const dpr = this.dpr || 2;
      this.canvasNode.width = width * dpr;
      this.canvasNode.height = this.cardHeight * dpr;
      this.ctx.scale(dpr, dpr);
      this.ctx.clearRect(0, 0, width, this.cardHeight);
      this.drawIslandCardBack(layout, texture);
      await this.exportCardImage(token, width);
    },

    // 右栏四行地址：点位 / 片区 / 时间 / 坐标，值只用现有 props + 点位目录，不编造。
    buildIslandAddressRows(rightX, rightWidth, top, minPitch) {
      const ctx = this.ctx;
      const valueFont = buildFont(ISLAND_BACK.addressFontSize, M4_SANS_FONT);
      ctx.font = valueFont;
      const labelWidth = ISLAND_BACK.addressLabelWidth;
      const valueX = rightX + labelWidth;
      const valueWidth = rightWidth - labelWidth;
      const spotName = String(this.data.spotName || this.data.locationName || '').trim();
      const areaName = findIslandAreaName(spotName) || findIslandAreaName(this.data.locationName) || '';
      const dateText = formatCardDate(this.data.dateLabel);
      const clock = formatIslandClock(this.data.dateLabel)
        || (this.data.period ? cardLib.resolveIslandAccent(this.data.period).label : '');
      const coordinateParts = String(this.data.coordinateLabel || '').trim().split(/\s+/).filter(Boolean);
      const rows = [
        { label: '点位', lines: [spotName || '—'] },
        { label: '片区', lines: [areaName || '—'] },
        { label: '时间', lines: [clock ? dateText.slice(5) + ' ' + clock : dateText] },
        {
          label: '坐标',
          lines: coordinateParts.length >= 2
            ? [coordinateParts[0], coordinateParts.slice(1).join(' ')]
            : [coordinateParts[0] || '—'],
        },
      ];
      const pitch = Number.isFinite(minPitch) ? minPitch : ISLAND_BACK.addressMinPitch;
      let cursor = top;
      return rows.map((row) => {
        const lines = row.lines.map((line) => clipTextToWidth(ctx, line, valueWidth));
        const lineYs = lines.map((line, index) => cursor + 12 + index * ISLAND_BACK.addressLineHeight);
        const rowHeight = Math.max(pitch, lines.length * ISLAND_BACK.addressLineHeight + 14);
        const underlineY = cursor + rowHeight - 10;
        const result = {
          label: row.label,
          labelX: rightX,
          labelY: cursor + 12,
          valueX,
          lines,
          lineYs,
          underlineY,
          width: rightWidth,
        };
        cursor += rowHeight;
        return result;
      });
    },

    buildIslandBackLayout(width, entries) {
      const ctx = this.ctx;
      const inset = ISLAND_BACK.inset;
      const cardWidth = width - inset * 2;
      const leftX = ISLAND_BACK.padLeft;
      const midX = cardWidth - ISLAND_BACK.rightColumnWidth;
      const leftWidth = midX - ISLAND_BACK.columnGap - leftX;
      const rightX = midX + ISLAND_BACK.columnGap;
      const rightWidth = cardWidth - ISLAND_BACK.padRight - rightX;
      const top = ISLAND_BACK.padTop;
      const titleFont = buildFont(ISLAND_BACK.titleFontSize, M4_SANS_FONT);
      const noteFont = buildFont(ISLAND_BACK.noteFontSize, M4_SERIF_FONT);
      const companionFont = buildFont(ISLAND_BACK.companionFontSize, M4_SERIF_FONT);
      const dateText = formatCardDate(this.data.dateLabel);
      const placeholder = String(this.data.placeholderText || '').trim() || '今天先把这一刻留给自己。';

      let cursor = top;
      const blocks = entries.map((entry, index) => {
        ctx.font = titleFont;
        const rawMemberTitle = entry.userLabel === '我的记录' ? '今天留下的字' : (entry.userLabel || '今天留下的字');
        const memberTitle = clipTextWithSpacing(ctx, rawMemberTitle, leftWidth, ISLAND_BACK.titleLetterSpacing, titleFont);
        const catTitle = clipTextWithSpacing(ctx, entry.catLabel || '小猫66 的记录', leftWidth, ISLAND_BACK.titleLetterSpacing, titleFont);
        const noteLines = layoutClippedLines(
          ctx,
          String(entry.noteText || '').trim() || placeholder,
          leftWidth,
          noteFont,
          ISLAND_BACK.noteMaxLines
        );
        const companionLines = layoutClippedLines(
          ctx,
          String(entry.companionNote || '').trim() || ISLAND_BACK.companionFallback,
          leftWidth,
          companionFont,
          ISLAND_BACK.companionMaxLines
        );
        const block = {
          memberTitle,
          catTitle,
          noteLines,
          companionLines,
          memberTitleY: cursor + 12,
          noteLineYs: [],
          dividerY: 0,
          catTitleY: 0,
          companionLineYs: [],
        };
        cursor += ISLAND_BACK.titleLineHeight + ISLAND_BACK.titleToTextGap;
        block.noteLineYs = noteLines.map((line, lineIndex) => (
          cursor + ISLAND_BACK.noteFontSize + lineIndex * ISLAND_BACK.noteLineHeight
        ));
        cursor += (noteLines.length - 1) * ISLAND_BACK.noteLineHeight + ISLAND_BACK.noteFontSize + 6;
        block.dividerY = cursor + ISLAND_BACK.sectionGap;
        cursor = block.dividerY + 2 + ISLAND_BACK.sectionGap;
        block.catTitleY = cursor + 12;
        cursor += ISLAND_BACK.titleLineHeight + ISLAND_BACK.titleToTextGap;
        block.companionLineYs = companionLines.map((line, lineIndex) => (
          cursor + ISLAND_BACK.companionFontSize + lineIndex * ISLAND_BACK.companionLineHeight
        ));
        cursor += (companionLines.length - 1) * ISLAND_BACK.companionLineHeight + ISLAND_BACK.companionFontSize + 6;
        if (index < entries.length - 1) {
          cursor += ISLAND_BACK.entryGap;
        }
        return block;
      });

      const leftBottom = cursor;

      const stamp = {
        x: rightX,
        y: top,
        width: ISLAND_BACK.stampWidth,
        height: ISLAND_BACK.stampHeight,
      };
      const rowsTop = stamp.y + stamp.height + 16;
      const signatureFont = buildFont(ISLAND_BACK.signatureFontSize, M4_SANS_FONT);
      const signature = clipTextWithSpacing(
        ctx,
        dateText.slice(5) + '　东澳岛',
        rightWidth,
        ISLAND_BACK.signatureLetterSpacing,
        signatureFont
      );
      const naturalRows = this.buildIslandAddressRows(rightX, rightWidth, rowsTop, ISLAND_BACK.addressMinPitch);
      const naturalRowsBottom = naturalRows.length ? naturalRows[naturalRows.length - 1].underlineY : rowsTop;
      // 落款占底部 28px（11px 字 + 与下划线间距），两栏取较高者定卡高。
      const rightNaturalBottom = naturalRowsBottom + 28;
      let contentBottom = Math.max(leftBottom, rightNaturalBottom);
      let rows = naturalRows;
      if (contentBottom > rightNaturalBottom) {
        const available = contentBottom - 28 - rowsTop;
        const naturalHeight = naturalRowsBottom - rowsTop;
        if (available > naturalHeight) {
          const pitch = available / naturalRows.length;
          if (pitch > ISLAND_BACK.addressMinPitch) {
            rows = this.buildIslandAddressRows(rightX, rightWidth, rowsTop, pitch);
            const filledBottom = rows[rows.length - 1].underlineY;
            if (filledBottom + 28 > contentBottom) {
              contentBottom = filledBottom + 28;
            }
          }
        }
      }
      const signatureY = contentBottom - 4;
      const height = contentBottom + ISLAND_BACK.padBottom;

      return {
        width: cardWidth,
        height,
        contentBottom,
        left: { x: leftX, width: leftWidth, blocks },
        divider: { x: midX, top: 12, bottom: height - 12 },
        right: {
          x: rightX,
          width: rightWidth,
          stamp,
          rows,
          signature,
          signatureX: rightX,
          signatureY,
        },
      };
    },

    drawIslandCardBack(layout, texture) {
      const ctx = this.ctx;
      const inset = ISLAND_BACK.inset;
      const totalWidth = layout.width + inset * 2;
      const totalHeight = layout.height + inset * 2;
      const radius = ISLAND_BACK.radius;

      // 外侧 1px 硬纸边（偏移 1px，不画模糊阴影）。
      roundRect(ctx, 0.5, 0.5, totalWidth - 1, totalHeight - 1, radius + 1);
      ctx.strokeStyle = ISLAND_BACK.outerRim;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.save();
      ctx.translate(inset, inset);

      // 纸白卡面。
      roundRect(ctx, 0, 0, layout.width, layout.height, radius);
      ctx.fillStyle = ISLAND_BACK.paper;
      ctx.fill();

      // 整卡极淡纸纹理（0.08 透明度，覆盖铺满，失败时不铺）。
      if (texture && texture.image) {
        ctx.save();
        roundRect(ctx, 0, 0, layout.width, layout.height, radius);
        ctx.clip();
        const imageWidth = Number(texture.width) || 1;
        const imageHeight = Number(texture.height) || 1;
        const coverScale = Math.max(layout.width / imageWidth, layout.height / imageHeight);
        const drawWidth = imageWidth * coverScale;
        const drawHeight = imageHeight * coverScale;
        ctx.globalAlpha = ISLAND_BACK.paperTextureAlpha;
        ctx.drawImage(
          texture.image,
          (layout.width - drawWidth) / 2,
          (layout.height - drawHeight) / 2,
          drawWidth,
          drawHeight
        );
        ctx.globalAlpha = 1;
        ctx.restore();
      }

      // 1.5px 纸边（内描，颜色加深后卡片才「浮起来」）。
      roundRect(
        ctx,
        ISLAND_BACK.borderWidth / 2,
        ISLAND_BACK.borderWidth / 2,
        layout.width - ISLAND_BACK.borderWidth,
        layout.height - ISLAND_BACK.borderWidth,
        radius
      );
      ctx.strokeStyle = ISLAND_BACK.border;
      ctx.lineWidth = ISLAND_BACK.borderWidth;
      ctx.stroke();

      this.drawIslandColumnDivider(layout);
      this.drawIslandLetter(layout);
      this.drawIslandStamp(layout.right.stamp, texture);
      this.drawIslandAddress(layout.right.rows);
      this.drawIslandSignature(layout.right);
      ctx.restore();
    },

    drawIslandColumnDivider(layout) {
      const ctx = this.ctx;
      ctx.save();
      ctx.setLineDash(ISLAND_BACK.midDash);
      ctx.strokeStyle = ISLAND_BACK.midLine;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(layout.divider.x, layout.divider.top);
      ctx.lineTo(layout.divider.x, layout.divider.bottom);
      ctx.stroke();
      ctx.restore();
    },

    // 左栏：今天留下的字 → 用户记录 → 点线 → 小猫66 的记录 → AI 回话 → 落款。
    drawIslandLetter(layout) {
      const ctx = this.ctx;
      const left = layout.left;
      const titleFont = buildFont(ISLAND_BACK.titleFontSize, M4_SANS_FONT);
      const noteFont = buildFont(ISLAND_BACK.noteFontSize, M4_SERIF_FONT);
      const companionFont = buildFont(ISLAND_BACK.companionFontSize, M4_SERIF_FONT);
      ctx.save();
      left.blocks.forEach((block) => {
        ctx.fillStyle = ISLAND_BACK.inkSoft;
        ctx.font = titleFont;
        fillTextWithSpacing(ctx, block.memberTitle, left.x, block.memberTitleY, ISLAND_BACK.titleLetterSpacing);
        ctx.fillStyle = ISLAND_BACK.ink;
        ctx.font = noteFont;
        block.noteLines.forEach((line, index) => {
          ctx.fillText(line, left.x, block.noteLineYs[index]);
        });

        ctx.save();
        ctx.setLineDash(ISLAND_BACK.dividerDash);
        ctx.strokeStyle = ISLAND_BACK.linePost;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(left.x, block.dividerY);
        ctx.lineTo(left.x + left.width, block.dividerY);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = ISLAND_BACK.sea;
        ctx.font = titleFont;
        fillTextWithSpacing(ctx, block.catTitle, left.x, block.catTitleY, ISLAND_BACK.titleLetterSpacing);
        ctx.fillStyle = ISLAND_BACK.noteInk;
        ctx.font = companionFont;
        block.companionLines.forEach((line, index) => {
          ctx.fillText(line, left.x, block.companionLineYs[index]);
        });
      });
      ctx.restore();
    },

    // 落款：移到右栏底部，与卡面底线对齐。
    drawIslandSignature(right) {
      const ctx = this.ctx;
      ctx.save();
      ctx.fillStyle = ISLAND_BACK.inkSoft;
      ctx.font = buildFont(ISLAND_BACK.signatureFontSize, M4_SANS_FONT);
      fillTextWithSpacing(ctx, right.signature, right.signatureX, right.signatureY, ISLAND_BACK.signatureLetterSpacing);
      ctx.restore();
    },

    // 右栏邮票位：2px 细框 + 3px 白边 + true 纹理（失败降级纯色），右下角压日期编号。
    drawIslandStamp(stamp, texture) {
      const ctx = this.ctx;
      const inset = ISLAND_BACK.stampBorder + ISLAND_BACK.stampPadding;
      const innerX = stamp.x + inset;
      const innerY = stamp.y + inset;
      const innerWidth = stamp.width - inset * 2;
      const innerHeight = stamp.height - inset * 2;
      ctx.save();
      ctx.strokeStyle = ISLAND_BACK.linePost;
      ctx.lineWidth = ISLAND_BACK.stampBorder;
      ctx.strokeRect(stamp.x + 1, stamp.y + 1, stamp.width - 2, stamp.height - 2);
      if (texture && texture.image) {
        ctx.globalAlpha = 0.55;
        ctx.drawImage(texture.image, innerX, innerY, innerWidth, innerHeight);
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = ISLAND_BACK.stampFallback;
        ctx.fillRect(innerX, innerY, innerWidth, innerHeight);
      }
      const serial = this.resolveIslandStampSerial();
      if (serial) {
        ctx.fillStyle = ISLAND_BACK.seal;
        ctx.font = buildFont(7, M4_SANS_FONT);
        ctx.textAlign = 'right';
        ctx.fillText(serial, stamp.x + stamp.width - 6, stamp.y + stamp.height - 6);
        ctx.textAlign = 'start';
      }
      ctx.restore();
    },

    // 右栏地址栏：左标签右值，每行 1px 下划线。
    drawIslandAddress(rows) {
      const ctx = this.ctx;
      const labelFont = buildFont(ISLAND_BACK.addressFontSize, M4_SANS_FONT);
      const valueFont = buildFont(ISLAND_BACK.addressFontSize, M4_SANS_FONT);
      ctx.save();
      rows.forEach((row) => {
        ctx.fillStyle = ISLAND_BACK.inkSoft;
        ctx.font = labelFont;
        ctx.fillText(row.label, row.labelX, row.labelY);
        ctx.fillStyle = ISLAND_BACK.noteInk;
        ctx.font = valueFont;
        row.lines.forEach((line, index) => {
          ctx.fillText(line, row.valueX, row.lineYs[index]);
        });
        ctx.strokeStyle = ISLAND_BACK.addressLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(row.labelX, row.underlineY);
        ctx.lineTo(row.labelX + row.width, row.underlineY);
        ctx.stroke();
      });
      ctx.restore();
    },


    // ---------- 2 图拼贴卡 ----------
    ensureCollageFont() {
      if (this.collageFontReady) {
        return Promise.resolve(true);
      }
      if (this.collageFontPromise) {
        return this.collageFontPromise;
      }
      if (!wx.loadFontFace || !config.brandFontBaseUrl) {
        return Promise.resolve(false);
      }
      this.collageFontPromise = new Promise((resolve) => {
        wx.loadFontFace({
          family: 'MaShanZheng',
          source: 'url("' + config.brandFontBaseUrl + '/mashanzheng.ttf")',
          global: true,
          scopes: ['webview', 'native'],
          success: () => {
            this.collageFontReady = true;
            // 原生 canvas 的字体注册比回调晚一拍，等一下再画，避免回退到系统楷体。
            setTimeout(() => resolve(true), 180);
          },
          fail: () => {
            resolve(false);
          },
        });
      });
      return this.collageFontPromise;
    },

    waitCollageFont(timeoutMs) {
      if (this.collageFontReady) {
        return Promise.resolve(true);
      }
      const fontPromise = this.ensureCollageFont();
      return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }, timeoutMs);
        fontPromise
          .then((ready) => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(!!ready);
            }
          })
          .catch(() => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(false);
            }
          });
      });
    },

    loadPackageImage(src) {
      if (!src) {
        return Promise.resolve(null);
      }
      if (!this.collageImageCache) {
        this.collageImageCache = {};
      }
      if (this.collageImageCache[src]) {
        return this.collageImageCache[src];
      }
      const promise = new Promise((resolve) => {
        if (!this.canvasNode || !this.canvasNode.createImage) {
          resolve(null);
          return;
        }
        const image = this.canvasNode.createImage();
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = src;
      });
      this.collageImageCache[src] = promise;
      return promise;
    },

    measureCollageText(text, spacing) {
      const ctx = this.ctx;
      const chars = Array.from(String(text || ''));
      let width = 0;
      chars.forEach((char, index) => {
        width += ctx.measureText(char).width + (index < chars.length - 1 ? spacing : 0);
      });
      return width;
    },

    drawCollageSpacedText(text, x, y, spacing) {
      const ctx = this.ctx;
      let cursor = x;
      Array.from(String(text || '')).forEach((char) => {
        ctx.fillText(char, cursor, y);
        cursor += ctx.measureText(char).width + spacing;
      });
    },

    trimCollageText(text, maxWidth, spacing) {
      const chars = Array.from(String(text || ''));
      while (chars.length > 1 && this.measureCollageText(chars.join(''), spacing) > maxWidth) {
        chars.pop();
      }
      return chars.join('');
    },

    ellipsisCollageText(text, maxWidth, spacing) {
      const value = String(text || '');
      if (this.measureCollageText(value, spacing) <= maxWidth) {
        return value;
      }
      const dots = '…';
      const dotsWidth = this.measureCollageText(dots, spacing);
      return this.trimCollageText(value, Math.max(1, maxWidth - dotsWidth), spacing) + dots;
    },

    // 按行数截断后强制补省略号（文本本身没超宽时上面的 ellipsis 不会加）。
    forceEllipsisText(text, maxWidth, spacing) {
      const dots = '…';
      const dotsWidth = this.measureCollageText(dots, spacing);
      const body = this.trimCollageText(String(text || '') + dots, Math.max(1, maxWidth - dotsWidth), spacing);
      return body + dots;
    },

    wrapCollageText(text, maxWidth, spacing) {
      const lines = [];
      String(text || '').split('\n').forEach((paragraph) => {
        const chars = Array.from(paragraph);
        let line = '';
        chars.forEach((char) => {
          const next = line + char;
          if (line && this.measureCollageText(next, spacing) > maxWidth) {
            lines.push(line);
            line = char;
          } else {
            line = next;
          }
        });
        if (line) {
          lines.push(line);
        }
      });
      return lines;
    },

    fitCollageTitle(text, maxWidth, sizes, spacing, maxLines) {
      const ctx = this.ctx;
      const family = COLLAGE_CARD.fontFamily.hand;
      let last = null;
      for (let index = 0; index < sizes.length; index += 1) {
        const size = sizes[index];
        ctx.font = size + 'px ' + family;
        const lines = this.wrapCollageText(text, maxWidth, spacing);
        last = { size: size, lines: lines };
        if (lines.length <= maxLines) {
          return last;
        }
      }
      const lines = (last ? last.lines : []).slice(0, maxLines);
      if (lines.length) {
        lines[lines.length - 1] = this.ellipsisCollageText(lines[lines.length - 1], maxWidth, spacing);
      }
      return { size: last ? last.size : sizes[sizes.length - 1], lines: lines };
    },

    async loadCollagePhoto(src) {
      const value = String(src || '');
      if (!value) {
        return null;
      }
      // 包内图片走 Image.src 直读；getImageInfo 不认包内绝对路径。
      if (value.startsWith('/assets/') || value.startsWith('/images/')) {
        try {
          const image = this.canvasNode.createImage();
          await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = reject;
            image.src = value;
          });
          return { image: image, width: image.width, height: image.height };
        } catch (error) {
          return null;
        }
      }
      return this.loadCanvasImage(value);
    },

    drawCollagePhoto(photo, rect, scale) {
      if (!photo || !photo.image) {
        return;
      }
      const ctx = this.ctx;
      const x = rect.x * scale;
      const y = rect.y * scale;
      const width = rect.w * scale;
      const height = rect.h * scale;
      ctx.save();
      ctx.translate(x + width / 2, y + height / 2);
      ctx.rotate((rect.rotate * Math.PI) / 180);
      ctx.beginPath();
      ctx.rect(-width / 2, -height / 2, width, height);
      ctx.clip();
      const imageRatio = photo.width / photo.height;
      const targetRatio = width / height;
      let drawWidth = width;
      let drawHeight = height;
      if (imageRatio > targetRatio) {
        drawHeight = height;
        drawWidth = height * imageRatio;
      } else {
        drawWidth = width;
        drawHeight = width / imageRatio;
      }
      ctx.drawImage(photo.image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
      ctx.restore();
    },

    buildCollageCopy(entry) {
      const theme = String(this.data.themeTitle || '').trim();
      const place = String(this.data.locationName || this.data.spotName || '').trim();
      const kickerParts = [];
      if (theme) {
        kickerParts.push(theme);
      }
      if (place && place !== theme) {
        kickerParts.push(place);
      }
      const placeholder = String(this.data.placeholderText || '').trim() || '今天先把这一刻留给自己。';
      const entryData = entry || {};
      return {
        kicker: kickerParts.join(' · ') || '遛遛东澳 · 漫步',
        title: String(this.data.mission || '').trim() || '这一站的记录',
        body: String(entryData.noteText || '').trim() || placeholder,
        companion: String(entryData.companionNote || '').trim()
          || '66 轻轻跟在一旁，把你停下来注视的那一刻也记在了心里。',
        date: formatCardDate(this.data.dateLabel) || '',
        place: place,
      };
    },

    drawCollageNote(copy, scale) {
      const ctx = this.ctx;
      const configs = COLLAGE_CARD;
      const note = configs.note;
      const centerX = (note.x + note.w / 2) * scale;
      const centerY = (note.y + note.h / 2) * scale;
      const left = (note.x + note.padLeft) * scale;
      const innerWidth = (note.w - note.padLeft - note.padRight) * scale;
      const bottom = Math.min(note.y + note.h - note.padBottom, note.textBottom || note.y + note.h) * scale;
      let y = (note.y + note.padTop) * scale;

      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate((note.rotate * Math.PI) / 180);
      ctx.translate(-centerX, -centerY);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';

      // 顶部小字：主题 · 点位
      const kickerSize = configs.kicker.size * scale;
      const kickerSpacing = configs.kicker.spacing * scale;
      ctx.fillStyle = configs.color.kicker;
      ctx.font = kickerSize + 'px ' + configs.fontFamily.hand;
      const kickerText = this.ellipsisCollageText(copy.kicker, innerWidth, kickerSpacing);
      this.drawCollageSpacedText(kickerText, left, y, kickerSpacing);
      y += kickerSize * configs.kicker.lineHeight + configs.kicker.gap * scale;

      // 标题：任务文案，最多两行，字号逐档缩小
      const titleSpacing = configs.title.spacing * scale;
      const titleSizes = configs.title.sizes.map((size) => size * scale);
      const title = this.fitCollageTitle(copy.title, innerWidth, titleSizes, titleSpacing, configs.title.maxLines);
      ctx.fillStyle = configs.color.title;
      ctx.font = title.size + 'px ' + configs.fontFamily.hand;
      title.lines.forEach((line, index) => {
        const lineY = y + index * title.size * configs.title.lineHeight;
        this.drawCollageSpacedText(line, left, lineY, titleSpacing);
      });
      y += title.lines.length * title.size * configs.title.lineHeight + configs.title.gap * scale;

      // 用户记录
      const bodySize = configs.body.size * scale;
      const bodyLineHeight = bodySize * configs.body.lineHeight;
      const bodySpacing = configs.body.spacing * scale;
      const bodyMaxLines = Math.max(1, Math.floor((bottom - y) / bodyLineHeight));
      ctx.font = bodySize + 'px ' + configs.fontFamily.sans;
      const bodyLines = this.wrapCollageText(copy.body, innerWidth, bodySpacing);
      const visibleBody = bodyLines.slice(0, bodyMaxLines);
      if (bodyLines.length > bodyMaxLines && visibleBody.length) {
        visibleBody[visibleBody.length - 1] = this.forceEllipsisText(visibleBody[visibleBody.length - 1], innerWidth, bodySpacing);
      }
      ctx.fillStyle = configs.color.body;
      visibleBody.forEach((line, index) => {
        this.drawCollageSpacedText(line, left, y + index * bodyLineHeight, bodySpacing);
      });
      ctx.restore();
    },

    drawCollageTag(scale) {
      const ctx = this.ctx;
      const configs = COLLAGE_CARD;
      const tag = configs.tag;
      const centerX = (tag.x + tag.w / 2) * scale;
      const centerY = (tag.y + tag.h / 2) * scale;
      const size = tag.size * scale;
      const spacing = tag.spacing * scale;
      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate((tag.rotate * Math.PI) / 180);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = configs.color.tag;
      ctx.font = size + 'px ' + configs.fontFamily.hand;
      const text = tag.text;
      const width = this.measureCollageText(text, spacing);
      let cursor = -width / 2;
      Array.from(text).forEach((char) => {
        const charWidth = ctx.measureText(char).width;
        ctx.fillText(char, cursor + charWidth / 2, 0);
        cursor += charWidth + spacing;
      });
      ctx.restore();
    },

    drawCollageCompanion(copy, scale) {
      const ctx = this.ctx;
      const configs = COLLAGE_CARD;
      const block = configs.block;
      const centerX = (block.x + block.w / 2) * scale;
      const centerY = (block.y + block.h / 2) * scale;
      const left = (block.x + block.padLeft) * scale;
      const innerWidth = (block.w - block.padLeft - block.padRight) * scale;
      const bottom = (block.y + block.h - block.padBottom) * scale;
      let y = (block.y + block.padTop) * scale;
      const size = block.size * scale;
      const lineHeight = size * block.lineHeight;
      const spacing = block.spacing * scale;

      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate((block.rotate * Math.PI) / 180);
      ctx.translate(-centerX, -centerY);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = configs.color.companion;
      ctx.font = size + 'px ' + configs.fontFamily.sans;
      const maxLines = Math.max(1, Math.floor((bottom - y) / lineHeight));
      const lines = this.wrapCollageText(copy.companion, innerWidth, spacing);
      const visible = lines.slice(0, maxLines);
      if (lines.length > maxLines && visible.length) {
        visible[visible.length - 1] = this.forceEllipsisText(visible[visible.length - 1], innerWidth, spacing);
      }
      visible.forEach((line, index) => {
        this.drawCollageSpacedText(line, left, y + index * lineHeight, spacing);
      });
      ctx.restore();
    },

    drawCollageInfo(copy, scale) {
      const ctx = this.ctx;
      const configs = COLLAGE_CARD;
      const info = configs.info;
      const x = info.x * scale;
      const maxWidth = info.maxWidth * scale;
      const spacing = info.letterSpacing * scale;
      const rows = [
        '时间：' + (copy.date || '—'),
        '地点：' + (copy.place || '—'),
      ];
      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = configs.color.info;
      ctx.strokeStyle = configs.color.infoLine;
      ctx.lineWidth = Math.max(1, 2 * scale);
      rows.forEach((row, index) => {
        let size = info.size * scale;
        ctx.font = size + 'px ' + configs.fontFamily.serif;
        while (size > info.minSize * scale && this.measureCollageText(row, spacing) > maxWidth) {
          size -= 1;
          ctx.font = size + 'px ' + configs.fontFamily.serif;
        }
        const text = this.ellipsisCollageText(row, maxWidth, spacing);
        const rowY = info.y * scale + index * info.pitch * scale;
        this.drawCollageSpacedText(text, x, rowY, spacing);
        const width = this.measureCollageText(text, spacing);
        ctx.beginPath();
        ctx.moveTo(x, rowY + size * 1.34);
        ctx.lineTo(x + width, rowY + size * 1.34);
        ctx.stroke();
      });
      ctx.restore();
    },

    async renderCollageCard(width, token, entry) {
      const configs = COLLAGE_CARD;
      const scale = width / configs.designWidth;
      const height = Math.max(1, Math.round((width * configs.designHeight) / configs.designWidth));
      const backgroundPromise = this.loadPackageImage(configs.background);
      const foregroundPromise = this.loadPackageImage(configs.foreground);
      const photoSources = (entry.photoSources || []).slice(0, 2);
      const photoPromise = Promise.all(
        photoSources.map((src) => this.loadCollagePhoto(src).catch(() => null))
      );
      const results = await Promise.all([backgroundPromise, foregroundPromise, photoPromise]);
      // 手写字体 4.6MB，弱网可能很慢；最多等 5 秒，超时就先用系统楷体出图。
      await this.waitCollageFont(5000);
      if (this.renderToken !== token) {
        return;
      }
      const background = results[0];
      const foreground = results[1];
      const photos = results[2] || [];

      this.cardHeight = height;
      const dpr = this.dpr || 2;
      this.canvasNode.width = Math.round(width * dpr);
      this.canvasNode.height = Math.round(height * dpr);
      const ctx = this.ctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      if (background) {
        ctx.drawImage(background, 0, 0, width, height);
      }
      const photoRects = configs.photos;
      photos.forEach((photo, index) => {
        const rect = photoRects[index] || photoRects[photoRects.length - 1];
        this.drawCollagePhoto(photo, rect, scale);
      });
      if (foreground) {
        ctx.drawImage(foreground, 0, 0, width, height);
      }

      const copy = this.buildCollageCopy(entry);
      this.drawCollageNote(copy, scale);
      this.drawCollageTag(scale);
      this.drawCollageCompanion(copy, scale);
      this.drawCollageInfo(copy, scale);
      await this.exportCardImage(token, width);
    },

    async renderCard() {
      if (!this.canvasReady || !this.canvasNode || !this.ctx) {
        return;
      }

      const token = Date.now();
      this.renderToken = token;
      this.setData({ isRendering: true });

      const width = this.canvasWidth || CARD_WIDTH;

      // 单条记录带 2 张照片时走拼贴卡；其余情况保持原明信片 / island 背面。
      const collageEntries = this.buildRenderEntries();
      if (collageEntries.length === 1 && collageEntries[0].photoSources.length >= 2) {
        await this.renderCollageCard(width, token, collageEntries[0]);
        return;
      }

      // island 主题走 M4「明信片背面」专用渲染，默认明信片完全不动。
      if (this.isIslandTheme()) {
        await this.renderIslandCardBack(width, token);
        return;
      }

      const placeholderText = String(this.data.placeholderText || '').trim();
      const renderEntries = this.buildRenderEntries();
      const contentWidth = width - SIDE_PADDING * 2;

      const entryLayouts = await Promise.all(renderEntries.map(async (entry) => {
        const userNote = String(entry.noteText || '').trim() || placeholderText;
        const companionNote = String(entry.companionNote || '').trim() || '66 轻轻跟在一旁，把你停下来注视的那一刻也记在了心里。';
        const loadedPhotos = await Promise.all(
          (entry.photoSources || []).map((src) => this.loadCanvasImage(src).catch(() => null))
        );
        const photoLayouts = loadedPhotos
          .filter(Boolean)
          .map((photoImage) => {
            const imageRatio = photoImage.width / photoImage.height;
            return {
              photoImage,
              height: clamp(contentWidth / imageRatio, 150, 280),
            };
          })
          .slice(0, 2);

        const userLayout = layoutParagraph(this.ctx, userNote, {
          maxWidth: 212 - BUBBLE_PADDING_X * 2,
          preferredSize: 15,
          minSize: 12,
          maxLines: 6,
          family: '"Songti SC", "STSong", "SimSun", "KaiTi", "STKaiti", serif',
          lineHeightRatio: 1.78,
        });
        const companionLayout = layoutParagraph(this.ctx, companionNote, {
          maxWidth: 214 - BUBBLE_PADDING_X * 2,
          preferredSize: 14,
          minSize: 11,
          maxLines: 8,
          family: '"Songti SC", "STSong", "SimSun", "KaiTi", "STKaiti", serif',
          lineHeightRatio: 1.84,
        });
        const dialogueHeight =
          (Math.max(userLayout.lines.length, 1) * userLayout.lineHeight + BUBBLE_PADDING_Y * 2 + 22 + 34) +
          (Math.max(companionLayout.lines.length, 1) * companionLayout.lineHeight + BUBBLE_PADDING_Y * 2 + 22 + 34);
        const photoBlockHeight = photoLayouts.length
          ? photoLayouts.reduce((total, item) => total + item.height, 0) + (photoLayouts.length - 1) * PHOTO_GAP + 18
          : 0;

        return {
          ...entry,
          userLayout,
          companionLayout,
          photoLayouts,
          blockHeight: dialogueHeight + photoBlockHeight,
        };
      }));

      const entryGap = entryLayouts.length > 1 ? 30 : 0;
      const totalBodyHeight = entryLayouts.reduce((total, entry) => total + entry.blockHeight, 0)
        + Math.max(0, entryLayouts.length - 1) * entryGap;
      this.cardHeight = HEADER_HEIGHT + 18 + totalBodyHeight + 62;

      const dpr = this.dpr || 2;
      this.canvasNode.width = width * dpr;
      this.canvasNode.height = this.cardHeight * dpr;
      this.ctx.scale(dpr, dpr);
      this.ctx.clearRect(0, 0, width, this.cardHeight);

      const accentColor = this.data.accentColor || '#c96f4a';
      this.drawPaperBackground(width, this.cardHeight);
      this.drawHeader(width, accentColor);
      let nextTop = HEADER_HEIGHT + 24;
      entryLayouts.forEach((entry, index) => {
        nextTop = this.drawDialogueSection(width, nextTop, entry.userLayout, entry.companionLayout, {
          userLabel: entry.userLabel,
          userSign: entry.authorShort,
          catLabel: entry.catLabel,
          catSign: '66',
        });

        if (entry.photoLayouts.length) {
          this.ctx.save();
          this.ctx.fillStyle = '#8e6b47';
          this.ctx.font = 'bold 11px sans-serif';
          this.ctx.fillText(`${entry.authorName} 拍下的样子`, SIDE_PADDING, nextTop - 6);
          this.ctx.restore();
          nextTop = this.drawPhotos(width, nextTop + 8, entry.photoLayouts) + 18;
        }

        if (index < entryLayouts.length - 1) {
          this.drawEntryDivider(width, nextTop + 2);
          nextTop += entryGap;
        }
      });

      this.drawFooter(width, formatCardDate(this.data.dateLabel));

      await this.exportCardImage(token, width);
    },
  },
});
