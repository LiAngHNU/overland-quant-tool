/* Headless boot + paint check for the mini program: a recording canvas and a wx stub, no devtools.
   Run: node test-mp.js          (after python build.py)
   Why it exists: the drawing is the product, and none of it can be eyeballed from here. The stub
   lets the same assertions the web page's test-app.js makes run against dist/, and the angles are
   checked against the frozen GEO.lifts table so a silent porting error shows up as a number being
   wrong rather than a picture looking roughly right.
 */
const fs = require('fs');
const p = require('path');

const DIST = p.join(__dirname, 'dist');
if (!fs.existsSync(p.join(DIST, 'engine', 'meshes.js'))) {
  console.log('先运行 python build.py 生成 dist/');
  process.exit(1);
}

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL  ' + m); } else console.log('PASS  ' + m); };
const near = (a, b, tol, m) =>
  ok(Math.abs(a - b) <= tol, m + ' (' + a.toFixed(4) + ' vs ' + b.toFixed(4) + ')');

function validColor(s) {
  if (typeof s !== 'string') return false;
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return true;
  const m = s.match(/^rgba?\(([^)]*)\)$/i);
  if (!m) return false;
  const parts = m[1].split(',').map((x) => x.trim());
  if (parts.length < 3 || parts.length > 4) return false;
  return parts.every((x, i) => {
    const n = Number(x);
    return isFinite(n) && (i < 3 ? n >= 0 && n <= 255 : n >= 0 && n <= 1);
  });
}

/* ------------------------------------------------------------ canvas stub */
function Gradient() { this.stops = []; }
Gradient.prototype.addColorStop = function (o, c) {
  this.stops.push([o, c]);
  if (!validColor(c)) this.bad = c;
};

function makeCtx(canvas) {
  const rec = { fills: 0, strokes: 0, texts: 0, rects: 0, blits: 0, clears: 0, ops: [], bad: [] };
  const st = { fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, dash: null,
    textAlign: 'start', textBaseline: 'alphabetic', font: '10px sans-serif' };
  let path = [];
  function fin(n, what) {
    if (n === undefined || n === null) return true;
    if (typeof n === 'number' && !isFinite(n)) { rec.bad.push('NaN:' + what); return false; }
    return true;
  }
  function push(type, style, extra) {
    rec[type + 's'] = (rec[type + 's'] || 0) + 1;
    if (style && typeof style !== 'object' && !validColor(style)) rec.bad.push(type + ':' + style);
    if (style && typeof style === 'object' && style.bad) rec.bad.push(type + ':gradient ' + style.bad);
    const op = Object.assign({ type, style, dash: st.dash, font: st.font, align: st.textAlign }, extra || {});
    if (extra && extra.path) extra.path.forEach((v) => { fin(v.x, 'x'); fin(v.y, 'y'); fin(v.r, 'r'); });
    rec.ops.push(op);
  }
  const ctx = {
    canvas, rec,
    save() {}, restore() {}, translate() {}, scale() {},
    setTransform(a, b, c, d, e, f) { [a, b, c, d, e, f].forEach((v) => fin(v, 'transform')); },
    beginPath() { path = []; },
    moveTo(x, y) { path.push({ x, y }); },
    lineTo(x, y) { path.push({ x, y }); },
    arcTo(a, b, c, d, r) { [a, b, c, d, r].forEach((v) => fin(v, 'arcTo')); },
    closePath() {},
    clip() {},
    arc(x, y, r, s, e) { if (!fin(x, 'arcX') || !fin(y, 'arcY') || !fin(r, 'arcR')) path.push({ x: 0, y: 0 }); else path.push({ x, y, r }); },
    rect(x, y, w, h) { path.push({ x, y }); },
    fill() { push('fill', st.fillStyle, { path: path.slice() }); },
    stroke() { push('stroke', st.strokeStyle, { path: path.slice() }); },
    fillRect(x, y, w, h) { [x, y, w, h].forEach((v) => fin(v, 'fillRect')); push('rect', st.fillStyle, { x, y, w, h }); },
    strokeRect() {}, clearRect() { rec.clears++; },
    fillText(t, x, y) { if (!fin(x, 'textX') || !fin(y, 'textY')) return; push('text', st.fillStyle, { text: String(t), x, y }); },
    strokeText() {},
    measureText(t) { return { width: String(t).length * 6 }; },
    setLineDash(d) { st.dash = d ? d.slice() : null; },
    createLinearGradient(a, b, c, d) { return new Gradient(); },
    drawImage(img, x, y, w, h) { push('blit', null, { w: w || img.width, h: h || img.height }); }
  };
  ['lineWidth', 'lineCap', 'lineJoin', 'textAlign', 'textBaseline', 'font',
    'imageSmoothingEnabled', 'imageSmoothingQuality'].forEach((k) => {
    Object.defineProperty(ctx, k, { set(v) { st[k] = v; }, get() { return st[k]; } });
  });
  ['fillStyle', 'strokeStyle'].forEach((k) => {
    Object.defineProperty(ctx, k, {
      set(v) { if (typeof v === 'string' && !validColor(v)) rec.bad.push(k + ':' + v); st[k] = v; },
      get() { return st[k]; }
    });
  });
  return ctx;
}

function makeCanvas(w, h) {
  const c = { width: w || 0, height: h || 0, _raf: [] };
  c.ctx = makeCtx(c);
  c.getContext = () => c.ctx;
  c.requestAnimationFrame = (fn) => { c._raf.push(fn); return c._raf.length; };
  c.cancelAnimationFrame = () => { c._raf.length = 0; };
  /** The tween runs to completion, which is what a real frame loop does between two touches. */
  c.flushRaf = () => { let n = 0; while (c._raf.length && n++ < 400) c._raf.shift()(Date.now() + n * 16); };
  return c;
}

/* --------------------------------------------------------------- wx stub */
/* 390×844 的 9:18 基准窗口：stage 254 / chart 184 / dev 222，三块加起来正好一屏。 */
const MENU = { left: 290, top: 30, right: 380, bottom: 60, width: 90, height: 30 };
const WIN_DEF = { windowWidth: 390, windowHeight: 844, pixelRatio: 3, screenHeight: 844,
                  safeArea: { bottom: 810 }, statusBarHeight: 30 };
const WIN_SMALL = { windowWidth: 360, windowHeight: 720, pixelRatio: 2, screenHeight: 720,
                    safeArea: { bottom: 720 }, statusBarHeight: 24 };
let winState = Object.assign({}, WIN_DEF, { safeArea: { bottom: 810 } });

/* 舞台画布在竖向行程条（46px）+ 4px 间距右侧：348 − 50 = 298 宽；
   后悬架右侧再多一根 46px 行程条（+4px 间距）：348 − 50 − 50 = 248 宽 */
const STAGE_RECT = { left: 21, top: 199, width: 298, height: 254 };
const PLOT_RECT = { left: 21, top: 568, width: 348, height: 184 };
const TRACK_RECT = { left: 21, top: 290, width: 46, height: 180 };
const TRACK_RECT_R = { left: 323, top: 290, width: 46, height: 180 };
const LAYOUT = {};
function resetLayout() {
  LAYOUT['#stage'] = Object.assign({}, STAGE_RECT);
  LAYOUT['#plotA'] = Object.assign({}, PLOT_RECT);
  LAYOUT['#plotB'] = Object.assign({}, PLOT_RECT);
  LAYOUT['#track'] = Object.assign({}, TRACK_RECT);
  LAYOUT['#trackR'] = Object.assign({}, TRACK_RECT_R);
}
resetLayout();
const plotCanvas = makeCanvas();
const nodes = { '#stage': makeCanvas(), '#plotA': plotCanvas, '#plotB': plotCanvas };
Object.keys(nodes).forEach((k) => { nodes[k].node = nodes[k]; });
const store = {};
const calls = { nav: [], toast: [], sel: [] };
/* MP_NO_SOFT=1 假装基础库低于 2.16.1（没有 wx.createOffscreenCanvas）：灰模就不再走低分辨率层，
   直接以全密度画进主画布。这条分支真机上会走到，所以值得在无头环境里跑一遍。 */
const NO_SOFT = !!process.env.MP_NO_SOFT;

global.wx = {
  getWindowInfo: () => Object.assign({}, winState),
  getSystemInfoSync: () => Object.assign({}, winState),
  getMenuButtonBoundingClientRect: () => Object.assign({}, MENU),
  getStorageSync: (k) => store[k],
  setStorageSync: (k, v) => { store[k] = v; },
  setNavigationBarColor: (o) => calls.nav.push(o),
  setBackgroundColor: (o) => calls.nav.push(o),
  showToast: (o) => calls.toast.push(o.title),
  onWindowResize: () => {},
  offWindowResize: () => {},
  createOffscreenCanvas: NO_SOFT ? undefined : (o) => makeCanvas(o.width, o.height),
  createSelectorQuery: () => {
    const items = [];
    const q = {
      in: () => q,
      select: (s) => { const it = { s: s, node: false }; items.push(it); calls.sel.push(s); q._last = it; return q; },
      fields: (f) => { if (q._last) q._last.node = !!(f && f.node); return q; },
      boundingClientRect: () => q,
      exec: (cb) => cb(items.map((it) => {
        const r = LAYOUT[it.s];
        if (!r) return null;
        const o = Object.assign({}, r);
        if (it.node) o.node = nodes[it.s] && nodes[it.s].node;
        return o;
      }))
    };
    return q;
  }
};

let cfg = null;
global.Page = (c) => { cfg = c; };
global.App = () => {};
global.getApp = () => ({ globalData: {} });

require(p.join(DIST, 'pages', 'index', 'index.js'));
const BASE_DATA = JSON.parse(JSON.stringify(cfg.data));

const G = require(p.join(DIST, 'engine', 'geometry.js'));
const GR = require(p.join(DIST, 'engine', 'geometry_rear.js'));
const G_WB = require(p.join(DIST, 'engine', 'kinematics.js'));
const THEME = require(p.join(DIST, 'engine', 'theme.js'));
const PLm = require(p.join(DIST, 'engine', 'plots.js'));
const PAL = THEME.palette('gold');
const GPAL = THEME.palette('green');

/* ----------------------------------------------------------------- driver */
function newPage() {
  const pg = Object.create(null);
  Object.keys(cfg).forEach((k) => { pg[k] = cfg[k]; });
  pg.data = JSON.parse(JSON.stringify(BASE_DATA));
  pg.setData = function (d, cb) {
    if (d && Object.prototype.hasOwnProperty.call(d, 'stageH')) LAYOUT['#stage'].height = d.stageH;
    if (d && Object.prototype.hasOwnProperty.call(d, 'chartH')) {
      LAYOUT['#plotA'].height = d.chartH;
      LAYOUT['#plotB'].height = d.chartH;
    }
    Object.keys(d || {}).forEach((key) => {
      const parts = key.split('.');
      let o = pg.data;
      while (parts.length > 1) o = o[parts.shift()];
      o[parts[0]] = d[key];
    });
    if (cb) cb();
  };
  return pg;
}
function makePage(opts) {
  resetLayout();
  nodes['#stage']._raf.length = 0;
  delete store['susp-theme'];
  const pg = newPage();
  pg.onLoad(opts || {});
  pg.onReady();
  return pg;
}
function touch(type, pts) {
  return { type, touches: pts.map(at), changedTouches: pts.map(at) };
}
function at(pt) { return { clientX: pt.x, clientY: pt.y, pageX: pt.x, pageY: pt.y }; }
function ev(d) { return { currentTarget: { dataset: d } }; }
function ev2(v) { return { detail: { value: v } }; }
function onStageOf(pg, type, x, y, noFlush) {
  const r = pg.rect || LAYOUT['#stage'];
  const dy = (pg._scroll || 0) - (pg._scrollAt || 0);
  pg.onTouch(touch(type, [{ x: x + r.left, y: y + r.top - dy }]));
  if (type === 'touchmove' && !noFlush) nodes['#stage'].flushRaf();
}
function onStage(type, x, y, noFlush) { onStageOf(page, type, x, y, noFlush); }
function onBar(pg, type, y, flush, side) {
  const r = LAYOUT[side === 'R' ? '#trackR' : '#track'];
  const x = r.left + r.width / 2;
  const name = type === 'touchstart' ? 'onBarStart' : type === 'touchmove' ? 'onBarMove' : 'onBarEnd';
  const e = touch(type, [{ x: x, y: y }]);
  e.currentTarget = { dataset: { s: side === 'R' ? 'R' : 'L' } };
  pg[name](e);
  if (type === 'touchmove' && flush !== false) nodes['#stage'].flushRaf();
}
/* 竖向行程条：底端 0% = 拉伸极限，顶端 100% = 压缩极限 */
function barYOf(pg, v, side) {
  const r = LAYOUT[side === 'R' ? '#trackR' : '#track'];
  const rg = pg.stage.travelRange();
  return r.top + r.height - (v - rg[0]) / (rg[1] - rg[0]) * r.height;
}
function swipe(pg, dx, dy) {
  pg.onPlotTouchStart(touch('touchstart', [{ x: 200, y: 400 }]));
  pg.onPlotTouchEnd(touch('touchend', [{ x: 200 + dx, y: 400 + dy }]));
}
function sheetDrag(pg, y0, y1) {
  pg.onSheetStart({ touches: [{ clientX: 100, clientY: y0 }] });
  pg.onSheetEnd({ changedTouches: [{ clientX: 100, clientY: y1 }] });
}
function stageOpsFrom(n) { return nodes['#stage'].ctx.rec.ops.slice(n); }
function plotOpsFrom(n) { return plotCanvas.ctx.rec.ops.slice(n); }
function hasText(ops, x) {
  return ops.some((o) => o.type === 'text' && (x instanceof RegExp ? x.test(o.text) : o.text === x));
}
function badAll(pg) {
  return nodes['#stage'].ctx.rec.bad
    .concat(pg.stage && pg.stage.soft ? pg.stage.soft.ctx.rec.bad : [])
    .concat(plotCanvas.ctx.rec.bad);
}
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sd = (v, d) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);
const fmtMm = (v) => Math.abs(v) < 0.05 ? '0.0 mm' : sd(v, 1) + ' mm';
const fmtShift = (v) => sd(v, 2) + ' mm';
const pctOf = (v, lo, span) => Math.round(Math.max(0, Math.min(1, (v - lo) / span)) * 10000) / 100;
const rmin = (v) => sd(v * 60, 0) + '′';
const nowMs = () => (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
const WIN_KEYS = ['sai_deg', 'sai_gain', 'camber_deg', 'camber_gain', 'kp_offset_mm', 'scrub_mm',
                  'motion_ratio', 'roll_center_mm'];
const HP_R = 3.2;
function hpCount(ops) {
  return ops.filter((o) => o.type === 'fill' && o.path.length === 1 &&
    Math.abs(o.path[0].r - HP_R) < 1e-9).length;
}
function interpArr(t, v, x) {
  const n = t.length;
  if (x <= t[0]) return v[0];
  if (x >= t[n - 1]) return v[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= x) lo = mid; else hi = mid;
  }
  const span = t[hi] - t[lo];
  return v[lo] + (v[hi] - v[lo]) * (x - t[lo]) / span;
}

/* --------------------------------------------------------------- step one */
console.log('\n--- ① 首帧：模板约束、布局常量与静态渲染');
const D0 = cfg.data;
ok(D0.version === 'v1.0.0' && D0.carNames.join('/') === '坦克-坦克300' &&
   D0.yearNames.join('/') === '2021-燃油', '首帧 data 已带版本、车型与年款');
ok(D0.stageH === 254 && D0.chartH === 184 && D0.devH === 222 &&
   D0.statusH === 30 && D0.headH === 70 && D0.headRight === 106,
  '390×844 首帧版式：stage 254 / chart 184 / dev 222 / head 70');
ok(D0.viewOpts.map((o) => o.k).join('/') === 'front/side/top' &&
   D0.viewOpts.map((o) => o.label).join('/') === '前视/侧视/俯视',
  '前悬架视角按钮：前视 / 侧视 / 俯视');
