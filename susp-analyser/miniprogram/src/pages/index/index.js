/* The only file in the mini program that knows about wx.*.
 *
 * One screen, no scrolling on a 9:18 phone: custom header row, model card, stage card
 * (toolbar + vertical travel bar beside the canvas + alignment readout strip) and the function
 * card (tabs + single chart canvas).
 * Everything the user can drag (model wheels/axle, travel bar) repaints the canvas in place;
 * only numeric labels sync through setData while a finger is down, never layout.
 */
var GEO = require('../../engine/geometry');
var KIN = require('../../engine/kinematics');
var GEO_REAR = require('../../engine/geometry_rear');
var KIN_REAR = require('../../engine/kinematics_rear');
var MESH = require('../../engine/meshes');
var MESH_REAR = require('../../engine/meshes_rear');
var M3D = require('../../engine/mesh3d');
var Stage = require('../../engine/stage');
var PL = require('../../engine/plots');
var TH = require('../../engine/theme');

var VERSION = 'v1.0.0';
var THEME_KEY = 'susp-theme';
var CHART_THROTTLE_MS = 90;
var TRAVEL_THROTTLE_MS = 70;
var SWIPE_MIN = 28;

var HEIGHT_INCH = Stage.HEIGHT_INCH || [-1.5, -1.0, -0.5, 0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0];
var H_TICKS = HEIGHT_INCH.map(function (_, i) {
  return Math.round(i * 10000 / (HEIGHT_INCH.length - 1)) / 100;
});

var TABS = [
  { k: 'chart', label: '图表分析' },
  { k: 'shaft', label: '半轴角度' },
  { k: 'arch', label: '轮拱空间' },
  { k: 'drive', label: '驾驶感受' }
];
var DEV = {
  1: { title: '半轴角度', desc: '评估车轮跳动时左右半轴的工作角度与万向节摆角，升高改装后是否超出半轴极限一目了然。' },
  2: { title: '轮拱空间', desc: '校核改装轮胎与轮拱在压缩、转向极限下的间隙，提前预判刮蹭风险。' },
  3: { title: '驾驶感受', desc: '把定位参数与侧倾中心的变化翻译成转向轻重、路感与高速稳定性的直观评价。' }
};
var VIEW_OPTS = {
  front: [{ k: 'front', label: '前视' }, { k: 'side', label: '侧视' }, { k: 'top', label: '俯视' }],
  rear: [{ k: 'front', label: '后视' }, { k: 'side', label: '侧视' }, { k: 'top', label: '俯视' }]
};

/* 一屏预算（px）：基准 360×720 下 stage 210 / chart 148；更高的屏幕按剩余空间弹性分配，
   更矮或横屏时触底（200 / 140）改为页面纵向滚动兜底。
   STAGE_OVER = 卡片内边距 16 + 工具条 38 + 间距 4 + 读数条上间距 4 + 读数条 58。 */
var GAP = 8, HEAD_ROW = 40, MODEL_H = 62;
var STAGE_OVER = 120, FUNC_OVER = 88, DEV_OVER = 38;
var STAGE_BASE = 210, STAGE_MIN = 200, STAGE_MAX = 320;
var CHART_BASE = 148, CHART_MIN = 140, CHART_MAX = 260;

var VEH = (GEO && GEO.vehicle) || { model: '', years: [] };
var CAR_NAMES = [VEH.brand ? (VEH.brand + '-' + VEH.model) : (VEH.model || '')];
var YEAR_NAMES = (VEH.years || []).map(function (y) {
  var s = String(y.name || '').replace(/^\d{4}\s*款?\s*/, '');
  return y.id ? (y.id + '-' + (s || y.name)) : String(y.name || '');
});
var ADJ = (GEO && GEO.lca_adjust) || null;
/* 原厂默认安装位 = 原厂高度下最小定位误差的位置（与 Stage 的 FSHIFT 同一个求解） */
var SHIFT0 = (ADJ && Stage.stockShift) ? Stage.stockShift(GEO, KIN && KIN.Wishbone) : null;
var ADJ0 = ADJ ? {
  f: (SHIFT0 && isFinite(SHIFT0.front)) ? SHIFT0.front : ADJ.front.current_mm,
  r: (SHIFT0 && isFinite(SHIFT0.rear)) ? SHIFT0.rear : ADJ.rear.current_mm,
  hf: ADJ.front.half_travel_mm, hr: ADJ.rear.half_travel_mm
} : { f: 0, r: 0, hf: 0, hr: 0 };
var UCA_RANGE = (KIN && KIN.Wishbone && KIN.Wishbone.UCA_RANGE_MM) || 20;
var LCA_RANGE = (KIN && KIN.Wishbone && KIN.Wishbone.LCA_RANGE_MM) || 20;
var STOCK_F = (GEO && GEO.original_travel_mm && GEO.original_travel_mm.range) || [-103, 102];
var STOCK_R = (GEO_REAR && GEO_REAR.original_travel_mm && GEO_REAR.original_travel_mm.range) ||
              [-110.4, 106.6];
/* 行程条刻度每 0.5″ 一档；点按（未拖动）距刻度线 BAR_TAP_PX 内吸附到该档，拖动保持连续。 */
var BAR_STEP_MM = 12.7;
var BAR_TAP_PX = 10;
var PAL0 = TH.palette('gold');
var M0 = readWindow();
var L0 = layoutFor(M0);
var KEYS0 = keysOf('front', 'front');
var TS0 = travelPatch('front', 0);

