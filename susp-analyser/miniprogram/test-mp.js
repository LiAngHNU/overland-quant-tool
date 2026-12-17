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
const LAYOUT = {
  '#stage': { width: 364, height: 455, left: 13, top: 132 },
  '#plot': { width: 364, height: 206, left: 13, top: 700 }
};
const nodes = { '#stage': makeCanvas(), '#plot': makeCanvas() };
const store = {};
const calls = { nav: [], toast: [] };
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
      select: (s) => { items.push(s); return q; },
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
function onStage(type, x, y) {
  const r = LAYOUT['#stage'];
  const dy = (page._scroll || 0) - (page._scrollAt || 0);
  page.onTouch(touch(type, [{ x: x + r.left, y: y + r.top - dy }]));
}
function pill(i) { return page.stage._pills[i]; }

const page = Object.create(null);
Object.keys(cfg).forEach((k) => { page[k] = cfg[k]; });
page.data = JSON.parse(JSON.stringify(cfg.data));
page.setData = function (d, cb) {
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
near(stage.rel(), r0 + 40 / px, 0.6, '车轮上的轮心随手指上移 40px 即抬高对应毫米数');
onStage('touchend', wc.x[0], wc.x[1] - 40);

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

/* 曲线排布：另起一块读一遍 #plot 上的绘制记录，看这一轮画了几个图名、容差带多宽。
   容差带 fillRect 的宽度 = 子图宽 - 48（x0=38 到 x1=w-10）：单图 364-48=316，双图各 (364-10)/2-48=129。 */
const CHm = require(p.join(DIST, 'engine', 'charts.js'));
function plotNames(ops) { return ops.filter((o) => o.type === 'text' && o.y === 17).map((o) => o.text); }
function plotBands(ops) { return ops.filter((o) => o.type === 'rect').map((o) => o.w); }
['side', 'top', 'front'].forEach((v) => {
  const from = nodes['#plot'].ctx.rec.ops.length;
  page.pickView(v);
  const ops = nodes['#plot'].ctx.rec.ops.slice(from);
  const keys = page._charts.keys(), names = plotNames(ops), bw = plotBands(ops);
  ok(page.data.view === v && keys.length === (v === 'front' ? 2 : 1),
    v + ' 视角的曲线数量 ' + keys.length + ' -> ' + keys.join(','));
  if (v === 'front') {
    ok(names.join(',') === '主销内倾,前轮外倾' && bw.length === 2 && bw.every((w) => Math.abs(w - 129) < 1),
      'front 双图并排: ' + names.join(',') + ' 带宽 ' + bw.map(Math.round).join('/'));
  } else {
    ok(names.length === 1 && names[0] === CHm.NAME[keys[0]] && bw.length === 1 && bw[0] > 300,
      v + ' 单图拉满整行: ' + names.join(',') + ' 带宽 ' + bw.map(Math.round).join('/') + ' / 画布宽 ' + page._cell.w);
  }
});
ok(nodes['#stage'].ctx.rec.bad.length === 0, '三个视角均无非法绘制参数');

/* 视角开关已改成画布控件：核对它落在右上角、三个按钮各自命中、且真实触摸链路能切换。 */
const vb = stage._viewBox;
ok(vb && vb.x > stage.RAIL && vb.y >= 0 && vb.x + vb.w < stage.W && vb.y + vb.h < stage.H,
  '视角开关画在画布右上角 ' + [vb.x, vb.y, vb.w, vb.h].map((x) => x.toFixed(0)).join(','));
ok(vb.xs.every((b) => stage.viewAt((b.a + b.b) / 2, vb.y + vb.h / 2) === b.v),
  '三个按钮各自命中自己的视角');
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
});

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
ok(cp.bad.length === 0, '曲线图无非法颜色 / NaN');
page.onShareAppMessage();
page.onShareTimeline();
ok(/v=front&theme=gold/.test(page.onShareAppMessage().path), '分享路径带回当前视角与配色');

page.onUnload();
console.log('\n' + (fails ? fails + ' 项失败' : '全部通过 · 主包 ' +
  (fs.readdirSync(DIST).length ? '' : '') + 'dist/ 就绪'));
process.exit(fails ? 1 : 0);