ok(D0.chartKeys.join('/') === WIN_KEYS.join('/') && D0.chartName === '主销内倾' &&
   D0.chartN === 8 && D0.chartIdx === 0 && D0.chartIdx1 === 1 && D0.plotAlt === false,
  '前视首图为主销内倾，共 8 张，共用 plotA');
ok(D0.pagerPrev === '俯视·前束角增益' && D0.pagerNext === '主销内倾角增益',
  '首图翻页引导：‹ 俯视·前束角增益 / 主销内倾角增益 ›');
ok(D0.hTicks.length === 10 && D0.hTicks[0] === 0 && D0.hTicks[9] === 100 &&
   D0.hTicks[3] === 33.33 && D0.hTicks[4] === 44.44, '高度刻度 10 档均匀分布 0..100%');
ok(D0.travelPct === 50.24 && D0.zeroPct === 50.24 && D0.staticPct === 50.24 &&
   D0.travelText === '0.0 mm' && D0.travelPctR === 50.24 && D0.travelTextR === '0.0 mm' &&
   D0.barOnR === false && D0.roCols === 2 && D0.roCells.length === 0,
  '行程条零位刻度 50.24%，读数 0.0 mm（左右两侧）');
ok(D0.heightIdx === 3 && D0.heightLabel === '原厂' && D0.modOn === false &&
   D0.hasAdj === true && D0.ucaOn === false && D0.lcaOn === false, '原厂高度、未改装、改装抽屉入口可见');
ok(D0.adjF === 4.65 && D0.adjR === -1.15 && D0.adjMinF === -9.39 && D0.adjMaxF === 9.39 &&
   D0.adjMinR === -9.26 && D0.adjMaxR === 9.26 && D0.adjFv === '+4.65 mm' &&
   D0.adjRv === '−1.15 mm' && D0.adjFr === '±9.39 mm' && D0.adjRr === '±9.26 mm',
  '默认安装位 = 原厂高度最小定位误差位 4.65 / −1.15 mm，范围仍是原厂孔位');
ok(D0.adjUF === 0 && D0.adjUR === 0 && D0.adjMinU === -20 && D0.adjMaxU === 20 &&
   D0.adjUFv === '+0.00 mm' && D0.adjURv === '+0.00 mm' && D0.adjULim === '原厂不可调',
  '上控制臂默认冻结在 0 位并标注原厂不可调');
ok(D0.barTicks.length === 16 && D0.barTicks[0] === 0.68 && D0.barTicks[15] === 99.8 &&
   D0.barTicks.every((v, i) => i === 0 || v > D0.barTicks[i - 1]),
  '前行程条 0.5″ 刻度 16 条（±1.6…±101.6 mm，不含 0 位）: ' + D0.barTicks.join(','));
ok(D0.alignRes.length === 0, '首帧 data 的偏差行先为空，onReady 装配舞台后填充');
ok(D0.wheelEt === '+36' && D0.wheelJ === '8.0J' && D0.wheelSize === '17寸' &&
   D0.tyreWidth === '265' && D0.tyreAspect === '65' && D0.tyreSize === '17寸' &&
   D0.tyreSpec === '265/65 R17', '轮毂 / 轮胎占位值 265/65 R17');
ok(D0.tabs.map((t) => t.label).join('/') === '图表分析/半轴角度/轮拱空间/驾驶感受',
  '功能 tab 四个：图表分析 / 半轴角度 / 轮拱空间 / 驾驶感受');

const appJson = JSON.parse(fs.readFileSync(p.join(DIST, 'app.json'), 'utf8'));
ok(appJson.window && appJson.window.navigationStyle === 'custom', 'app.json 使用自定义导航栏');
const wxml = fs.readFileSync(p.join(DIST, 'pages', 'index', 'index.wxml'), 'utf8');
ok(/id="stage"/.test(wxml) && /id="track"/.test(wxml) && /id="trackR"/.test(wxml) &&
   /id="plotA"/.test(wxml) && /id="plotB"/.test(wxml),
  '模板含 stage / track / trackR / plotA / plotB 五个画布与行程条节点');
ok(/class="vbar vbarR" wx:if="\{\{susp === 'rear'\}\}"/.test(wxml) &&
   /id="track" class="track \{\{barOn \? 'on' : ''\}\}" data-s="L"/.test(wxml) &&
   /id="trackR" class="track \{\{barOnR \? 'on' : ''\}\}" data-s="R"/.test(wxml) &&
   /class="thumb" style="bottom:\{\{travelPctR\}\}%"/.test(wxml) &&
   /\{\{travelTextR\}\}/.test(wxml) && /\{\{travelText\}\}/.test(wxml),
  '后悬架右侧行程条仅在 rear 渲染，左右分别绑定 barOn / barOnR 与各自读数');
ok(/class="pager"/.test(wxml) && /bindtap="onPrev"/.test(wxml) && /bindtap="onNext"/.test(wxml) &&
   /\{\{pagerPrev\}\}/.test(wxml) && /\{\{pagerNext\}\}/.test(wxml) &&
   /wx:for="\{\{chartKeys\}\}"/.test(wxml),
  '图表翻页引导：左右下一张名称 + 可点箭头，圆点保留');
ok(/wx:for="\{\{hTicks\}\}"/.test(wxml) && /class="htick"/.test(wxml) &&
   /style="left:\{\{item\}\}%"/.test(wxml) &&
   /bindchanging="onHeight" bindchange="onHeight"/.test(wxml),
  '减振高度滑块垫刻度的同时保持原 bindchange');
ok(/class="seg segfix"/.test(wxml) && />原厂</.test(wxml) && />可调</.test(wxml) &&
   !/原厂（不可调）|原厂（小范围）/.test(wxml), '上下控制臂按钮简化为 原厂 / 可调');
const wxss = fs.readFileSync(p.join(DIST, 'pages', 'index', 'index.wxss'), 'utf8');
ok(/\.vseg \.segb \{[^}]*width: 54px/.test(wxss) && /\.segfix \.segb \{[^}]*width: 64px/.test(wxss) &&
   !/\.segfix \.segb2/.test(wxss) && !/\.alignbtn/.test(wxss) && /\.bt \{[^}]*width: 10px/.test(wxss),
  '样式：视图药丸每格 54px、原厂/可调等宽 64px、行程条刻度线 .bt');
ok(/class="seg vseg mid"/.test(wxml) && !/alignbtn|openAlign/.test(wxml) &&
   !/sheet === 'align'/.test(wxml),
  '工具条去掉四轮定位按钮、视图药丸贴右；旧 align 抽屉模板已移除');
ok((wxml.match(/class="tk bt" wx:for="\{\{barTicks\}\}" wx:key="\*this" style="bottom:\{\{item\}\}%"/g) || []).length === 2,
  '左右行程条节点各渲染一组 0.5″ 刻度');
ok(/class="sheet-acts" wx:if="\{\{sheet === 'mod'\}\}"/.test(wxml) &&
   /class="reset" bindtap="onAdjReset">恢复原厂</.test(wxml),
  '自定义改装抽屉标题栏带「恢复原厂」按钮');
ok(/wx:if="\{\{susp === 'front' && hasAdj\}\}"/.test(wxml) && /模拟四轮定位/.test(wxml) &&
   /class="align" bindtap="onAdjAlign">一键四轮定位</.test(wxml) &&
   /class="help" bindtap="onAdjHelp">\?</.test(wxml) &&
   /wx:for="\{\{alignRes\}\}" wx:key="key">\{\{item\.label\}\} \{\{item\.delta\}\}/.test(wxml) &&
   /静止姿态相对原厂/.test(wxml),
  '模拟四轮定位并入改装抽屉：一键按钮 / ? 说明 / 静止姿态偏差行');
ok(/class="card plotc" wx:if="\{\{!plotAlt\}\}"/.test(wxml) && /class="card plotc" wx:else/.test(wxml),
  '曲线卡以 plotAlt 在 A/B 两张同构卡片间互换');
ok(/class="card board">\s*<canvas type="2d" id="stage"/.test(wxml) &&
   /class="card plotc" wx:if="\{\{!plotAlt\}\}">\s*<canvas type="2d" id="plotA"/.test(wxml) &&
   /class="card plotc" wx:else>\s*<canvas type="2d" id="plotB"/.test(wxml),
  '三张原生画布各自是所在卡片的第一个子元素');
ok(wxml.indexOf('<view class="toolbar">') < wxml.indexOf('id="stage"') &&
   wxml.indexOf('id="stage"') < wxml.indexOf('class="ro ro{{roCols}}"') &&
   /class="tk zero" style="bottom:\{\{zeroPct\}\}%"/.test(wxml) &&
   /class="thumb" style="bottom:\{\{travelPct\}\}%"/.test(wxml) &&
   /wx:for="\{\{roCells\}\}"/.test(wxml),
  '工具条在舞台上方，竖向行程条与读数条在舞台卡内（读数条在画布下方）');
ok(/id="stage"[^>]*wx:if="\{\{sheet === '' && !stageOff\}\}"/.test(wxml) &&
   /id="plotA"[^>]*wx:if="\{\{sheet === ''\}\}"/.test(wxml) &&
   /id="plotB"[^>]*wx:if="\{\{sheet === ''\}\}"/.test(wxml) &&
   /class="stagegap" wx:else style="height:\{\{stageH\}\}px"/.test(wxml) &&
   (wxml.match(/class="plotgap" wx:else style="height:\{\{chartH\}\}px"/g) || []).length === 2,
  '抽屉打开或切悬架时 wx:if 卸载三张画布（原生层压不住抽屉、也不跟随回流），等高占位顶住布局');
ok(/wx:for="\{\{viewOpts\}\}"/.test(wxml) && /wx:for="\{\{tabs\}\}"/.test(wxml), '视角与 tab 由 data 驱动渲染');
ok(!/id="plot"|onUcaToggle|onLcaToggle|\bonPlotTouch\b|view !== 'iso'/.test(wxml),
  '模板里已没有旧的单画布 / 开关 / 三维分支');
const jsSrc = fs.readFileSync(p.join(DIST, 'pages', 'index', 'index.js'), 'utf8');
ok(!/_charts|_pills|PRESETS|glideTo|onUcaToggle|onLcaToggle|\bonPlotTouch\b/.test(jsSrc),
  '页面逻辑已清除旧的多图 / 药丸 / 单图触摸代码');
ok(!/openAlign|alignbtn|sheet === 'align'/.test(jsSrc) && /onAdjAlign: function/.test(jsSrc) &&
   /onAdjReset: function/.test(jsSrc) && /alignRes: this\.residualData\(\)/.test(jsSrc) &&
   /_barTickSnap: function/.test(jsSrc),
  '页面逻辑：旧定位抽屉入口移除，偏差行随 syncAdj 同步，行程条带刻度吸附');

const page = makePage({});
ok(page.data.ready === true && page.data.err === '', 'onLoad / onReady 就绪且无报错');
ok(page.data.alignRes.length === 3 &&
   page.data.alignRes.map((r) => r.label).join('/') === '主销内倾/主销后倾/前轮外倾' &&
   page.data.alignRes.map((r) => r.delta).join(' ') === '−0.00° +0.00° −5′' &&
   page.data.alignRes.every((r) => r.tone === 'good'),
  '默认原厂安装位三个定位角偏差行全部公差内: ' +
  page.data.alignRes.map((r) => r.label + ' ' + r.delta).join(' / '));
const stage = page.stage, main = nodes['#stage'].ctx.rec;
ok(!!stage && stage.susp === 'front' && page.data.susp === 'front', '舞台装配前悬架');
ok(stage.W === 298 && stage.H === 254 && nodes['#stage'].width === 745 &&
   nodes['#stage'].height === 635, '舞台 CSS 298×254，后备存储 745×635');
ok(stage.asm && stage.asm.faces > 0, '软件光栅画出了三角面: ' + stage.asm.faces + ' faces');
ok(main.fills > (NO_SOFT ? 1000 : 8), '主画布矢量层填充次数 ' + main.fills);
ok(main.blits === (NO_SOFT ? 0 : 1),
  (NO_SOFT ? '无离屏层：灰模直接画在主画布，blit ' : '灰模经离屏层放大贴回: blit ') + main.blits + ' 次');
ok(main.bad.length === 0, '无非法颜色 / NaN 坐标' + (main.bad.length ? ': ' + main.bad.slice(0, 4) : ''));
ok(main.texts >= 1, '标注已绘入画布: ' + main.texts + ' 段文字');
const area = stage.cam.area;
ok(area.x >= 0 && area.y >= 0 && area.x + area.w <= 298 && area.y + area.h <= 254 &&
   area.w > 260 && area.h > 200,
  '取景区落在画布内 ' + [area.x, area.y, area.w, area.h].map((v) => v.toFixed(0)).join(','));
ok(stage._liveBox === undefined, '读数卡不再画在画布上，不再遮挡取景区');
ok(hpCount(main.ops) === 8, '前悬架 8 个硬点各画一个小圆圈: ' + hpCount(main.ops));
near(stage.rel(), 0, 0.6, 'factory 姿态轮心行程 ≈ 0');

const pose0 = stage.pose();
const spec = G.align;
const ro0 = page.data.roCells;
ok(page.data.roCols === 2 && ro0.length === 4 &&
   ro0.map((c) => c.label).join('/') === '主销内倾/主销后倾/前轮外倾/前轮前束',
  '画布下方读数条四列标签齐备');
ok(ro0.map((c) => c.value).join('/') === [pose0.sai, pose0.caster, pose0.camber, pose0.toe]
  .map((v) => v.toFixed(2) + '°').join('/'), '读数条数值格式 0.00°');
const dSai0 = sd(pose0.sai - spec.sai_deg.target_deg, 2) + '°';
const dCas0 = sd(pose0.caster - spec.caster_deg.target_deg, 2) + '°';
const dCam0 = sd((pose0.camber - spec.camber_deg.target_deg) * 60, 0) + '′';
const dToe0 = sd((pose0.toe - spec.toe_deg.target_deg) * 60, 0) + '′';
ok(ro0.map((c) => c.delta).join('/') === [dSai0, dCas0, dCam0, dToe0].join('/'),
  '读数条差值按原厂目标计算: ' + [dSai0, dCas0, dCam0, dToe0].join(' '));
ok(ro0.every((c) => c.tone === 'good' || c.tone === 'bad'), '读数条公差着色 good / bad');
ok(main.ops.some((o) => o.type === 'text' && /^主销内倾 \d+\.\d\d°$/.test(o.text)),
  '舞台默认标注主销内倾量角弧');

const pInit = plotCanvas.ctx.rec;
ok(page._cell && page._cell.w === 348 && page._cell.h === 184 && page._plotRect.height === 184 &&
   plotCanvas.width === 870 && plotCanvas.height === 460, '曲线画布 348×184，后备存储 870×460');
ok(pInit.bad.length === 0 && pInit.blits === 0 && pInit.fills >= 2 && pInit.strokes >= 2,
  '曲线图直接画在画布上: ' + pInit.fills + ' fill / ' + pInit.strokes + ' stroke');
ok(hasText(pInit.ops, '压缩') && hasText(pInit.ops, '拉伸') && hasText(pInit.ops, '°') &&
   hasText(pInit.ops, '0'), '曲线图坐标轴标注 压缩 / 拉伸 / 单位 / 0 刻度');
ok(pInit.ops.filter((o) => o.type === 'rect' && /,0\.14\)$/.test(String(o.style))).length >= 1,
  '主销内倾容差带以 14% accent 底色画出');
ok(pInit.ops.filter((o) => o.type === 'stroke' && o.path.length === 121 && o.style === PAL.accent).length === 1,
  '原厂主销内倾曲线 121 点实线');
const hl0 = pInit.ops.filter((o) => o.type === 'fill' && o.path.length === 1 && o.path[0].r === 4);
ok(hl0.length === 1 && hl0[0].style === PAL.accent, '原厂高度只在原厂曲线上画一个实心高亮点');

