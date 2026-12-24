/* Headless boot + paint check for the mini program: a recording canvas and a wx stub, no devtools.
   Run: node test-mp.js          (after python build.py)
   Why it exists: the drawing is the product, and none of it can be eyeballed from here. The stub
   lets the same assertions test-app.js makes against the web page run against dist/, and the
   angles are checked against the frozen GEO.lifts table so a silent porting error shows up as a
   number being wrong rather than a picture looking roughly right.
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
const PLOT_LAYOUT = { width: 364, height: 524, left: 13, top: 700 };
const LAYOUT = {
  '#stage': { width: 364, height: 455, left: 13, top: 132 },
  '#plot': PLOT_LAYOUT, '#plotA': PLOT_LAYOUT, '#plotB': PLOT_LAYOUT
};
const plotCanvas = makeCanvas();
const nodes = { '#stage': makeCanvas(), '#plot': plotCanvas, '#plotA': plotCanvas, '#plotB': plotCanvas };
const store = {};
const calls = { nav: [], toast: [], sel: [] };
/* MP_NO_SOFT=1 假装基础库低于 2.16.1（没有 wx.createOffscreenCanvas）：灰模就不再走低分辨率层，
   直接以全密度画进主画布。这条分支真机上会走到，所以值得在无头环境里跑一遍。 */
const NO_SOFT = !!process.env.MP_NO_SOFT;

global.wx = {
  getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3,
                          screenHeight: 844, safeArea: { bottom: 810 } }),
  getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3 }),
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
      select: (s) => { items.push(s); calls.sel.push(s); return q; },
      fields: () => q,
      boundingClientRect: () => q,
      exec: (cb) => cb(items.map((s) => Object.assign({ node: nodes[s].node }, LAYOUT[s])))
    };
    return q;
  }
};
Object.keys(nodes).forEach((k) => { nodes[k].node = nodes[k]; });

let cfg = null;
global.Page = (c) => { cfg = c; };
global.App = () => {};
global.getApp = () => ({ globalData: {} });

require(p.join(DIST, 'pages', 'index', 'index.js'));

/* ----------------------------------------------------------------- driver */
function touch(type, pts) {
  return { type, touches: pts.map(at), changedTouches: pts.map(at) };
}
function at(pt) { return { clientX: pt.x, clientY: pt.y, pageX: pt.x, pageY: pt.y }; }
/** Canvas-local coordinates in, viewport coordinates out - the host subtracts the rect.
    页面滚动后画布的视口位置随之上移，所以触点也要按滚过的量搬一次（真机上的手指就是这个位置）。 */
function onStage(type, x, y, noFlush) {
  const r = LAYOUT['#stage'];
  const dy = (page._scroll || 0) - (page._scrollAt || 0);
  page.onTouch(touch(type, [{ x: x + r.left, y: y + r.top - dy }]));
  if (type === 'touchmove' && !noFlush) nodes['#stage'].flushRaf();
}
function onPlotOf(pg, x, y) {
  const r = pg._plotRect;
  const dy = (pg._scroll || 0) - (pg._plotScrollAt || 0);
  pg.onPlotTouch(touch('touchstart', [{ x: x + r.left, y: y + r.top - dy }]));
}
function pill(i) { return page.stage._pills[i]; }

const page = Object.create(null);
Object.keys(cfg).forEach((k) => { page[k] = cfg[k]; });
page.data = JSON.parse(JSON.stringify(cfg.data));
page.setData = function (d, cb) {
  if (d && Object.prototype.hasOwnProperty.call(d, 'chartH')) LAYOUT['#plot'].height = d.chartH;
  Object.keys(d || {}).forEach((k) => {
    const parts = k.split('.');
    let o = page.data;
    while (parts.length > 1) o = o[parts.shift()];
    o[parts[0]] = d[k];
  });
  if (cb) cb();
};

/* --------------------------------------------------------------- step one */
console.log('\n--- ① 静态渲染（factory 姿态，无交互）');
const initStageH = cfg.data.stageH, initCar = cfg.data.carName;
page.onLoad({});
ok(initCar !== '' && cfg.data.yearNames.length > 0, '首帧 data 已带车型与年款（版式启动后不再跳动）');
ok(initStageH >= 330 && page.data.stageH === initStageH, '首帧 stageH 即终值 ' + initStageH + 'px');
ok(page.data.err === '', 'onLoad 未报错');
page.onReady();

const stage = page.stage, main = nodes['#stage'].ctx.rec;
ok(!!stage, 'Stage 已构造');
ok(stage.asm && stage.asm.faces > 0, '软件光栅画出了三角面: ' + stage.asm.faces + ' faces / ' +
  stage.asm.runs + ' fills');
/* 灰模走离屏层时，主画布上的 fill 只有 overlay、标尺和读数；不走时灰模自己就是主画布的内容。 */
ok(main.fills > (NO_SOFT ? 1000 : 10), '主画布矢量层填充次数 ' + main.fills);
ok(main.blits === (NO_SOFT ? 0 : 1),
  (NO_SOFT ? '无离屏层：灰模直接画在主画布，blit ' : '灰模经离屏层放大贴回: blit ') + main.blits + ' 次');
ok(main.bad.length === 0, '无非法颜色 / NaN 坐标' + (main.bad.length ? ': ' + main.bad.slice(0, 4) : ''));
ok(main.texts >= 8, '读数已绘入画布: ' + main.texts + ' 段文字');
const area = stage.cam.area;
ok(area.x > 0 && area.y > 0 && area.x + area.w < 364 && area.y + area.h < 455,
  '取景区落在画布内 ' + [area.x, area.y, area.w, area.h].map((v) => v.toFixed(0)).join(','));
near(stage.rel(), 0, 0.6, 'factory 姿态轮心行程 ≈ 0');

/* 窄屏机器（320 逻辑宽，画布约 270）：两个悬浮层都不许被画布边缘切掉。 */
stage.resize(270, 330, 2);
const nb = stage._liveBox, nv = stage._viewBox;
ok(nb && nb.x + nb.w <= 270 && nv && nv.x >= stage.RAIL && nv.x + nv.w <= 270,
  '270px 宽下读数框 ' + (nb || {}).w.toFixed(0) + 'px / 开关 ' + (nv || {}).w.toFixed(0) + 'px 均在画布内');
ok(nb.cw < 62, '窄屏自动收窄了读数列宽 ' + nb.cw.toFixed(1));
stage.resize(364, 455, 2.5);

const G = require(p.join(DIST, 'engine', 'geometry.js'));
const t0 = Date.now();
page.paintCharts(true);
ok(Date.now() - t0 < 60, '一次全量重绘 ' + (Date.now() - t0) + 'ms（含 121 点曲线）');

/* -------------------------------------------------------------- step two */
console.log('\n--- ② 触摸拖动');
const g = stage.railGeom();
const before = stage.rel();
onStage('touchstart', g.x, stage.relY(g, -60));
ok(stage._drag && stage._drag.mode === 'rail', '轨道区按下识别为 rail');
onStage('touchmove', g.x, stage.relY(g, -100));
near(stage.rel(), -100, 1.5, '拖到 -100mm 处求解成功');
onStage('touchmove', g.x, stage.relY(g, -400));
near(stage.rel(), stage.REL_DROP, 0.6, '拖出下界停在 ' + stage.REL_DROP.toFixed(1) + 'mm');
onStage('touchmove', g.x, stage.relY(g, 400));
near(stage.rel(), stage.REL_BUMP, 0.6, '拖出上界停在 ' + stage.REL_BUMP.toFixed(1) + 'mm');
onStage('touchend', g.x, stage.relY(g, -80));
ok(stage.dragging === false, '抬手后恢复高精度三角剔除');
near(stage.rel(), -80, 1.5, '抬手位置即读数位置');

/* 车轮拖动的命中区只在轮胎附近：按在模型区空白处不进入拖动，按在胎面上才拖得动。 */
const wc = stage.wheelCircle();
const farX = stage.RAIL + 24, farY = 60;
ok(!stage.wheelAt(farX, farY), '远离轮胎的模型区不算命中：(' + farX + ',' + farY + ') 轮心 ' +
  wc.x.map((v) => v.toFixed(0)).join(',') + ' r' + wc.r.toFixed(0));
const rFar = stage.rel();
onStage('touchstart', farX, farY);
ok(stage._drag === null && stage.dragging === false, '车轮以外按下不进入拖动');
onStage('touchmove', farX, farY - 30);
near(stage.rel(), rFar, 1e-6, '车轮以外滑动不改行程');
onStage('touchend', farX, farY - 30);

onStage('touchstart', wc.x[0], wc.x[1]);
ok(stage._drag && stage._drag.mode === 'wheel', '轮胎上按下识别为 wheel');
const th = stage.th, r0 = stage.rel(), px = stage.cam.px;
onStage('touchmove', wc.x[0], wc.x[1] - 40);
ok(Math.abs(stage.th - th) > 1e-4, '拖动车轮改变了下臂角度');
near(stage.rel(), r0 + 40 / g.pmm, 0.1, '车轮上的轮心随手指上移 40px 即抬高对应毫米数');
onStage('touchend', wc.x[0], wc.x[1] - 40);

/* 高频 touchmove 合并到每帧一次：连续三个事件只保留最新触点，且中间不重画。 */
const g2 = stage.railGeom();
const rBase = stage.rel();
onStage('touchstart', g2.x, stage.relY(g2, rBase));
const mv0 = nodes['#stage'].ctx.rec.ops.length;
onStage('touchmove', g2.x, stage.relY(g2, rBase + 4), true);
onStage('touchmove', g2.x, stage.relY(g2, rBase + 8), true);
onStage('touchmove', g2.x, stage.relY(g2, rBase + 12), true);
ok(stage.rel() === rBase && nodes['#stage']._raf.length === 1 &&
   nodes['#stage'].ctx.rec.ops.length === mv0,
  '连续 touchmove 合并成一个 rAF，未到帧时不重画也不求解');
nodes['#stage'].flushRaf();
near(stage.rel(), rBase + 12, 0.05, '合并帧只按最后一个触点求解');
ok(nodes['#stage'].ctx.rec.ops.length > mv0 && nodes['#stage']._raf.length === 0,
  '合并帧只重画一次舞台');
/* 拖动期间曲线按时间节流，抬手 / 视角切换用 force 立即重画。 */
page._chartAt = Date.now();
page._chartRel = undefined;
const th0 = nodes['#plot'].ctx.rec.ops.length;
page.paintCharts();
ok(nodes['#plot'].ctx.rec.ops.length === th0, '拖动期间曲线重画受时间节流');
page.paintCharts(true);
ok(nodes['#plot'].ctx.rec.ops.length > th0, '强制重画跳过节流立即执行');
onStage('touchend', g2.x, stage.relY(g2, rBase + 12));

/* ------------------------------------------------------------ step three */
console.log('\n--- ③ 主题 / 视角 / 预设');
const n2 = page.stage.PAL.dim;
page.onNight();
ok(page.data.theme === 'green' && page.stage.PAL.dim !== n2, '夜间开关切换了两套配色');
ok(store['susp-theme'] === 'green', '主题写入了 wx.setStorageSync');
ok(calls.nav.length >= 2 && /#[0-9a-f]{6}/i.test(calls.nav[1].backgroundColor),
  '导航栏跟随配色: ' + (calls.nav[1] || {}).backgroundColor);
const w2 = page.stage.wheelCircle();
onStage('touchstart', w2.x[0], w2.x[1]);
onStage('touchmove', w2.x[0], w2.x[1] - 5);
onStage('touchend', w2.x[0], w2.x[1] - 5);
ok(nodes['#stage'].ctx.rec.bad.length === 0, '白绿配色下无非法颜色');
page.onNight();
ok(page.data.theme === 'gold', '切回黑金');

/* 曲线排布：每格宽高比固定 2:1（扁宽），全部整宽纵向排开、不并列。
   坐标轴、刻度、读数与 ? 按钮都画在格内；标题仍是局部坐标 y=17，便于按图名核对顺序。 */