function now() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}
function fmtShift(v) {
  return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + ' mm';
}
function fmtMm(v) {
  if (Math.abs(v) < 0.05) return '0.0 mm';
  return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1) + ' mm';
}
function clampShift(v, lim) { return Math.max(-lim, Math.min(lim, v)); }
function pctOf(v, lo, span) {
  var p = Math.max(0, Math.min(1, (v - lo) / span)) * 100;
  return Math.round(p * 100) / 100;
}
function rangeFor(susp) { return susp === 'rear' ? STOCK_R : STOCK_F; }
/** 行程条 0.5″ 刻度（底边百分比）；0 位已有原厂零线，不重复画。 */
function barTicksFor(susp) {
  var rg = rangeFor(susp), lo = rg[0], hi = rg[1], span = (hi - lo) || 1;
  var out = [];
  for (var k = Math.ceil(lo / BAR_STEP_MM); k <= Math.floor(hi / BAR_STEP_MM); k++) {
    if (k !== 0) out.push(pctOf(k * BAR_STEP_MM, lo, span));
  }
  return out;
}
function fmtDelta(d, asMinutes) {
  return asMinutes ? (d * 60 >= 0 ? '+' : '−') + Math.abs(d * 60).toFixed(0) + '′'
                   : (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(2) + '°';
}

function heightLabel(h) {
  if (Math.abs(h) < 1e-9) return '原厂';
  return (h > 0 ? '升高' : '降低') + Math.abs(h).toFixed(1) + '寸';
}
function snapHeightIdx(v) {
  var best = 0, bd = 1e9, i;
  for (i = 0; i < HEIGHT_INCH.length; i++) {
    var d = Math.abs(HEIGHT_INCH[i] - v);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
function viewOptsFor(susp) {
  var o = VIEW_OPTS[susp] || VIEW_OPTS.front, out = [];
  for (var i = 0; i < o.length; i++) out.push({ k: o[i].k, label: o[i].label });
  return out;
}
function keysOf(susp, view) {
  var k = PL.keysFor(susp, view);
  return k.length ? k : PL.keysFor(susp, 'front');
}
function chartPatch(susp, view) {
  var keys = keysOf(susp, view), key = keys[0];
  var pg = pagerOf(susp, view, 0);
  return {
    chartKeys: keys, chartIdx: 0, chartIdx1: 1,
    chartName: PL.nameOf(key), chartN: keys.length,
    pagerPrev: pg.prev, pagerNext: pg.next
  };
}
/** 翻页引导：上一张 / 下一张图表名，越界时跨到相邻视角并带视角名前缀。 */
function pagerOf(susp, view, idx) {
  var keys = keysOf(susp, view), n = keys.length;
  if (!n) return { prev: '', next: '' };
  var opts = VIEW_OPTS[susp] || VIEW_OPTS.front, vi = 0, i;
  for (i = 0; i < opts.length; i++) if (opts[i].k === view) vi = i;
  var pvi = (vi - 1 + opts.length) % opts.length, nvi = (vi + 1) % opts.length;
  var prevHop = idx - 1 < 0, nextHop = idx + 1 >= n;
  var pv = prevHop ? opts[pvi] : null, nv = nextHop ? opts[nvi] : null;
  var pk = prevHop ? keysOf(susp, pv.k) : keys;
  var nk = nextHop ? keysOf(susp, nv.k) : keys;
  var pkey = prevHop ? pk[pk.length - 1] : keys[idx - 1];
  var nkey = nextHop ? nk[0] : keys[idx + 1];
  function label(k, o) { return (o ? o.label + '·' : '') + PL.nameOf(k); }
  return {
    prev: pkey ? label(pkey, pv) : '',
    next: nkey ? label(nkey, nv) : ''
  };
}
function travelPatch(susp, rel) {
  var rg = rangeFor(susp), lo = rg[0], span = (rg[1] - lo) || 1;
  var v = Math.max(lo, Math.min(rg[1], rel));
  return {
    travelPct: pctOf(v, lo, span), travelPctR: pctOf(v, lo, span),
    zeroPct: pctOf(0, lo, span), staticPct: pctOf(v, lo, span),
    travelText: fmtMm(v), travelTextR: fmtMm(v)
  };
}

/* 顶部行与弹性布局：启动时一次算好写进 data 初值，模拟器里原生画布按首帧布局落位。 */
function readWindow() {
  var win = {};
  try { win = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()) || {}; } catch (e) {}
  var menu = null;
  try { menu = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null; }
  catch (e2) { menu = null; }
  var width = win.windowWidth || 390;
  var height = win.windowHeight || 720;
  var statusH = win.statusBarHeight || (menu && menu.top) || 20;
  var safeB = 0;
  if (win.safeArea && win.safeArea.bottom) {
    var full = win.screenHeight || height;
    safeB = Math.max(0, full - win.safeArea.bottom);
  }
  var capsuleLeft = (menu && menu.left) ? menu.left : width - 96;
  var headRight = Math.max(10, width - capsuleLeft + 6);
  return {
    width: width, height: height, statusH: statusH, safeB: safeB, headRight: headRight,
    headH: statusH + HEAD_ROW
  };
}

function layoutFor(m) {
  var fixed = m.headH + GAP + MODEL_H + GAP + STAGE_OVER + GAP + FUNC_OVER + GAP + m.safeB;
  var avail = m.height - fixed;
  var s = STAGE_BASE, c = CHART_BASE;
  var extra = avail - s - c;
  if (extra > 0) {
    var addS = Math.min(STAGE_MAX - s, Math.floor(extra * 0.55));
    s += addS; extra -= addS;
    var addC = Math.min(CHART_MAX - c, extra);
    c += addC; extra -= addC;
    if (extra > 0) s += Math.min(STAGE_MAX - s, extra);
  } else if (extra < 0) {
    var cut = -extra;
    var cutC = Math.min(c - CHART_MIN, cut);
    c -= cutC; cut -= cutC;
    if (cut > 0) s -= Math.min(s - STAGE_MIN, cut);
  }
  return { stageH: Math.round(s), chartH: Math.round(c) };
}

Page({
  data: {
    version: VERSION,
    theme: 'gold',
    night: true,
    accent: PAL0.accent,
    line: PAL0.line,
    statusH: M0.statusH,
    headH: M0.headH,
    headRight: M0.headRight,
    stageH: L0.stageH,
    chartH: L0.chartH,
    devH: L0.chartH + DEV_OVER,
    carNames: CAR_NAMES,
    carIdx: 0,
    yearNames: YEAR_NAMES,
    yearIdx: 0,
    susp: 'front',
    view: 'front',
    viewOpts: viewOptsFor('front'),
    tabs: TABS,
    tab: 0,
    devTitle: DEV[1].title,
    devDesc: DEV[1].desc,
    chartKeys: KEYS0,
    chartIdx: 0,
    chartIdx1: 1,
    chartName: PL.nameOf(KEYS0[0]),
    chartN: KEYS0.length,
    pagerPrev: pagerOf('front', 'front', 0).prev,
    pagerNext: pagerOf('front', 'front', 0).next,
    plotAlt: false,
    stageOff: false,
    travelPct: TS0.travelPct,
    travelPctR: TS0.travelPctR,
    zeroPct: TS0.zeroPct,
    staticPct: TS0.staticPct,
    travelText: TS0.travelText,
    travelTextR: TS0.travelTextR,
    barOn: false,
    barOnR: false,
    barTicks: barTicksFor('front'),
    hTicks: H_TICKS,
    roCols: 2,
    roCells: [],
    modOn: false,
    sheet: '',
    heightIdx: snapHeightIdx(0),
    heightLabel: heightLabel(0),
    wheelEt: '+36',
    wheelJ: '8.0J',
    wheelSize: '17寸',
    tyreWidth: '265',
    tyreAspect: '65',
    tyreSize: '17寸',
    tyreSpec: '265/65 R17',
    hasAdj: !!ADJ,
    ucaOn: false,
    lcaOn: false,
    adjF: ADJ0.f,
    adjR: ADJ0.r,
    adjMinF: -ADJ0.hf,
    adjMaxF: ADJ0.hf,
    adjMinR: -ADJ0.hr,
    adjMaxR: ADJ0.hr,
    adjFv: fmtShift(ADJ0.f),
    adjRv: fmtShift(ADJ0.r),
    adjFr: '±' + ADJ0.hf.toFixed(2) + ' mm',
    adjRr: '±' + ADJ0.hr.toFixed(2) + ' mm',
    adjUF: 0,
    adjUR: 0,
    adjMinU: -UCA_RANGE,
    adjMaxU: UCA_RANGE,
    adjUFv: fmtShift(0),
    adjURv: fmtShift(0),
    adjULim: '原厂不可调',
    alignRes: [],
    helpTitle: '',
    helpIntro: '',
    helpHigh: '',
    helpLow: '',
    ready: false,
    err: ''
  },

  onLoad: function (options) {
    var self = this;
    options = options || {};
    this._cell = null;
    this._sheetBack = '';
    this._heightInch = 0;

    if (!GEO || !KIN || !KIN.Wishbone || !GEO_REAR || !KIN_REAR || !KIN_REAR.SolidAxle ||
        !MESH || !MESH_REAR || !M3D) {
      this.setData({ err: '缺少几何数据，请先运行 miniprogram/build.py。' });
      return;
    }

    /* 深链接优先于缓存：?v=side&susp=rear&theme=green&lift=2.5&lca=1&sf=..&sr=..。 */
    var linked = (options.theme === 'green' || options.theme === 'gold') ? options.theme : null;
    var saved = null;
    try { saved = wx.getStorageSync(THEME_KEY); } catch (e) {}
    this._theme = linked || (saved === 'green' || saved === 'gold' ? saved : 'gold');

    var lift = parseFloat(options.lift);
    var hIdx = snapHeightIdx(isFinite(lift) ? lift : 0);
    this._heightInch = HEIGHT_INCH[hIdx];

    var lcaOpt = options.lca === '1' || options.lca === 'true';
    this._lcaOn = lcaOpt;
    var sf = parseFloat(options.sf), sr = parseFloat(options.sr);
    this._sf = isFinite(sf) ? clampShift(sf, lcaOpt ? LCA_RANGE : ADJ0.hf) : null;
    this._sr = isFinite(sr) ? clampShift(sr, lcaOpt ? LCA_RANGE : ADJ0.hr) : null;
    var uf = parseFloat(options.uf), ur = parseFloat(options.ur);
    var ucaOpt = options.uca === '1' || options.uca === 'true';
    this._ucaOn = ucaOpt || isFinite(uf) || isFinite(ur);
    this._uf = this._ucaOn ? clampShift(isFinite(uf) ? uf : 0, UCA_RANGE) : 0;
    this._ur = this._ucaOn ? clampShift(isFinite(ur) ? ur : 0, UCA_RANGE) : 0;

    var susp = options.susp === 'rear' ? 'rear' : 'front';
    var vOpts = viewOptsFor(susp);
    var view = 'front';
    for (var vi = 0; vi < vOpts.length; vi++) if (vOpts[vi].k === options.v) view = options.v;

    var pal = TH.palette(this._theme);
    var cp = chartPatch(susp, view);
    var ts = travelPatch(susp, -this._heightInch * 25.4);
    var sfV = this._sf !== null ? this._sf : ADJ0.f;
    var srV = this._sr !== null ? this._sr : ADJ0.r;
    var mod = Math.abs(this._heightInch) > 1e-6 ||
      (!!ADJ && (Math.abs(sfV - ADJ0.f) > 1e-6 || Math.abs(srV - ADJ0.r) > 1e-6 ||
        (this._ucaOn && (Math.abs(this._uf) > 1e-6 || Math.abs(this._ur) > 1e-6))));

    var patch = {
      theme: this._theme,
      night: this._theme === 'gold',
      susp: susp,
      view: view,
      viewOpts: vOpts,
      barTicks: barTicksFor(susp),
      accent: pal.accent,
      line: pal.line,
      heightIdx: hIdx,
      heightLabel: heightLabel(this._heightInch),
      modOn: mod,
      travelPct: ts.travelPct,
      travelPctR: ts.travelPctR,
      zeroPct: ts.zeroPct,
      staticPct: ts.staticPct,
      travelText: ts.travelText,
      travelTextR: ts.travelTextR
    };
    for (var ck in cp) patch[ck] = cp[ck];
    if (ADJ && this._lcaOn) {
      patch.lcaOn = true;
      patch.adjMinF = -LCA_RANGE; patch.adjMaxF = LCA_RANGE;
      patch.adjMinR = -LCA_RANGE; patch.adjMaxR = LCA_RANGE;
      patch.adjFr = '±' + LCA_RANGE + ' mm';
      patch.adjRr = '±' + LCA_RANGE + ' mm';
    }
    if (ADJ && (this._sf !== null || this._sr !== null)) {
      patch.adjF = sfV; patch.adjR = srV;
      patch.adjFv = fmtShift(sfV); patch.adjRv = fmtShift(srV);
    }
    if (ADJ && this._ucaOn) {
      patch.ucaOn = true;
      patch.adjUF = this._uf; patch.adjUR = this._ur;
      patch.adjUFv = fmtShift(this._uf); patch.adjURv = fmtShift(this._ur);
      patch.adjULim = '±' + UCA_RANGE + ' mm';
    }
    this.setData(patch);
    this.applyNav(this._theme);
    this._onResize = function () { self.remeasure(); };
    if (wx.onWindowResize) wx.onWindowResize(this._onResize);
  },

  onReady: function () {
    if (this.data.err) return;
    var self = this;
    var q = wx.createSelectorQuery().in(this);
    q.select('#stage').fields({ node: true, size: true, rect: true });
    q.select(this.plotSel()).fields({ node: true, size: true, rect: true });
    q.select('#track').boundingClientRect();
    q.select('#trackR').boundingClientRect();
    q.exec(function (res) {
      res = res || [];
      var n = res[0];
      if (!n || !n.node || !n.node.getContext) {
        self.setData({ err: '当前微信版本不支持 canvas type="2d"，请升级微信后重试。' });
        return;
      }
      self.boot(n.node, n);
      self._barRect = res[2] || null;
      self._barRectR = res[3] || null;
      self.setPlot(res[1]);
      if (self.data.view !== self.stage.view) self.stage.setView(self.data.view);
      self.syncAdj(true);
      self.setData({ ready: true }, function () {
        self.syncTravel(true);
        self.paintCharts(true);
      });
    });
  },

  onUnload: function () {
    this._cancelDrag();
    this._cancelBarRaf();
    if (this.stage) this.stage.dispose();
    this._plots = null;
    this._cell = null;
    if (wx.offWindowResize && this._onResize) wx.offWindowResize(this._onResize);
  },

  onHide: function () {
    this._cancelDrag();
    this._cancelBarRaf();
    this._barDrag = false;
    if (this.stage) this.stage.cancelGlide();
  },

  /** 只是记账，不 setData：滚动时画布的视口位置一直在变，见 local()。 */
  onPageScroll: function (e) { this._scroll = e.scrollTop; },

  /* ------------------------------------------------------------- bootstrap */

  boot: function (node, rect) {
    this.rect = rect;
    this._scrollAt = this._scroll || 0;
    this.node = node;
    this.stage = new Stage({
      GEO: GEO, GR: GEO_REAR, MESH: MESH, MR: MESH_REAR, M3D: M3D,
      kin: KIN.kin, Wishbone: KIN.Wishbone, SolidAxle: KIN_REAR.SolidAxle,
      theme: this._theme, canvas: node, ctx: node.getContext('2d'), now: now,
      view: this.data.view, susp: this.data.susp, heightInch: this._heightInch,
      sf: this._sf, sr: this._sr, lcaOn: this._lcaOn, ucaOn: this._ucaOn,
      uf: this._uf, ur: this._ur, mark: this.currentKey(),
      raf: function (fn) { return raf(node, fn); },
      caf: function (id) { caf(node, id); },
      makeSoft: makeSoft,
      blit: blit
    });
    this._plots = new PL.Plots(this.stage);
    this.stage.resize(rect.width, rect.height, dpr());
  },

  /** 抽屉期间画布被 wx:if 卸载，关抽屉后是新节点：把现有 Stage 绑到新节点并整幅重画。 */
  reattachStage: function () {
    if (!this.stage || !wx.createSelectorQuery) return;
    var self = this;
    var q = wx.createSelectorQuery().in(this);
    q.select('#stage').fields({ node: true, size: true, rect: true });
    q.exec(function (res) {
      var n = res && res[0];
      
      if (!n || !n.node || !n.node.getContext || !n.width || !self.stage) return;
      self.node = n.node;
      self.rect = n;
      self._scrollAt = self._scroll || 0;
      var ctx = n.node.getContext('2d');
      self.stage.o.canvas = n.node;
      self.stage.o.ctx = ctx;
      self.stage.ctx = ctx;
      self.stage.resize(n.width, n.height, dpr());
    });
  },

  /* ------------------------------------------------------------------ view */

  plotSel: function () { return this.data.plotAlt ? '#plotB' : '#plotA'; },
  currentKey: function () {
    var keys = this.data.chartKeys || [];
    return keys[this.data.chartIdx] || '';
  },

  /** 切悬架、切视图：舞台换装配/视角，图表重置到该列表第一张。 */
  pickSusp: function (e) {
    var a = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.a : '';
    if (!this.stage || (a !== 'front' && a !== 'rear') || a === this.data.susp) return;
    this._cancelDrag();
    this._cancelBar();
    if (!this.stage.setSusp(a)) return;
    /* 原生画布层固定在创建时的位置，不跟随 DOM 回流：前后悬架列宽不同（前 298 / 后 248）。
       先 wx:if 卸载画布，同时把 susp 落下去（右侧行程条出现、列宽收窄，由等高占位顶住），
       等这次回流渲染完再挂载新画布，新画布才会按新列宽创建原生层。
       两次 setData 不能合并成一次，否则视图层认为 stageOff 没变，节点不会销毁重建。 */
    var self = this;
    this.setData({ susp: a, stageOff: true, barTicks: barTicksFor(a) }, function () {
      self._resetChart(a, self.data.view, { susp: a, stageOff: false });
    });
  },

  pickView: function (e) {
    var v = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.v : '';
    if (!this.stage || !this.stage.setView(v)) return;
    this._cancelDrag();
    this._resetChart(this.data.susp, v, { view: v });
  },

  _resetChart: function (susp, view, patch, idx) {
    var self = this;
    var opts = viewOptsFor(susp);
    var ok = false;
    for (var i = 0; i < opts.length; i++) if (opts[i].k === view) ok = true;
    if (!ok) {
      view = 'front';
      patch.view = view;
    }
    if (this.stage && this.stage.view !== view) this.stage.setView(view);
    var keys = keysOf(susp, view), n = keys.length;
    var at = idx == null ? 0 : Math.max(0, Math.min(n - 1, idx));
    var key = keys[at];
    var pg = pagerOf(susp, view, at);
    patch.viewOpts = opts;
    patch.chartKeys = keys;
    patch.chartIdx = at;
    patch.chartIdx1 = at + 1;
    patch.chartName = PL.nameOf(key);
    patch.chartN = n;
    patch.pagerPrev = pg.prev;
    patch.pagerNext = pg.next;
    if (this.stage) this.stage.setMark(key);
    this._chartRel = undefined;
    var ts = this.travelState();
    for (var k in ts) patch[k] = ts[k];
    this.setData(patch, function () {
      if (patch.stageOff === false) self.reattachStage();
      self._syncLayout();
      self.syncAdj(true);
      self.paintCharts(true);
    });
  },

  setChart: function (idx) {
    if (!this.stage) return;
    var keys = this.data.chartKeys || [], n = keys.length;
    if (!n) return;
    var i = ((idx % n) + n) % n;
    if (i === this.data.chartIdx) return;
    var key = keys[i];
    var pg = pagerOf(this.data.susp, this.data.view, i);
    this.stage.setMark(key);
    this._chartRel = undefined;
    this.setData({
      chartIdx: i, chartIdx1: i + 1, chartName: PL.nameOf(key),
      pagerPrev: pg.prev, pagerNext: pg.next
    });
    this.paintCharts(true);
  },

  /** 翻一张；越过视角首尾则切入相邻视角并保持舞台视图同步。 */
  stepChart: function (dir) {
    if (!this.stage || !dir) return;
    var keys = this.data.chartKeys || [], n = keys.length;
    if (!n) return;
    var i = this.data.chartIdx + dir;
    if (i >= 0 && i < n) { this.setChart(i); return; }
    var opts = viewOptsFor(this.data.susp), vi = 0, k;
    for (k = 0; k < opts.length; k++) if (opts[k].k === this.data.view) vi = k;
    var nv = opts[(vi + (dir > 0 ? 1 : -1) + opts.length) % opts.length].k;
    var nkeys = keysOf(this.data.susp, nv);
    if (!nkeys.length) return;
    if (!this.stage.setView(nv)) return;
    this._cancelDrag();
    this._resetChart(this.data.susp, nv, { view: nv }, dir > 0 ? 0 : nkeys.length - 1);
  },

  onPrev: function () { this.stepChart(-1); },
  onNext: function () { this.stepChart(1); },

  onPlotTouchStart: function (e) {
    var t = e.touches && e.touches[0];
    if (!t) return;
    this._sw0 = { x: tx(t), y: ty(t) };
  },

  onPlotTouchEnd: function (e) {
    if (!this._sw0) return;
    var t = e.changedTouches && e.changedTouches[0];
    var s0 = this._sw0;
    this._sw0 = null;
    if (!t) return;
    var dx = tx(t) - s0.x, dy = ty(t) - s0.y;
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    this.stepChart(dx < 0 ? 1 : -1);
  },

  pickTab: function (e) {
    var i = Number(e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.i : 0);
    if (!isFinite(i)) i = 0;
    if (i === this.data.tab) return;
    var self = this;
    if (i === 0) {
      this._cell = null;
      this._plotRect = null;
      this.setData({ tab: 0, plotAlt: !this.data.plotAlt }, function () {
        self.realignPlot(true);
      });
      return;
    }
    this._cell = null;
    this._plotRect = null;
    var d = DEV[i] || DEV[1];
    this.setData({ tab: i, devTitle: d.title, devDesc: d.desc });
  },

  /** 量取单张曲线画布与行程条：曲线卡重建/切换 tab 后都要重新绑定节点与矩形。 */
  realignPlot: function (repaint) {
    var self = this;
    if (!this.stage || this.data.tab !== 0 || !wx.createSelectorQuery) return;
    var q = wx.createSelectorQuery().in(this);
    q.select(this.plotSel()).fields({ node: true, size: true, rect: true });
    q.select('#track').boundingClientRect();
    q.select('#trackR').boundingClientRect();
    q.exec(function (res) {
      res = res || [];
      if (res[1]) self._barRect = res[1];
      self._barRectR = res[2] || null;
      if (!self.setPlot(res[0])) return;
      if (repaint !== false) self.paintCharts(true);
    });
  },

  /** 切视角/切悬架会改变两侧行程条与画布列宽：重新量取矩形，必要时整幅 resize。 */
  _syncLayout: function () {
    if (!this.stage || !wx.createSelectorQuery) return;
    var self = this;
    var q = wx.createSelectorQuery().in(this);
    q.select('#stage').fields({ size: true, rect: true });
    q.select('#track').boundingClientRect();
    q.select('#trackR').boundingClientRect();
    q.exec(function (res) {
      res = res || [];
      if (res[1]) self._barRect = res[1];
      self._barRectR = res[2] || null;
      var n = res[0];
      if (!n || !n.width || !self.stage) return;
      self.rect = n;
      self._scrollAt = self._scroll || 0;
      if (Math.abs(n.width - self.stage.W) > 0.5 || Math.abs(n.height - self.stage.H) > 0.5) {
        self.stage.resize(n.width, n.height, dpr());
      }
    });
  },

  setPlot: function (r) {
    var h = this.data.chartH;
    var c = cell(r, h);
    if (!c.ctx || !c.w) {
      this._cell = null;
      this._plotRect = null;
      return false;
    }
    this._cell = c;
    this._plotRect = r;
    this._plotScrollAt = this._scroll || 0;
    return true;
  },

  paintCharts: function (force) {
    if (!this._plots || !this.stage || this.data.tab !== 0) return;
    var c = this._cell;
    if (!c || !c.ctx || !c.w) return;
    if (this.data.chartH && Math.abs(c.h - this.data.chartH) > .01) {
      size(c, { width: c.w }, this.data.chartH);
    }
    var rel = this.stage.chartRel();
    if (!force) {
      if (this._chartRel !== undefined && Math.abs(rel - this._chartRel) < .35) return;
      var t = now();
      if (this._chartAt && t - this._chartAt < CHART_THROTTLE_MS) return;
    }
    this._chartRel = rel;
    this._chartAt = now();
    this._plots.draw(c, this.currentKey());
  },

  /* ---------------------------------------------------------------- travel */

  travelState: function () {
    if (!this.stage) return {};
    var rg = this.stage.travelRange();
    var lo = rg[0], span = (rg[1] - lo) || 1;
    var rear = this.stage.susp === 'rear';
    var tv = rear ? this.stage.tL : this.stage.travelValue();
    var tvR = rear ? this.stage.tR : tv;
    var sr = this.stage.staticRel || 0;
    var out = {
      travelPct: pctOf(tv, lo, span),
      travelPctR: pctOf(tvR, lo, span),
      zeroPct: pctOf(0, lo, span),
      staticPct: pctOf(Math.max(rg[0], Math.min(rg[1], sr)), lo, span),
      travelText: fmtMm(tv),
      travelTextR: fmtMm(tvR)
    };
    var ro = this.stage.readoutData();
    if (ro) { out.roCols = ro.cols; out.roCells = ro.cells; }
    return out;
  },

  syncTravel: function (force) {
    if (!this.stage) return;
    var t = now();
    if (!force && this._tvAt && t - this._tvAt < TRAVEL_THROTTLE_MS) return;
    this._tvAt = t;
    this.setData(this.travelState());
  },

  /** 竖向行程条：底端 = 拉伸（负行程），顶端 = 压缩（正行程），与车轮跳动同向。
      后悬架左右各一根（side = 'L' / 'R'），前悬架只有左侧一根。 */
  barValueAt: function (y, side) {
    var r = side === 'R' ? this._barRectR : this._barRect;
    if (!r || !r.height) return null;
    var p = Math.max(0, Math.min(1, (r.top + r.height - y) / r.height));
    var rg = this.stage ? this.stage.travelRange() : STOCK_F;
    return { v: rg[0] + p * (rg[1] - rg[0]), p: p };
  },

  /** 点按吸附：触点距某条 0.5″ 刻度线 ≤ px 像素时返回该档行程值（mm），否则 null。 */
  _barTickSnap: function (y, side, px) {
    var r = side === 'R' ? this._barRectR : this._barRect;
    if (!r || !r.height || !(px > 0) || !this.stage) return null;
    var rg = this.stage.travelRange(), lo = rg[0], hi = rg[1];
    if (!(hi > lo)) return null;
    var best = null, bd = px;
    for (var k = Math.ceil(lo / BAR_STEP_MM); k <= Math.floor(hi / BAR_STEP_MM); k++) {
      var v = k * BAR_STEP_MM;
      var ty0 = r.top + r.height - (v - lo) / (hi - lo) * r.height;
      var d = Math.abs(ty0 - y);
      if (d <= bd) { bd = d; best = v; }
    }
    return best;
  },

  _applyBarNow: function (y, force, side, snapPx) {
    if (!this.stage) return;
    var b = this.barValueAt(y, side);
    if (!b) return;
    var sv = this._barTickSnap(y, side, snapPx);
    if (sv !== null) b.v = sv;
    if (this.stage.susp === 'rear') this.stage.setRearSide(side === 'R' ? 'R' : 'L', b.v);
    else this.stage.setTravel(b.v);
    this.syncTravel(force);
    this.paintCharts(force);
  },

  _queueBar: function (y) {
    var self = this;
    this._barPt = y;
    if (this._barRaf) return;
    var node = this.node || (this.stage && this.stage.o && this.stage.o.canvas);
    if (!node) { this._applyBarNow(y, false, this._barSide); return; }
    this._barRaf = raf(node, function () {
      self._barRaf = 0;
      if (!self._barDrag || self._barPt === null) return;
      self._applyBarNow(self._barPt, false, self._barSide);
    });
  },

  _cancelBarRaf: function () {
    if (this._barRaf) {
      var node = this.node || (this.stage && this.stage.o && this.stage.o.canvas);
      if (node) caf(node, this._barRaf);
    }
    this._barRaf = 0;
    this._barPt = null;
  },

  _cancelBar: function () {
    this._cancelBarRaf();
    this._barDrag = false;
    this._barSide = 'L';
    if (this.data.barOn || this.data.barOnR) this.setData({ barOn: false, barOnR: false });
  },

  onBarStart: function (e) {
    var side = e && e.currentTarget && e.currentTarget.dataset &&
      e.currentTarget.dataset.s === 'R' ? 'R' : 'L';
    if (!this.stage || !this.barValueAt(0, side)) return;
    var t = e.touches && e.touches[0];
    if (!t) return;
    this._cancelDrag();
    this._barDrag = true;
    this._barSide = side;
    this._barY0 = ty(t);
    if (side === 'R') {
      if (!this.data.barOnR) this.setData({ barOnR: true });
    } else if (!this.data.barOn) {
      this.setData({ barOn: true });
    }
    this._applyBarNow(ty(t), true, side, BAR_TAP_PX);
  },

  onBarMove: function (e) {
    if (!this._barDrag) return;
    var t = e.touches && e.touches[0];
    if (!t) return;
    this._queueBar(ty(t));
  },

  onBarEnd: function (e) {
    if (!this._barDrag) return;
    var t = e.changedTouches && e.changedTouches[0];
    var side = this._barSide;
    this._barDrag = false;
    this._cancelBarRaf();
    var moved = this._barY0 === undefined ? 0 : Math.abs((t ? ty(t) : this._barY0) - this._barY0);
    this._barY0 = undefined;
    if (t && this.stage && this.barValueAt(0, side)) {
      /* 只是点按（没有拖动）才吸附到刻度；拖动停在任意位置不被拉走。 */
      this._applyBarNow(ty(t), true, side, moved <= BAR_TAP_PX ? BAR_TAP_PX : 0);
    }
    if (this.data.barOn || this.data.barOnR) this.setData({ barOn: false, barOnR: false });
    this._barSide = 'L';
    this.paintCharts(true);
  },

  /* ------------------------------------------------------------------ adj */

  /** 抽屉里「静止姿态相对原厂」三行读数：每个角的偏差与公差着色。 */
  residualData: function () {
    var rr = this.stage && this.stage.restResidual ? this.stage.restResidual() : null;
    if (!rr) return [];
    var out = [];
    for (var i = 0; i < rr.length; i++) {
      out.push({
        key: rr[i].key, short: rr[i].short, label: rr[i].label,
        delta: fmtDelta(rr[i].delta, rr[i].asMinutes),
        tone: rr[i].ok ? 'good' : 'bad'
      });
    }
    return out;
  },

  syncAdj: function (sliders) {
    if (!this.stage || !this.stage.ADJ) return;
    var st = this.stage;
    var d = {
      adjFv: fmtShift(st.sf), adjRv: fmtShift(st.sr),
      adjUFv: fmtShift(st.uf), adjURv: fmtShift(st.ur),
      ucaOn: st.ucaOn, lcaOn: st.lcaOn,
      adjULim: st.ucaOn ? '±' + st.UCA_RANGE + ' mm' : '原厂不可调',
      modOn: st.hasMod(),
      alignRes: this.residualData()
    };
    if (sliders) {
      var limF = st.lcaOn ? st.LCA_RANGE : st.ADJ.front.half_travel_mm;
      var limR = st.lcaOn ? st.LCA_RANGE : st.ADJ.rear.half_travel_mm;
      d.adjF = st.sf; d.adjR = st.sr;
      d.adjMinF = -limF; d.adjMaxF = limF;
      d.adjMinR = -limR; d.adjMaxR = limR;
      d.adjFr = st.lcaOn ? '±' + st.LCA_RANGE + ' mm' : '±' + limF.toFixed(2) + ' mm';
      d.adjRr = st.lcaOn ? '±' + st.LCA_RANGE + ' mm' : '±' + limR.toFixed(2) + ' mm';
      d.adjUF = st.uf; d.adjUR = st.ur;
      d.adjMinU = -st.UCA_RANGE; d.adjMaxU = st.UCA_RANGE;
    }
    this.setData(d);
  },

  onAdjF: function (e) {
    if (!this.stage || !this.stage.ADJ) return;
    var v = parseFloat(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(v)) return;
    this.stage.applyAdj(v, null);
    this._chartRel = undefined;
    this.syncAdj(false);
    this.paintCharts(true);
  },

  onAdjR: function (e) {
    if (!this.stage || !this.stage.ADJ) return;
    var v = parseFloat(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(v)) return;
    this.stage.applyAdj(null, v);
    this._chartRel = undefined;
    this.syncAdj(false);
    this.paintCharts(true);
  },

  onAdjUF: function (e) {
    if (!this.stage || !this.stage.ADJ || !this.stage.ucaOn) return;
    var v = parseFloat(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(v)) return;
    this.stage.applyUca(true, v, null);
    this._chartRel = undefined;
    this.syncAdj(false);
    this.paintCharts(true);
  },

  onAdjUR: function (e) {
    if (!this.stage || !this.stage.ADJ || !this.stage.ucaOn) return;
    var v = parseFloat(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(v)) return;
    this.stage.applyUca(true, null, v);
    this._chartRel = undefined;
    this.syncAdj(false);
    this.paintCharts(true);
  },

  /** 一键四轮定位：只在当前高度下的静止姿态求解，然后把车轮滑回该静止位置。
      解不回去的角（超出公差）用 toast 逐项报出误差，抽屉里的偏差行同样标红。 */
  onAdjAlign: function () {
    if (!this.stage || !this.stage.ADJ) return;
    this._cancelDrag();
    this._cancelBarRaf();
    var res = this.stage.alignAdj();
    this._chartRel = undefined;
    this.syncAdj(true);
    var ts = this.travelState();
    var patch = {};
    for (var k in ts) patch[k] = ts[k];
    this.setData(patch);
    this.paintCharts(true);
    var rr = this.stage.restResidual();
    if (res && rr) {
      var bad = [];
      for (var i = 0; i < rr.length; i++) {
        if (!rr[i].ok) bad.push(rr[i].short + ' ' + fmtDelta(rr[i].delta, rr[i].asMinutes));
      }
      if (bad.length) {
        wx.showToast({ title: '无法完全回到原厂：' + bad.join('、'), icon: 'none', duration: 2800 });
      }
    }
  },

  /** 恢复原厂：原厂高度、原厂上下支臂、默认安装位，车轮回原厂静态位置。 */
  onAdjReset: function () {
    if (!this.stage) return;
    this._cancelDrag();
    this._cancelBar();
    this.stage.resetAll();
    this._heightInch = this.stage.heightInch;
    this._chartRel = undefined;
    var patch = {
      heightIdx: snapHeightIdx(this._heightInch),
      heightLabel: heightLabel(this._heightInch)
    };
    var ts = this.travelState();
    for (var k in ts) patch[k] = ts[k];
    this.setData(patch);
    this.syncAdj(true);
    this.paintCharts(true);
  },

  pickUca: function (e) {
    if (!this.stage || !this.stage.ADJ) return;
    var on = String(e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.a : '') === '1';
    if (on === this.stage.ucaOn) return;
    this.stage.applyUca(on, null, null);
    this._chartRel = undefined;
    this.syncAdj(true);
    this.paintCharts(true);
  },

  pickLca: function (e) {
    if (!this.stage || !this.stage.ADJ) return;
    var on = String(e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.a : '') === '1';
    if (on === this.stage.lcaOn) return;
    this.stage.applyLca(on, null, null);
    this._chartRel = undefined;
    this.syncAdj(true);
    this.paintCharts(true);
  },

  /* ---------------------------------------------------------------- height */

  onHeight: function (e) {
    if (!this.stage) return;
    var idx = Number(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(idx)) return;
    idx = Math.max(0, Math.min(HEIGHT_INCH.length - 1, Math.round(idx)));
    var inch = HEIGHT_INCH[idx];
    this.stage.setHeight(inch);
    this._heightInch = this.stage.heightInch;
    this._cancelDrag();
    this._cancelBarRaf();
    this._chartRel = undefined;
    var patch = {
      heightIdx: idx,
      heightLabel: heightLabel(this._heightInch),
      modOn: this.stage.hasMod(),
      alignRes: this.residualData()
    };
    var ts = this.travelState();
    for (var k in ts) patch[k] = ts[k];
    this.setData(patch);
    this.paintCharts(true);
  },

  /* --------------------------------------------------------------- sheets */

  openMod: function () { this._sheetBack = ''; this.setData({ sheet: 'mod' }); },

  openHelp: function () {
    var key = this.currentKey();
    var h = PL.helpFor(key);
    if (!h) return;
    this._sheetBack = '';
    this.setData({
      sheet: 'help',
      helpTitle: PL.nameOf(key),
      helpIntro: h.intro || '',
      helpHigh: h.high || '',
      helpLow: h.low || ''
    });
  },

  onAdjHelp: function () {
    if (this.data.sheet === 'note') { this.closeSheet(); return; }
    this._sheetBack = this.data.sheet === 'mod' ? 'mod' : '';
    this.setData({ sheet: 'note' });
  },

  closeSheet: function () {
    var back = this._sheetBack || '';
    this._sheetBack = '';
    if (back) { this.setData({ sheet: back }); return; }
    var self = this;
    this.setData({ sheet: '' }, function () {
      /* 画布在抽屉打开期间被 wx:if 卸载：关抽屉后重新拿到新节点并重绘 */
      self.reattachStage();
      if (self.data.tab === 0) self.realignPlot(true);
    });
  },

  onSheetStart: function (e) {
    var t = e.touches && e.touches[0];
    if (!t) return;
    this._sh0 = ty(t);
  },

  onSheetEnd: function (e) {
    if (this._sh0 === undefined) return;
    var t = e.changedTouches && e.changedTouches[0];
    var y0 = this._sh0;
    this._sh0 = undefined;
    if (!t) return;
    if (ty(t) - y0 > 56) this.closeSheet();
  },

  /* ----------------------------------------------------------------- touch */

  /** Coalesce touchmove to one stage+charts repaint per frame, always consulting the latest point. */
  _queueDrag: function (x, y) {
    var self = this;
    this._dragPt = { x: x, y: y };
    this._dragPending = true;
    if (this._dragRaf) return;
    var node = this.node || (this.stage && this.stage.o && this.stage.o.canvas);
    if (!node) {
      this._dragPending = false;
      this.stage.moveDrag(x, y);
      this.syncTravel(false);
      this.paintCharts();
      return;
    }
    this._dragRaf = raf(node, function () {
      self._dragRaf = 0;
      var p = self._dragPt;
      if (!p || !self._dragPending || !self.stage) return;
      self._dragPending = false;
      self.stage.moveDrag(p.x, p.y);
      self.syncTravel(false);
      self.paintCharts();
    });
  },

  _cancelDrag: function () {
    if (this._dragRaf) {
      var node = this.node || (this.stage && this.stage.o && this.stage.o.canvas);
      if (node) caf(node, this._dragRaf);
    }
    this._dragRaf = 0;
    this._dragPending = false;
    this._dragPt = null;
  },

  onTouch: function (e) {
    if (!this.stage || !this.rect) return;
    var t = (e.touches && e.touches.length) ? e.touches : e.changedTouches;
    if (!t || !t.length) {
      this._cancelDrag();
      this.stage.endDrag();
      return;
    }

    /* Two fingers zoom - there is no shift+wheel on a phone. */
    if (t.length >= 2) {
      this._cancelDrag();
      var d = dist(t[0], t[1]);
      if (this._pinch) this.stage.zoomBy(d / this._pinch);
      this._pinch = d;
      return;
    }
    this._pinch = 0;

    if (e.type === 'touchstart') {
      var s0 = this.local(t[0]);
      this._cancelDrag();
      this.stage.beginDrag(s0.x, s0.y);
      this.syncTravel(true);
      this.paintCharts(true);
      return;
    }
    if (e.type === 'touchmove') {
      var s1 = this.local(t[0]);
      this._queueDrag(s1.x, s1.y);
      return;
    }
    var s2 = this.local(t[0]);
    this._cancelDrag();
    this.stage.endDrag(s2.x, s2.y);
    this.syncTravel(true);
    this.paintCharts(true);
  },

  /* ----------------------------------------------------------------- theme */

  onNight: function () { this.setTheme(this.data.theme === 'gold' ? 'green' : 'gold'); },

  setTheme: function (name) {
    if (name !== 'green' && name !== 'gold') return;
    this._theme = name;
    var pal = TH.palette(name);
    if (this.stage) this.stage.setTheme(name);
    this.setData({ theme: name, night: name === 'gold', accent: pal.accent, line: pal.line });
    this.applyNav(name);
    try { wx.setStorageSync(THEME_KEY, name); } catch (e) {}
    this.paintCharts(true);
  },

  applyNav: function (name) {
    var nav = TH.palette(name).nav;
    if (wx.setNavigationBarColor) wx.setNavigationBarColor({
      backgroundColor: nav.backgroundColor, frontColor: nav.frontColor,
      animation: { duration: 0, timingFunc: 'linear' }
    });
  },

  /* ----------------------------------------------------------------- model */

  onCar: function (e) {
    var i = Number(e && e.detail ? e.detail.value : 0) || 0;
    if (i === this.data.carIdx) return;
    this.setData({ carIdx: i });
    wx.showToast({ title: '该车型几何数据待接入', icon: 'none', duration: 1400 });
  },

  onYear: function (e) {
    var i = Number(e && e.detail ? e.detail.value : 0) || 0;
    if (i === this.data.yearIdx) return;
    this.setData({ yearIdx: i });
    wx.showToast({ title: '该年款几何数据同 2021 款', icon: 'none', duration: 1400 });
  },

  noop: function () {},

  /* ------------------------------------------------------------- measuring */

  /**
   * 触点 → 画布内坐标。
   *
   * rect 是测量那一刻的视口位置，触点坐标却随手指来，中间页面可能已经滚走了：把滚过的量补回去，
   * 否则滚到舞台再回来看，车轮/车桥/滑轨就全点不着。
   */
  local: function (t) { return at(t, this.rect, (this._scroll || 0) - (this._scrollAt || 0)); },

  remeasure: function () {
    if (!this.stage) return;
    var self = this;
    var m = readWindow(), l = layoutFor(m);
    var patch = {
      statusH: m.statusH, headH: m.headH, headRight: m.headRight,
      stageH: l.stageH, chartH: l.chartH, devH: l.chartH + DEV_OVER
    };
    if (this.data.tab === 0) {
      patch.plotAlt = !this.data.plotAlt;
      this._cell = null;
      this._plotRect = null;
    }
    this.setData(patch, function () {
      setTimeout(function () {
        var q = wx.createSelectorQuery().in(self);
        q.select('#stage').fields({ size: true, rect: true });
        q.select('#track').boundingClientRect();
        q.select('#trackR').boundingClientRect();
        if (self.data.tab === 0) q.select(self.plotSel()).fields({ node: true, size: true, rect: true });
        q.exec(function (res) {
          res = res || [];
          if (!res[0] || !res[0].width) return;
          self.rect = res[0];
          self._scrollAt = self._scroll || 0;
          self.stage.resize(res[0].width, res[0].height, dpr());
          if (res[1]) self._barRect = res[1];
          self._barRectR = res[2] || null;
          if (self.data.tab !== 0) return;
          if (self.setPlot(res[3])) self.paintCharts(true);
        });
      }, 80);
    });
  },

  /* ----------------------------------------------------------------- share */

  onShareAppMessage: function () {
    return {
      title: '悬架改装计算器 · ' + VEH.model + ' 改装后四轮定位怎么变',
      path: '/pages/index/index?' + this.shareQuery()
    };
  },

  onShareTimeline: function () {
    return { title: '悬架改装计算器', query: this.shareQuery() };
  },

  shareQuery: function () {
    var q = 'v=' + this.data.view + '&theme=' + this._theme;
    if (this.data.susp === 'rear') q += '&susp=rear';
    if (this._heightInch) q += '&lift=' + this._heightInch.toFixed(1);
    if (this.stage && this.stage.ADJ) {
      if (this.stage.lcaOn) q += '&lca=1';
      if (this.stage.adjShifted()) {
        q += '&sf=' + this.stage.sf.toFixed(2) + '&sr=' + this.stage.sr.toFixed(2);
      }
      if (this.stage.ucaOn) {
        q += '&uca=1&uf=' + this.stage.uf.toFixed(2) + '&ur=' + this.stage.ur.toFixed(2);
      }
    }
    return q;
  }
});

/* ------------------------------------------------------------------ host bits */

function cell(res, h) {
  var out = { key: '', slot: null, visible: false, ctx: null, node: null, w: 0, h: 0 };
  if (!res || !res.node || !res.node.getContext || !res.width) return out;
  out.node = res.node;
  out.ctx = res.node.getContext('2d');
  size(out, res, h);
  return out;
}

/** A canvas node's width/height are its backing store in device px and only ever set from JS.
    h is the css height that the page already committed via chartH; pass it explicitly so a stale
    rect height cannot squash or stretch the drawing. */
function size(c, rect, h) {
  if (!c || !c.node || !rect || !rect.width) return;
  var w = rect.width, hh = (h === undefined ? rect.height : h);
  if (!w || !hh) return;
  var d = dpr();
  var longest = Math.max(w, hh);
  if (longest * d > 4096) d = Math.max(1, 4096 / longest);
  c.node.width = Math.round(w * d);
  c.node.height = Math.round(hh * d);
  c.w = w; c.h = hh;
  c.ctx.setTransform(d, 0, 0, d, 0, 0);
}

function dpr() {
  var i = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()) || {};
  return Math.max(1, Math.min(i.pixelRatio || 2, 2.5));
}

function raf(node, fn) {
  if (node.requestAnimationFrame) return node.requestAnimationFrame(fn);
  return setTimeout(fn, 16);
}
function caf(node, id) {
  if (node.cancelAnimationFrame) node.cancelAnimationFrame(id);
  else clearTimeout(id);
}

/** Touch points are viewport-relative; the canvas geometry is element-relative (dy: see local()). */
function at(t, rect, dy) { return { x: tx(t) - rect.left, y: ty(t) - rect.top + (dy || 0) }; }
function tx(t) { return t.clientX === undefined ? t.pageX : t.clientX; }
function ty(t) { return t.clientY === undefined ? t.pageY : t.clientY; }
function dist(a, b) { return Math.sqrt(Math.pow(tx(a) - tx(b), 2) + Math.pow(ty(a) - ty(b), 2)) || 1; }

/** wx.createOffscreenCanvas({type:'2d'}) needs 基础库 2.16.1+; older hosts get the direct path. */
function makeSoft(w, h) {
  if (!wx.createOffscreenCanvas || w < 2 || h < 2) return null;
  var c = null;
  try { c = wx.createOffscreenCanvas({ type: '2d', width: w, height: h }); }
  catch (e) {
    try { c = wx.createOffscreenCanvas(true, '2d'); } catch (e2) { c = null; }
  }
  if (!c || !c.getContext) return null;
  try {
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    if (!ctx || !ctx.fillRect) return null;
    return { canvas: c, ctx: ctx };
  } catch (e3) { return null; }
}

/** Upscale the low-resolution shells to the full backing store. */
function blit(ctx, canvas, dw, dh) {
  try {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(canvas, 0, 0, dw, dh);
    ctx.restore();
    return true;
  } catch (e) { return false; }
}