/* --------------------------------------------------------------- step two */
console.log('\n--- ② 车型 / 年款 / 主题');
const toast0 = calls.toast.length;
page.onCar(ev2(0));
ok(page.data.carIdx === 0 && calls.toast.length === toast0, '选当前车型不弹提示');
page.onCar(ev2(1));
ok(page.data.carIdx === 1 && calls.toast[calls.toast.length - 1] === '该车型几何数据待接入',
  '切换其他车型提示待接入');
page.onCar(ev2(0));
ok(page.data.carIdx === 0, '切回坦克300');
page.onYear(ev2(1));
ok(page.data.yearIdx === 1 && calls.toast[calls.toast.length - 1] === '该年款几何数据同 2021 款',
  '切换其他年款提示同 2021 款');
page.onYear(ev2(0));
ok(page.data.yearIdx === 0, '切回 2021 款');

const navN = calls.nav.length;
page.onNight();
ok(page.data.theme === 'green' && page.data.night === false &&
   page.data.accent === GPAL.accent && page.data.line === GPAL.line &&
   store['susp-theme'] === 'green', '夜间按钮切到绿色主题并写入缓存');
ok(stage.PAL.accent === GPAL.accent && stage.PAL.alt === GPAL.alt && stage.PAL.good === GPAL.good,
  '舞台同步绿色配色');
ok(calls.nav.length > navN && calls.nav[calls.nav.length - 1].backgroundColor === GPAL.nav.backgroundColor &&
   calls.nav[calls.nav.length - 1].frontColor === GPAL.nav.frontColor,
  '导航栏同步绿色底色与黑字');
ok(badAll(page).length === 0, '绿色主题绘制无非法颜色 / NaN');
page.onNight();
ok(page.data.theme === 'gold' && page.data.night === true && page.data.accent === PAL.accent &&
   page.data.line === PAL.line && store['susp-theme'] === 'gold' && stage.PAL.accent === PAL.accent,
  '再点切回金色主题');

/* ------------------------------------------------------------- step three */
console.log('\n--- ③ 行程条、车轮拖曳、合并帧与双指缩放');
const tr = LAYOUT['#track'];
onBar(page, 'touchstart', barYOf(page, -60));
ok(page.data.barOn === true, '行程条按下高亮');
near(stage.rel(), -63.5, 0.01, '点按行程条吸附到最近的 0.5″ 刻度 −63.5 mm');
ok(Math.abs(page.data.travelPct - pctOf(stage.rel(), -103, 205)) < 0.011 &&
   page.data.travelText === '−63.5 mm' && page.data.staticPct === 50.24 &&
   page.data.zeroPct === 50.24, '拉伸读数与百分比同步，静态刻度仍在原厂位');
onBar(page, 'touchmove', barYOf(page, 50));
near(stage.rel(), 50, 0.01, '按住拖动连续跟随到 +50 mm，不被刻度吸附');
onBar(page, 'touchend', barYOf(page, 50));
ok(page.data.barOn === false && page.data.travelText === '+50.0 mm' &&
   Math.abs(page.data.travelPct - 74.63) < 0.011, '抬手后读数 +50.0 mm / 74.63%');
onBar(page, 'touchstart', tr.top - 40);
near(stage.rel(), 102, 0.01, '上越界夹到原厂压缩极限 +102 mm');
ok(page.data.travelPct === 100 && page.data.travelText === '+102.0 mm', '顶端刻度 100%');
onBar(page, 'touchend', tr.top - 40);
onBar(page, 'touchstart', tr.top + tr.height + 40);
near(stage.rel(), -103, 0.01, '下越界夹到原厂拉伸极限 −103 mm');
ok(page.data.travelPct === 0 && page.data.travelText === '−103.0 mm', '底端刻度 0%');
onBar(page, 'touchend', tr.top + tr.height + 40);
onBar(page, 'touchstart', barYOf(page, 0));
onBar(page, 'touchend', barYOf(page, 0));
near(stage.rel(), 0, 0.01, '行程条拖回原厂 0 mm');

/* 0.5″ 刻度点按吸附：点按跳到该档，按住拖动则离开刻度连续跟随 */
onBar(page, 'touchstart', barYOf(page, 27));
near(stage.rel(), 25.4, 0.01, '点按行程条吸附到 0.5″ 刻度 +25.4 mm');
ok(page.data.travelText === '+25.4 mm' && page.data.barOn === true, '刻度吸附读数 +25.4 mm');
onBar(page, 'touchmove', barYOf(page, 45));
near(stage.rel(), 45, 0.01, '按住拖动离开刻度后连续跟随到 +45 mm');
onBar(page, 'touchend', barYOf(page, 45));
ok(page.data.barOn === false, '刻度点按抬手高亮清除');
near(stage.rel(), 45, 0.01, '拖动抬手停在 +45 mm，不被拉回刻度');
onBar(page, 'touchstart', barYOf(page, 0));
onBar(page, 'touchend', barYOf(page, 0));
near(stage.rel(), 0, 0.01, '行程条按回 0 位');

const g0 = stage.railGeom();
ok(g0.top === 20 && g0.bot === stage.H - 20 && Math.abs(g0.pmm - (g0.bot - g0.top) / 205) < 1e-9,
  '车轮拖曳比例尺：整段原厂行程映射画布高度 (' + g0.pmm.toFixed(3) + ' px/mm)');
const wc = stage.wheelCircle();
ok(wc.x[0] > 0 && wc.x[0] < stage.W && wc.x[1] > 0 && wc.x[1] < stage.H && wc.r > 10,
  '轮胎投影圆在画布内: 心 (' + wc.x[0].toFixed(0) + ',' + wc.x[1].toFixed(0) + ') r ' + wc.r.toFixed(0));
const corners = [[2, 2], [stage.W - 2, 2], [2, stage.H - 2], [stage.W - 2, stage.H - 2]];
let far = corners[0], fd = -1;
corners.forEach((c) => {
  const d = Math.hypot(c[0] - wc.x[0], c[1] - wc.x[1]);
  if (d > fd) { fd = d; far = c; }
});
ok(!stage.wheelAt(far[0], far[1]), '最远角落不在轮胎命中圈内');
const relFar = stage.rel();
onStageOf(page, 'touchstart', far[0], far[1]);
ok(stage._drag == null && stage.dragging !== true && stage.rel() === relFar,
  '按在空白处不进入拖曳');
onStageOf(page, 'touchend', far[0], far[1]);

const relW0 = stage.rel();
onStageOf(page, 'touchstart', wc.x[0], wc.x[1]);
ok(stage._drag && stage._drag.mode === 'wheel' && stage.dragging === true,
  '按在轮胎上识别为 wheel 拖曳');
onStageOf(page, 'touchmove', wc.x[0], wc.x[1] - 30);
near(stage.rel(), relW0 + 30 / g0.pmm, 0.1, '上拖 30px → 压缩 30/pmm mm');
onStageOf(page, 'touchend', wc.x[0], wc.x[1] - 30);
ok(stage.dragging === false && stage._drag === null, '抬手结束拖曳并恢复高精度绘制');
near(stage.rel(), relW0 + 30 / g0.pmm, 0.1, '抬手位置即读数位置');
onBar(page, 'touchstart', barYOf(page, 0));
onBar(page, 'touchend', barYOf(page, 0));
near(stage.rel(), 0, 0.01, '复位到原厂 0 mm');

const rBase = stage.rel();
const wc2 = stage.wheelCircle();
onStageOf(page, 'touchstart', wc2.x[0], wc2.x[1]);
const sAfterStart = main.ops.length;
onStageOf(page, 'touchmove', wc2.x[0], wc2.x[1] - 10, true);
onStageOf(page, 'touchmove', wc2.x[0], wc2.x[1] - 20, true);
onStageOf(page, 'touchmove', wc2.x[0], wc2.x[1] - 30, true);
ok(nodes['#stage']._raf.length === 1, '连续三次 touchmove 合并为一帧 rAF');
ok(Math.abs(stage.rel() - rBase) < 1e-9, '帧回调前舞台尚未移动');
ok(main.ops.length === sAfterStart, '帧回调前主画布没有重绘');
nodes['#stage'].flushRaf();
ok(nodes['#stage']._raf.length === 0, '帧回调执行完毕');
near(stage.rel(), rBase + 30 / g0.pmm, 0.05, '合并帧按最后触点落位');
ok(main.ops.length > sAfterStart, '一帧一次舞台重绘');

const pThr0 = plotCanvas.ctx.rec.ops.length;
page._chartRel = undefined;
page._chartAt = nowMs();
page.paintCharts();
ok(plotCanvas.ctx.rec.ops.length === pThr0, '90ms 节流窗口内不重绘曲线');
page.paintCharts(true);
ok(plotCanvas.ctx.rec.ops.length > pThr0, '强制重绘立即生效');

onStageOf(page, 'touchend', wc2.x[0], wc2.x[1] - 30);
ok(stage._drag === null && stage.dragging === false, '拖曳结束');
ok(page.data.travelText === fmtMm(stage.rel()), '抬手后行程读数同步: ' + page.data.travelText);
near(page.data.travelPct, pctOf(stage.rel(), -103, 205), 0.011, '抬手后行程百分比同步');

page.onPageScroll({ scrollTop: 180 });
const wc3 = stage.wheelCircle();
const relS0 = stage.rel();
onStageOf(page, 'touchstart', wc3.x[0], wc3.x[1]);
ok(stage._drag && stage._drag.mode === 'wheel', '页面滚过 180px 后按在车轮上仍命中');
onStageOf(page, 'touchmove', wc3.x[0], wc3.x[1] - 30);
near(stage.rel(), relS0 + 30 / g0.pmm, 0.1, '滚动后拖曳换算仍按 pmm');
onStageOf(page, 'touchend', wc3.x[0], wc3.x[1] - 30);
page.onPageScroll({ scrollTop: 0 });

page._pinch = 0;
const z0 = stage.zoom;
page.onTouch(touch('touchmove', [{ x: 100, y: 100 }, { x: 100, y: 200 }]));
ok(stage.zoom === z0, '双指首次落指只记基准间距，不缩放');
page.onTouch(touch('touchmove', [{ x: 100, y: 100 }, { x: 100, y: 300 }]));
near(stage.zoom, z0 * 2, 1e-9, '双指间距翻倍 → 放大 2 倍');
stage.zoomBy(1 / stage.zoom);
near(stage.zoom, 1, 1e-9, 'zoomBy 复位到 1');
page._pinch = 0;
onBar(page, 'touchstart', barYOf(page, 0));
onBar(page, 'touchend', barYOf(page, 0));
page.syncTravel(true);
page.paintCharts(true);
near(stage.rel(), 0, 0.01, '阶段结束复位到原厂高度');

/* -------------------------------------------------------------- physics */
console.log('\n--- ④ 物理一致性：与 GEO.lifts 冻结表逐项核对');
/* 冻结表是扫描孔位（5.02 / −0.65 mm）下的姿态：先切回扫描位核对，再恢复默认原厂最小误差位 */
const SCAN = { front: G.lca_adjust.front.current_mm, rear: G.lca_adjust.rear.current_mm };
stage.applyAdj(SCAN.front, SCAN.rear);
[1.5, 2.0, 3.0].forEach((inch) => {
  const row = G.lifts[inch.toFixed(1)];
  stage.setRel(-inch * 25.4);
  const pose = stage.pose();
  near(pose.sai, row.sai_deg, 0.02, inch + '″ 主销内倾');
  near(pose.caster, row.caster_deg, 0.02, inch + '″ 主销后倾');
  near(pose.camber, row.camber_deg, 0.02, inch + '″ 前轮外倾');
  near(pose.track, row.track_mm, 0.6, inch + '″ 轮距');
  near(pose.shockLength, row.shock_length, 0.6, inch + '″ 减震长度');
  near(stage.scrub(pose), { 1.5: -9.308, 2: -12.665, 3: -19.035 }[inch], 0.05,
    inch + '″ 横向位移（内移为负）');
  near(stage.kpOffset(pose), { 1.5: -16.040, 2: -16.048, 3: -16.068 }[inch], 0.03,
    inch + '″ 主销偏距（外偏为负）');
  near(stage.trail(pose), { 1.5: 20.754, 2: 17.392, 3: 10.055 }[inch], 0.03,
    inch + '″ 主销拖距');
});
near(stage.scrub(stage.poseAtRel(0)), 0, 0.05, '原厂高度 Scrub 零位');
near(stage.kpOffset(stage.poseAtRel(0)), -16.020, 0.03, '原厂高度主销偏距 −16.02 mm（外偏）');
near(stage.trail(stage.poseAtRel(0)), 30.109, 0.03, '原厂高度主销拖距 +30.11 mm（正拖距）');
near(stage.motionRatio(stage.AT_SPEC), 1.866, 0.02, '原厂压缩比约 1.87（车轮/减振器）');
near(stage.rollCenter(stage.AT_SPEC), 162.82, 0.5, '原厂侧倾中心高度 +162.8 mm');
near(stage.antiDive(stage.AT_SPEC), 80.2, 0.5, '原厂刹车抗点头 +80.2%');
stage.setRel(-38.1);
near(stage.scrub(stage.pose()), -9.308, 0.03, '1.5″ Scrub 冻结值');
stage.setRel(-50.8);
near(stage.scrub(stage.pose()), -12.665, 0.03, '2.0″ Scrub 冻结值');
stage.setRel(-76.2);
near(stage.scrub(stage.pose()), -19.035, 0.03, '3.0″ Scrub 冻结值');
stage.setRel(0);
/* 恢复默认原厂安装位：原厂高度下定位误差最小的拟合结果 */
stage.applyAdj(stage.FSHIFT.front, stage.FSHIFT.rear);
near(stage.FSHIFT.front, 4.65, 1e-9, '原厂默认安装位前 4.65 mm（最小误差拟合）');
near(stage.FSHIFT.rear, -1.15, 1e-9, '原厂默认安装位后 −1.15 mm（最小误差拟合）');
near(stage.sf, 4.65, 1e-9, '舞台下支臂回到默认安装位（前）');
near(stage.sr, -1.15, 1e-9, '舞台下支臂回到默认安装位（后）');
near(stage.rel(), 0, 0.05, '恢复默认安装位后车轮仍在原厂高度');
const defP = stage.poseAtRel(0);
near(defP.sai, G.align.sai_deg.target_deg, 0.01, '默认安装位静止姿态主销内倾贴近原厂目标');
near(defP.caster, G.align.caster_deg.target_deg, 0.01, '默认安装位静止姿态主销后倾贴近原厂目标');
near(defP.camber, 0.0919, 0.0005, '默认安装位前轮外倾落在剩余误差（5.5′ 内）');
ok(stage.restResidual().every((r) => r.ok), '默认安装位三个定位角全部在公差内');

/* -------------------------------------------------- step five: front charts */
console.log('\n--- ⑤ 曲线引擎与舞台标注（前悬架）');
page.onHeight(ev2(3));
near(stage.rel(), 0, 0.05, '复位原厂高度');
ok(page.data.chartKeys.join('/') === WIN_KEYS.join('/') && page.data.chartName === '主销内倾' &&
   page.data.chartIdx === 0 && page.data.chartIdx1 === 1 && stage.mark === 'sai_deg',
  '前视首图为主销内倾并标注 sai_deg');
const FRONT_NAMES = ['主销内倾', '主销内倾角增益', '前轮外倾', '前轮外倾角增益', '主销偏距',
                     '横向位移量', '瞬时压缩比', '侧倾中心高度'];
ok(WIN_KEYS.every((k, i) => PLm.nameOf(k) === FRONT_NAMES[i]), '前视八图名称顺序正确');

const S = stage.series();
ok(S.t.length === 121 && Object.keys(S.s).length === 11 &&
   Object.keys(S.s).every((k) => S.s[k].length === 121 && S.s[k].every((v) => isFinite(v))),
  '行程序列 121 点，11 组参数全部有限');