const CHm = require(p.join(DIST, 'engine', 'charts.js'));
const RATIO = 2, GAP = 6;
const STOCK_FILL = /,0\.12\)$/;
function plotNames(ops) { return ops.filter((o) => o.type === 'text' && o.y === 17).map((o) => o.text); }
function stockRects(ops) { return ops.filter((o) => o.type === 'rect' && STOCK_FILL.test(o.style)); }
function plotBands(ops) {
  return ops.filter((o) => o.type === 'rect' && !STOCK_FILL.test(o.style)).map((o) => o.w);
}
function expectCell(i, n, W) {
  const w = W, h = W / RATIO;
  return { x: 0, y: i * (h + GAP), w: w, h: h };
}
['side', 'top', 'front'].forEach((v) => {
  const from = nodes['#plot'].ctx.rec.ops.length;
  const alt0 = page.data.plotAlt;
  page.pickView(v);
  const ops = nodes['#plot'].ctx.rec.ops.slice(from);
  const keys = page._charts.keys(), names = plotNames(ops), bw = plotBands(ops);
  const want = { front: 6, side: 3, top: 1 }[v];
  const W = page._plotRect.width;
  const lastSel = calls.sel.filter((s) => /^#plot/.test(s)).pop();
  ok(page.data.view === v && keys.length === want,
    v + ' 视角的曲线数量 ' + keys.length + ' -> ' + keys.join(','));
  ok(page.data.plotAlt === !alt0 && lastSel === page.plotSel(),
    v + ' 视角切换换用另一张曲线画布重建原生层（量取 ' + lastSel + '）');
  const qbtns = ops.filter((o) => o.type === 'text' && o.text === '?');
  ok(qbtns.length === want && page._charts._btns.length === want,
    v + ' 每张曲线图都画了一个 ? 按钮: ' + qbtns.length + ' / 命中区 ' + page._charts._btns.length);
  const sr = stockRects(ops);
  ok(sr.length === want && sr.every((o) => o.h > 0 && o.w > 20),
    v + ' 每张曲线图都填充原厂行程范围（浅灰）: ' + sr.map((o) => Math.round(o.w)).join('/'));
  const lay = page._charts._layout, cells = lay ? lay.cells : [];
  const shapeOk = cells.length === want && cells.every((c, i) => {
    const e = expectCell(i, want, W);
    return Math.abs(c.x - e.x) < .01 && Math.abs(c.y - e.y) < .01 &&
      Math.abs(c.w - e.w) < .01 && Math.abs(c.h - e.h) < .01 &&
      Math.abs(c.w / c.h - RATIO) < .01;
  });
  ok(shapeOk,
    v + ' 图窗宽高比 2:1：' + cells.map((c) => Math.round(c.w) + '×' + Math.round(c.h)).join(' '));
  ok(page.data.chartH === page._charts.height(W, page._cell.ctx) &&
     Math.abs(page.data.chartH - Math.ceil(lay.height)) < 1,
    v + ' 画布高度跟随图窗布局: ' + page.data.chartH + 'px');
  ok(nodes['#plot'].width === Math.round(W * 2.5) &&
     nodes['#plot'].height === Math.round(page.data.chartH * 2.5) &&
     Math.abs(page._cell.h - page.data.chartH) < .01 &&
     Math.abs(page._plotRect.height - page.data.chartH) < .01,
    v + ' 画布后备尺寸与显示高度一致: ' + nodes['#plot'].width + '×' + nodes['#plot'].height);
  if (v === 'front') {
    ok(names.join(',') === '主销内倾,前轮外倾,横向位移,主销偏距,压缩比,侧倾中心' &&
       bw.length === 2 && bw.every((w) => Math.abs(w - bw[0]) < 8 && w > 40),
      'front 六图逐图纵向排开: ' + names.join(',') + ' 带宽 ' + bw.map(Math.round).join('/'));
    ok(keys.join('/') === 'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm',
      '前视曲线顺序: ' + keys.join('/'));
  } else if (v === 'side') {
    ok(names.join(',') === '主销后倾,主销拖距,Anti-Dive' &&
       bw.length === 1 && bw[0] > 90 &&
       cells.every((c) => c.x === 0 && Math.abs(c.w - W) < .01) &&
       cells[1].y > cells[0].y && cells[2].y > cells[1].y,
      'side 三图逐图纵向排开: ' + names.join(',') + ' 带宽 ' + bw.map(Math.round).join('/'));
    ok(keys.join('/') === 'caster_deg/trail_mm/anti_dive_pct', '侧视曲线顺序: ' + keys.join('/'));
  } else {
    ok(names.length === 1 && names[0] === CHm.NAME[keys[0]] && bw.length === 1 && bw[0] > 250 &&
       cells[0].x === 0 && Math.abs(cells[0].w - W) < .01,
      v + ' 单图整宽: ' + names.join(',') + ' 带宽 ' + bw.map(Math.round).join('/') + ' / 画布宽 ' + W);
  }
});
ok(nodes['#stage'].ctx.rec.bad.length === 0, '四个视角均无非法绘制参数');

/* Y 轴范围只围住全部采样点（含原厂安装位参照），两侧仅留 3.5% 余量：曲线铺满纵轴。
   旧规则会把零线/容差带塞进范围，Anti-Dive 只剩两成高、主销偏距被最小余量压扁。 */
['side', 'top', 'front'].forEach((v) => {
  const from = nodes['#plot'].ctx.rec.ops.length;
  page.pickView(v);
  const ops = nodes['#plot'].ctx.rec.ops.slice(from);
  const lay = page._charts._layout;
  const plotH = lay.cells[0].h - 32 - 50;
  const curves = ops.filter((o) => o.type === 'stroke' && o.path.length > 60);
  const cover = curves.map((l) => {
    const ys = l.path.map((pt) => pt.y);
    return (Math.max.apply(null, ys) - Math.min.apply(null, ys)) / plotH;
  });
  ok(curves.length === lay.cells.length && cover.every((c) => c >= .88 && c <= 1.01),
    v + ' 曲线紧贴纵轴极值并铺满绘图区: ' +
    cover.map((c) => (c * 100).toFixed(0) + '%').join('/'));
});

/* setData 回调里量到的 rect 高度可能还是旧视角的（原生层未重排）：画布仍按 chartH 定高。 */
const realPageSetData = page.setData;
page.setData = function (d, cb) {
  const stale = d && Object.prototype.hasOwnProperty.call(d, 'chartH');
  const oldH = LAYOUT['#plot'].height;
  realPageSetData.call(page, d, function () {
    if (stale) LAYOUT['#plot'].height = oldH;
    if (cb) cb();
  });
};
page.pickView('side');
ok(page.data.view === 'side' &&
   Math.abs(page._cell.h - page.data.chartH) < .01 &&
   page._plotRect.height === page.data.chartH &&
   nodes['#plot'].height === Math.round(page.data.chartH * 2.5),
  '切视角时忽略过期的 rect 高度，后备位图与 chartH 对齐: ' +
  page._cell.h + 'px / node ' + nodes['#plot'].height + 'px');
page.setData = realPageSetData;
LAYOUT['#plot'].height = page.data.chartH;
page.pickView('front');
ok(page.data.view === 'front' && page._plotRect.height === page.data.chartH &&
   nodes['#plot'].height === Math.round(page.data.chartH * 2.5),
  '回到前视仍按 chartH 恢复画布尺寸');

/* 视角开关已改成画布控件：核对它落在右上角、四个按钮各自命中、且真实触摸链路能切换。 */
const vb = stage._viewBox;
ok(vb && vb.x > stage.RAIL && vb.y >= 0 && vb.x + vb.w < stage.W && vb.y + vb.h < stage.H,
  '视角开关画在画布右上角 ' + [vb.x, vb.y, vb.w, vb.h].map((x) => x.toFixed(0)).join(','));
ok(vb.xs.every((b) => stage.viewAt((b.a + b.b) / 2, vb.y + vb.h / 2) === b.v),
  '四个按钮各自命中自己的视角');
ok(stage.viewAt(vb.x - 30, vb.y + 4) === null && stage.viewAt(vb.x + 10, vb.y + vb.h + 40) === null,
  '开关范围外不误触');
onStage('touchstart', (vb.xs[1].a + vb.xs[1].b) / 2, vb.y + vb.h / 2);
onStage('touchend', (vb.xs[1].a + vb.xs[1].b) / 2, vb.y + vb.h / 2);
ok(page.data.view === 'side' && stage.view === 'side' && !stage.dragging,
  '点画布上的「侧视」即切换视角，且不会误进拖动');
page.pickView('front');

const k = stage.presetAt(pill(2).tx + 10, pill(2).y + 9);
ok(k === 2, '预设按钮命中: ' + k + ' = 2.0″');
page.stage.glideTo(stage.PRESETS[2].rel);
nodes['#stage'].flushRaf();
near(stage.rel(), stage.PRESETS[2].rel, 0.02, '点按 2.0″ 后落在 ' + stage.rel().toFixed(1) + 'mm');
ok(stage.PRESETS.some((x) => Math.abs(x.rel - stage.rel()) < 0.02), '命中的按钮高亮在行程点上');
ok(stage.presetAt(200, 200) === -1, '模型区不会误触预设');

/* 滚过一页再点：rect 是开机那会儿量的，触点却是当下视口里的坐标，不补回滚动量就一个也点不着。 */
page.onPageScroll({ scrollTop: 180 });
const pw = pill(3);
onStage('touchstart', pw.tx + 8, pw.ty + 14);
ok(page._pill === true, '页面滚了 180px 后触点仍落在 2.5″ 药丸上');
nodes['#stage'].flushRaf();
near(stage.rel(), stage.PRESETS[3].rel, 0.02, '滚动后点按照样滑到 2.5″');
onStage('touchend', pw.tx + 8, pw.ty + 14);
page.onPageScroll({ scrollTop: 0 });

/* -------------------------------------------------------------- physics */
console.log('\n--- 物理一致性：与 GEO.lifts 冻结表逐项核对');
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

/* -------------------------------------------------------------- step four */
console.log('\n--- ④ 角度曲线');
page.pickView('front');
page.paintCharts(true);
const S = page._charts.series();
ok(S.t.length === 121, '曲线采样 121 点');
const cp = nodes['#plot'].ctx.rec;
ok(cp.fills > 3 && cp.strokes > 2, '主销内倾图有容差带与曲线: ' + cp.fills + ' fill / ' + cp.strokes + ' stroke');
ok(cp.blits === 0, '曲线图直接画在全尺寸画布上，不走灰模的离屏层');
const labels = cp.ops.filter((o) => o.type === 'text').map((o) => o.text);
/* 曲线名原本排在 canvas 之前，会被原生层盖掉，现在画在画布顶端（index.wxml 的层级规矩）。 */
const named = cp.ops.filter((o) => o.type === 'text')[0];
ok(named && named.text === '主销内倾' && named.y <= 28,
  '曲线名画在绘图区上方: ' + (named ? named.text + ' @y' + named.y : '缺'));
ok(labels.some((t) => /^标准 /.test(t)), 'caption 已入画: ' + (labels.find((t) => /^标准/.test(t)) || ''));
ok(labels.some((t) => /^偏差 /.test(t)), '偏差行已入画: ' + (labels.find((t) => /^偏差/.test(t)) || ''));
ok(labels.some((t) => /mm$/.test(t)) && labels.indexOf('拉伸') >= 0 && labels.indexOf('压缩') >= 0,
  '横轴与拉伸/压缩标注齐备');
['motion_ratio', 'roll_center_mm', 'anti_dive_pct'].forEach((k) => {
  ok(Array.isArray(S.s[k]) && S.s[k].length === 121 && S.s[k].every((v) => isFinite(v)),
    k + ' 序列 121 点且无奇异值');
});
ok(Array.isArray(S.s.scrub_mm) && S.s.scrub_mm.length === 121 &&
   Math.min.apply(null, S.s.scrub_mm) < -15 && Math.max.apply(null, S.s.scrub_mm) > 12,
  'Scrub 序列 121 点，扫过内/外移两向: ' +
  Math.min.apply(null, S.s.scrub_mm).toFixed(1) + ' .. ' + Math.max.apply(null, S.s.scrub_mm).toFixed(1) + ' mm');
ok(Array.isArray(S.s.kp_offset_mm) && S.s.kp_offset_mm.length === 121 &&
   Array.isArray(S.s.trail_mm) && S.s.trail_mm.length === 121 &&
   Math.min.apply(null, S.s.kp_offset_mm) < -16.2 && Math.max.apply(null, S.s.kp_offset_mm) < -15.9 &&
   Math.min.apply(null, S.s.trail_mm) < 0 && Math.max.apply(null, S.s.trail_mm) > 50,
  '主销偏距 / 主销拖距序列各 121 点: ' +
  Math.min.apply(null, S.s.kp_offset_mm).toFixed(1) + '..' +
  Math.max.apply(null, S.s.kp_offset_mm).toFixed(1) + ' mm / ' +
  Math.min.apply(null, S.s.trail_mm).toFixed(1) + '..+' +
  Math.max.apply(null, S.s.trail_mm).toFixed(1) + ' mm');
ok(hasText(cp.ops, '横向位移') && hasText(cp.ops, '零位=原厂高度') &&
   labels.some((t) => /^[-+−]?\d+\.\d mm$/.test(t)),
  '前视曲线卡画出 Scrub 图名、零位说明与当前毫米读数');
ok(cp.ops.some((o) => o.type === 'text' && o.text === '0mm') &&
   cp.ops.filter((o) => o.type === 'text' && /mm$/.test(o.text)).length >= 4,
  'Scrub 纵轴用毫米刻度并标出 0mm 基准');
ok(hasText(cp.ops, '主销偏距') && hasText(cp.ops, '−16.0mm') &&
   labels.some((t) => t === '外偏') && labels.indexOf('虚线=原厂高度') >= 0,
  '前视曲线卡画出主销偏距图名、原厂高度基准刻度与方向/虚线说明');
const sc0 = nodes['#stage'].ctx.rec.ops.length;
stage.setRel(0);
const scOps = stageOpsFrom(sc0);
ok(hasText(scOps, '轮心行程 +000.0mm') &&
   scOps.some((o) => o.type === 'text' && o.text === 'Scrub 0.0 mm（原位）'),
  '轮心旁标出轮心行程，接地点标尺标出 Scrub 零位');
ok(scOps.some((o) => o.type === 'text' && /^主销内倾 \d+\.\d\d°$/.test(o.text)) &&
   scOps.some((o) => o.type === 'text' && o.text === '主销偏距 −16.0 mm（外偏）') &&
   !scOps.some((o) => o.type === 'text' && /^轮心行程：|^减震长度：/.test(o.text)),
  '主销上标出主销内倾，落地点标出主销偏距，不再叠底部读数');

/* 曲线图 ? 按钮：说明面板内嵌在所在图窗里，可多开、再点收起；图窗按内容撑高。 */
ok(page._charts._btns.length === 6 &&
   page._charts._btns.map((b) => b.key).join('/') ===
     'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm' &&
   page._charts._btns.every((b) => b.x > 0 && b.x < page._plotRect.width &&
     b.y > 0 && b.y < page._plotRect.height),
  '前视六图 ? 按钮命中区与曲线一一对应并落在画布内');
const baseH0 = Math.ceil(page._charts.height(page._plotRect.width, page._cell.ctx));
ok(page.data.chartH === baseH0, '默认高度等于六格基准布局 ' + baseH0 + 'px');
const hScrub = page._charts._btns.find((b) => b.key === 'scrub_mm');
const hp0 = nodes['#plot'].ctx.rec.ops.length;
onPlotOf(page, hScrub.x, hScrub.y);
const scrubHelp = plotOpsFrom(hp0);
const scrubHelpTxt = scrubHelp.filter((o) => o.type === 'text').map((o) => o.text).join('');
ok(page._charts.open.scrub_mm === true &&
   scrubHelpTxt.includes('横向位移') && scrubHelpTxt.includes('介绍') &&
   scrubHelpTxt.includes('过大会怎样') && scrubHelpTxt.includes('过小会怎样') &&
   scrubHelpTxt.includes('向外移动过大') && scrubHelpTxt.includes('向内移动过大'),
  '点横向位移 ? 原位展开说明：介绍 / 过大会怎样 / 过小会怎样');
const layS = page._charts._layout, csS = layS.cells;
const sCell = csS.find((c) => c.key === 'scrub_mm');
const kCell = csS.find((c) => c.key === 'kp_offset_mm');
const basePh = page._plotRect.width / RATIO;
ok(sCell && sCell.open && sCell.h >= basePh - .01 &&
   Math.abs(sCell.w - page._plotRect.width) < .01 &&
   kCell && !kCell.open && Math.abs(kCell.w - page._plotRect.width) < .01 &&
   Math.abs(kCell.h - basePh) < .01 &&
   csS.every((c) => c.x >= 0 && c.x + c.w <= page._plotRect.width + .01 &&
     c.y >= 0 && c.y + c.h <= page._plotRect.height + .01),
  '说明内嵌在所在图窗，其余图窗保持基准比例，所有图窗都在画布内');
ok(page.data.chartH === Math.ceil(layS.height) && page._plotRect.height === page.data.chartH &&
   page.data.chartH >= baseH0,
  '说明展开后画布高度随图窗撑开: ' + page.data.chartH + 'px');
ok(scrubHelp.filter((o) => o.type === 'text').every((o) =>
     o.x >= 0 && o.x <= page._plotRect.width && o.y >= 0 && o.y <= page._plotRect.height) &&
   nodes['#plot'].ctx.rec.bad.length === 0,
  '说明文字不出画布且无非法颜色 / NaN');
const hp1 = nodes['#plot'].ctx.rec.ops.length;
onPlotOf(page, sCell.x + sCell.w / 2, sCell.y + sCell.h / 2);
ok(page._charts.open.scrub_mm === true && nodes['#plot'].ctx.rec.ops.length === hp1,
  '点说明面板内部不关闭也不重画');
/* 多开：同时打开两张图的说明，各自内嵌在各自图窗里。 */
const hCamber = page._charts._btns.find((b) => b.key === 'camber_deg');
onPlotOf(page, hCamber.x, hCamber.y);
const layM = page._charts._layout, csM = layM.cells;
const camCell = csM.find((c) => c.key === 'camber_deg');
const scrCell2 = csM.find((c) => c.key === 'scrub_mm');
ok(page._charts.open.scrub_mm === true && page._charts.open.camber_deg === true &&
   camCell.open && scrCell2.open && csM.filter((c) => c.open).length === 2 &&
   page.data.chartH === Math.ceil(layM.height),
  '两张图窗可以同时内嵌打开说明并各自撑高 ' + page.data.chartH + 'px');
const hpM = nodes['#plot'].ctx.rec.ops.length;
const hScrub2 = page._charts._btns.find((b) => b.key === 'scrub_mm');
onPlotOf(page, hScrub2.x, hScrub2.y);
const closedLay = page._charts._layout;
ok(page._charts.open.scrub_mm === undefined && page._charts.open.camber_deg === true &&
   !closedLay.cells.find((c) => c.key === 'scrub_mm').open &&
   nodes['#plot'].ctx.rec.ops.length > hpM,
  '再点 ? 收起该图说明，另一张保持打开');
const hCamber2 = page._charts._btns.find((b) => b.key === 'camber_deg');
onPlotOf(page, hCamber2.x, hCamber2.y);
ok(Object.keys(page._charts.open).length === 0 && page.data.chartH === baseH0 &&
   page._plotRect.height === baseH0,
  '全部收起后画布回落到基准高度');
/* 页面滚过之后触点坐标仍要对上按钮。 */
page.onPageScroll({ scrollTop: 140 });
const hSai = page._charts._btns.find((b) => b.key === 'sai_deg');
const hp3 = nodes['#plot'].ctx.rec.ops.length;
onPlotOf(page, hSai.x, hSai.y);
ok(page._charts.open.sai_deg === true && hasText(plotOpsFrom(hp3), '主销内倾') &&
   hasText(plotOpsFrom(hp3), '过小会怎样'),
  '页面滚过 140px 后点 ? 仍命中当前图并展开说明');
const hSai2 = page._charts._btns.find((b) => b.key === 'sai_deg');
const hpS = nodes['#plot'].ctx.rec.ops.length;
onPlotOf(page, hSai2.x, hSai2.y);
page.onPageScroll({ scrollTop: 0 });
ok(page._charts.open.sai_deg === undefined && nodes['#plot'].ctx.rec.ops.length > hpS &&
   page.data.chartH === baseH0,
  '滚动后点同一个 ? 仍能收起说明');
/* 字宽调大模拟中文真机排版，让说明面板真的撑高超过基准图窗：高度变化必须换画布重建。 */
const realMeasure = plotCanvas.ctx.measureText;
plotCanvas.ctx.measureText = (t) => ({ width: String(t).length * 24 });
const altWide = page.data.plotAlt;
const hWide = page._charts._btns.find((b) => b.key === 'sai_deg');
onPlotOf(page, hWide.x, hWide.y);
ok(page.data.chartH > baseH0 && page.data.plotAlt === !altWide,
  '说明面板撑高图窗时换用新画布: ' + baseH0 + ' -> ' + page.data.chartH + 'px');
const altWide2 = page.data.plotAlt;
const hWide2 = page._charts._btns.find((b) => b.key === 'sai_deg');
onPlotOf(page, hWide2.x, hWide2.y);
plotCanvas.ctx.measureText = realMeasure;
ok(page.data.chartH === baseH0 && page.data.plotAlt === !altWide2,
  '说明收起后再次换画布并回落到基准高度');

const sbefore = nodes['#stage'].ctx.rec.ops.length;
const spbefore = nodes['#plot'].ctx.rec.ops.length;
page.pickView('side');
const sideStageOps = stageOpsFrom(sbefore), sidePlotOps = plotOpsFrom(spbefore);
ok(!sideStageOps.some((o) => o.type === 'text' && /^Scrub /.test(o.text)) &&
   !sideStageOps.some((o) => o.type === 'text' && /主销偏距/.test(o.text)) &&
   !page._charts.keys().some((k) => k === 'scrub_mm'),
  '侧视不画前视 Scrub / 主销偏距标尺，也不带它们的曲线');
ok(sideStageOps.some((o) => o.type === 'text' && /^主销后倾 \d+\.\d\d°$/.test(o.text)) &&
   sideStageOps.some((o) => o.type === 'text' && o.text === '主销拖距 +30.1 mm（正拖距）') &&
   !sideStageOps.some((o) => o.type === 'text' && /^主销拖距：/.test(o.text)),
  '主销上标出主销后倾，落地点标出主销拖距');
ok(hasText(sidePlotOps, '主销拖距') && hasText(sidePlotOps, '+30.1mm') &&
   hasText(sidePlotOps, /^\+30\.1 mm$/) && hasText(sidePlotOps, '正拖距') &&
   hasText(sidePlotOps, '虚线=原厂高度'),
  '侧视主销拖距曲线画出图名、原厂基准刻度与当前读数');
page.pickView('front');
page.paintCharts(true);
ok(cp.bad.length === 0, '曲线图无非法颜色 / NaN');
page.onShareAppMessage();
page.onShareTimeline();
ok(/v=front&theme=gold/.test(page.onShareAppMessage().path), '分享路径带回当前视角与配色');

/* --------------------------------------------------------- extra pages */
function makePage(opts) {
  const pg = Object.create(null);
  Object.keys(cfg).forEach((k) => { pg[k] = cfg[k]; });
  pg.data = JSON.parse(JSON.stringify(cfg.data));
  pg.setData = function (d, cb) {
    if (d && Object.prototype.hasOwnProperty.call(d, 'chartH')) LAYOUT['#plot'].height = d.chartH;
    Object.keys(d || {}).forEach((key) => {
      const parts = key.split('.');
      let o = pg.data;
      while (parts.length > 1) o = o[parts.shift()];
      o[parts[0]] = d[key];
    });
    if (cb) cb();
  };
  pg.onLoad(opts || {});
  pg.onReady();
  return pg;
}
function onStageOf(pg, type, x, y, noFlush) {
  const r = LAYOUT['#stage'];
  const dy = (pg._scroll || 0) - (pg._scrollAt || 0);
  pg.onTouch(touch(type, [{ x: x + r.left, y: y + r.top - dy }]));
  if (type === 'touchmove' && !noFlush) nodes['#stage'].flushRaf();
}
function stageOpsFrom(n) { return nodes['#stage'].ctx.rec.ops.slice(n); }
function plotOpsFrom(n) { return nodes['#plot'].ctx.rec.ops.slice(n); }
function hasText(ops, x) {
  return ops.some((o) => o.type === 'text' && (x instanceof RegExp ? x.test(o.text) : o.text === x));
}
const sgn = (v, d) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const THEME = require(p.join(DIST, 'engine', 'theme.js'));
const PAL = THEME.palette('gold');
const THR = 13;
const fstock = stage.STOCK;
ok(Array.isArray(fstock) && Math.abs(fstock[0] + 103.0) < 1e-9 &&
   Math.abs(fstock[1] - 102.0) < 1e-9 &&
   Math.abs(fstock[1] - fstock[0] - 205) < 1e-9,
  '前悬架原厂行程 +102.0 / −103.0 mm（总 205 mm）');
const fbad = THEME.fade(PAL.bad, .95), fg = stage.railGeom();
ok(fstock.every((v) => {
  const y = stage.relY(fg, v);
  return nodes['#stage'].ctx.rec.ops.some((o) => o.type === 'stroke' && o.style === fbad &&
    o.path.length === 2 && Math.abs(o.path[0].y - y) < .01 && Math.abs(o.path[1].y - y) < .01 &&
    Math.min(o.path[0].x, o.path[1].x) <= fg.x - 13 &&
    Math.max(o.path[0].x, o.path[1].x) >= fg.x + 13);
}), '前滑轨用红线标出原厂上下行程极限');
function badAll(pg) {
  return nodes['#stage'].ctx.rec.bad
    .concat(pg.stage && pg.stage.soft ? pg.stage.soft.ctx.rec.bad : [])
    .concat(nodes['#plot'].ctx.rec.bad);
}
function switchView(pg, st, idx) {
  const b = st._viewBox.xs[idx], cy = st._viewBox.y + st._viewBox.h / 2;
  const s0 = nodes['#stage'].ctx.rec.ops.length, p0 = nodes['#plot'].ctx.rec.ops.length;
  onStageOf(pg, 'touchstart', (b.a + b.b) / 2, cy);
  const sops = stageOpsFrom(s0), pops = plotOpsFrom(p0);
  onStageOf(pg, 'touchend', (b.a + b.b) / 2, cy);
  return { sops: sops, pops: pops };
}

/* ------------------------------------------------------------- step five */
console.log('\n--- ⑤ 三维视角（前悬架）');
const S2 = Math.SQRT2 / 2;
const iso0s = nodes['#stage'].ctx.rec.ops.length, iso0p = nodes['#plot'].ctx.rec.ops.length;
const P1 = makePage({ v: 'iso' });
const isoOps = stageOpsFrom(iso0s), isoPlot = plotOpsFrom(iso0p);
const st1 = P1.stage, c1 = st1.cam;
ok(st1.view === 'iso' && P1.data.view === 'iso', '?v=iso 直接启动到三维');
ok(st1._viewLabels.join('/') === '前视/侧视/俯视/三维', '视角开关四个按钮: ' + st1._viewLabels.join('/'));
ok(st1._viewBox.xs.length === 4 &&
   st1._viewBox.xs.every((b) => st1.viewAt((b.a + b.b) / 2, st1._viewBox.y + st1._viewBox.h / 2) === b.v),
  '四个按钮各自命中');
ok(Math.abs(Math.hypot(c1.fwd[0], c1.fwd[1], c1.fwd[2]) - 1) < 1e-9, '三维相机基向量仍是单位向量');
ok(dot3(c1.fwd, [0.5, 0.5, -S2]) > .999 &&
   dot3(c1.up, [0.5, 0.5, S2]) > .999 && dot3(c1.right, [S2, -S2, 0]) > .999,
  '三维沿 45° 斜向俯视，right/up 同步转 45°');
near(st1.rel(), 0, 0.6, '三维启动轮心行程 ≈ 0');
const wxmlIso = fs.readFileSync(p.join(DIST, 'pages', 'index', 'index.wxml'), 'utf8');
ok(isoPlot.length === 0 && P1._charts.keys().length === 0 && P1.data.chartH === 0,
  '三维视角不画曲线，画布高度归零');
ok(/<block wx:if="\{\{view !== 'iso'\}\}">/.test(wxmlIso) &&
   /id="plotA"/.test(wxmlIso) && /id="plotB"/.test(wxmlIso) &&
   /class="card curve" wx:if="\{\{!plotAlt\}\}"/.test(wxmlIso) &&
   /class="card curve" wx:else/.test(wxmlIso) &&
   !/hidden="\{\{view === 'iso'\}\}"/.test(wxmlIso),
  '三维视角用 wx:if 整块移除曲线标题与曲线卡；A/B 画布按 plotAlt 互换');
ok(hasText(isoOps, '三维 · 正交 45°'), '舞台标注 三维 · 正交 45°');
const wTmp = makeCtx(makeCanvas(364, 455));
const isoFaces = st1.asm.faces;
const fullIso = st1.asm.draw(wTmp, st1.cam, st1.wb, st1.pose(), st1.minPx());
const bareIso = st1.asm.draw(wTmp, st1.cam, st1.wb, st1.pose(), st1.minPx(), { hideWheels: true });
ok(isoFaces === bareIso && fullIso > bareIso,
  '三维隐藏轮胎与轮毂: ' + isoFaces + ' faces（含车轮时 ' + fullIso + '）');
ok(isoOps.filter((o) => o.type === 'text' && o.text === '主销内倾').length === 1 &&
   isoOps.filter((o) => o.type === 'text' && o.text === '主销后倾').length === 1 &&
   !hasText(isoOps, /原厂接地面|行驶方向|放大 12×/),
  '三维不画主销弧、地平线或俯视基准（标签只剩读数里那份）');
const gridCol = THEME.fade(PAL.dim, .22);
const grid1 = isoOps.filter((o) => o.type === 'stroke' && o.style === gridCol);
const a1 = c1.area;
ok(grid1.length >= 8 && grid1.every((o) => o.path.length === 2 && o.path.every((q) =>
    q.x >= a1.x - .01 && q.x <= a1.x + a1.w + .01 && q.y >= a1.y - .01 && q.y <= a1.y + a1.h + .01)),
  '地面网格已画且逐段裁进取景区: ' + grid1.length + ' 段');
const dots1 = isoOps.filter((o) => o.type === 'fill' && o.path.length === 1 && o.path[0].r === 3.4);
ok(dots1.length === 1 && dots1[0].style === PAL.accent, '接地圆点在网格上以主色标出');
ok(isoOps.filter((o) => o.type === 'fill' && o.path.length === 1 && o.path[0].r === THR).length === 1,
  '单轨滑块的拇指在三维里照常绘制');
ok(badAll(P1).length === 0, '三维渲染无非法颜色 / NaN');

const wc1 = st1.wheelCircle(), r1a = st1.rel();
onStageOf(P1, 'touchstart', wc1.x[0], wc1.x[1]);
ok(st1._drag && st1._drag.mode === 'wheel', '三维里按在胎面上识别为 wheel');
onStageOf(P1, 'touchmove', wc1.x[0], wc1.x[1] - 40);
onStageOf(P1, 'touchend', wc1.x[0], wc1.x[1] - 40);
const r1b = st1.rel();
near(r1b, r1a + 40 / st1.railGeom().pmm, 0.1, '三维里上拖 40px 抬高对应毫米数');
const vb1 = st1._viewBox;
const p1Alt = P1.data.plotAlt;
onStageOf(P1, 'touchstart', (vb1.xs[0].a + vb1.xs[0].b) / 2, vb1.y + vb1.h / 2);
onStageOf(P1, 'touchend', (vb1.xs[0].a + vb1.xs[0].b) / 2, vb1.y + vb1.h / 2);
ok(st1.view === 'front' && P1.data.view === 'front' && dot3(st1.cam.fwd, [1, 0, 0]) > .999,
  '点画布上的「前视」切回前视');
ok(P1.data.plotAlt === !p1Alt && P1.data.chartH > 0,
  '离开三维切回前视时新建曲线画布并恢复高度');
const frontBare = st1.asm.draw(wTmp, st1.cam, st1.wb, st1.pose(), st1.minPx(), { hideWheels: true });
const frontFull = st1.asm.draw(wTmp, st1.cam, st1.wb, st1.pose(), st1.minPx());
ok(st1.asm.faces === frontFull && frontFull > frontBare,
  '前视恢复车轮模型: ' + frontFull + ' faces（无车轮 ' + frontBare + '）');
near(st1.rel(), r1b, 1e-6, '切视角保持轮心高度');
ok(P1._charts.keys().join('/') === 'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm' &&
   P1.data.chartH > 0 && P1._plotRect.height === P1.data.chartH,
  '切回前视仍是六图且画布高度恢复');
P1.onUnload();

const L0s = nodes['#stage'].ctx.rec.ops.length, L0p = nodes['#plot'].ctx.rec.ops.length;
const P2 = makePage({ v: 'iso', lift: '2.5' });
const lop = stageOpsFrom(L0s), lpl = plotOpsFrom(L0p);
ok(P2.stage.view === 'iso' && P2.stage.susp === 'front', '?v=iso&lift=2.5 启动为三维前悬架');
near(P2.stage.rel(), -63.5, 0.05, '?v=iso&lift=2.5 落到 2.5″');
const dashCol = THEME.fade(PAL.accent, .32);
ok(lop.some((o) => o.type === 'stroke' && o.style === dashCol && o.dash &&
   o.dash.join() === '4,5' && o.path.length === 2),
  '升高后原厂接地面以主色虚网格垫在下方');
ok(hasText(lop, '虚线为原厂接地面'), '并标注 虚线为原厂接地面');
ok(badAll(P2).length === 0, '2.5″ 三维下颜色全部合法');
const stray2 = lop.filter((o) => o.type === 'text' &&
  (o.x < -2 || o.x > P2.stage.W + 2 || o.y < -6 || o.y > P2.stage.H + 6));
ok(stray2.length === 0, '三维标签均未掉出画布' +
  (stray2.length ? ': ' + stray2.slice(0, 4).map((s) => s.text).join(' ') : ''));
ok(lpl.length === 0 && P2._charts.keys().length === 0 && P2.data.chartH === 0,
  '三维深链接同样不画曲线、高度归零');
P2.onUnload();

/* -------------------------------------------------------------- step six */
console.log('\n--- ⑥ 后悬架：整体桥、双滑轨、后视/俯视/侧视/三维');
const R0s = nodes['#stage'].ctx.rec.ops.length, R0p = nodes['#plot'].ctx.rec.ops.length;
const R = makePage({ susp: 'rear' });
const rops = stageOpsFrom(R0s), rplot = plotOpsFrom(R0p);
const rs = R.stage, rpal = rs.PAL, rref = rs.REF;
ok(R.data.susp === 'rear' && rs.susp === 'rear', '?susp=rear 启动即后悬架');
ok(rs._viewLabels.join('/') === '后视/侧视/俯视/三维', '后悬架视角按钮: ' + rs._viewLabels.join('/'));
const rc = rs.cam;
ok(dot3(rc.fwd, [-1, 0, 0]) > .999 && dot3(rc.up, [0, 0, 1]) > .999 && dot3(rc.right, [0, 1, 0]) > .999,
  '后视站在车桥后方朝前看，+Z 朝上，车右在屏幕右侧');
ok(rs.rasm && rs.rasm.faces > 0, '后悬架整体桥灰模已装配: ' + (rs.rasm ? rs.rasm.faces : 0) + ' faces');
const rTmp = makeCtx(makeCanvas(364, 455));
ok(rs.rasm.draw(rTmp, rs.cam, rs.pose(), rs.minPx()) === rs.rasm.faces,
  '后视保留左右车轮模型: ' + rs.rasm.faces + ' faces');
const rp0 = rs.pose();
near(rp0.camberL, rref.camber_L_deg, .001, '原厂左外倾与扫描拟合一致');
near(rp0.camberR, rref.camber_R_deg, .001, '原厂右外倾与扫描拟合一致');
near(rp0.thrust, rref.thrust_deg, .001, '原厂推进角与扫描拟合一致');
const rspec = rs.RSPEC;
ok(rspec && rspec.camber_deg.target_deg === 0 && rspec.camber_deg.tol_deg === 0.5 &&
   rspec.toe_deg.target_deg === 0 && rspec.toe_deg.tol_deg === 0.5 &&
   rspec.thrust_deg.target_deg === 0 && rspec.thrust_deg.tol_deg === 0.25,
  '后悬架参考参数: 外倾 0°±30′ / 前束 0°±30′ / 推进角 0′±15′');
near(rp0.track, rref.track_mm, .01, '原厂轮距读作 1610 mm');
near(rp0.shockL, rref.shock_L_mm, .01, '左减震眼距读作扫描值');
const gL = rs.rearRailGeom('L'), gR = rs.rearRailGeom('R');
ok(gL.x === 40 && gR.x === rs.W - 40, '两条滑轨贴着左右外侧列 x=' + gL.x + '/' + gR.x);
ok(rs.RANGE[0] === -200 && rs.RANGE[1] === 200, '后悬架行程范围 −200..+200mm');
ok(Array.isArray(rs.RSTOCK) && Math.abs(rs.RSTOCK[0] + 110.4) < 1e-9 &&
   Math.abs(rs.RSTOCK[1] - 106.6) < 1e-9 &&
   Math.abs(rs.RSTOCK[1] - rs.RSTOCK[0] - 217) < 1e-9,
  '后悬架原厂行程 +106.6 / −110.4 mm（总 217 mm）');
const rbad = THEME.fade(rpal.bad, .95);
ok(rs.RSTOCK.every((v) => [gL, gR].every((gg) => {
  const y = rs.rrelY(gg, v);
  return rops.some((o) => o.type === 'stroke' && o.style === rbad && o.path.length === 2 &&
    Math.abs(o.path[0].y - y) < .01 && Math.abs(o.path[1].y - y) < .01 &&
    Math.min(o.path[0].x, o.path[1].x) <= gg.x - 13 &&
    Math.max(o.path[0].x, o.path[1].x) >= gg.x + 13);
})), '两条后滑轨用红线标出原厂上下行程极限');
ok(gL.bot - gL.top > rs.H * .8, '每条轨道占满舞台高度 ' + (gL.bot - gL.top).toFixed(0) + 'px');
ok(Math.abs((gL.bot - gL.top) / 400 - gL.pmm) < 1e-9 &&
   Math.abs(rs.rrelY(gL, -200) - gL.bot) < 1e-9 && Math.abs(rs.rrelY(gL, 200) - gL.top) < 1e-9,
  '±200mm 端到端映射到轨道两端');
const thumbAt = (ops, x) => ops.filter((o) => o.type === 'fill' && o.path.length === 1 &&
  o.path[0].r === THR && Math.abs(o.path[0].x - x) < .01).pop();
const rthL = thumbAt(rops, gL.x), rthR = thumbAt(rops, gR.x);
ok(!!rthL && !!rthR && rthL.style === PAL.accent && rthR.style === PAL.alt,
  '左拇指主色、右拇指次色（alt）');
ok(rthL && Math.abs(rthL.path[0].y - rs.rrelY(gL, 0)) < .01 &&
   rthR && Math.abs(rthR.path[0].y - rs.rrelY(gR, 0)) < .01, '两枚拇指都在 0 刻度上');
ok(hasText(rops, '左轮行程') && hasText(rops, '右轮行程'), '两条轨道各自标注 左轮行程 / 右轮行程');
ok(rops.some((o) => o.type === 'text' && /^左外倾 [+−]\d+\.\d\d°$/.test(o.text)) &&
   rops.some((o) => o.type === 'text' && /^右外倾 [+−]\d+\.\d\d°$/.test(o.text)),
  '后视标出左右外倾角');
['左轮外倾', '右轮外倾', '左轮前束', '右轮前束', '后桥推进角', '轮距'].forEach((t) => {
  ok(rops.some((o) => o.type === 'text' && o.text === t), '读数行: ' + t);
});
ok(hasText(rops, rp0.camberL.toFixed(2) + '°') && hasText(rops, rp0.camberR.toFixed(2) + '°') &&
   hasText(rops, rp0.toeL.toFixed(2) + '°') && hasText(rops, rp0.toeR.toFixed(2) + '°') &&
   hasText(rops, rp0.thrust.toFixed(2) + '°') && hasText(rops, rp0.track.toFixed(1) + 'mm'),
  '读数数值与求解器一致（含左右前束）');
const rmin = (v) => { const d = v * 60; return (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(0) + '′'; };
const rgood = rops.filter((o) => o.type === 'text' && o.style === rpal.good &&
  /^[+−]\d+′$/.test(o.text));
ok([rp0.camberL, rp0.camberR, rp0.toeL, rp0.toeR, rp0.thrust]
     .every((v) => rgood.some((o) => o.text === rmin(v))),
  '读数偏差以角分显示且原厂全部在容差内: ' + rgood.map((o) => o.text).join(' '));
ok(rops.some((o) => o.type === 'text' && o.text === '+0.0mm'),
  '轮距保留相对扫描 1610mm 的偏差');
ok(rs._liveBox && rs._liveBox.h > 70 && rs._liveBox.h < rs.H * .5,
  '六行读数排成三行且不压住舞台: h=' + (rs._liveBox && rs._liveBox.h));
ok(rops.some((o) => o.type === 'text' && /^左轮行程 [+−]\d{3}\.\dmm$/.test(o.text)) &&
   rops.some((o) => o.type === 'text' && /^右轮行程 [+−]\d{3}\.\dmm$/.test(o.text)) &&
   !rops.some((o) => o.type === 'text' && /^左轮行程：|^右轮行程：/.test(o.text)),
  '两条行程标注写明左右轮且不再叠在底部');
ok(hasText(rops, '后桥横向位移 0.0 mm（原位）'), '后视标出后桥横向位移与原位');
ok(R._charts.keys().join('/') === 'camber/lateral', '后视曲线为左右外倾角与后桥横向位移');
const rpl = rplot.filter((o) => o.type === 'stroke' && o.path.length > 60);
ok(rpl.length === 3 && rpl.some((l) => l.style === rpal.accent) && rpl.some((l) => l.style === rpal.alt),
  '左右外倾双曲线 + 横向位移单曲线同轴绘制（主色/次色）');
const rCurC = R._charts._layout.cells[0], rCurL = R._charts._layout.cells[1];
const rCover = rpl.map((l, idx) => {
  const ys = l.path.map((pt) => pt.y);
  const ph = idx < 2 ? rCurC.h - 32 - 60 : rCurL.h - 32 - 50;
  return (Math.max.apply(null, ys) - Math.min.apply(null, ys)) / ph;
});
ok(rCover.every((c) => c >= .88 && c <= 1.01),
  '后悬架曲线同样紧贴纵轴极值: ' + rCover.map((c) => (c * 100).toFixed(0) + '%').join('/'));
ok(rplot.some((o) => o.type === 'text' && o.y === 17 && o.text === '左右车轮外倾角') &&
   rplot.some((o) => o.type === 'text' && o.y === 17 && o.text === '后桥横向位移'),
  '两张曲线名都画在画布顶端');
ok(hasText(rplot, '右高') && hasText(rplot, '左高'), '外倾图横轴为左右轮高差');
ok(rplot.some((o) => o.type === 'text' && o.text === '后桥整体压缩行程') &&
   rplot.some((o) => o.type === 'text' && /^左 [-+−]?\d+\.\d\d°$/),
  '横向位移图横轴为后桥整体压缩行程、纵轴为横向位移');
const rser = R._charts.rearSeries();
const rHeaveP = rs.axle.solve(200, 200), rHeaveN = rs.axle.solve(-200, -200);
near(rser.s.lateral[rser.s.lateral.length - 1], rHeaveP.d[1], 1e-6,
  '横向位移曲线终点取整体压缩 +200mm（tL=tR）');
near(rser.s.longitudinal[0], rHeaveN.d[0], 1e-6,
  '纵向位移曲线起点取整体压缩 −200mm（tL=tR）');
near(R.stage.rearAntiSquat(rs.axle.solve(0, 0)), 66.2, 0.5, '原厂加速抗下蹲 +66.2%');
ok(Array.isArray(rser.s.antiSquat) && rser.s.antiSquat.length === 81 &&
   rser.s.antiSquat.every((v) => isFinite(v)), 'Anti-Squat 序列 81 点且无奇异值');
ok(hasText(rplot, /^左 [-+−]?\d+\.\d\d°$/) && hasText(rplot, /^右 [-+−]?\d+\.\d\d°$/) &&
   hasText(rplot, /^标准 0° ± 30′ · 轮高差 [+−]\d+\.\d mm$/) &&
   hasText(rplot, /^偏差 [+−]\d+′ \/ [+−]\d+′$/),
  '曲线下方印左右外倾、0°±30′ 标准、轮高差与偏差');
ok(rplot.some((o) => o.type === 'text' && /^偏差 /.test(o.text) &&
   o.style === rpal.good), '后轮外倾偏差在容差内用绿色');
const rband0 = rplot.filter((o) => o.type === 'rect' && !STOCK_FILL.test(o.style));
ok(rband0.length === 1 && rband0[0].w > 80 && rband0[0].h > 0,
  '仅后轮外倾图画 0°±30′ 容差带，横向位移图无容差带: ' + rband0.map((o) => Math.round(o.w)).join('/'));
const rstock0 = stockRects(rplot).map((o) => o.w).sort((a, b) => a - b);
const rW0 = R._plotRect.width;
const rCells0 = R._charts._layout.cells;
ok(rstock0.length === 2 && rstock0.every((w) => w > 20 && w <= rW0) &&
   rCells0.length === 2 &&
   rCells0.every((c, i) => {
     const e = expectCell(i, 2, rW0);
     return Math.abs(c.x - e.x) < .01 && Math.abs(c.y - e.y) < .01 &&
       Math.abs(c.w - e.w) < .01 && Math.abs(c.h - e.h) < .01 &&
       Math.abs(c.w / c.h - RATIO) < .01;
   }),
  '后视两图纵向排开且宽高比 2:1，都填充原厂行程范围: ' + rstock0.map(Math.round).join('/') +
  'px，图窗 ' + rCells0.map((c) => Math.round(c.w) + '×' + Math.round(c.h)).join(' '));
ok(R._charts._btns.length === 2 && R._charts._btns.map((b) => b.key).join('/') === 'camber/lateral',
  '后视两图各有一个 ? 按钮');
const rhLat = R._charts._btns.find((b) => b.key === 'lateral');
const rh0 = nodes['#plot'].ctx.rec.ops.length;
onPlotOf(R, rhLat.x, rhLat.y);
const rhTxt = plotOpsFrom(rh0).filter((o) => o.type === 'text').map((o) => o.text).join('');
ok(R._charts.open.lateral === true &&
   rhTxt.includes('后桥横向位移') && rhTxt.includes('介绍') &&
   rhTxt.includes('过大会怎样') && rhTxt.includes('过小会怎样'),
  '后悬架图窗 ? 按钮展开同格式说明（介绍 / 过大会怎样 / 过小会怎样）');
const rlay = R._charts._layout;
ok(rlay.cells.find((c) => c.key === 'lateral').open &&
   !rlay.cells.find((c) => c.key === 'camber').open &&
   R.data.chartH === Math.ceil(rlay.height) && R._plotRect.height === R.data.chartH,
  '后悬架说明内嵌在所在图窗，另一图保持基准比例');
const rhLat2 = R._charts._btns.find((b) => b.key === 'lateral');
onPlotOf(R, rhLat2.x, rhLat2.y);
ok(!R._charts.open.lateral &&
   R.data.chartH === Math.ceil(CHm.baseHeight(2, R._plotRect.width)),
  '再点后悬架 ? 收起并回落到两图基准高度');
const rZero = rplot.filter((o) => o.type === 'stroke' && o.dash && o.dash.join() === '4,4' &&
  o.path.length === 2 && o.path[0].y === o.path[1].y);
ok(rZero.length === 2, '外倾 0° 与横向位移零线各画一条目标虚线');
ok(hasText(rplot, '0.0 mm') && hasText(rplot, '（原位）') &&
   hasText(rplot, '右移为正 · 零线=原厂'),
  '横向位移图印当前毫米值、方向与符号约定');
ok(rplot.some((o) => o.type === 'text' && /mm$/.test(o.text)) &&
   rplot.filter((o) => o.type === 'text' && /°$/.test(o.text)).length >= 3, '双轴刻度带单位');
ok(badAll(R).length === 0, '后悬架模式颜色全部合法');
const strayR = rops.filter((o) => o.type === 'text' &&
  (o.x < -2 || o.x > rs.W + 2 || o.y < -6 || o.y > rs.H + 6));
ok(strayR.length === 0, '后视舞台文字均未掉出画布');

/* the two rails drag independently */
let sFrom = nodes['#stage'].ctx.rec.ops.length;
const yL0 = rs.rrelY(gL, 0);
onStageOf(R, 'touchstart', gL.x, yL0 + 4);
ok(rs._drag && rs._drag.mode === 'rail' && rs._drag.side === 'L', '左轨按下识别为左滑轨');
onStageOf(R, 'touchmove', gL.x, yL0 + 4 - 50);
ok(rs.tL > 20 && rs.tR === 0, '左轨只抬左轮: L=' + rs.tL.toFixed(1) + ' R=' + rs.tR.toFixed(1));
near(rs.tL, 50 / gL.pmm, .05, '左轨逐像素跟手');
let rdraw = stageOpsFrom(sFrom);
ok(hasText(rdraw, /^左轮行程 \+/) && hasText(rdraw, /^右轮行程 \+000\.0mm$/),
  '只有左轮行程标注移动');
onStageOf(R, 'touchend', gL.x, yL0 - 46);
const yR0 = rs.rrelY(gR, 0);
onStageOf(R, 'touchstart', gR.x, yR0 + 4);
onStageOf(R, 'touchmove', gR.x, yR0 + 4 + 40);
ok(rs.tR < -15 && Math.abs(rs.tL - 50 / gL.pmm) < .1,
  '右轨只动右轮: R=' + rs.tR.toFixed(1) + ' / L=' + rs.tL.toFixed(1));
onStageOf(R, 'touchend', gR.x, yR0 + 44);
const rp2 = rs.pose();
ok(rp2.camberL < rp0.camberL - 1 && rp2.camberR > rp0.camberR + 1,
  '左高右低让整体桥侧倾: 外倾 ' + rp0.camberL.toFixed(2) + '°/' + rp0.camberR.toFixed(2) + '° -> ' +
  rp2.camberL.toFixed(2) + '°/' + rp2.camberR.toFixed(2) + '°');

/* dragging the wheel heaves both wheels together */
const tbL = rs.tL, tbR = rs.tR;
const pwc = rs.proj(rs.pose().wheelL);
onStageOf(R, 'touchstart', pwc[0], pwc[1]);
ok(rs._drag && rs._drag.mode === 'wheel', '按在车轮投影上识别为 wheel（整体桥共同升降）');
onStageOf(R, 'touchmove', pwc[0], pwc[1] - 4);
ok(rs.tL - tbL > 3 && Math.abs((rs.tL - tbL) - (rs.tR - tbR)) < 1e-6,
  '拖动模型让两轮同量升高 (+' + (rs.tL - tbL).toFixed(1) + ' mm)');
onStageOf(R, 'touchend', pwc[0], pwc[1] - 4);

/* pills on both rails */
ok(rs.PRESETS.map((pr) => pr.rel.toFixed(1)).join('/') === '0.0/-38.1/-50.8/-63.5/-76.2',
  '五档升高落在 −25.4mm 分度上: ' + rs.PRESETS.map((pr) => pr.label).join('/'));
const rowsR = rs.rearLiftRows(rs.rearRailGeom('L'));
ok(rowsR.every((y, i) => y >= gL.top && y <= gL.bot && (!i || y - rowsR[i - 1] >= 20)),
  '两侧药丸行不重叠且不出轨');
ok(rs._rpills.L.every((b) => b.x === 0 && b.w === 25) &&
   rs._rpills.R.every((b) => b.x === rs.W - 25 && b.w === 25),
  '药丸列贴住左右外缘 0 / ' + (rs.W - 25));
sFrom = nodes['#stage'].ctx.rec.ops.length;
const pb = rs._rpills.L[3];
const hitP = rs.rearPresetAt(pb.tx + 5, pb.ty + 10);
ok(hitP && hitP.side === 'L' && hitP.i === 3, '左轨 2.5″ 药丸命中');
onStageOf(R, 'touchstart', pb.tx + 5, pb.ty + 10);
nodes['#stage'].flushRaf();
ok(R._pill === true, '点按药丸后进入滑行状态');
onStageOf(R, 'touchend', pb.tx + 5, pb.ty + 10);
ok(Math.abs(rs.tL - rs.PRESETS[3].rel) < .05 && Math.abs(rs.tR - rs.PRESETS[3].rel) < .05,
  '2.5″ 让两轮一起滑到 −63.5mm: ' + rs.tL.toFixed(2) + '/' + rs.tR.toFixed(2));
rdraw = stageOpsFrom(sFrom);
ok(hasText(rdraw, '左轮行程 −063.5mm') && hasText(rdraw, '右轮行程 −063.5mm'),
  '两侧行程标注同步到 −063.5mm');
ok(rs._rpills.L[3].on && rs._rpills.R[3].on &&
   rs._rpills.L.filter((b) => b.on).length === 1 && rs._rpills.R.filter((b) => b.on).length === 1,
  '两轨都只高亮 2.5″ 这一颗');

/* views via the canvas switch: 侧视 / 俯视 / back to 后视 */
const side = switchView(R, rs, 1);
ok(R.data.view === 'side' && rs.view === 'side' && dot3(rs.cam.fwd, [0, 1, 0]) > .999,
  '点「侧视」换到内侧面');
ok(R._charts.keys().join('/') === 'longitudinal/anti_squat_pct', '侧视曲线为后桥纵向位移与 Anti-Squat');
const spl = side.pops.filter((o) => o.type === 'stroke' && o.path.length > 60);
const sideRects = side.pops.filter((o) => o.type === 'rect');
const sideStock = sideRects.filter((o) => STOCK_FILL.test(o.style));
ok(spl.length === 2 && spl.every((o) => o.style === rpal.accent) &&
   sideRects.length === 2 && sideStock.length === 2 &&
   sideStock.every((o) => o.w > 20 && o.h > 0),
  '纵向位移与 Anti-Squat 都是主色折线，仅填充原厂行程范围（无容差带）');
ok(side.pops.some((o) => o.type === 'text' && o.y === 17 && o.text === '后桥纵向位移') &&
   side.pops.some((o) => o.type === 'text' && o.y === 17 && o.text === 'Anti-Squat') &&
   hasText(side.pops, '后移为正 · 零线=原厂') &&
   hasText(side.pops, '零线=无抗下蹲') &&
   hasText(side.pops, '加速抗下蹲') &&
   hasText(side.pops, '后桥整体压缩行程') &&
   !hasText(side.pops, '右高') && !hasText(side.pops, '左高') &&
   side.pops.some((o) => o.type === 'text' && /^(0\.0|[+−]\d+\.\d) mm$/.test(o.text)) &&
   side.pops.some((o) => o.type === 'text' && /^（(原位|后移|前移)）$/.test(o.text)),
  '纵向位移与 Anti-Squat 图画图名、整体压缩行程横轴、符号约定与当前值');
ok(side.sops.some((o) => o.type === 'text' &&
   /^轮心行程 左 [+−]\d{3}\.\dmm \/ 右 [+−]\d{3}\.\dmm$/.test(o.text)) &&
   side.sops.some((o) => o.type === 'text' &&
   /^后桥纵向位移 (0\.0|[+−]\d+\.\d) mm（(原位|后移|前移)）$/.test(o.text)) &&
   !hasText(side.sops, /后桥横向位移/),
  '侧视标出合并轮心行程与后桥纵向位移');
ok(!side.sops.some((o) => o.type === 'text' && /^左外倾 |^右外倾 |放大 10×/.test(o.text)),
  '侧视不画外倾 / 推进角楔形');

const top = switchView(R, rs, 2);
ok(R._charts.keys().join('/') === 'thrust' && rs.view === 'top', '俯视曲线为后桥推进角');
const tc = rs.cam;
ok(dot3(tc.fwd, [0, 0, -1]) > .999 && dot3(tc.up, [-1, 0, 0]) > .999, '俯视仍俯视且车头朝上');
const tp = top.pops.filter((o) => o.type === 'stroke' && o.path.length > 60);
ok(tp.length === 1 && tp[0].style === rpal.accent, '推进角曲线是单条主色折线');
ok(hasText(top.pops, /mm$/) && hasText(top.pops, /^标准 0′ ± 15′$/) &&
   hasText(top.pops, /^偏差 [+−]\d+′$/),
  '横轴仍以轮高差为单位，下方印 0′±15′ 标准与偏差');
ok(top.pops.some((o) => o.type === 'text' && /^偏差 /.test(o.text) &&
   o.style === rpal.good), '推进角偏差在容差内用绿色');
const rbandTop = top.pops.filter((o) => o.type === 'rect' && !STOCK_FILL.test(o.style));
ok(rbandTop.length === 1 && rbandTop[0].w > 250 && rbandTop[0].h > 0,
  '推进角图画 0′±15′ 容差带: ' + rbandTop.map((o) => Math.round(o.w)).join('/'));
const rstockTop = stockRects(top.pops);
ok(rstockTop.length === 1 && rstockTop[0].w > 250 && rstockTop[0].h > 0,
  '推进角图同一原厂行程范围灰色填充（轮高差覆盖整个 ±200mm）: ' + rstockTop.map((o) => Math.round(o.w)).join('/') + 'px');
ok(top.pops.some((o) => o.type === 'stroke' && o.dash && o.dash.join() === '4,4' &&
   o.path.length === 2 && o.path[0].y === o.path[1].y),
  '推进角图标出 0′ 目标虚线');
ok(top.sops.some((o) => o.type === 'text' && /^后桥推进角 [+−]\d+\.\d\d°（放大 10×）$/.test(o.text)),
  '俯视标出推进角与放大倍数');
const propLbl = top.sops.filter((o) => o.type === 'text' && /^后桥推进角 [+−]/.test(o.text)).pop();
ok(propLbl && propLbl.x > 0 && propLbl.x < rs.W && propLbl.y > 0 && propLbl.y < rs.H,
  '推进角标签留在舞台内');
ok(hasText(top.sops, '车辆前进方向') && !hasText(top.sops, /接地面/),
  '俯视用车辆前进方向代替地平线');
const propBase = top.sops.filter((o) => o.type === 'stroke' && o.dash && o.dash.join() === '4,4' &&
  o.path.length === 2 && Math.abs(o.path[0].x - o.path[1].x) < .01 &&
  o.path[1].y < o.path[0].y).pop();
ok(!!propBase, '推进角基准线从后桥中点沿车辆前进方向（俯视屏幕向上）');
const propRay = propBase && top.sops.filter((o) => o.type === 'stroke' &&
  o.path.length === 2 && o.style === rpal.accent &&
  Math.abs(o.path[0].x - propBase.path[0].x) < .01 &&
  Math.abs(o.path[0].y - propBase.path[0].y) < .01).pop();
ok(!!propRay, '推进角标注射线从同一后桥中点出发');
if (propBase && propRay) {
  const rx = propRay.path[1].x - propRay.path[0].x;
  const ry = propRay.path[1].y - propRay.path[0].y;
  const drawnDeg = Math.atan2(rx, -ry) * 180 / Math.PI;
  ok(ry < 0, '标注射线指向车辆前进方向一侧（屏幕上方）');
  near(drawnDeg / 10, rs.pose().thrust, .02,
    '标注射线为后桥行驶方向，其与车辆前进方向的夹角即后桥推进角（放大 10×）');
}
const strayTop = top.sops.filter((o) => o.type === 'text' &&
  (o.x < -2 || o.x > rs.W + 2 || o.y < -6 || o.y > rs.H + 6));
ok(strayTop.length === 0, '俯视标签均未掉出画布');

const rback = switchView(R, rs, 0);
ok(rs.view === 'front' && R._charts.keys().join('/') === 'camber/lateral' && dot3(rs.cam.fwd, [-1, 0, 0]) > .999,
  '点「后视」回到后视与外倾/横向位移双图');
ok(rback.sops.some((o) => o.type === 'text' && /^左外倾 /.test(o.text)), '后视重新画出外倾楔形');

/* back to front on the same page */
ok(/susp=rear/.test(R.shareQuery()), '后悬架分享路径带回 susp=rear');
const nBack = nodes['#stage'].ctx.rec.ops.length;
R.pickSusp('front');
ok(R.data.susp === 'front' && rs.susp === 'front' &&
   R._charts.keys().join('/') === 'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm',
  'pickSusp(front) 回到双叉臂六图');
ok(rs._viewLabels.join('/') === '前视/侧视/俯视/三维', '切回前悬架后首个视角按钮变回「前视」');
ok(dot3(rs.cam.fwd, [1, 0, 0]) > .999, '前视重新朝车头后方看');
near(rs.rel(), 0, 0.6, '前悬架行程保持原值');
ok(!!thumbAt(stageOpsFrom(nBack), rs.railGeom().x), '前悬架单轨拇指重新出现在轨道上');
ok(!/susp=rear/.test(R.shareQuery()), '切回前悬架后分享路径不再带 susp');
R.onUnload();

/* front -> rear through pickSusp on a fresh boot */
const M = makePage({});
const M0s = nodes['#stage'].ctx.rec.ops.length;
const altM = M.data.plotAlt;
M.pickSusp('rear');
const mOps = stageOpsFrom(M0s);
ok(M.data.susp === 'rear' && M.stage.susp === 'rear' &&
   M._charts.keys().join('/') === 'camber/lateral', 'pickSusp(rear) 切到后悬架与外倾/横向位移曲线');
ok(M.data.plotAlt === !altM, '切后悬架时重建曲线画布，换掉旧原生层');
ok(M.stage._viewLabels.join('/') === '后视/侧视/俯视/三维', '视角按钮切到后悬架标签');
ok(M.stage.rasm && M.stage.rasm.faces > 0 && badAll(M).length === 0,
  '后悬架灰模按需装配且颜色合法');
ok(hasText(mOps, '左轮行程') &&
   !!thumbAt(mOps, M.stage.rearRailGeom('L').x), '后视滑轨与读数是切过去那一刻画出的');
M.pickSusp({ currentTarget: { dataset: { a: 'front' } } });
ok(M.data.susp === 'front' &&
   M._charts.keys().join('/') === 'sai_deg/camber_deg/scrub_mm/kp_offset_mm/motion_ratio/roll_center_mm' &&
   !/susp=rear/.test(M.shareQuery()), 'bindtap 事件对象的 data-a 能切回前悬架');
M.onUnload();

/* rear 三维 deep link */
const RI0s = nodes['#stage'].ctx.rec.ops.length, RI0p = nodes['#plot'].ctx.rec.ops.length;
const RI = makePage({ susp: 'rear', v: 'iso' });
const riOps = stageOpsFrom(RI0s), riPlot = plotOpsFrom(RI0p);
const ris = RI.stage, ric = ris.cam;
ok(ris.susp === 'rear' && ris.view === 'iso' && RI._charts.keys().length === 0 &&
   RI.data.chartH === 0,
  '后悬架三维深链接直接启动，不画曲线且高度归零');
ok(dot3(ric.fwd, [-0.5, 0.5, -S2]) > .999 && dot3(ric.up, [-0.5, 0.5, S2]) > .999 &&
   dot3(ric.right, [S2, S2, 0]) > .999, '后三维站在左后方 45° 俯视，车右朝屏幕右侧');
ok(hasText(riOps, '三维 · 正交 45°'), '后悬架舞台标注 三维 · 正交 45°');
const rIsoFaces = ris.rasm.faces, riTmp = makeCtx(makeCanvas(364, 455));
const riFull = ris.rasm.draw(riTmp, ris.cam, ris.pose(), ris.minPx());
const riBare = ris.rasm.draw(riTmp, ris.cam, ris.pose(), ris.minPx(), { hideWheels: true });
ok(rIsoFaces === riBare && riFull > riBare,
  '后三维隐藏左右轮胎与轮毂: ' + rIsoFaces + ' faces（含车轮时 ' + riFull + '）');
ok(!riOps.some((o) => o.type === 'text' && /^左外倾 |^右外倾 |放大 10×|接地面|前进方向/.test(o.text)),
  '后三维不画外倾/推进角楔形、地平线或俯视基准');
const riDots = riOps.filter((o) => o.type === 'fill' && o.path.length === 1 && o.path[0].r === 3.4);
ok(riDots.length === 2 && riDots.some((d) => d.style === rpal.accent) &&
   riDots.some((d) => d.style === rpal.alt), '左右接地圆点用主色 / 次色标出');
const riGrid = riOps.filter((o) => o.type === 'stroke' && o.style === gridCol);
const ria = ric.area;
ok(riGrid.length >= 8 && riGrid.every((o) => o.path.length === 2 && o.path.every((q) =>
    q.x >= ria.x - .01 && q.x <= ria.x + ria.w + .01 && q.y >= ria.y - .01 && q.y <= ria.y + ria.h + .01)),
  '后三维地面网格已裁进取景区: ' + riGrid.length + ' 段');
ok(riPlot.length === 0, '后三维不画任何曲线图');
ok(badAll(RI).length === 0, '后三维颜色全部合法');
const riStray = riOps.filter((o) => o.type === 'text' &&
  (o.x < -2 || o.x > ris.W + 2 || o.y < -6 || o.y > ris.H + 6));
ok(riStray.length === 0, '后三维标签均未掉出画布');
const rigL = ris.rearRailGeom('L'), riyL = ris.rrelY(rigL, 0);
const rit0L = ris.tL, rit0R = ris.tR;
onStageOf(RI, 'touchstart', rigL.x, riyL + 4);
onStageOf(RI, 'touchmove', rigL.x, riyL + 4 - 30);
onStageOf(RI, 'touchend', rigL.x, riyL - 26);
ok(ris.tL > rit0L + 10 && Math.abs(ris.tR - rit0R) < 1e-9,
  '后三维里左轨单独拖动: L=' + ris.tL.toFixed(1) + ' R=' + ris.tR.toFixed(1));
const riwc = ris.proj(ris.pose().wheelL), rit1L = ris.tL, rit1R = ris.tR;
onStageOf(RI, 'touchstart', riwc[0], riwc[1]);
ok(ris._drag && ris._drag.mode === 'wheel', '后三维按在车轮投影上进入整体拖动');
onStageOf(RI, 'touchmove', riwc[0], riwc[1] - 4);
const ridL = ris.tL - rit1L, ridR = ris.tR - rit1R;
onStageOf(RI, 'touchend', riwc[0], riwc[1] - 4);
ok(ridL > 3 && Math.abs(ridL - ridR) < 1e-6,
  '后三维拖动模型让两轮同量升降 (+' + ridL.toFixed(1) + ' mm)');
RI.onUnload();

const RG = makePage({ susp: 'rear', theme: 'green' });
ok(RG.stage.PAL.alt === '#1556aa' && RG.stage.susp === 'rear', '白绿主题的后悬架次色为 #1556aa');
ok(badAll(RG).length === 0, '白绿后悬架无非法颜色');
RG.onUnload();

/* ----------------------------------------------------------- step seven */
console.log('\n--- ⑦ 模拟四轮定位（四滑块 / 上下可调复选框 / 一键四轮定位 / 原厂参照 / 复位 / 深链接）');
const G_WB = require(p.join(DIST, 'engine', 'kinematics.js'));
const wxml = fs.readFileSync(p.join(DIST, 'pages', 'index', 'index.wxml'), 'utf8');
const wIxStage = wxml.indexOf('id="stage"'), wIxPlot = wxml.indexOf('id="plotA"'),
      wIxCurveSec = wxml.indexOf('悬架几何图表'), wIxAdj = wxml.indexOf('模拟四轮定位');
ok(wIxStage >= 0 && wIxAdj > wIxStage && wIxCurveSec > wIxAdj && wIxPlot > wIxCurveSec,
  '模拟四轮定位与曲线区在舞台卡片内、曲线卡之前');
ok(wIxCurveSec >= 0 && wxml.indexOf('定位角度、Scrub 与主销几何曲线') < 0,
  '曲线区标题改为「悬架几何图表」');
ok((wxml.match(/class="arow/g) || []).length === 4 &&
   (wxml.match(/<slider /g) || []).length === 4 &&
   !/class="ar"/.test(wxml.slice(wIxAdj)),
  '四个滑块行都用 .arow（两个上支臂 + 两个下支臂），不与车型下拉箭头的 .ar 重名');
const adjOrder = ['模拟四轮定位', '使用可调上控制臂', '上控制臂前安装点', '上控制臂后安装点',
  '使用可调下控制臂', '下控制臂前安装点', '下控制臂后安装点']
  .map((t) => wxml.indexOf(t, wIxAdj));
ok(adjOrder.every((v, i) => v >= 0 && (i === 0 || v > adjOrder[i - 1])),
  '模板顺序：上控制臂复选框 + 前/后安装点，再下控制臂复选框 + 前/后安装点');
const wxss = fs.readFileSync(p.join(DIST, 'pages', 'index', 'index.wxss'), 'utf8');
ok(/\.ax\s*\{[^}]*align-self:\s*center/.test(wxss) &&
   /\.secrow\s*\{[^}]*justify-content:\s*space-between/.test(wxss) &&
   /<view class="sec secrow">[\s\S]*?<view class="ax">/.test(wxml),
  '前后悬架切换放在「悬架几何动态展示」标题行右上角');
ok(/\.ar\s*\{[^}]*position:\s*absolute/.test(wxss) && /\.arow\s*\{/.test(wxss) &&
   !/\.adj\s*\{[^}]*background/.test(wxss),
  'wxss 中 .ar 只留给下拉三角，定位块是舞台卡内的分隔区而非独立卡片');
ok(/wx:if="\{\{hasAdj && susp === 'front'\}\}"/.test(wxml) &&
   /bindtap="onAdjHelp"/.test(wxml) && /bindtap="onAdjReset"/.test(wxml) &&
   /bindtap="onAdjAlign"/.test(wxml) && /一键四轮定位/.test(wxml) &&
   /bindchange="onAdjF"/.test(wxml) && /bindchange="onAdjR"/.test(wxml),
  '模板含前悬架条件、下支臂滑块、一键四轮定位、复位与问号入口');
ok(/class="at" bindtap="onAdjToggle"/.test(wxml) &&
   /class="chev \{\{adjOpen \? 'on' : ''\}\}"/.test(wxml) &&
   /class="adjbody" wx:if="\{\{adjOpen\}\}"/.test(wxml) &&
   /bindtouchstart="onPlotTouch"/.test(wxml),
  '模拟四轮定位标题行可点击折叠，内容体按 adjOpen 显示；曲线画布接 touchstart');
ok(/\.chev\s*\{/.test(wxss) && /\.chev\.on\s*\{[^}]*transform:\s*rotate/.test(wxss) &&
   /\.ah\s*\{[^}]*margin-bottom:\s*0/.test(wxss),
  '折叠箭头与标题行样式齐备');
ok(/bindtap="onUcaToggle"/.test(wxml) && /使用可调上控制臂/.test(wxml) &&
   /bindtap="onLcaToggle"/.test(wxml) && /使用可调下控制臂/.test(wxml) &&
   /disabled="\{\{!ucaOn\}\}"/.test(wxml) &&
   /bindchange="onAdjUF"/.test(wxml) && /bindchange="onAdjUR"/.test(wxml) &&
   !/<view class="arow \{\{ucaOn \? '' : 'frozen'\}\}" wx:if/.test(wxml) &&
   /class="arow \{\{ucaOn \? '' : 'frozen'\}\}"/.test(wxml),
  '模板含上下控制臂两个复选框、四个滑块，上支臂滑块按 ucaOn 冻结而非隐藏');
ok(/\.uc\s*\{/.test(wxss) && /\.cb\s*\{/.test(wxss) && /\.cb\.on\s*\{/.test(wxss) &&
   /\.arow\.frozen\s*\{/.test(wxss),
  '复选框、勾选态与冻结灰显样式齐备');
ok(/滑块为安装孔内偏心螺丝/.test(wxml) && /灰虚线/.test(wxml), '说明文字在模板中（默认折叠）');

const A0p = nodes['#plot'].ctx.rec.ops.length;
const A = makePage({});
const aInitPlot = plotOpsFrom(A0p);
const as = A.stage;
ok(A.data.hasAdj === true && A.data.adjNote === false && A.data.adjOpen === false,
  '模拟四轮定位默认折叠，? 提示默认收起');
ok(as.ADJ && Math.abs(as.sf - 5.02) < 1e-9 && Math.abs(as.sr + 0.65) < 1e-9,
  '滑块起始于实测位置 +5.02 / −0.65 mm');
near(A.data.adjF, 5.02, 0.001, '前滑块初值 +5.02');
near(A.data.adjR, -0.65, 0.001, '后滑块初值 −0.65');
ok(A.data.adjFv === '+5.02 mm' && A.data.adjRv === '−0.65 mm', '读数标签初值 +5.02 mm / −0.65 mm');
ok(A.data.adjFr === '±9.39 mm' && A.data.adjRr === '±9.26 mm', '滑块旁印出实测孔位半行程');
near(A.data.adjMinF, -9.39, 0, '前滑块范围 ±9.39');
near(A.data.adjMaxR, 9.26, 0, '后滑块范围 ±9.26');
ok(A.data.ucaOn === false && as.ucaOn === false && A.data.adjUF === 0 && A.data.adjUR === 0 &&
   A.data.lcaOn === false && as.lcaOn === false,
  '上下可调控制臂默认不勾选，上支臂滑块初值 0');
ok(A.data.adjMinU === -20 && A.data.adjMaxU === 20 && A.data.adjULim === '±20 mm',
  '上支臂滑块范围 ±20 mm');
ok(A.data.adjUFv === '+0.00 mm' && A.data.adjURv === '+0.00 mm', '上支臂读数初值 +0.00 mm');
ok(!as.adjShifted(), '原厂滑块未偏移');
ok(!aInitPlot.some((o) => o.type === 'stroke' && o.dash && o.dash.join() === '3,3' && o.path.length > 40),
  '原厂位置时曲线图上没有灰虚线参照');

A.onAdjHelp();
ok(A.data.adjNote === true, '点 ? 弹出说明');
A.onAdjHelp();
ok(A.data.adjNote === false, '再点 ? 收起说明');

/* 折叠面板：点标题展开并重新量取 #plot 位置；再点收起并连带收起说明。 */
const savedPlotTop = LAYOUT['#plot'].top;
LAYOUT['#plot'].top = 760;
const at0 = nodes['#plot'].ctx.rec.ops.length;
const altAdj = A.data.plotAlt;
A.onAdjToggle();
ok(A.data.adjOpen === true && A._plotRect && A._plotRect.top === 760 &&
   nodes['#plot'].ctx.rec.ops.length > at0 && A.data.plotAlt === !altAdj,
  '点标题展开定位面板，重建曲线画布并重新量取位置重画');
LAYOUT['#plot'].top = savedPlotTop;
A.onAdjHelp();
ok(A.data.adjOpen === true && A.data.adjNote === true, '展开后说明可打开');
A.onAdjToggle();
ok(A.data.adjOpen === false && A.data.adjNote === false &&
   A._plotRect.top === savedPlotTop,
  '再点标题收起面板，说明一并收起并复位画布测量');

const deltaOps = (ops) => ops.filter((o) => o.type === 'text' && o.font === '9px sans-serif' &&
  /^[+−][\d.]+[°′]$/.test(o.text));
const expDelta = (key, val) => {
  const a = as.SPEC[key], d = val - a.target_deg;
  return a.as_minutes ? sgn(d * 60, 0) + '′' : sgn(d, 2) + '°';
};

/* move front pivot to the inboard end of the slot */
let as0 = nodes['#stage'].ctx.rec.ops.length, ap0 = nodes['#plot'].ctx.rec.ops.length;
A.onAdjF({ detail: { value: 9.39 } });
let aOps = stageOpsFrom(as0), aPlot = plotOpsFrom(ap0);
near(as.sf, 9.39, 0, '前滑块推到 +9.39mm');
ok(as.adjShifted(), '标记为已偏移');
ok(A.data.adjFv === '+9.39 mm', '前读数跟随到 +9.39 mm');
const p1a = as.solve(as.th);
near(p1a.travel - G.factory_travel_mm, 0, 0.02, '移动偏心螺丝保持轮心高度');
near(p1a.sai, 12.0054, 0.01, '前 +9.39mm: 主销内倾');
near(p1a.caster, 4.4184, 0.01, '前 +9.39mm: 主销后倾');
near(p1a.camber, 0.0957, 0.01, '前 +9.39mm: 前轮外倾');
near(p1a.toe, 0.1306, 0.01, '前 +9.39mm: 前轮前束');
ok(hasText(aOps, p1a.sai.toFixed(2) + '°') && hasText(aOps, p1a.caster.toFixed(2) + '°') &&
   hasText(aOps, p1a.camber.toFixed(2) + '°') && hasText(aOps, p1a.toe.toFixed(2) + '°'),
  '画布读数重印四个角度');
const d1 = deltaOps(aOps);
ok(d1.length === 4 && d1.every((o) => o.style === as.PAL.good),
  '+9.39mm / 后原厂：原厂高度下四项仍在公差内');
const baseLines = aPlot.filter((o) => o.type === 'stroke' && o.dash && o.dash.join() === '3,3' &&
  o.path.length >= 40 && o.path.length <= 61);
const accentMain = aPlot.filter((o) => o.type === 'stroke' && o.path.length === 121 &&
  o.style === as.PAL.accent);
const scrubMain = aPlot.filter((o) => o.type === 'stroke' && o.path.length === 121 &&
  o.style === as.PAL.alt);
ok(baseLines.length === 6 && baseLines.every((o) => o.style !== as.PAL.accent),
  '六张图各加一条灰虚线原厂安装位曲线（61 点）');
ok(accentMain.length === 6, '六张图的主曲线都是 121 点主色折线（含横向位移）');
ok(scrubMain.length === 0, '横向位移不再使用次色折线');
const aBase = as.baseSeries();
ok(aBase && aBase.s.kp_offset_mm && aBase.s.kp_offset_mm.length === 61 &&
   aBase.s.kp_offset_mm[0] !== null && aBase.s.trail_mm && aBase.s.trail_mm.length === 61 &&
   aBase.s.trail_mm[0] !== null,
  '原厂参照序列带上主销偏距与主销拖距');

/* swing the rear pivot outboard as well */
as0 = nodes['#stage'].ctx.rec.ops.length; ap0 = nodes['#plot'].ctx.rec.ops.length;
A.onAdjR({ detail: { value: -9.26 } });
aOps = stageOpsFrom(as0); aPlot = plotOpsFrom(ap0);
near(as.sr, -9.26, 0, '后滑块移至 −9.26mm');
ok(A.data.adjRv === '−9.26 mm', '后读数印出 −9.26 mm');
const p2a = as.solve(as.th);
near(p2a.sai, 12.4841, 0.01, '两偏心都动: 主销内倾');
near(p2a.caster, 5.2583, 0.01, '两偏心都动: 主销后倾');
near(p2a.camber, 0.1070, 0.01, '两偏心都动: 前轮外倾');
near(p2a.toe, 0.1203, 0.01, '两偏心都动: 前轮前束');

/* 1.5″ lift: three angles green, toe stays out (tie rod fixed) */
as0 = nodes['#stage'].ctx.rec.ops.length;
const ap1 = as._pills[1];
onStageOf(A, 'touchstart', ap1.tx + 8, ap1.ty + 14);
nodes['#stage'].flushRaf();
onStageOf(A, 'touchend', ap1.tx + 8, ap1.ty + 14);
near(as.rel(), -38.1, 0.05, '点 1.5″ 落到 −38.1mm');
const p3a = as.solve(as.th);
near(p3a.sai, 12.7196, 0.01, '1.5″ +9.39/-9.26: 主销内倾');
near(p3a.caster, 3.7988, 0.01, '1.5″ +9.39/-9.26: 主销后倾');
near(p3a.camber, -0.1276, 0.01, '1.5″ +9.39/-9.26: 前轮外倾');
near(p3a.toe, -0.2165, 0.01, '1.5″ +9.39/-9.26: 前轮前束');
aOps = stageOpsFrom(as0);
const d3 = deltaOps(aOps).slice(-4);
ok(d3.length === 4 && d3.map((o) => o.style).join(',') ===
   [as.PAL.good, as.PAL.good, as.PAL.good, as.PAL.bad].join(','),
  '1.5″ 两偏心到极限：主销内倾/后倾/外倾绿，前束红');
ok(d3[0].text === expDelta('sai_deg', p3a.sai) && d3[1].text === expDelta('caster_deg', p3a.caster) &&
   d3[2].text === expDelta('camber_deg', p3a.camber) && d3[3].text === expDelta('toe_deg', p3a.toe),
  '四项偏差读数: ' + d3.map((o) => o.text).join(' '));
ok(hasText(aOps, '轮心行程 −038.1mm') &&
   aOps.some((o) => o.type === 'text' && /^主销内倾 \d+\.\d\d°$/.test(o.text)) &&
   !hasText(aOps, /^轮心行程：|^减震长度：/),
  '轮心行程与主销内倾标注同步 1.5″ 药丸，不再叠底部读数');
ok(as._pills[1].on, '1.5″ 药丸高亮');

/* 2.0″: caster leaves the band */
as0 = nodes['#stage'].ctx.rec.ops.length;
const ap2 = as._pills[2];
onStageOf(A, 'touchstart', ap2.tx + 8, ap2.ty + 14);
nodes['#stage'].flushRaf();
onStageOf(A, 'touchend', ap2.tx + 8, ap2.ty + 14);
near(as.rel(), -50.8, 0.05, '2.0″ 落到 −50.8mm');
const p4a = as.solve(as.th);
const d4 = deltaOps(stageOpsFrom(as0)).slice(-4);
ok(p4a.caster < 3.5 && d4[1].style === as.PAL.bad,
  '2.0″ 到偏心极限后主销后倾 ' + p4a.caster.toFixed(2) + '° 已出公差');

/* reset returns to factory mounts at the same ride height */
ap0 = nodes['#plot'].ctx.rec.ops.length;
A.onAdjReset();
aPlot = plotOpsFrom(ap0);
near(as.sf, 5.02, 0.001, '复位恢复前孔位 +5.02mm');
near(as.sr, -0.65, 0.001, '复位恢复后孔位 −0.65mm');
near(A.data.adjF, 5.02, 0.001, '前滑块回弹到 +5.02');
near(A.data.adjR, -0.65, 0.001, '后滑块回弹到 −0.65');
ok(A.data.adjFv === '+5.02 mm' && A.data.adjRv === '−0.65 mm', '读数同步回原厂');
ok(!as.adjShifted(), '复位清除偏移标记');
near(as.rel(), -50.8, 0.05, '复位保持 2.0″ 升高高度不跳变');
const p5a = as.solve(as.th);
const fw = new G_WB.Wishbone(G);
const fp = fw.solveWheelHeight(G.spec_pose.wheel_centre[2] - 50.8);
near(p5a.sai, fp.sai, 0.001, '复位后主销内倾与原厂安装位求解器一致');
near(p5a.caster, fp.caster, 0.001, '复位后主销后倾与原厂安装位求解器一致');
near(p5a.camber, fp.camber, 0.001, '复位后前轮外倾与原厂安装位求解器一致');
near(p5a.toe, fp.toe, 0.001, '复位后前轮前束与原厂安装位求解器一致');
ok(!aPlot.some((o) => o.type === 'stroke' && o.dash && o.dash.join() === '3,3' && o.path.length > 40),
  '复位后灰虚线原厂参照消失');

A.onAdjF({ detail: { value: 50 } });
near(as.sf, 9.39, 0, '超出孔位的滑块值被夹到 +9.39mm');
ok(A.data.adjFv === '+9.39 mm', '读数显示夹紧后的位置');
ok(badAll(A).length === 0, '拖动偏心螺丝全程无非法颜色 / NaN');

/* deep links */
const D0s = nodes['#stage'].ctx.rec.ops.length, D0p = nodes['#plot'].ctx.rec.ops.length;
const D = makePage({ sf: '9.39', sr: '-9.26', lift: '1.5' });
const dOps = stageOpsFrom(D0s), dPlot = plotOpsFrom(D0p);
near(D.stage.sf, 9.39, 0.001, '?sf=9.39 重开前偏心');
near(D.stage.sr, -9.26, 0.001, '?sr=-9.26 重开后偏心');
ok(D.data.adjOpen === true, '带安装点深链接时模拟四轮定位自动展开');
near(D.data.adjF, 9.39, 0.001, '前滑块取到深链接值');
near(D.data.adjR, -9.26, 0.001, '后滑块取到深链接值');
ok(D.data.adjFv === '+9.39 mm' && D.data.adjRv === '−9.26 mm', '读数显示深链接值');
near(D.stage.rel(), -38.1, 0.05, '?lift=1.5 落到同一轮心高度');
ok(hasText(dOps, '轮心行程 −038.1mm'), '深链接的行程读数一致');
const dp = D.stage.solve(D.stage.th);
near(dp.sai, 12.7196, 0.01, '深链接偏移姿态复现主销内倾');
near(dp.caster, 3.7988, 0.01, '深链接偏移姿态复现主销后倾');
ok(dPlot.some((o) => o.type === 'stroke' && o.dash && o.dash.join() === '3,3' &&
   o.path.length >= 40 && o.path.length <= 61), '深链接启动时灰虚线参照已画');
ok(dPlot.filter((o) => o.type === 'stroke' && o.path.length === 121 &&
   o.style === D.stage.PAL.accent).length >= 3, '深链接启动时主曲线已画');
const C2 = makePage({ sf: '99', sr: '-99' });
near(C2.stage.sf, 9.39, 0.001, '?sf 超界夹到 +9.39mm');
near(C2.stage.sr, -9.26, 0.001, '?sr 超界夹到 −9.26mm');
ok(C2.data.adjFv === '+9.39 mm' && C2.data.adjRv === '−9.26 mm', '夹紧值同步到读数');

/* 四滑块布局：上下可调复选框、冻结上支臂、下支臂扩程与一键四轮定位 */
const U0s = nodes['#stage'].ctx.rec.ops.length, U0p = nodes['#plot'].ctx.rec.ops.length;
const UCA = makePage({});
const us = UCA.stage;
ok(UCA.data.ucaOn === false && us.ucaOn === false &&
   UCA.data.lcaOn === false && us.lcaOn === false &&
   UCA.data.adjMinF === -9.39 && UCA.data.adjMaxF === 9.39 &&
   UCA.data.adjMinR === -9.26 && UCA.data.adjMaxR === 9.26 &&
   UCA.data.adjFr === '±9.39 mm' && UCA.data.adjRr === '±9.26 mm',
  '下支臂默认原厂孔位范围、上下复选框均未勾选');
UCA.onAdjUF({ detail: { value: 20 } });
ok(us.uf === 0 && UCA.data.adjUF === 0 && UCA.data.adjUFv === '+0.00 mm' && !us.adjShifted(),
  '未勾选使用可调上控制臂时，上支臂滑块冻结且输入事件被忽略');
UCA.onUcaToggle();
let uOps = stageOpsFrom(U0s);
ok(UCA.data.ucaOn === true && us.ucaOn === true && !us.adjShifted(),
  '勾选使用可调上控制臂后启用，0 位仍是原厂几何');
UCA.onAdjUF({ detail: { value: 20 } });
ok(us.adjShifted() && UCA.data.adjUFv === '+20.00 mm', '上支臂偏移标记与读数跟随');
near(us.uf, 20, 0, '上支臂前滑块推到 +20mm');
near(us.wb.uf[1], -406, 0.01, '+20mm 把上支臂前安装点向车内移 20mm');
near(us.wb.ur[1], -410.5, 0.01, '上支臂后安装点不动');
const up1 = us.solve(us.th);
near(up1.travel - G.factory_travel_mm, 0, 0.02, '移动上支臂安装点保持轮心高度');
near(up1.sai, 12.7217, 0.01, '上支臂前 +20mm: 主销内倾');
near(up1.caster, 2.1776, 0.01, '上支臂前 +20mm: 主销后倾');
near(up1.camber, 0.0698, 0.01, '上支臂前 +20mm: 前轮外倾');
near(up1.toe, 0.1086, 0.01, '上支臂前 +20mm: 前轮前束');
UCA.onAdjUR({ detail: { value: 20 } });
const up2 = us.solve(us.th);
near(up2.sai, 14.4822, 0.01, '上支臂两安装点 +20mm: 主销内倾');
near(up2.caster, 3.9924, 0.01, '上支臂两安装点 +20mm: 主销后倾');
near(up2.camber, 0.0982, 0.01, '上支臂两安装点 +20mm: 前轮外倾');
near(up2.toe, 0.0697, 0.01, '上支臂两安装点 +20mm: 前轮前束');
/* 取消勾选：上支臂重新冻结并清零，回到原厂上摆臂。 */
UCA.onUcaToggle();
ok(!us.ucaOn && !us.adjShifted() && UCA.data.ucaOn === false &&
   us.uf === 0 && us.ur === 0 && UCA.data.adjUF === 0 && UCA.data.adjUR === 0 &&
   UCA.data.adjUFv === '+0.00 mm' && UCA.data.adjURv === '+0.00 mm',
  '取消勾选后上支臂冻结清零并回到原厂上摆臂');
const up3 = us.solve(us.th);
const fwU = new G_WB.Wishbone(G);
const fpU = fwU.solveWheelHeight(G.spec_pose.wheel_centre[2]);
near(up3.sai, fpU.sai, 0.001, '取消勾选后主销内倾与原厂摆臂一致');
near(up3.caster, fpU.caster, 0.001, '取消勾选后主销后倾与原厂摆臂一致');
UCA.onUcaToggle();
ok(us.uf === 0 && us.ur === 0 && !us.adjShifted(),
  '重新勾选从 0 开始，不恢复已丢弃的偏移');
UCA.onAdjUF({ detail: { value: 50 } });
UCA.onAdjUR({ detail: { value: -50 } });
near(us.uf, 20, 0, '上支臂前滑块超界夹到 +20mm');
near(us.ur, -20, 0, '上支臂后滑块超界夹到 −20mm');
ok(UCA.data.adjUFv === '+20.00 mm' && UCA.data.adjURv === '−20.00 mm', '夹紧值同步到上支臂读数');
/* 升高 2.0″ 后可调上支臂把主销后倾拉回。 */
const up2Pill = us._pills[2];
onStageOf(UCA, 'touchstart', up2Pill.tx + 8, up2Pill.ty + 14);
nodes['#stage'].flushRaf();
onStageOf(UCA, 'touchend', up2Pill.tx + 8, up2Pill.ty + 14);
near(us.rel(), -50.8, 0.05, '2.0″ 升高落到 −50.8mm');
UCA.onAdjUF({ detail: { value: -20 } });
UCA.onAdjUR({ detail: { value: 20 } });
const up4 = us.solve(us.th);
near(up4.travel - G.factory_travel_mm, -50.8, 0.05, '上支臂调整保持 2.0″ 升高高度');
near(up4.sai, 14.2914, 0.01, '2.0″ + 上支臂 −20/+20: 主销内倾');
near(up4.caster, 5.1720, 0.01, '2.0″ + 上支臂 −20/+20: 主销后倾');
near(up4.camber, -0.2140, 0.01, '2.0″ + 上支臂 −20/+20: 前轮外倾');
near(up4.toe, -0.4943, 0.01, '2.0″ + 上支臂 −20/+20: 前轮前束');

/* 使用可调下控制臂：范围扩到 ±20mm，取消后收窄并夹紧。 */
UCA.onLcaToggle();
ok(UCA.data.lcaOn === true && us.lcaOn === true &&
   UCA.data.adjMinF === -20 && UCA.data.adjMaxF === 20 &&
   UCA.data.adjMinR === -20 && UCA.data.adjMaxR === 20 &&
   UCA.data.adjFr === '±20 mm' && UCA.data.adjRr === '±20 mm',
  '勾选使用可调下控制臂后两个下支臂滑块扩到 ±20mm');
near(us.sf, 5.02, 0.001, '扩程保留下支臂前当前值');
near(us.sr, -0.65, 0.001, '扩程保留下支臂后当前值');
UCA.onAdjF({ detail: { value: 15 } });
near(us.sf, 15, 0, '扩程后前滑块可到 +15mm');
ok(UCA.data.adjFv === '+15.00 mm', '扩程后前滑块读数 +15.00 mm');
near(us.rel(), -50.8, 0.05, '下支臂扩程调位保持 2.0″ 升高');
const w15 = new G_WB.Wishbone(G, { front: 15, rear: -0.65 },
  { front: us.uf, rear: us.ur }).solveWheelHeight(G.spec_pose.wheel_centre[2] - 50.8);
const sp15 = us.solve(us.th);
near(sp15.sai, w15.sai, 0.001, '下支臂 +15mm 姿态与求解器一致 (SAI)');
near(sp15.caster, w15.caster, 0.001, '下支臂 +15mm 姿态与求解器一致 (caster)');
UCA.onLcaToggle();
ok(!us.lcaOn && UCA.data.lcaOn === false &&
   UCA.data.adjMinF === -9.39 && UCA.data.adjMaxF === 9.39 &&
   UCA.data.adjMinR === -9.26 && UCA.data.adjMaxR === 9.26 &&
   UCA.data.adjFr === '±9.39 mm' && UCA.data.adjRr === '±9.26 mm',
  '取消勾选后下支臂回到原厂孔位范围');
near(us.sf, 9.39, 0.001, '取消扩程把前滑块夹回 +9.39mm');
ok(UCA.data.adjFv === '+9.39 mm', '夹紧后的前滑块读数跟随');
UCA.onLcaToggle();
UCA.onAdjF({ detail: { value: 50 } });
UCA.onAdjR({ detail: { value: -50 } });
near(us.sf, 20, 0, '下支臂前滑块超界夹到 +20mm');
near(us.sr, -20, 0, '下支臂后滑块超界夹到 −20mm');
ok(UCA.data.adjFv === '+20.00 mm' && UCA.data.adjRv === '−20.00 mm', '下支臂夹紧值同步到读数');

/* 分享路径带上上下控制臂勾选与四滑块位置。 */
UCA.onShareAppMessage();
const sharePath = UCA.onShareAppMessage().path;
ok(/lca=1&sf=20\.00&sr=-20\.00&uca=1&uf=-20\.00&ur=20\.00/.test(sharePath),
  '分享路径带上上下可调控制臂与四滑块状态: ' + sharePath);

/* 复位清零四个安装点，保留上下勾选与升高。 */
const upReset0 = nodes['#plot'].ctx.rec.ops.length;
UCA.onAdjReset();
uOps = plotOpsFrom(upReset0);
near(us.sf, 5.02, 0.001, '复位恢复下支臂前安装点 +5.02mm');
near(us.sr, -0.65, 0.001, '复位恢复下支臂后安装点 −0.65mm');
near(us.uf, 0, 0.001, '复位清零上支臂前偏移');
near(us.ur, 0, 0.001, '复位清零上支臂后偏移');
ok(UCA.data.adjFv === '+5.02 mm' && UCA.data.adjRv === '−0.65 mm' &&
   UCA.data.adjUFv === '+0.00 mm' && UCA.data.adjURv === '+0.00 mm',
  '复位后四个读数回原厂');
ok(us.ucaOn === true && us.lcaOn === true && !us.adjShifted() &&
   UCA.data.ucaOn === true && UCA.data.lcaOn === true &&
   UCA.data.adjUF === 0 && UCA.data.adjUR === 0,
  '复位保留上下可调控制臂勾选但清除偏移');
near(us.rel(), -50.8, 0.05, '复位保持 2.0″ 升高高度');
ok(!uOps.some((o) => o.type === 'stroke' && o.dash && o.dash.join() === '3,3' && o.path.length > 40),
  '复位后灰虚线原厂参照消失');

/* 一键四轮定位：按当前勾选在范围内自动求解，滑块与读数同步。 */
const target = G.align;
const err3 = (p) => {
  const ds = [p.sai - target.sai_deg.target_deg,
              p.caster - target.caster_deg.target_deg,
              p.camber - target.camber_deg.target_deg];
  return Math.sqrt(ds[0] * ds[0] + ds[1] * ds[1] + ds[2] * ds[2]);
};
/* 2.0″ with both checked (post-reset state: lower factory, upper zero). */
const preB = us.solve(us.th), errB0 = err3(preB);
UCA.onAdjAlign();
const postB = us.solve(us.th), errB1 = err3(postB);
near(postB.travel - G.factory_travel_mm, -50.8, 0.05, '一键四轮定位（上下均可调）保持 2.0″ 高度');
ok(Math.abs(us.sf) <= 20 + 1e-6 && Math.abs(us.sr) <= 20 + 1e-6 &&
   Math.abs(us.uf) <= 20 + 1e-6 && Math.abs(us.ur) <= 20 + 1e-6,
  '一键四轮定位（上下均可调）四个滑块都在 ±20mm 内');
ok(errB1 < errB0 - 1.0 && errB1 < 0.7 &&
   Math.abs(postB.sai - target.sai_deg.target_deg) < 0.1 &&
   Math.abs(postB.caster - target.caster_deg.target_deg) < 0.1,
  '一键四轮定位（上下均可调）角度接近原厂: ' + postB.sai.toFixed(2) + '° / ' +
  postB.caster.toFixed(2) + '°, 误差 ' + errB1.toFixed(3));
near(UCA.data.adjF, us.sf, 0.005, '一键后下支臂前滑块同步');
near(UCA.data.adjR, us.sr, 0.005, '一键后下支臂后滑块同步');
near(UCA.data.adjUF, us.uf, 0.005, '一键后上支臂前滑块同步');
near(UCA.data.adjUR, us.ur, 0.005, '一键后上支臂后滑块同步');
ok(UCA.data.adjUFv === (us.uf >= 0 ? '+' : '−') + Math.abs(us.uf).toFixed(2) + ' mm' &&
   UCA.data.adjFv === (us.sf >= 0 ? '+' : '−') + Math.abs(us.sf).toFixed(2) + ' mm',
  '一键后读数跟随滑块: ' + UCA.data.adjFv + ' / ' + UCA.data.adjUFv);
ok(UCA.data.lcaOn === true && UCA.data.ucaOn === true, '一键保持上下复选框选中');

/* 2.0″ lower-only (uca unchecked, lca checked) */
UCA.onUcaToggle(); /* off, freezes upper at 0 */
UCA.onAdjReset();
ok(!us.ucaOn && us.lcaOn && us.uf === 0 && us.ur === 0, '切换为仅下支臂可调并复位');
const preL = us.solve(us.th), errL0 = err3(preL);
UCA.onAdjAlign();
const postL = us.solve(us.th), errL1 = err3(postL);
near(postL.travel - G.factory_travel_mm, -50.8, 0.05, '一键四轮定位（仅下支臂）保持 2.0″ 高度');
ok(Math.abs(us.sf) <= 20 + 1e-6 && Math.abs(us.sr) <= 20 + 1e-6 &&
   (Math.abs(us.sf) > G.lca_adjust.front.half_travel_mm + 1e-6 ||
    Math.abs(us.sr) > G.lca_adjust.rear.half_travel_mm + 1e-6),
  '一键四轮定位（仅下支臂）用满 ±20mm 扩程');
ok(us.uf === 0 && us.ur === 0 && UCA.data.adjUF === 0 && UCA.data.adjUR === 0,
  '一键四轮定位（仅下支臂）不动冻结的上支臂');
ok(errL1 < errL0 - 1.0 && errL1 < 0.7,
  '一键四轮定位（仅下支臂）误差下降: ' + errL0.toFixed(3) + ' -> ' + errL1.toFixed(3));

/* 2.0″ upper-only (lca unchecked, uca checked) */
UCA.onLcaToggle(); /* off, clamps lower back to stock slot */
UCA.onAdjReset();
UCA.onUcaToggle(); /* on */
ok(us.ucaOn && !us.lcaOn, '切换为仅上支臂可调');
const preU = us.solve(us.th), errU0 = err3(preU);
UCA.onAdjAlign();
const postU = us.solve(us.th), errU1 = err3(postU);
near(postU.travel - G.factory_travel_mm, -50.8, 0.05, '一键四轮定位（仅上支臂）保持 2.0″ 高度');
ok(Math.abs(us.sf) <= G.lca_adjust.front.half_travel_mm + 1e-6 &&
   Math.abs(us.sr) <= G.lca_adjust.rear.half_travel_mm + 1e-6,
  '一键四轮定位（仅上支臂）下支臂仍在原厂孔位内');
ok(Math.abs(us.uf) <= 20 + 1e-6 && Math.abs(us.ur) <= 20 + 1e-6 &&
   (Math.abs(us.uf) > 1e-6 || Math.abs(us.ur) > 1e-6),
  '一键四轮定位（仅上支臂）在 ±20mm 内移动上支臂');
ok(errU1 < errU0 - 1.0 && errU1 < 0.7,
  '一键四轮定位（仅上支臂）误差下降: ' + errU0.toFixed(3) + ' -> ' + errU1.toFixed(3));

/* 2.0″ both unchecked: only stock lower slot is allowed. */
UCA.onUcaToggle(); /* off */
UCA.onAdjReset();
const preO = us.solve(us.th), errO0 = err3(preO);
UCA.onAdjAlign();
const postO = us.solve(us.th), errO1 = err3(postO);
near(postO.travel - G.factory_travel_mm, -50.8, 0.05, '一键四轮定位（均未勾选）保持 2.0″ 高度');
ok(Math.abs(us.sf) <= G.lca_adjust.front.half_travel_mm + 1e-6 &&
   Math.abs(us.sr) <= G.lca_adjust.rear.half_travel_mm + 1e-6,
  '一键四轮定位（均未勾选）下支臂在原厂孔位内');
ok(us.uf === 0 && us.ur === 0 && UCA.data.adjUF === 0 && UCA.data.adjUR === 0 &&
   !us.ucaOn && !us.lcaOn,
  '一键四轮定位（均未勾选）不改上支臂且保持未勾选');
ok(errO1 < errO0 - 0.5 && errO1 < 1.3,
  '一键四轮定位（均未勾选）误差下降: ' + errO0.toFixed(3) + ' -> ' + errO1.toFixed(3));
ok(badAll(UCA).length === 0, '上下控制臂与一键四轮定位全程无非法颜色 / NaN');

/* 深链接：上下可调控制臂、±20mm 夹紧与合并状态。 */
const UD = makePage({ lca: '1', sf: '15', sr: '-15', uca: '1', uf: '20', ur: '-20',
                      lift: '2.0' });
ok(UD.data.lcaOn === true && UD.stage.lcaOn === true &&
   UD.data.adjMinF === -20 && UD.data.adjMaxF === 20 &&
   UD.data.adjMinR === -20 && UD.data.adjMaxR === 20 &&
   UD.data.adjFr === '±20 mm' && UD.data.adjRr === '±20 mm',
  '?lca=1 恢复下支臂扩程与标签');
near(UD.stage.sf, 15, 0.001, '?sf=15 在扩程下保留');
near(UD.stage.sr, -15, 0.001, '?sr=-15 在扩程下保留');
ok(UD.data.ucaOn === true && UD.stage.ucaOn === true &&
   UD.data.adjUF === 20 && UD.data.adjUR === -20,
  '?uca=1&uf=20&ur=-20 深链接恢复上支臂状态');
ok(UD.data.adjUFv === '+20.00 mm' && UD.data.adjURv === '−20.00 mm', '深链接上支臂读数');
near(UD.stage.rel(), -50.8, 0.05, '深链接四滑块 + 2.0″ 行程');
const upd = UD.stage.solve(UD.stage.th);
const wd = new G_WB.Wishbone(G, { front: 15, rear: -15 },
  { front: 20, rear: -20 }).solveWheelHeight(G.spec_pose.wheel_centre[2] - 50.8);
near(upd.sai, wd.sai, 0.001, '深链接四滑块姿态复现主销内倾');
near(upd.caster, wd.caster, 0.001, '深链接四滑块姿态复现主销后倾');
const UE = makePage({ lca: '1', sf: '99', sr: '-99', uca: '1', uf: '99', ur: '-99' });
near(UE.stage.sf, 20, 0.001, '?sf 超界在 lca=1 下夹到 +20mm');
near(UE.stage.sr, -20, 0.001, '?sr 超界在 lca=1 下夹到 −20mm');
near(UE.stage.uf, 20, 0.001, '?uf 超界夹到 +20mm');
near(UE.stage.ur, -20, 0.001, '?ur 超界夹到 −20mm');
ok(UE.data.adjFv === '+20.00 mm' && UE.data.adjRv === '−20.00 mm' &&
   UE.data.adjUFv === '+20.00 mm' && UE.data.adjURv === '−20.00 mm',
  '四滑块夹紧值同步到读数');
const UF0 = makePage({ sf: '15', sr: '-15' });
near(UF0.stage.sf, 9.39, 0.001, '无 lca=1 时 ?sf 夹回原厂 +9.39mm');
near(UF0.stage.sr, -9.26, 0.001, '无 lca=1 时 ?sr 夹回原厂 −9.26mm');
ok(UF0.data.lcaOn === false && UF0.data.adjMinF === -9.39 && UF0.data.adjFr === '±9.39 mm',
  '无 lca=1 时下支臂保持原厂范围与标签');
const UC0 = makePage({ uca: '1', uf: '20', ur: '20', lift: '2.0' });
near(UC0.stage.rel(), -50.8, 0.05, '深链接上支臂 + 2.0″ 行程');
const upd2 = UC0.stage.solve(UC0.stage.th);
near(upd2.sai, 15.0105, 0.01, '深链接上支臂姿态复现主销内倾');
near(upd2.caster, 2.0466, 0.01, '深链接上支臂姿态复现主销后倾');
near(upd2.camber, -0.4340, 0.01, '深链接上支臂姿态复现前轮外倾');
near(upd2.toe, -0.4445, 0.01, '深链接上支臂姿态复现前轮前束');
const UC1 = makePage({ uca: '1' });
ok(UC1.data.ucaOn === true && UC1.stage.ucaOn === true &&
   UC1.stage.uf === 0 && UC1.stage.ur === 0 && !UC1.stage.adjShifted(),
  '?uca=1 单独出现时勾选但保持 0 位');
ok(UD.data.adjOpen === true && UC1.data.adjOpen === true &&
   UC0.data.adjOpen === true && C2.data.adjOpen === true &&
   D.data.adjOpen === true,
  '任一安装点参数深链接都自动展开定位面板');
ok(M.data.adjOpen === false && A.data.adjOpen === false,
  '无安装点参数时定位面板默认折叠');
UD.onUnload(); UE.onUnload(); UF0.onUnload(); UC0.onUnload(); UC1.onUnload(); UCA.onUnload();

const RX = makePage({ susp: 'rear' });
ok(RX.data.hasAdj === true && RX.stage.susp === 'rear' && badAll(RX).length === 0,
  '后悬架启动时定位卡片由模板隐藏，画布照常干净');
D.onUnload(); C2.onUnload(); RX.onUnload(); A.onUnload();

/* 所有曲线图的 ? 说明：每个参数都有介绍 / 过大 / 过小，前/后悬架各视角均能展开。 */
const HELP_TITLES = {
  sai_deg: '主销内倾', caster_deg: '主销后倾', camber_deg: '前轮外倾', toe_deg: '前轮前束',
  scrub_mm: '横向位移', kp_offset_mm: '主销偏距', trail_mm: '主销拖距',
  motion_ratio: '压缩比', roll_center_mm: '侧倾中心', anti_dive_pct: 'Anti-Dive',
  anti_squat_pct: 'Anti-Squat',
  camber: '左右车轮外倾角', lateral: '后桥横向位移',
  longitudinal: '后桥纵向位移', thrust: '后桥推进角'
};
ok(Object.keys(HELP_TITLES).length === Object.keys(CHm.HELP).length &&
   Object.keys(HELP_TITLES).every((k) => {
     const h = CHm.HELP[k];
     return h && h.intro && h.high && h.low;
   }),
  'HELP 覆盖全部曲线参数且三项说明齐全');
function openHelpOf(pg, key) {
  pg._charts.clearHelp();
  pg.syncCharts(true);
  const b = pg._charts._btns.find((x) => x.key === key);
  if (!b) return { ops: [], btn: null };
  const from = nodes['#plot'].ctx.rec.ops.length;
  onPlotOf(pg, b.x, b.y);
  return { ops: plotOpsFrom(from), btn: b };
}
function checkHelpViews(pg, label, views) {
  views.forEach((v) => {
    pg.pickView(v);
    const keys = pg._charts.keys().slice();
    let good = 0;
    keys.forEach((k, idx) => {
      const r = openHelpOf(pg, k);
      const txt = r.ops.filter((o) => o.type === 'text').map((o) => o.text).join('');
      const lay = pg._charts._layout;
      const cell = lay && lay.cells.find((c) => c.key === k);
      const W = pg._plotRect.width;
      const base = expectCell(idx, keys.length, W);
      if (r.btn && pg._charts.open[k] === true &&
          txt.includes(HELP_TITLES[k]) && txt.includes('介绍') &&
          txt.includes('过大会怎样') && txt.includes('过小会怎样') &&
          cell && cell.open && cell.h >= base.h - .01 &&
          Math.abs(cell.w - base.w) < .01 &&
          lay.cells.every((c) => c.x >= 0 && c.x + c.w <= W + .01 &&
            c.y >= 0 && c.y + c.h <= pg._plotRect.height + .01) &&
          pg._charts._btns.length === keys.length &&
          pg.data.chartH === Math.ceil(lay.height)) good++;
    });
    ok(good === keys.length,
      label + ' ' + v + ' 视角每张图都能内嵌展开完整说明 (' + good + '/' + keys.length + ')');
  });
  pg.pickView('iso');
  ok(pg._charts.keys().length === 0 && pg._charts._btns.length === 0 &&
     pg.data.chartH === 0,
    label + ' 三维视角没有曲线与 ? 按钮');
}
const HJ = makePage({});
checkHelpViews(HJ, '前悬架', ['front', 'side', 'top']);
HJ.pickSusp('rear');
checkHelpViews(HJ, '后悬架', ['front', 'side', 'top']);
ok(badAll(HJ).length === 0, '前/后悬架各视角内嵌说明无非法颜色 / NaN');
HJ.onUnload();

page.onUnload();
console.log('\n' + (fails ? fails + ' 项失败' : '全部通过 · 主包 ' +
  (fs.readdirSync(DIST).length ? '' : '') + 'dist/ 就绪'));
process.exit(fails ? 1 : 0);