ok(Math.min.apply(null, S.s.scrub_mm) < -15 && Math.max.apply(null, S.s.scrub_mm) > 12,
  'Scrub 序列扫过内 / 外移两向: ' + Math.min.apply(null, S.s.scrub_mm).toFixed(1) + ' .. ' +
  Math.max.apply(null, S.s.scrub_mm).toFixed(1) + ' mm');
ok(Math.min.apply(null, S.s.kp_offset_mm) < -16.15 && Math.max.apply(null, S.s.kp_offset_mm) < -15.95 &&
   Math.min.apply(null, S.s.trail_mm) < 0 && Math.max.apply(null, S.s.trail_mm) > 50,
  '主销偏距 / 主销拖距序列范围合理: ' + Math.min.apply(null, S.s.kp_offset_mm).toFixed(2) + '..' +
  Math.max.apply(null, S.s.kp_offset_mm).toFixed(2) + ' / ' +
  Math.min.apply(null, S.s.trail_mm).toFixed(1) + '..+' +
  Math.max.apply(null, S.s.trail_mm).toFixed(1));

const plots = page._plots;
const poseA0 = stage.pose();
const dSaiC = plots.data('sai_deg', poseA0);
ok(dSaiC.curves.length === 1 && dSaiC.curves[0].col === PAL.accent && !dSaiC.curves[0].dash &&
   dSaiC.curves[0].yShift === 0 && dSaiC.curves[0].ys.length === 121,
  '原厂主销内倾：单条 121 点 accent 实线');
ok(dSaiC.band && Math.abs(dSaiC.band.lo - (spec.sai_deg.target_deg - spec.sai_deg.tol_deg)) < 1e-9 &&
   Math.abs(dSaiC.band.hi - (spec.sai_deg.target_deg + spec.sai_deg.tol_deg)) < 1e-9 &&
   Math.abs(dSaiC.band.target - spec.sai_deg.target_deg) < 1e-9,
  '主销内倾容差带取自 GEO.align 12.3° ± 0.5°');
ok(dSaiC.highlights.length === 1 && dSaiC.highlights[0].col === PAL.accent &&
   !dSaiC.highlights[0].hollow && dSaiC.delta === null, '无改装：只亮原厂实心点、无差值签');
const dCamC = plots.data('camber_deg', poseA0);
ok(dCamC.band && Math.abs(dCamC.band.lo - (spec.camber_deg.target_deg - spec.camber_deg.tol_deg)) < 1e-9 &&
   Math.abs(dCamC.band.hi - (spec.camber_deg.target_deg + spec.camber_deg.tol_deg)) < 1e-9,
  '前轮外倾容差带取自 GEO.align');
const dToeC = plots.data('toe_deg', poseA0);
ok(dToeC.band && Math.abs(dToeC.band.lo - (spec.toe_deg.target_deg - spec.toe_deg.tol_deg)) < 1e-9 &&
   Math.abs(dToeC.band.hi - (spec.toe_deg.target_deg + spec.toe_deg.tol_deg)) < 1e-9,
  '前束容差带取自 GEO.align');
const kf = PLm.keysFor('front', 'front');
ok(kf.join('/') === WIN_KEYS.join('/') && kf !== PLm.keysFor('front', 'front'),
  'keysFor 返回按悬架 / 视角裁剪的副本');
kf.pop();
ok(PLm.keysFor('front', 'front').length === 8, '修改副本不影响后续调用');
ok(PLm.CHARTS.roll_gain && PLm.CHARTS.ackermann_pct && PLm.CHARTS.rear_camber &&
   PLm.keysFor('front', 'front').indexOf('roll_gain') < 0 &&
   PLm.keysFor('front', 'top').indexOf('ackermann_pct') < 0 &&
   PLm.keysFor('rear', 'front').indexOf('rear_camber') < 0,
  '侧倾中心高度增益 / 阿克曼率 / 后悬架左右外倾暂时隐藏（定义保留）');
ok(plots.data('ackermann_pct', poseA0) === null, '阿克曼率仅占位，无曲线数据');
ok(Object.keys(PLm.CHARTS).length === 22 &&
   Object.keys(PLm.CHARTS).every((k) => {
     const h = PLm.helpFor(k);
     return h && h.intro && h.high && h.low;
   }), '22 个图表键都配齐 介绍 / 过大 / 过小 说明');

/* 增益：当前行程参数值 − 行程 0 点参数值（°） */
const dSaiG = plots.data('sai_gain', poseA0);
ok(dSaiG.curves.length === 1 && dSaiG.curves[0].xs.length === 121 &&
   dSaiG.curves[0].col === PAL.accent && !dSaiG.curves[0].dash &&
   dSaiG.highlights.length === 1 && dSaiG.highlights[0].col === PAL.accent,
  '原厂主销内倾角增益：单条 121 点 accent 实线 + 实心高亮点');
near(interpArr(S.t, dSaiG.curves[0].xs, 0), 0, 1e-9, '增益曲线在车轮行程 0 点为 0°');
near(interpArr(S.t, dSaiG.curves[0].xs, 50),
  interpArr(S.t, S.s.sai_deg, 50) - interpArr(S.t, S.s.sai_deg, 0), 1e-9,
  '增益 = 当前行程内倾角 − 0 点内倾角（+50mm 处核对）');
near(interpArr(S.t, dSaiG.curves[0].xs, -60),
  interpArr(S.t, S.s.sai_deg, -60) - interpArr(S.t, S.s.sai_deg, 0), 1e-9,
  '增益 = 当前行程内倾角 − 0 点内倾角（−60mm 处核对）');
ok(PLm.nameOf('camber_gain') === '前轮外倾角增益' && PLm.nameOf('caster_gain') === '主销后倾角增益' &&
   PLm.nameOf('toe_gain') === '前束角增益', '四个增益图表名称已改为 …增益');

let mo = main.ops.length, po = plotCanvas.ctx.rec.ops.length;
page.setChart(2);
ok(page.data.chartIdx === 2 && page.data.chartIdx1 === 3 && page.data.chartName === '前轮外倾' &&
   stage.mark === 'camber_deg', 'setChart(2) 切到前轮外倾并换舞台标注');
ok(hasText(stageOpsFrom(mo), /^前轮外倾 [+−]\d+\.\d\d°$/) && plotCanvas.ctx.rec.ops.length > po,
  '前视标注前轮外倾弧，曲线同步重绘');
mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
page.setChart(2);
ok(main.ops.length === mo && plotCanvas.ctx.rec.ops.length === po, '重复选同一切图不重绘');

mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
swipe(page, -40, 0);
ok(page.data.chartIdx === 3 && page.data.chartName === '前轮外倾角增益' &&
   stage.mark === 'camber_gain' && plotCanvas.ctx.rec.ops.length > po &&
   page.data.pagerPrev === '前轮外倾' && page.data.pagerNext === '主销偏距',
  '左滑切到前轮外倾角增益，翻页引导跟随');
swipe(page, 40, 0);
ok(page.data.chartIdx === 2 && page.data.chartName === '前轮外倾' && stage.mark === 'camber_deg' &&
   page.data.pagerPrev === '主销内倾角增益' && page.data.pagerNext === '前轮外倾角增益',
  '右滑切回前轮外倾');
mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
swipe(page, -40, -50);
swipe(page, -20, 0);
ok(page.data.chartIdx === 2 && main.ops.length === mo && plotCanvas.ctx.rec.ops.length === po,
  '斜滑与短滑不切图');
page.setChart(-1);
ok(page.data.chartIdx === 7 && page.data.chartIdx1 === 8 &&
   page.data.chartName === '侧倾中心高度' && stage.mark === 'roll_center_mm' &&
   page.data.pagerPrev === '瞬时压缩比' && page.data.pagerNext === '侧视·主销后倾',
  'setChart(-1) 回绕到最后一张并标注侧倾中心高度，末张引导跨入侧视');
let walkOk = true;
[1, 2, 3, 4, 5, 6, 7, 0].forEach((i) => {
  const pm = main.ops.length, pp = plotCanvas.ctx.rec.ops.length;
  page.setChart(i);
  const k = WIN_KEYS[i];
  if (page.data.chartIdx !== i || page.data.chartIdx1 !== i + 1 ||
      page.data.chartName !== PLm.nameOf(k) || stage.mark !== k ||
      main.ops.length <= pm || plotCanvas.ctx.rec.ops.length <= pp) walkOk = false;
});
ok(walkOk && page.data.chartIdx === 0 && stage.mark === 'sai_deg',
  '逐张走完八张图：索引 / 名称 / 舞台标注 / 两张画布都同步');
ok(page.data.pagerPrev === '俯视·前束角增益' && page.data.pagerNext === '主销内倾角增益',
  '前视首张引导：上一张跨入俯视，下一张为增益图');

po = plotCanvas.ctx.rec.ops.length;
page.onNext();
ok(page.data.chartIdx === 1 && page.data.chartName === '主销内倾角增益' &&
   stage.mark === 'sai_gain' && plotCanvas.ctx.rec.ops.length > po, '点 › 翻到下一张');
page.onPrev();
ok(page.data.chartIdx === 0 && page.data.chartName === '主销内倾' && stage.mark === 'sai_deg',
  '点 ‹ 翻回上一张');

mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
swipe(page, 40, 0);
ok(page.data.view === 'top' && stage.view === 'top' &&
   page.data.chartKeys.join('/') === 'toe_deg/toe_gain' &&
   page.data.chartIdx === 1 && page.data.chartName === '前束角增益' &&
   page.data.chartIdx1 === 2 && page.data.chartN === 2 &&
   stage.mark === 'toe_gain' && page.data.pagerPrev === '前束' &&
   page.data.pagerNext === '前视·主销内倾' &&
   main.ops.length > mo && plotCanvas.ctx.rec.ops.length > po,
  '前视首张右滑：进入俯视末张（前束角增益），舞台同步切到俯视');
swipe(page, -40, 0);
ok(page.data.view === 'front' && stage.view === 'front' &&
   page.data.chartIdx === 0 && page.data.chartName === '主销内倾' &&
   stage.mark === 'sai_deg' && page.data.pagerPrev === '俯视·前束角增益' &&
   page.data.pagerNext === '主销内倾角增益', '俯视末张左滑：回到前视首张（主销内倾）');

page.setChart(7);
swipe(page, -40, 0);
ok(page.data.view === 'side' && stage.view === 'side' &&
   page.data.chartKeys.join('/') === 'caster_deg/caster_gain/trail_mm/long_scrub_mm/anti_dive_pct' &&
   page.data.chartIdx === 0 && page.data.chartName === '主销后倾' &&
   page.data.chartN === 5 && stage.mark === 'caster_deg' &&
   page.data.pagerPrev === '前视·侧倾中心高度' &&
   page.data.pagerNext === '主销后倾角增益',
  '前视末张左滑：进入侧视首张（主销后倾），舞台同步切到侧视');
swipe(page, 40, 0);
ok(page.data.view === 'front' && stage.view === 'front' &&
   page.data.chartIdx === 7 && page.data.chartName === '侧倾中心高度' &&
   stage.mark === 'roll_center_mm' && page.data.pagerPrev === '瞬时压缩比' &&
   page.data.pagerNext === '侧视·主销后倾',
  '侧视首张右滑：回到前视末张（侧倾中心高度）');
page.setChart(0);

mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
page.pickView(ev({ v: 'side' }));
ok(stage.view === 'side' && page.data.view === 'side', '切到侧视');
ok(page.data.chartKeys.join('/') === 'caster_deg/caster_gain/trail_mm/long_scrub_mm/anti_dive_pct' &&
   page.data.chartName === '主销后倾' && page.data.chartN === 5 &&
   page.data.chartIdx === 0 && page.data.chartIdx1 === 1 &&
   page.data.pagerPrev === '前视·侧倾中心高度' &&
   page.data.pagerNext === '主销后倾角增益',
  '侧视五张图：后倾 / 后倾角增益 / 拖距 / 纵向位移 / 抗点头');
ok(stage.mark === 'caster_deg' && stage.defaultMark() === 'caster_deg',
  '侧视默认标注 caster_deg');
const sideOps = stageOpsFrom(mo), sidePlot = plotOpsFrom(po);
ok(sideOps.some((o) => o.type === 'text' && /^主销后倾 \d+\.\d\d°$/.test(o.text)) &&
   !hasText(sideOps, /^Scrub |主销偏距/), '侧视标出主销后倾，不画前视 Scrub / 主销偏距');
ok(sidePlot.some((o) => o.type === 'stroke' && o.path.length === 121 && o.style === PAL.accent),
  '侧视主销后倾曲线 121 点实线');

mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
page.setChart(2);
ok(page.data.chartIdx === 2 && page.data.chartIdx1 === 3 && page.data.chartName === '主销拖距' &&
   stage.mark === 'trail_mm', '侧视第 3 张：主销拖距');
ok(hasText(stageOpsFrom(mo), '主销拖距 +30.3 mm（正拖距）') && plotCanvas.ctx.rec.ops.length > po,
  '主销拖距标尺与曲线同步');

mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
page.pickView(ev({ v: 'top' }));
ok(page.data.view === 'top' && page.data.chartKeys.join('/') === 'toe_deg/toe_gain' &&
   page.data.chartName === '前束' && page.data.chartN === 2 &&
   page.data.chartIdx === 0 && stage.mark === 'toe_deg' &&
   page.data.pagerPrev === '侧视·抗点头' && page.data.pagerNext === '前束角增益',
  '切到俯视：前束 / 前束角增益（阿克曼率隐藏）');
const topOps = stageOpsFrom(mo);
ok(topOps.some((o) => o.type === 'text' && /^前轮前束 \d+\.\d\d°（放大 12×）$/.test(o.text)) &&
   hasText(topOps, '行驶方向'), '俯视标出前束楔形与行驶方向');

po = plotCanvas.ctx.rec.ops.length;
page.setChart(1);
const phOps = plotOpsFrom(po);
ok(page.data.chartName === '前束角增益' && stage.mark === 'toe_gain' &&
   page.data.pagerNext === '前视·主销内倾',
  '俯视第 2 张：前束角增益');
ok(phOps.some((o) => o.type === 'stroke' && o.path.length === 121 && o.style === PAL.accent) &&
   !hasText(phOps, '阿克曼率 · 占位'), '前束角增益为单条 121 点实线，不再出现阿克曼占位');

mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
page.pickView(ev({ v: 'front' }));
ok(page.data.view === 'front' && page.data.chartKeys.join('/') === WIN_KEYS.join('/') &&
   page.data.chartName === '主销内倾' && page.data.chartIdx === 0 &&
   page.data.chartN === 8 && stage.mark === 'sai_deg', '切回前视：八张图重置到主销内倾');
const backOps = stageOpsFrom(mo), backPlot = plotOpsFrom(po);
ok(backOps.some((o) => o.type === 'text' && /^主销内倾 \d+\.\d\d°$/.test(o.text)) &&
   backPlot.some((o) => o.type === 'stroke' && o.path.length === 121 && o.style === PAL.accent) &&
   backPlot.some((o) => o.type === 'rect' && /,0\.14\)$/.test(String(o.style))),
  '前视舞台与曲线重绘完整');
mo = main.ops.length; po = plotCanvas.ctx.rec.ops.length;
page.pickView(ev({ v: 'front' }));
page.pickView(ev({ v: 'iso' }));
ok(stage.view === 'front' && page.data.view === 'front' &&
   main.ops.length === mo && plotCanvas.ctx.rec.ops.length === po,
  '重复视角与已移除的三维视角都不触发重绘');

/* --------------------------------------------- step six: help + tabs */
console.log('\n--- ⑥ 说明抽屉与功能 tab');
page.openHelp();
ok(page.data.sheet === 'help' && page.data.helpTitle === '主销内倾', '图表 ? 打开主销内倾说明');
ok(page.data.helpIntro.includes('主销内倾') && page.data.helpHigh.includes('转向变重') &&
   page.data.helpLow.includes('回正力不足'), '说明含 参数是什么 / 过大时 / 过小时 三段');
sheetDrag(page, 300, 320);
ok(page.data.sheet === 'help', '下滑不足 56px 不关闭抽屉');
const selClose = calls.sel.length, mainClose = main.ops.length, plotClose = plotCanvas.ctx.rec.ops.length;
sheetDrag(page, 300, 400);
ok(page.data.sheet === '', '下滑超过 56px 关闭抽屉');
ok(calls.sel.slice(selClose).includes('#stage') && calls.sel.slice(selClose).includes(page.plotSel()) &&
   main.ops.length > mainClose && plotCanvas.ctx.rec.ops.length > plotClose,
  '关抽屉后重新查询舞台 / 曲线画布节点并整幅重绘');
page.setChart(2);
page.openHelp();
ok(page.data.sheet === 'help' && page.data.helpTitle === '前轮外倾' &&
   page.data.helpIntro.includes('外倾') && page.data.helpHigh.length > 0 &&
   page.data.helpLow.length > 0, '切到前轮外倾后 ? 说明跟随当前图表');
page.closeSheet();
ok(page.data.sheet === '', '× 关闭说明抽屉');
page.setChart(0);
page.paintCharts(true);

const tabAlt0 = page.data.plotAlt;
const tabPlot0 = plotCanvas.ctx.rec.ops.length;
page.pickTab(ev({ i: 1 }));
ok(page.data.tab === 1 && page.data.devTitle === '半轴角度' &&
   page.data.devDesc.includes('半轴') && page.data.plotAlt === tabAlt0,
  'tab 1 显示半轴角度开发中，不动曲线画布');
page.paintCharts(true);
ok(plotCanvas.ctx.rec.ops.length === tabPlot0, '非图表 tab 不绘制曲线');
page.pickTab(ev({ i: 2 }));
ok(page.data.tab === 2 && page.data.devTitle === '轮拱空间' && page.data.devDesc.includes('轮拱'),
  'tab 2 显示轮拱空间开发中');
page.pickTab(ev({ i: 3 }));
ok(page.data.tab === 3 && page.data.devTitle === '驾驶感受' && page.data.devDesc.includes('侧倾中心'),
  'tab 3 显示驾驶感受开发中');
const sel0 = calls.sel.length;
const altBefore = page.data.plotAlt;
page.pickTab(ev({ i: 0 }));
ok(page.data.tab === 0 && page.data.plotAlt === !altBefore,
  '切回图表 tab 并换用另一张曲线画布重建原生层');
const selNew = calls.sel.slice(sel0);
ok(selNew.includes(page.plotSel()) && selNew.includes('#track'),
  '重建后重新量取当前曲线画布与行程条');
ok(plotCanvas.ctx.rec.ops.length > tabPlot0, '切回后曲线重绘');
const mTab = main.ops.length, pTab = plotCanvas.ctx.rec.ops.length;
const sTab = calls.sel.length, aTab = page.data.plotAlt;
page.pickTab(ev({ i: 0 }));
ok(page.data.plotAlt === aTab && main.ops.length === mTab &&
   plotCanvas.ctx.rec.ops.length === pTab && calls.sel.length === sTab,
  '重复点当前 tab 不触发重建');

/* ------------------------------------- step seven: mods / height / align */
console.log('\n--- ⑦ 改装抽屉：高度 / 上下支臂 / 模拟四轮定位');
page.openMod();
ok(page.data.sheet === 'mod', '自定义改装抽屉打开');
const pPreH = plotCanvas.ctx.rec.ops.length;
page.onHeight(ev2(8));
ok(page.data.heightIdx === 8 && page.data.heightLabel === '升高2.5寸' && page.data.modOn === true,
  '升高 2.5″ 档位同步标签与改装标记');
near(stage.staticRel, -63.5, 1e-9, '静态位置 staticRel = −63.5 mm');
near(stage.rel(), -63.5, 0.05, '车轮停在新的静态高度');
ok(page.data.travelText === '−63.5 mm' &&
   Math.abs(page.data.travelPct - 19.27) < 0.011 &&
   Math.abs(page.data.staticPct - 19.27) < 0.011 && page.data.zeroPct === 50.24,
  '行程条读数 −63.5 mm，当前与静态刻度重合 19.27%');
const dSaiM = plots.data('sai_deg', stage.pose());
ok(dSaiM.curves.length === 2 && dSaiM.curves[0].col === PAL.accent && !dSaiM.curves[0].dash &&
   dSaiM.curves[1].col === PAL.alt && dSaiM.curves[1].dash === true &&
   dSaiM.curves[1].yShift === -63.5, '改装后：原厂实线 + 改装虚线按静态位置平移');
ok(dSaiM.highlights.length === 2 && dSaiM.highlights[0].col === PAL.alt &&
   !dSaiM.highlights[0].hollow && dSaiM.highlights[1].col === PAL.accent &&
   dSaiM.highlights[1].hollow === true && dSaiM.delta && isFinite(dSaiM.delta.value),
  '高亮：改装实心点 + 原厂空心点 + 差值');
const dSG = plots.data('sai_gain', stage.pose());
ok(dSG.curves.length === 2 && dSG.curves[0].col === PAL.accent && !dSG.curves[0].dash &&
   dSG.curves[1].col === PAL.alt && dSG.curves[1].dash === true &&
   dSG.curves[1].yShift === -63.5,
  '升高后增益图：原厂基准实线 + 改装基准虚线（按静态位置平移）');
const Sg = stage.series();
near(interpArr(Sg.t, dSG.curves[0].xs, 0), 0, 1e-9, '原厂增益曲线仍以行程 0 点为 0°');
near(interpArr(Sg.t, dSG.curves[1].xs, stage.staticRel), 0, 1e-9,
  '升高后改装增益曲线以新静态位置 −63.5 mm 为 0 点');
near(interpArr(Sg.t, dSG.curves[1].xs, 20),
  interpArr(Sg.t, Sg.s.sai_deg, 20) - interpArr(Sg.t, Sg.s.sai_deg, stage.staticRel), 1e-9,
  '升高后增益 = 当前行程内倾角 − 改装静态位置内倾角（+20mm 处核对）');
const hOps = plotOpsFrom(pPreH);
ok(hOps.some((o) => o.type === 'text' && /^内倾差 [+−]\d+\.\d\d°$/.test(o.text)),
  '曲线卡签出内倾差: ' + ((hOps.find((o) => o.type === 'text' && /^内倾差 /.test(o.text)) || {}).text || ''));

onBar(page, 'touchstart', barYOf(page, 20));
onBar(page, 'touchend', barYOf(page, 20));
near(stage.rel(), 25.4, 0.01, '改装高度下行程条点按吸附到 0.5″ 刻度 +25.4 mm');
near(stage.staticRel, -63.5, 1e-9, '拖行程条不改静态刻度');
ok(page.data.travelText === '+25.4 mm' && Math.abs(page.data.staticPct - 19.27) < 0.011,
  '行程条读数 +25.4 mm，静态刻度保持 19.27%');
page.onHeight(ev2(0));
ok(page.data.heightIdx === 0 && page.data.heightLabel === '降低1.5寸' && page.data.modOn === true,
  '档位 0：降低 1.5 寸');
near(stage.staticRel, 38.1, 1e-9, '降低 1.5″ 静态位置 +38.1 mm');
ok(page.data.travelText === '+38.1 mm' && Math.abs(page.data.travelPct - 68.83) < 0.011,
  '行程条读数 +38.1 mm / 68.83%');
page.onHeight(ev2(99));
ok(page.data.heightIdx === 9 && page.data.heightLabel === '升高3.0寸', '超界高度索引夹到 3.0″');
page.onHeight(ev2(-5));
ok(page.data.heightIdx === 0 && page.data.heightLabel === '降低1.5寸', '负高度索引夹到 −1.5″');
page.onHeight(ev2(3));
ok(page.data.heightIdx === 3 && page.data.heightLabel === '原厂' && page.data.modOn === false &&
   stage.staticRel === 0, '回到原厂高度，改装标记清除');
near(stage.rel(), 0, 0.05, '车轮回原厂高度');
ok(page.data.travelText === '0.0 mm' && page.data.travelPct === 50.24,
  '行程条读数回到 0.0 mm / 50.24%');
const dSaiC0 = plots.data('sai_deg', stage.pose());
ok(dSaiC0.curves.length === 1 && dSaiC0.delta === null, '原厂高度恢复单条原厂曲线');

page.pickUca(ev({ a: '1' }));
ok(page.data.ucaOn === true && stage.ucaOn === true && page.data.adjULim === '±20 mm' &&
   page.data.modOn === false, '勾选可调上支臂：±20 mm 范围，未移位不算改装');
ok(page.data.adjUFv === '+0.00 mm' && page.data.adjURv === '+0.00 mm' &&
   page.data.adjMinU === -20 && page.data.adjMaxU === 20 && page.data.adjUF === 0 &&
   page.data.adjUR === 0, '上支臂滑块可用并停在 0 位');
page.onAdjUF(ev2(12));
ok(page.data.ucaOn === true && page.data.adjUFv === '+12.00 mm' && stage.uf === 12 &&
   page.data.modOn === true && stage.adjShifted() === true,
  '上调前安装点 +12 mm 生效并计入改装');
page.onAdjUF(ev2(99));
ok(stage.uf === 20 && page.data.adjUFv === '+20.00 mm', '上调前安装点夹到 +20 mm');
page.onAdjUR(ev2(-12));
ok(stage.ur === -12 && page.data.adjURv === '−12.00 mm', '上调后安装点 −12 mm');
const dSaiU = plots.data('sai_deg', stage.pose());
ok(dSaiU.curves.length === 2 && dSaiU.curves[0].ys.length === 61 &&
   dSaiU.curves[1].ys.length === 121 && dSaiU.curves[1].dash === true &&
   dSaiU.curves[1].col === PAL.alt,
  '上支臂移位后：原厂基准曲线 61 点 + 改装曲线 121 点虚线');
page.pickUca(ev({ a: '0' }));
ok(page.data.ucaOn === false && stage.ucaOn === false && stage.uf === 0 && stage.ur === 0 &&
   page.data.adjULim === '原厂不可调' && page.data.adjUFv === '+0.00 mm' &&
   page.data.adjURv === '+0.00 mm' && page.data.modOn === false,
  '取消上支臂：冻结清零并恢复不可调');
page.onAdjUF(ev2(10));
ok(stage.uf === 0 && page.data.adjUFv === '+0.00 mm', '上支臂冻结后滑块输入被忽略');
page.onAdjUR(ev2(10));
ok(stage.ur === 0 && page.data.adjURv === '+0.00 mm', '上支臂冻结后后滑块输入也被忽略');

const pPreLca = plotCanvas.ctx.rec.ops.length;
page.pickLca(ev({ a: '1' }));
ok(page.data.lcaOn === true && stage.lcaOn === true &&
   page.data.adjMinF === -20 && page.data.adjMaxF === 20 &&
   page.data.adjMinR === -20 && page.data.adjMaxR === 20 &&
   page.data.adjFr === '±20 mm' && page.data.adjRr === '±20 mm',
  '下支臂可调：滑块范围扩到 ±20 mm 并更新标签');
ok(page.data.adjFv === '+4.65 mm' && page.data.adjRv === '−1.15 mm' &&
   page.data.modOn === false, '扩程不改当前安装位，也未计入改装');
page.onAdjF(ev2(15));
ok(stage.sf === 15 && page.data.adjFv === '+15.00 mm' && page.data.modOn === true,
  '下调前安装点 +15 mm 生效并计入改装');
page.onAdjF(ev2(99));
ok(stage.sf === 20 && page.data.adjFv === '+20.00 mm' && stage.adjShifted() === true,
  '下调前安装点夹到 +20 mm');
page.onAdjR(ev2(-99));
ok(stage.sr === -20 && page.data.adjRv === '−20.00 mm', '下调后安装点夹到 −20 mm');
page.onAdjR(ev2(-15));
ok(stage.sr === -15 && page.data.adjRv === '−15.00 mm', '下调后安装点 −15 mm');
ok(plotCanvas.ctx.rec.ops.length > pPreLca, '下支臂滑块拖动后曲线同步重绘');
page.pickLca(ev({ a: '0' }));
ok(page.data.lcaOn === false && stage.lcaOn === false &&
   Math.abs(stage.sf - 9.39) < 1e-9 && Math.abs(stage.sr + 9.26) < 1e-9,
  '恢复原厂范围：下支臂夹回 ±9.39 / ±9.26 mm');
ok(page.data.adjMinF === -9.39 && page.data.adjMaxF === 9.39 &&
   page.data.adjMinR === -9.26 && page.data.adjMaxR === 9.26 &&
   page.data.adjFr === '±9.39 mm' && page.data.adjRr === '±9.26 mm',
  '滑块范围与标签恢复原厂孔位');
ok(page.data.adjF === 9.39 && page.data.adjR === -9.26 &&
   page.data.adjFv === '+9.39 mm' && page.data.adjRv === '−9.26 mm' &&
   page.data.modOn === true, '夹回后的读数同步到 data 与滑块');
const target = G.align;
const err3 = (q) => {
  const ds = [q.sai - target.sai_deg.target_deg,
              q.caster - target.caster_deg.target_deg,
              q.camber - target.camber_deg.target_deg];
  return Math.sqrt(ds[0] * ds[0] + ds[1] * ds[1] + ds[2] * ds[2]);
};
const resMatch = () => {
  const rr = stage.restResidual() || [], a = page.data.alignRes || [];
  return a.length === rr.length && rr.every((r, i) => {
    const exp = r.asMinutes ? sd(r.delta * 60, 0) + '′' : sd(r.delta, 2) + '°';
    return a[i].key === r.key && a[i].short === r.short && a[i].label === r.label &&
      a[i].delta === exp && a[i].tone === (r.ok ? 'good' : 'bad');
  });
};
const resText = () => page.data.alignRes.map((r) => r.label + ' ' + r.delta).join(' / ');

page.onAdjReset();
ok(Math.abs(stage.sf - 4.65) < 1e-9 && Math.abs(stage.sr + 1.15) < 1e-9 &&
   stage.uf === 0 && stage.ur === 0 && !stage.ucaOn && !stage.lcaOn,
  '恢复原厂：四滑块回到默认安装位，上下支臂回到原厂不可调');
ok(page.data.adjFv === '+4.65 mm' && page.data.adjRv === '−1.15 mm' &&
   page.data.adjUFv === '+0.00 mm' && page.data.adjURv === '+0.00 mm' &&
   page.data.adjF === 4.65 && page.data.adjR === -1.15 && page.data.modOn === false &&
   page.data.lcaOn === false && page.data.ucaOn === false &&
   page.data.adjFr === '±9.39 mm' && page.data.adjRr === '±9.26 mm' &&
   page.data.adjULim === '原厂不可调' && page.data.sheet === 'mod',
  '复位后读数、滑块、支臂按钮与改装标记同步（留在改装抽屉）');
ok(page.data.heightIdx === 3 && page.data.heightLabel === '原厂' && page._heightInch === 0 &&
   stage.heightInch === 0 && Math.abs(stage.staticRel) < 1e-9 &&
   Math.abs(stage.rel()) < 0.05 && page.data.travelText === '0.0 mm' &&
   Math.abs(page.data.staticPct - 50.24) < 0.011,
  '恢复原厂：高度回到原厂档位，车轮停在 0 mm');
ok(resMatch() && page.data.alignRes.every((r) => r.tone === 'good') &&
   page.data.alignRes.map((r) => r.delta).join(' ') === '−0.00° +0.00° −5′',
  '恢复原厂后偏差行回到默认安装位读数: ' + resText());

/* 一键四轮定位：只针对当前改装下静止姿态（行程 0 点）求解，把车轮滑回静止位置，
   做不回原厂的角在偏差行标红并用 toast 逐项报出误差。 */
/* 2.0″ 升高 · 上下均可调 */
page.onHeight(ev2(7));
ok(page.data.heightIdx === 7 && page.data.heightLabel === '升高2.0寸', '定位前设到 2.0″ 升高');
near(stage.staticRel, -50.8, 1e-9, '静态位置 −50.8 mm');
page.pickUca(ev({ a: '1' }));
page.pickLca(ev({ a: '1' }));
ok(stage.ucaOn && stage.lcaOn && Math.abs(stage.sf - 4.65) < 1e-9 &&
   Math.abs(stage.sr + 1.15) < 1e-9, '上下均可调 + 2.0″ 升高，仍在默认原厂安装位');
const preB = stage.solve(stage.th), errB0 = err3(preB);
onBar(page, 'touchstart', barYOf(page, 30));
onBar(page, 'touchend', barYOf(page, 30));
near(stage.rel(), 25.4, 0.01, '求解前把车轮移离静止位置到 +25.4 mm');
const toastB = calls.toast.length;
page.onAdjAlign();
ok(calls.toast.length === toastB, '2.0″ 上下均可调：三个角都在公差内，不弹提示');
near(stage.rel(), -50.8, 0.05, '一键后车轮滑回静止位置 −50.8 mm');
ok(page.data.travelText === '−50.8 mm' && Math.abs(page.data.staticPct - 25.46) < 0.011 &&
   Math.abs(page.data.travelPct - 25.46) < 0.011, '滑回后行程条读数与静态刻度重合');
const postB = stage.solve(stage.th), errB1 = err3(postB);
near(postB.travel - G.factory_travel_mm, -50.8, 0.05, '一键四轮定位（上下均可调）保持 2.0″ 高度');
ok(Math.abs(stage.sf) <= 20 + 1e-6 && Math.abs(stage.sr) <= 20 + 1e-6 &&
   Math.abs(stage.uf) <= 20 + 1e-6 && Math.abs(stage.ur) <= 20 + 1e-6,
  '一键四轮定位（上下均可调）四个滑块都在 ±20 mm 内');
ok(errB1 < errB0 - 1.0 && errB1 < 0.7 &&
   Math.abs(postB.sai - target.sai_deg.target_deg) < 0.1 &&
   Math.abs(postB.caster - target.caster_deg.target_deg) < 0.1,
  '一键四轮定位（上下均可调）角度接近原厂: ' + postB.sai.toFixed(2) + '° / ' +
  postB.caster.toFixed(2) + '°, 误差 ' + errB1.toFixed(3));
near(page.data.adjF, stage.sf, 0.005, '一键后下支臂前滑块同步');
near(page.data.adjR, stage.sr, 0.005, '一键后下支臂后滑块同步');
near(page.data.adjUF, stage.uf, 0.005, '一键后上支臂前滑块同步');
near(page.data.adjUR, stage.ur, 0.005, '一键后上支臂后滑块同步');
ok(page.data.adjUFv === fmtShift(stage.uf) && page.data.adjURv === fmtShift(stage.ur) &&
   page.data.adjFv === fmtShift(stage.sf) && page.data.adjRv === fmtShift(stage.sr),
  '一键后读数跟随滑块: ' + page.data.adjFv + ' / ' + page.data.adjUFv);
ok(page.data.lcaOn === true && page.data.ucaOn === true && page.data.modOn === true,
  '一键保持上下复选框选中并标记改装');
ok(resMatch() && page.data.alignRes.every((r) => r.tone === 'good') &&
   page.data.alignRes.map((r) => r.delta).join(' ') === '+0.03° +0.02° −30′',
  '2.0″ 上下均可调：偏差行三行全部公差内: ' + resText());

/* 2.0″ 升高 · 仅下支臂可调：外倾差一点做不回原厂 */
page.pickUca(ev({ a: '0' }));
page.onAdjReset();
page.onHeight(ev2(7));
page.pickLca(ev({ a: '1' }));
ok(!stage.ucaOn && stage.lcaOn && stage.uf === 0 && stage.ur === 0 &&
   !page.data.ucaOn && page.data.lcaOn && Math.abs(stage.sf - 4.65) < 1e-9 &&
   Math.abs(stage.sr + 1.15) < 1e-9, '切换为仅下支臂可调，恢复原厂默认安装位');
const preL = stage.solve(stage.th), errL0 = err3(preL);
const toastL = calls.toast.length;
page.onAdjAlign();
near(stage.rel(), -50.8, 0.05, '一键四轮定位（仅下支臂）后车轮滑回 −50.8 mm');
ok(page.data.travelText === '−50.8 mm', '滑回后行程条读数 −50.8 mm');
ok(calls.toast.length === toastL + 1 &&
   calls.toast[calls.toast.length - 1] === '无法完全回到原厂：外倾 −32′',
  '仅下支臂 2.0″：外倾超差，toast 报出误差: ' + calls.toast[calls.toast.length - 1]);
ok(resMatch() && page.data.alignRes.map((r) => r.tone).join('/') === 'good/good/bad' &&
   page.data.alignRes[2].delta === '−32′',
  '仅下支臂 2.0″：偏差行前两项公差内、前轮外倾标红: ' + resText());
const postL = stage.solve(stage.th), errL1 = err3(postL);
near(postL.travel - G.factory_travel_mm, -50.8, 0.05, '一键四轮定位（仅下支臂）保持 2.0″ 高度');
ok(Math.abs(stage.sf) <= 20 + 1e-6 && Math.abs(stage.sr) <= 20 + 1e-6 &&
   (Math.abs(stage.sf) > G.lca_adjust.front.half_travel_mm + 1e-6 ||
    Math.abs(stage.sr) > G.lca_adjust.rear.half_travel_mm + 1e-6),
  '一键四轮定位（仅下支臂）用满 ±20mm 扩程');
ok(stage.uf === 0 && stage.ur === 0 && page.data.adjUF === 0 && page.data.adjUR === 0,
  '一键四轮定位（仅下支臂）不动冻结的上支臂');
ok(errL1 < errL0 - 1.0 && errL1 < 0.7,
  '一键四轮定位（仅下支臂）误差下降: ' + errL0.toFixed(3) + ' -> ' + errL1.toFixed(3));

/* 2.0″ 升高 · 仅上支臂可调 */
page.pickLca(ev({ a: '0' }));
page.onAdjReset();
page.onHeight(ev2(7));
page.pickUca(ev({ a: '1' }));
ok(stage.ucaOn && !stage.lcaOn && page.data.ucaOn && !page.data.lcaOn &&
   Math.abs(stage.sf - 4.65) < 1e-9 && Math.abs(stage.sr + 1.15) < 1e-9, '切换为仅上支臂可调');
const preU = stage.solve(stage.th), errU0 = err3(preU);
const toastU = calls.toast.length;
page.onAdjAlign();
ok(calls.toast.length === toastU, '仅上支臂 2.0″：三个角都在公差内，不弹提示');
const postU = stage.solve(stage.th), errU1 = err3(postU);
near(postU.travel - G.factory_travel_mm, -50.8, 0.05, '一键四轮定位（仅上支臂）保持 2.0″ 高度');
ok(Math.abs(stage.sf) <= G.lca_adjust.front.half_travel_mm + 1e-6 &&
   Math.abs(stage.sr) <= G.lca_adjust.rear.half_travel_mm + 1e-6,
  '一键四轮定位（仅上支臂）下支臂仍在原厂孔位内');
ok(Math.abs(stage.uf) <= 20 + 1e-6 && Math.abs(stage.ur) <= 20 + 1e-6 &&
   (Math.abs(stage.uf) > 1e-6 || Math.abs(stage.ur) > 1e-6),
  '一键四轮定位（仅上支臂）在 ±20mm 内移动上支臂');
ok(errU1 < errU0 - 1.0 && errU1 < 0.7,
  '一键四轮定位（仅上支臂）误差下降: ' + errU0.toFixed(3) + ' -> ' + errU1.toFixed(3));
ok(resMatch() && page.data.alignRes.every((r) => r.tone === 'good') &&
   page.data.alignRes.map((r) => r.delta).join(' ') === '+0.09° +0.01° −30′',
  '仅上支臂 2.0″：偏差行全部公差内: ' + resText());

/* 2.0″ 升高 · 上下均未勾选：只能动原厂孔位内的下支臂，三个角都做不回 */
page.pickUca(ev({ a: '0' }));
page.onAdjReset();
page.onHeight(ev2(7));
const preO = stage.solve(stage.th), errO0 = err3(preO);
const toastO = calls.toast.length;
page.onAdjAlign();
ok(calls.toast.length === toastO + 1 &&
   calls.toast[calls.toast.length - 1] === '无法完全回到原厂：内倾 +0.67°、后倾 −0.73°、外倾 −34′',
  '均未勾选 2.0″：三个角全部超差，toast 逐项列出: ' + calls.toast[calls.toast.length - 1]);
ok(resMatch() && page.data.alignRes.map((r) => r.tone).join('/') === 'bad/bad/bad',
  '均未勾选 2.0″：偏差行三行全部标红: ' + resText());
const postO = stage.solve(stage.th), errO1 = err3(postO);
near(postO.travel - G.factory_travel_mm, -50.8, 0.05, '一键四轮定位（均未勾选）保持 2.0″ 高度');
ok(Math.abs(stage.sf) <= G.lca_adjust.front.half_travel_mm + 1e-6 &&
   Math.abs(stage.sr) <= G.lca_adjust.rear.half_travel_mm + 1e-6,
  '一键四轮定位（均未勾选）下支臂在原厂孔位内');
ok(stage.uf === 0 && stage.ur === 0 && page.data.adjUF === 0 && page.data.adjUR === 0 &&
   !page.data.ucaOn && !page.data.lcaOn,
  '一键四轮定位（均未勾选）不改上支臂且保持未勾选');
ok(errO1 < errO0 - 0.5 && errO1 < 1.3,
  '一键四轮定位（均未勾选）误差下降: ' + errO0.toFixed(3) + ' -> ' + errO1.toFixed(3));

/* 3.0″ 升高 · 上下均可调：外倾仍超出公差；重复点击求解结果完全不变 */
page.onAdjReset();
page.onHeight(ev2(9));
page.pickUca(ev({ a: '1' }));
page.pickLca(ev({ a: '1' }));
ok(page.data.heightIdx === 9 && page.data.heightLabel === '升高3.0寸' &&
   stage.ucaOn && stage.lcaOn, '3.0″ 升高 + 上下均可调');
const toast3 = calls.toast.length;
page.onAdjAlign();
near(stage.rel(), -76.2, 0.05, '3.0″ 一键后车轮滑回静止位置 −76.2 mm');
ok(calls.toast.length === toast3 + 1 &&
   calls.toast[calls.toast.length - 1] === '无法完全回到原厂：外倾 −79′',
  '3.0″ 上下均可调：外倾做不回原厂，toast 报出误差: ' + calls.toast[calls.toast.length - 1]);
ok(resMatch() && page.data.alignRes.map((r) => r.tone).join('/') === 'good/good/bad' &&
   page.data.alignRes[2].delta === '−79′',
  '3.0″ 上下均可调：偏差行外倾标红: ' + resText());
const sol3 = [stage.sf, stage.sr, stage.uf, stage.ur];
onBar(page, 'touchstart', barYOf(page, 0));
onBar(page, 'touchend', barYOf(page, 0));
near(stage.rel(), 0, 0.01, '把车轮拖到行程 0 mm');
const toast3b = calls.toast.length;
page.onAdjAlign();
ok(stage.sf === sol3[0] && stage.sr === sol3[1] && stage.uf === sol3[2] &&
   stage.ur === sol3[3] && Math.abs(stage.rel() + 76.2) < 0.05 &&
   calls.toast.length === toast3b + 1 &&
   calls.toast[calls.toast.length - 1] === '无法完全回到原厂：外倾 −79′',
  '同一改装重复点一键：四滑块解完全一致，车轮仍滑回 −76.2 mm');

/* 3.0″ 升高 · 仅上支臂可调：内倾与外倾同时超差 */
page.pickLca(ev({ a: '0' }));
ok(stage.ucaOn && !stage.lcaOn && Math.abs(stage.sf - 9.39) < 1e-9 &&
   page.data.lcaOn === false, '3.0″ 切换为仅上支臂可调（下支臂夹回原厂孔位）');
const toast3u = calls.toast.length;
page.onAdjAlign();
near(stage.rel(), -76.2, 0.05, '3.0″ 仅上支臂一键后仍停在该高度静止位置');
ok(calls.toast.length === toast3u + 1 &&
   calls.toast[calls.toast.length - 1] === '无法完全回到原厂：内倾 +1.19°、外倾 −82′',
  '3.0″ 仅上支臂：内倾与外倾都超差，toast 逐项列出: ' + calls.toast[calls.toast.length - 1]);
ok(resMatch() && page.data.alignRes.map((r) => r.tone).join('/') === 'bad/good/bad' &&
   page.data.alignRes.map((r) => r.delta).join(' ') === '+1.19° −0.44° −82′',
  '3.0″ 仅上支臂：偏差行内倾与外倾标红: ' + resText());
ok(badAll(page).length === 0, '上下控制臂与一键四轮定位全程无非法颜色 / NaN');

/* 恢复原厂：一键清掉高度 / 支臂 / 安装位 */
page.onAdjReset();
ok(page._heightInch === 0 && page.data.heightIdx === 3 && page.data.heightLabel === '原厂' &&
   page.data.modOn === false && Math.abs(stage.rel()) < 0.05 &&
   Math.abs(stage.sf - 4.65) < 1e-9 && Math.abs(stage.sr + 1.15) < 1e-9 &&
   !stage.ucaOn && !stage.lcaOn && stage.uf === 0 && stage.ur === 0,
  '恢复原厂：高度 / 支臂 / 安装位 / 车轮位置一并回到原厂默认');

/* 定位说明从改装抽屉进入并记住返回 */
page.onAdjHelp();
ok(page.data.sheet === 'note' && page._sheetBack === 'mod',
  '定位说明从自定义改装抽屉进入并记住返回');
page.closeSheet();
ok(page.data.sheet === 'mod' && page._sheetBack === '', '关闭定位说明回到自定义改装');
page.onAdjHelp();
page.onAdjHelp();
ok(page.data.sheet === 'mod', '说明打开时再点 ? 收起并回到自定义改装');
page.closeSheet();
ok(page.data.sheet === '', '关闭自定义改装抽屉');
page.onUnload();

/* --------------------------------------------------------------- rear page */
console.log('\n--- ⑧ 后悬架：整体桥、双行程条与三视角曲线');
const R0s = main.ops.length, R0p = plotCanvas.ctx.rec.ops.length;
const R = makePage({ susp: 'rear' });
const rs = R.stage;
ok(R.data.ready === true && R.data.susp === 'rear' && rs.susp === 'rear' &&
   R.data.view === 'front', '后悬架启动成功，默认后视');
ok(R.data.viewOpts.map((o) => o.label).join('/') === '后视/侧视/俯视',
  '后悬架视角按钮：后视 / 侧视 / 俯视');
ok(R.data.chartKeys.join('/') === 'rear_lateral' &&
   R.data.chartName === '后桥横向位移' && R.data.chartN === 1 &&
   R.data.chartIdx1 === 1 && rs.mark === 'rear_lateral' &&
   R.data.pagerPrev === '俯视·后桥推进角' && R.data.pagerNext === '侧视·后桥纵向位移',
  '后视仅一张图：后桥横向位移（左右外倾隐藏），翻页引导跨视角');
ok(Math.abs(R.data.travelPct - 50.88) < 0.011 && Math.abs(R.data.travelPctR - 50.88) < 0.011 &&
   Math.abs(R.data.zeroPct - 50.88) < 0.011 && Math.abs(R.data.staticPct - 50.88) < 0.011 &&
   R.data.travelText === '0.0 mm' && R.data.travelTextR === '0.0 mm' &&
   R.data.barOn === false && R.data.barOnR === false,
  '后悬架左右行程条零位 50.88%，读数 0.0 mm');
ok(!!R._barRect && R._barRect.left === 21 && !!R._barRectR && R._barRectR.left === 323,
  '后悬架量到左右两根 DOM 行程条');
const rc = rs.cam;
ok(dot3(rc.fwd, [-1, 0, 0]) > 0.999 && dot3(rc.up, [0, 0, 1]) > 0.999 &&
   dot3(rc.right, [0, 1, 0]) > 0.999, '后视相机看向车头，车右在屏幕右侧');
ok(rs.rasm && rs.rasm.faces > 0, '后桥五连杆软件光栅画出了三角面: ' + rs.rasm.faces + ' faces');
const rTmp = makeCtx(makeCanvas(rs.W, rs.H));
ok(rs.rasm.draw(rTmp, rs.cam, rs.pose(), rs.minPx()) === rs.rasm.faces,
  '后桥网格按当前姿态可重复绘制');
const REF = GR.reference;
const rp0 = rs.pose();
near(rp0.camberL, REF.camber_L_deg, 0.001, '后桥左轮外倾复现参考值');
near(rp0.camberR, REF.camber_R_deg, 0.001, '后桥右轮外倾复现参考值');
near(rp0.thrust, REF.thrust_deg, 0.001, '后桥推进角复现参考值');
near(rp0.track, REF.track_mm, 0.01, '后桥轮距 1610 mm');
near(rp0.shockL, REF.shock_L_mm, 0.01, '后减振长度复现参考值');
const RSPEC = rs.RSPEC;
ok(Math.abs(RSPEC.camber_deg.target_deg) < 1e-9 && RSPEC.camber_deg.tol_deg === 0.5 &&
   Math.abs(RSPEC.toe_deg.target_deg) < 1e-9 && RSPEC.toe_deg.tol_deg === 0.5 &&
   Math.abs(RSPEC.thrust_deg.target_deg) < 1e-9 && RSPEC.thrust_deg.tol_deg === 0.25,
  '后桥公差：外倾 / 前束 ±0.5°，推进角 ±0.25°');
ok(badAll(R).length === 0, '后视首帧无非法颜色 / NaN');

const rmain = main.ops.slice(R0s);
const rpal = rs.PAL;
ok(rs.RANGE.join(',') === '-200,200' && rs.RSTOCK.join(',') === '-110.4,106.6' &&
   rs.rearRailGeom === undefined && rs.rrelY === undefined &&
   typeof rs.setRearSide === 'function',
  '后悬架行程带 ±200 mm，原厂行程 −110.4..+106.6，画布内不再画滑轨');
ok(hpCount(rmain) === 14, '后视 14 个硬点各画一个小圆圈: ' + hpCount(rmain));
ok(rs.cam.area.x === 8 && rs.cam.area.w === rs.W - 16 &&
   rs.cam.area.y === 8 && rs.cam.area.h === rs.H - 16,
  '后视相机占满整块画布（左右行程条已是 DOM 控件）');
ok(!hasText(rmain, '左轮行程') && !hasText(rmain, '右轮行程') &&
   !rmain.some((o) => o.type === 'fill' && o.path.length === 1 && o.path[0].r === 13),
  '后视画布不再画滑轨标题与拇指');

/* 切到后悬架时画布列宽从 298 缩到 248：重新量取尺寸并整幅 resize */
const oldW = rs.W;
LAYOUT['#stage'].width = 248;
R._syncLayout();
ok(rs.W === 248 && rs.H === 254 && rs.cam.area.x === 8 && rs.cam.area.w === 232 &&
   nodes['#stage'].node.width === 620,
  '后悬架画布按 248px 列宽 resize: W=' + rs.W + ' / 后备宽 ' + nodes['#stage'].node.width);
LAYOUT['#stage'].width = oldW;
R._syncLayout();
ok(rs.W === oldW && rs.cam.area.w === oldW - 16, '恢复列宽后画布同步放大');
ok(hasText(rmain, /^后桥横向位移 0\.0 mm（原位）$/) &&
   !hasText(rmain, /^左外倾 /) && !hasText(rmain, /^右外倾 /),
  '后视默认标出后桥横向位移，不再画外倾楔形');
const rro = R.data.roCells;
ok(R.data.roCols === 3 && rro.length === 6 &&
   rro.map((c) => c.label).join('/') === '左轮外倾/右轮外倾/左轮前束/右轮前束/后桥推进角/轮距',
  '后视读数条六项标签齐备（3 列 × 2 行）');
ok(rro.slice(0, 5).every((c, i) => c.value === [rp0.camberL, rp0.camberR, rp0.toeL, rp0.toeR, rp0.thrust][i]
    .toFixed(2) + '°') && rro[5].value === rp0.track.toFixed(1) + 'mm',
  '读数条数值格式 0.00° / 1610.0mm');
ok(rro.slice(0, 5).every((c) => c.tone === 'good' && /^[+−]\d+′$/.test(c.delta)) &&
   rro[5].delta === '+0.0mm' && rro[5].tone === 'dim',
  '五个角度差值以 ′ 计并落在公差内显 good 色，轮距差 +0.0mm: ' + rro.map((c) => c.delta).join(' '));
ok(rs._liveBox === undefined, '后视读数不再画在画布上');

const rpOps = plotCanvas.ctx.rec.ops.slice(R0p);
ok(R._cell && R._cell.w === 348 && R._cell.h === 184 &&
   plotCanvas.ctx.rec.bad.length === 0, '后视曲线画布 348×184，无非法颜色 / NaN');
ok(hasText(rpOps, '压缩') && hasText(rpOps, '拉伸') &&
   rpOps.filter((o) => o.type === 'stroke' && o.path.length === 81).length >= 1,
  '后视曲线图坐标轴标注与 81 点后桥横向位移曲线齐备');
const rplot = R._plots;
const rpose0 = rs.pose();
const dc = rplot.data('rear_camber', rpose0);
ok(dc.curves.length === 2 && dc.curves[0].col === PAL.accent && !dc.curves[0].dash &&
   dc.curves[1].col === PAL.alt && !dc.curves[1].dash &&
   dc.curves.every((cv) => cv.xs.length === 81),
  '后视外倾图：左右轮各一条 81 点实线');
ok(dc.band && Math.abs(dc.band.lo + 0.5) < 1e-9 && Math.abs(dc.band.hi - 0.5) < 1e-9 &&
   Math.abs(dc.band.target) < 1e-9, '后视外倾容差带 ±0.5°（目标 0°）');
ok(dc.highlights.length === 2 && dc.highlights[0].col === PAL.accent &&
   dc.highlights[1].col === PAL.alt && !dc.highlights[0].hollow &&
   !dc.highlights[1].hollow && dc.delta === null,
  '后视外倾高亮左右轮外倾且无差值签');
const dl = rplot.data('rear_lateral', rpose0);
ok(dl.curves.length === 1 && dl.curves[0].xs.length === 81 && dl.band === null &&
   dl.highlights.length === 1 && dl.delta === null,
  '后桥横向位移：单条 81 点曲线、无公差带');
const dth = rplot.data('rear_thrust', rpose0);
ok(dth.curves.length === 1 && dth.curves[0].xs.length === 81 && dth.band &&
   Math.abs(dth.band.lo + 0.25) < 1e-9 && Math.abs(dth.band.hi - 0.25) < 1e-9 &&
   dth.highlights.length === 1, '后桥推进角：单条曲线、±0.25° 容差带');
const das = rplot.data('anti_squat_pct', rpose0);
ok(das.curves.length === 1 && das.curves[0].xs.length === 81 &&
   das.curves[0].xs.every((v) => isFinite(v)) && das.band === null,
  '抗抬头：81 点有限序列、无公差带');
const rr = rplot.rearSeries();
ok(['d', 't', 'camber', 'camberR', 'thrust', 'lateral', 'longitudinal', 'antiSquat']
  .every((k) => Array.isArray(rr[k]) && rr[k].length === 81) &&
   rr.antiSquat.every((v) => isFinite(v)), '后桥序列 8 组各 81 点、抗抬头无奇异值');
near(rs.rearAntiSquat(rs.axle.solve(0, 0)), 66.2, 0.5, '后桥静态抗抬头约 66%');

onBar(R, 'touchstart', barYOf(R, 60, 'L'), true, 'L');
ok(R.data.barOn === true && R.data.barOnR === false, '按左行程条高亮左侧');
near(rs.tL, 63.5, 0.01, '按左行程条左轮点按吸附 0.5″ 刻度 +63.5 mm');
near(rs.tR, 0, 1e-9, '按左行程条不动右轮');
ok(R.data.travelText === '+63.5 mm' && Math.abs(R.data.travelPct - 80.14) < 0.011 &&
   R.data.travelTextR === '0.0 mm' && Math.abs(R.data.travelPctR - 50.88) < 0.011,
  '左行程条读数 +63.5 mm / 80.14%，右条不动');
onBar(R, 'touchmove', barYOf(R, 20, 'L'), true, 'L');
near(rs.tL, 20, 0.01, '左行程条拖动到 +20 mm');
near(rs.tR, 0, 1e-9, '拖左行程条不动右轮');
onBar(R, 'touchend', barYOf(R, 20, 'L'), true, 'L');
ok(R.data.barOn === false && R.data.barOnR === false, '左行程条抬手高亮清除');
near(rs.tL, 20, 0.01, '左行程条抬手位置保持 +20 mm');
rs.setRear(0, 0);
R.syncTravel(true);

onBar(R, 'touchstart', barYOf(R, -40, 'R'), true, 'R');
ok(R.data.barOnR === true && R.data.barOn === false, '按右行程条高亮右侧');
near(rs.tR, -38.1, 0.01, '按右行程条右轮点按吸附 0.5″ 刻度 −38.1 mm');
near(rs.tL, 0, 1e-9, '按右行程条不动左轮');
ok(R.data.travelTextR === '−38.1 mm' && Math.abs(R.data.travelPctR - 33.32) < 0.011 &&
   R.data.travelText === '0.0 mm' && Math.abs(R.data.travelPct - 50.88) < 0.011,
  '右行程条读数 −38.1 mm / 33.32%，左条不动');
onBar(R, 'touchmove', barYOf(R, 25, 'R'), true, 'R');
near(rs.tR, 25, 0.01, '右行程条拖动到 +25 mm');
near(rs.tL, 0, 1e-9, '拖右行程条不动左轮');
onBar(R, 'touchend', barYOf(R, 25, 'R'), true, 'R');
ok(R.data.barOnR === false && R.data.barOn === false, '右行程条抬手高亮清除');
near(rs.tR, 25, 0.01, '右行程条抬手位置保持 +25 mm');
rs.setRear(0, 0);
R.syncTravel(true);

const rpA = rs.pose();
const wA = [rs.proj(rpA.wheelL), rs.proj(rpA.wheelR)];
const press = wA.find((q) => q[0] > 0 && q[0] < rs.W);
ok(!!press && rs.rearWheelAt(press[0], press[1]),
  '后视轮胎投影落在画布内且可命中');
onStageOf(R, 'touchstart', press[0], press[1]);
ok(rs._drag && rs._drag.mode === 'wheel' && rs._drag.susp === 'rear',
  '按在车轮上识别为后桥整体拖曳');
const expD = Math.max(-200, Math.min(200, 20 / rs.cam.px));
onStageOf(R, 'touchmove', press[0], press[1] - 20);
near(rs.tL, expD, 0.1, '后桥上移 20px → 左右轮同步移动');
near(rs.tR, expD, 0.1, '后桥上移 20px → 右轮同步同量');
onStageOf(R, 'touchend', press[0], press[1] - 20);
ok(rs._drag === null, '后桥拖曳抬手结束');
rs.setRear(0, 0);

const RpPre = plotCanvas.ctx.rec.ops.length;
R.onHeight(ev2(8));
ok(R.data.heightIdx === 8 && R.data.heightLabel === '升高2.5寸' && R.data.modOn === true,
  '后悬架升高 2.5″ 档位');
near(rs.staticRel, -63.5, 1e-9, '后悬架静态位置 −63.5 mm');
near(rs.tL, -63.5, 0.05, '后桥整体移到静态位置 (tL)');
near(rs.tR, -63.5, 0.05, '后桥整体移到静态位置 (tR)');
ok(R.data.travelText === '−63.5 mm' && R.data.travelTextR === '−63.5 mm' &&
   Math.abs(R.data.travelPct - 21.61) < 0.011 && Math.abs(R.data.travelPctR - 21.61) < 0.011 &&
   Math.abs(R.data.staticPct - 21.61) < 0.011, '后悬架高度档位同步左右行程条 21.61%');
const dLatM = rplot.data('rear_lateral', rs.pose());
ok(dLatM.curves.length === 2 && dLatM.curves[0].col === PAL.accent &&
   !dLatM.curves[0].dash && dLatM.curves[1].col === PAL.alt &&
   dLatM.curves[1].dash === true && dLatM.curves[1].yShift === -63.5 &&
   dLatM.highlights.length === 2 && dLatM.highlights[0].col === PAL.alt &&
   !dLatM.highlights[0].hollow && dLatM.highlights[1].hollow === true &&
   dLatM.delta && isFinite(dLatM.delta.value),
  '后悬架改装后：原厂实线 + 改装虚线平移 + 空/实高亮点与差值');
const rHMod = plotOpsFrom(RpPre);
ok(rHMod.some((o) => o.type === 'text' && /^横移差 [+−]\d+\.\d+mm$/.test(o.text)),
  '后曲线卡签出横移差: ' + ((rHMod.find((o) => o.type === 'text' && /^横移差 /.test(o.text)) || {}).text || ''));
R.onHeight(ev2(3));
ok(R.data.heightIdx === 3 && R.data.heightLabel === '原厂' && R.data.modOn === false &&
   Math.abs(rs.tL) < 1e-9 && Math.abs(rs.tR) < 1e-9 && R.data.travelText === '0.0 mm' &&
   R.data.travelTextR === '0.0 mm' && Math.abs(R.data.travelPctR - 50.88) < 0.011 &&
   Math.abs(R.data.staticPct - 50.88) < 0.011, '后悬架回到原厂高度');
ok(badAll(R).length === 0, '后悬架高度改装绘制无非法颜色 / NaN');

const mSide0 = main.ops.length, pSide0 = plotCanvas.ctx.rec.ops.length;
R.pickView(ev({ v: 'side' }));
ok(R.data.view === 'side' &&
   R.data.chartKeys.join('/') === 'rear_longitudinal/anti_squat_pct' &&
   R.data.chartName === '后桥纵向位移' && R.data.chartN === 2 &&
   rs.mark === 'rear_longitudinal' &&
   R.data.pagerPrev === '后视·后桥横向位移' && R.data.pagerNext === '抗抬头',
  '后侧视两张图：后桥纵向位移 / 抗抬头');
ok(hasText(stageOpsFrom(mSide0), '后桥纵向位移 0.0 mm（原位）'),
  '侧视原位标出后桥纵向位移 0.0 mm（原位）');
ok(plotOpsFrom(pSide0).some((o) => o.type === 'stroke' && o.path.length === 81 &&
   o.style === PAL.accent), '后侧视曲线 81 点实线');

const mTop0 = main.ops.length;
R.pickView(ev({ v: 'top' }));
ok(R.data.view === 'top' && R.data.chartKeys.join('/') === 'rear_thrust' &&
   R.data.chartName === '后桥推进角' && R.data.chartN === 1 && rs.mark === 'rear_thrust' &&
   R.data.pagerPrev === '侧视·抗抬头' && R.data.pagerNext === '后视·后桥横向位移',
  '后俯视一张图：后桥推进角');
const topBack = stageOpsFrom(mTop0);
ok(topBack.some((o) => o.type === 'text' && /^后桥推进角 [+−]\d+\.\d\d°（放大 10×）$/.test(o.text)) &&
   hasText(topBack, '车辆前进方向'), '俯视标出后桥推进角楔形与车辆前进方向');

const mFr0 = main.ops.length, pFr0 = plotCanvas.ctx.rec.ops.length;
R.pickView(ev({ v: 'front' }));
ok(R.data.view === 'front' && R.data.chartKeys.join('/') === 'rear_lateral' &&
   R.data.chartName === '后桥横向位移' && R.data.chartN === 1 &&
   rs.mark === 'rear_lateral' && plotCanvas.ctx.rec.ops.length > pFr0,
  '后视切回：恢复一张图并重绘');
ok(hasText(stageOpsFrom(mFr0), /^后桥横向位移 0\.0 mm（原位）$/), '切回后视重新标出后桥横向位移');

R.openHelp();
ok(R.data.sheet === 'help' && R.data.helpTitle === '后桥横向位移' &&
   R.data.helpIntro.includes('后桥') && R.data.helpHigh.length > 0 &&
   R.data.helpLow.length > 0, '后视图表 ? 说明使用后桥横移文案');
R.closeSheet();
ok(R.data.sheet === '', '关闭后视说明');
ok(badAll(R).length === 0, '后悬架全程无非法颜色 / NaN');
R.onUnload();

/* ------------------------------------------ step nine: deep links / share */
console.log('\n--- ⑨ 深链接、分享与切换悬架');
const DL = makePage({ v: 'side', lift: '2.0', lca: '1', sf: '15', sr: '-15',
                      uca: '1', uf: '20', ur: '-20' });
const ds = DL.stage;
ok(DL.data.ready === true && DL.data.theme === 'gold' && DL.data.susp === 'front' &&
   DL.data.view === 'side', '深链接：金主题 / 前悬架 / 侧视');
ok(DL.data.chartKeys.join('/') === 'caster_deg/caster_gain/trail_mm/long_scrub_mm/anti_dive_pct' &&
   DL.data.chartName === '主销后倾' && DL.data.chartN === 5 && ds.mark === 'caster_deg',
  '深链接侧视五张图并标注 caster_deg');
ok(DL.data.heightIdx === 7 && DL.data.heightLabel === '升高2.0寸' && DL.data.modOn === true,
  '?lift=2.0 恢复高度档位');
near(ds.staticRel, -50.8, 1e-9, '深链接静态位置 −50.8 mm');
ok(DL.data.travelText === '−50.8 mm' && Math.abs(DL.data.travelPct - 25.46) < 0.011 &&
   Math.abs(DL.data.staticPct - 25.46) < 0.011 && DL.data.zeroPct === 50.24,
  '深链接行程条读数 25.46%');
ok(DL.data.lcaOn === true && ds.lcaOn === true && DL.data.adjMinF === -20 &&
   DL.data.adjMaxF === 20 && DL.data.adjMinR === -20 && DL.data.adjMaxR === 20 &&
   DL.data.adjFr === '±20 mm' && DL.data.adjRr === '±20 mm',
  '?lca=1 恢复下支臂扩程与标签');
ok(DL.data.ucaOn === true && ds.ucaOn === true && DL.data.adjULim === '±20 mm' &&
   DL.data.adjMinU === -20 && DL.data.adjMaxU === 20, '?uca=1 恢复上支臂可调');
ok(DL.data.adjF === 15 && DL.data.adjR === -15 && DL.data.adjUF === 20 &&
   DL.data.adjUR === -20, '深链接四滑块位置恢复');
ok(DL.data.adjFv === '+15.00 mm' && DL.data.adjRv === '−15.00 mm' &&
   DL.data.adjUFv === '+20.00 mm' && DL.data.adjURv === '−20.00 mm', '深链接四滑块读数');
ok(ds.sf === 15 && ds.sr === -15 && ds.uf === 20 && ds.ur === -20, '舞台安装位与深链接一致');
near(ds.rel(), -50.8, 0.05, '深链接四滑块 + 2.0″ 行程');
const upd = ds.solve(ds.th);
const wd = new G_WB.Wishbone(G, { front: 15, rear: -15 }, { front: 20, rear: -20 })
  .solveWheelHeight(G.spec_pose.wheel_centre[2] - 50.8);
near(upd.sai, wd.sai, 0.001, '深链接四滑块姿态复现主销内倾');
near(upd.caster, wd.caster, 0.001, '深链接四滑块姿态复现主销后倾');
const wantQ = 'v=side&theme=gold&lift=2.0&lca=1&sf=15.00&sr=-15.00&uca=1&uf=20.00&ur=-20.00';
ok(DL.shareQuery() === wantQ, 'shareQuery 还原完整改装状态: ' + DL.shareQuery());
const sm = DL.onShareAppMessage();
ok(sm.title === '悬架改装计算器 · 坦克300 改装后四轮定位怎么变' &&
   sm.path === '/pages/index/index?' + wantQ, '分享给好友标题与路径');
const stl = DL.onShareTimeline();
ok(stl.title === '悬架改装计算器' && stl.query === wantQ, '分享到朋友圈标题与查询串');
DL.onUnload();

const CL = makePage({ lca: '1', sf: '99', sr: '-99', uca: '1', uf: '99', ur: '-99' });
ok(CL.stage.sf === 20 && CL.stage.sr === -20 && CL.stage.uf === 20 &&
   CL.stage.ur === -20, '超界深链接夹到 ±20 mm');
ok(CL.data.adjFv === '+20.00 mm' && CL.data.adjRv === '−20.00 mm' &&
   CL.data.adjUFv === '+20.00 mm' && CL.data.adjURv === '−20.00 mm' &&
   CL.data.adjULim === '±20 mm', '四滑块夹紧值同步到读数');
CL.onUnload();

const NF = makePage({ sf: '15', sr: '-15' });
ok(NF.data.lcaOn === false && Math.abs(NF.stage.sf - 9.39) < 1e-9 &&
   Math.abs(NF.stage.sr + 9.26) < 1e-9, '无 lca=1 时 ?sf/?sr 夹回原厂孔位 ±9.39 / ±9.26 mm');
ok(NF.data.adjMinF === -9.39 && NF.data.adjMaxF === 9.39 && NF.data.adjMinR === -9.26 &&
   NF.data.adjMaxR === 9.26 && NF.data.adjFr === '±9.39 mm' && NF.data.adjRr === '±9.26 mm' &&
   NF.data.adjFv === '+9.39 mm' && NF.data.adjRv === '−9.26 mm' && NF.data.modOn === true,
  '无 lca=1 时下支臂保持原厂范围、标签与读数');
NF.onUnload();

const U0 = makePage({ uca: '1' });
ok(U0.data.ucaOn === true && U0.stage.ucaOn === true && U0.stage.uf === 0 &&
   U0.stage.ur === 0 && U0.data.adjULim === '±20 mm' && U0.data.modOn === false &&
   U0.data.adjUFv === '+0.00 mm', '?uca=1 单独出现时勾选但保持 0 位');
U0.onUnload();

const UCL = makePage({ uca: '1', uf: '20', ur: '20', lift: '2.0' });
near(UCL.stage.rel(), -50.8, 0.05, '深链接上支臂 + 2.0″ 行程');
const upd2 = UCL.stage.solve(UCL.stage.th);
near(upd2.sai, 15.0586, 0.01, '深链接上支臂姿态复现主销内倾');
near(upd2.caster, 2.0585, 0.01, '深链接上支臂姿态复现主销后倾');
near(upd2.camber, -0.4334, 0.01, '深链接上支臂姿态复现前轮外倾');
near(upd2.toe, -0.4473, 0.01, '深链接上支臂姿态复现前轮前束');
UCL.onUnload();

const IV = makePage({ v: 'iso' });
ok(IV.data.view === 'front' && IV.stage.view === 'front' && IV.stage.mark === 'sai_deg' &&
   IV.data.chartKeys.length === 8, '?v=iso 无效视角退回前视');
IV.onUnload();

const RGm = makePage({ susp: 'rear', v: 'top', theme: 'green' });
ok(RGm.data.theme === 'green' && RGm.data.night === false &&
   RGm.data.accent === GPAL.accent && RGm.data.view === 'top',
  '深链接：绿色主题 + 后悬架俯视');
ok(RGm.data.chartKeys.join('/') === 'rear_thrust' &&
   RGm.data.chartName === '后桥推进角' && RGm.data.zeroPct === 50.88,
  '深链接后悬架俯视图表与零位 50.88%');
ok(RGm.shareQuery() === 'v=top&theme=green&susp=rear',
  '后悬架分享查询串: ' + RGm.shareQuery());
ok(RGm.stage.PAL.alt === GPAL.alt && badAll(RGm).length === 0,
  '后悬架绿色主题配色正确且无非法颜色');
RGm.onUnload();

const SW = makePage({});
const sws = SW.stage;
const mSw0 = main.ops.length;
/* 模拟原生画布层：切悬架时卸载再挂载，节点换成新的 */
const swOrig = nodes['#stage'];
const swNew = makeCanvas();
swNew.node = swNew;
nodes['#stage'] = swNew;
const swOffLog = [];
const swSet = SW.setData;
SW.setData = function (d, cb) {
  if (d && Object.prototype.hasOwnProperty.call(d, 'stageOff')) swOffLog.push(d.stageOff);
  return swSet.call(SW, d, cb);
};
LAYOUT['#stage'].width = 248;
SW.pickSusp(ev({ a: 'rear' }));
ok(swOffLog.join(',') === 'true,false' && SW.data.stageOff === false &&
   sws.o.canvas === swNew && SW.node === swNew && sws.W === 248 &&
   swNew.width === 620 && swNew.height === 635,
  '切悬架先 stageOff 卸载画布、再挂载并重绑 Stage：按 248 列宽落到新节点');
ok(SW.data.susp === 'rear' && sws.susp === 'rear' &&
   SW.data.viewOpts.map((o) => o.label).join('/') === '后视/侧视/俯视',
  'pickSusp 切到后悬架并换视角文案');
ok(SW.data.chartKeys.join('/') === 'rear_lateral' &&
   SW.data.chartName === '后桥横向位移' && SW.data.chartN === 1 &&
   sws.mark === 'rear_lateral', '切后悬架后图表重置为后视首图');
ok(Math.abs(SW.data.travelPct - 50.88) < 0.011 && Math.abs(SW.data.travelPctR - 50.88) < 0.011 &&
   SW.data.travelText === '0.0 mm' && SW.data.travelTextR === '0.0 mm' &&
   !!SW._barRectR, '切后悬架左右行程条同步到后桥行程带');
const swRearOps = swNew.ctx.rec.ops.slice();
ok(hpCount(swRearOps) === 14,
  '切换后画布画出后桥 14 个硬点圆圈: ' + hpCount(swRearOps));
ok(hasText(swRearOps, /^后桥横向位移 0\.0 mm（原位）$/) &&
   !hasText(swRearOps, '左轮行程') && !hasText(swRearOps, '右轮行程'),
  '切换后标出后桥横向位移，不再画滑轨');
nodes['#stage'] = swOrig;
LAYOUT['#stage'].width = 298;
const mSw1 = main.ops.length, pSw1 = plotCanvas.ctx.rec.ops.length;
SW.pickSusp(ev({ a: 'rear' }));
ok(main.ops.length === mSw1 && plotCanvas.ctx.rec.ops.length === pSw1,
  '重复选当前悬架不重绘');
SW.pickSusp(ev({ a: 'front' }));
ok(sws.o.canvas === swOrig && SW.node === swOrig && sws.W === 298 &&
   SW.data.susp === 'front' && sws.susp === 'front' &&
   SW.data.viewOpts.map((o) => o.label).join('/') === '前视/侧视/俯视',
  '切回前悬架并重绑原节点（298 列宽），恢复视角文案');
ok(SW.data.chartKeys.join('/') === WIN_KEYS.join('/') && SW.data.chartName === '主销内倾' &&
   sws.mark === 'sai_deg', '切回前悬架图表重置为前视首图');
ok(SW.shareQuery().indexOf('susp=rear') < 0 &&
   SW.shareQuery().indexOf('v=front&theme=gold') === 0,
  '切回前悬架后分享串不再带 susp=rear');
ok(Math.abs(SW.data.travelPct - 50.24) < 0.011 && Math.abs(SW.data.travelPctR - 50.24) < 0.011 &&
   SW.data.travelText === '0.0 mm' && SW.data.travelTextR === '0.0 mm',
  '切回前悬架行程条同步到前悬架行程带');
ok(hasText(main.ops.slice(mSw1), /^主销内倾 \d+\.\d\d°$/),
  '切回前悬架画布标出主销内倾');
SW.onUnload();

/* ------------------------------------------- step ten: window resize */
console.log('\n--- ⑩ 窗口尺寸变化：弹性布局、画布重建与陈旧矩形');
const realTimeout = global.setTimeout;
global.setTimeout = function (fn) { fn(); return 0; };
function setWin(w) { winState = Object.assign({}, w, { safeArea: { bottom: w.safeArea.bottom } }); }

const RM = makePage({});
ok(RM.data.plotAlt === false && RM.data.stageH === 254 && RM.data.chartH === 184 &&
   RM.data.tab === 0, '默认 390×844：stage 254 / chart 184 / plotA');
const mRm0 = main.ops.length, pRm0 = plotCanvas.ctx.rec.ops.length;
setWin(WIN_SMALL);
RM.remeasure();
ok(RM.data.statusH === 24 && RM.data.headH === 64 && RM.data.headRight === 76 &&
   RM.data.stageH === 210 && RM.data.chartH === 144 && RM.data.devH === 182,
  '360×720：状态栏 24 / 头部 64 / 舞台 210 / 曲线 144 / 空态 182');
ok(64 + 8 + 62 + 8 + (120 + 210) + 8 + (88 + 144) + 8 + 0 === 720,
  '一屏预算之和恰好等于窗口高度 720');
ok(RM.data.plotAlt === true && main.ops.length > mRm0 &&
   plotCanvas.ctx.rec.ops.length > pRm0, '重算后换用另一张曲线画布并全量重绘');
ok(nodes['#stage'].height === 420 && plotCanvas.height === 288 &&
   nodes['#stage'].width === 596 && plotCanvas.width === 696 &&
   RM.stage.H === 210 && RM._cell.h === 144 && RM._plotRect.height === 144,
  '画布后备存储按新高度重建：stage 596×420 / plot 696×288（dpr 2）');
ok(badAll(RM).length === 0, '小窗重算后无非法颜色 / NaN');

setWin(WIN_DEF);
RM.remeasure();
ok(RM.data.stageH === 254 && RM.data.chartH === 184 && RM.data.devH === 222 &&
   RM.data.headH === 70 && RM.data.statusH === 30 && RM.data.headRight === 106 &&
   RM.data.plotAlt === false, '恢复 390×844：版式回到 254 / 184 / 222');
ok(nodes['#stage'].height === 635 && plotCanvas.height === 460 &&
   RM.stage.H === 254 && RM._cell.h === 184,
  '恢复后画布后备存储 745×635 / 870×460（dpr 2.5）');

const RM2 = makePage({});
const realSetData = RM2.setData;
RM2.setData = function (d, cb) {
  const own = !!(d && Object.prototype.hasOwnProperty.call(d, 'chartH'));
  const oldH = LAYOUT['#plotA'].height;
  realSetData.call(RM2, d, null);
  if (own) { LAYOUT['#plotA'].height = oldH; LAYOUT['#plotB'].height = oldH; }
  if (cb) cb();
};
const pStale0 = plotCanvas.ctx.rec.ops.length;
setWin(WIN_SMALL);
RM2.remeasure();
ok(RM2.data.chartH === 144 && RM2._plotRect.height === 184,
  '原生层矩形滞后（仍报 184）：布局高度已是 144');
ok(RM2._cell.h === 144 && plotCanvas.height === 288,
  '画布后备高度跟随已提交的 chartH 144，而不是陈旧矩形');
const staleOps = plotOpsFrom(pStale0);
ok(staleOps.length > 0 &&
   staleOps.filter((o) => o.type === 'text').every((o) => o.y >= 0 && o.y <= 144) &&
   staleOps.filter((o) => o.type === 'rect').every((o) => o.y >= 0 && o.y + o.h <= 144 + 0.01) &&
   badAll(RM2).length === 0,
  '陈旧矩形条件下曲线图所有文字 / 色带都落在 144px 画布内');
resetLayout();
setWin(WIN_DEF);
global.setTimeout = realTimeout;
RM2.onUnload();
RM.onUnload();

console.log('\n' + (fails ? fails + ' 项失败' : '全部通过 · 主包 dist/ 就绪'));
process.exit(fails ? 1 : 0);
