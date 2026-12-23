/* The only file in the mini program that knows about wx.*.
 *
 * Everything that was DOM in viewer/app.js has a counterpart here: the two selects become a picker,
 * the night switch becomes a tap on a view, pointer events become touch events, and getComputedStyle
 * becomes engine/theme.js. The drawing never leaves the canvas, so nothing here calls setData while a
 * finger is down.
 */
var GEO = require('../../engine/geometry');
var KIN = require('../../engine/kinematics');
var GEO_REAR = require('../../engine/geometry_rear');
var KIN_REAR = require('../../engine/kinematics_rear');
var MESH = require('../../engine/meshes');
var MESH_REAR = require('../../engine/meshes_rear');
var M3D = require('../../engine/mesh3d');
var Stage = require('../../engine/stage');
var CH = require('../../engine/charts');
var TH = require('../../engine/theme');

var THEME_KEY = 'susp-theme';
var CANVASES = ['#stage', '#plot'];
var CHART_H = 346;          /* two stacked rows: 前视 fits four charts in a 2×2 grid, 侧视 pairs
                               caster with trail side by side; single-chart views use the whole box
                               (each row = 88 px plot + 28 px name + 52 px caption). */
var STAGE_MIN = 330, STAGE_MAX = 480, STAGE_FRAC = .54;

/* 首帧数据就是终态数据：模拟器里 <canvas type="2d"> 的原生层按首帧布局落位，onLoad 里再 setData
   改高度/车型会让 DOM 挪走而画布留在原地（标题被盖、按钮错位）。车型与画布高度都是启动时已知的，
   所以直接写进 data 初值，onLoad 不再动版式。 */
var VEH = (GEO && GEO.vehicle) || { model: '', years: [] };
var YEAR_NAMES = (VEH.years || []).map(function (y) { return y.name; });
var STAGE_H = stageHeight();
var ADJ = (GEO && GEO.lca_adjust) || null;
var ADJ0 = ADJ ? {
  f: ADJ.front.current_mm, r: ADJ.rear.current_mm,
  hf: ADJ.front.half_travel_mm, hr: ADJ.rear.half_travel_mm
} : { f: 0, r: 0, hf: 0, hr: 0 };
var UCA_RANGE = (KIN.Wishbone && KIN.Wishbone.UCA_RANGE_MM) || 20;
var LCA_RANGE = (KIN.Wishbone && KIN.Wishbone.LCA_RANGE_MM) || 20;
var PAL0 = TH.palette('gold');

function now() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}
function fmtShift(v) {
  return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + ' mm';
}
function clampShift(v, lim) { return Math.max(-lim, Math.min(lim, v)); }

Page({
  data: {
    theme: 'gold',
    night: true,
    view: 'front',
    susp: 'front',
    accent: PAL0.accent,
    line: PAL0.line,
    stageH: STAGE_H,
    chartH: CHART_H,
    carName: VEH.model || '',
    yearNames: YEAR_NAMES,
    yearIdx: 0,
    hasAdj: !!ADJ,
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
    lcaOn: false,
    ucaOn: false,
    adjUF: 0,
    adjUR: 0,
    adjMinU: -UCA_RANGE,
    adjMaxU: UCA_RANGE,
    adjUFv: fmtShift(0),
    adjURv: fmtShift(0),
    adjULim: '±' + UCA_RANGE + ' mm',
    adjNote: false,
    adjOpen: false,
    ready: false,
    err: ''
  },

  onLoad: function (options) {
    var self = this;
    options = options || {};
    this._cell = null;

    if (!GEO || !KIN.Wishbone || !GEO_REAR || !KIN_REAR.SolidAxle || !MESH || !MESH_REAR || !M3D) {
      this.setData({ err: '缺少几何数据，请先运行 miniprogram/build.py。' });
      return;
    }
    /* 深链接优先于缓存：?v=iso&susp=rear&theme=green&sf=..&sr=..&lift=2.5 与网页版同一套参数。 */
    var linked = (options.theme === 'green' || options.theme === 'gold') ? options.theme : null;
    var saved = null;
    try { saved = wx.getStorageSync(THEME_KEY); } catch (e) {}
    this._theme = linked || (saved === 'green' || saved === 'gold' ? saved : 'gold');
    this._lift = isFinite(parseFloat(options.lift)) ? parseFloat(options.lift) : null;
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

    var view = (options.v && { front: 1, side: 1, top: 1, iso: 1 }[options.v]) ? options.v : 'front';
    var susp = options.susp === 'rear' ? 'rear' : 'front';
    var pal = TH.palette(this._theme);
    var patch = {
      theme: this._theme,
      night: this._theme === 'gold',
      view: view,
      susp: susp,
      accent: pal.accent,
      line: pal.line
    };
    if (ADJ && this._lcaOn) {
      patch.lcaOn = true;
      patch.adjMinF = -LCA_RANGE; patch.adjMaxF = LCA_RANGE;
      patch.adjMinR = -LCA_RANGE; patch.adjMaxR = LCA_RANGE;
      patch.adjFr = '±' + LCA_RANGE + ' mm';
      patch.adjRr = '±' + LCA_RANGE + ' mm';
    }
    if (ADJ && (this._sf !== null || this._sr !== null)) {
      var nf = this._sf !== null ? this._sf : ADJ0.f;
      var nr = this._sr !== null ? this._sr : ADJ0.r;
      patch.adjF = nf; patch.adjR = nr;
      patch.adjFv = fmtShift(nf); patch.adjRv = fmtShift(nr);
    }
    if (ADJ && this._ucaOn) {
      patch.ucaOn = true;
      patch.adjUF = this._uf; patch.adjUR = this._ur;
      patch.adjUFv = fmtShift(this._uf); patch.adjURv = fmtShift(this._ur);
    }
    if (ADJ && (this._lcaOn || this._sf !== null || this._sr !== null || this._ucaOn)) {
      patch.adjOpen = true;
    }
    this.setData(patch);
    this.applyNav(this._theme);
    this._onResize = function () { self.remeasure(); };
    wx.onWindowResize && wx.onWindowResize(this._onResize);
  },

  onReady: function () {
    if (this.data.err) return;
    var self = this;
    /* node + rect in one bridge call: the canvas backing store has to be sized from the real box. */
    var q = wx.createSelectorQuery().in(this);
    CANVASES.forEach(function (s) { q.select(s).fields({ node: true, size: true, rect: true }); });
    q.exec(function (res) {
      res = res || [];
      var n = res[0];
      if (!n || !n.node || !n.node.getContext) {
        self.setData({ err: '当前微信版本不支持 canvas type="2d"，请升级微信后重试。' });
        return;
      }
      self.boot(n.node, n);
      self._cell = cell(res[1]);
      self._plotRect = res[1];
      self._plotScrollAt = self._scroll || 0;
      if (self.data.view !== self.stage.view) self.stage.setView(self.data.view);
      if (self._lift !== null && self.stage.susp === 'front') self.stage.setRel(-self._lift * 25.4);
      self.syncAdj(true);
      self.setData({ ready: true }, function () {
        self.paintCharts(true);
      });
    });
  },

  onUnload: function () {
    if (this.stage) this.stage.dispose();
    this._charts = null;
    this._cell = null;
    wx.offWindowResize && this._onResize && wx.offWindowResize(this._onResize);
  },

  onHide: function () { if (this.stage) this.stage.cancelGlide(); },

  /** 只是记账，不 setData：滚动时画布的视口位置一直在变，见 local()。 */
  onPageScroll: function (e) { this._scroll = e.scrollTop; },

  /* ------------------------------------------------------------- bootstrap */

  boot: function (node, rect) {
    var self = this;
    this.rect = rect;
    this._scrollAt = this._scroll || 0;
    this.node = node;
    this.stage = new Stage({
      GEO: GEO, GR: GEO_REAR, MESH: MESH, MR: MESH_REAR, M3D: M3D,
      kin: KIN.kin, Wishbone: KIN.Wishbone, SolidAxle: KIN_REAR.SolidAxle,
      theme: this._theme, canvas: node, ctx: node.getContext('2d'), now: now,
      view: this.data.view, susp: this.data.susp, sf: this._sf, sr: this._sr,
      lcaOn: this._lcaOn, ucaOn: this._ucaOn, uf: this._uf, ur: this._ur,
      raf: function (fn) { return raf(node, fn); },
      caf: function (id) { caf(node, id); },
      makeSoft: makeSoft,
      blit: blit
    });
    this._charts = new CH.Charts(this.stage);
    this.stage.resize(rect.width, rect.height, dpr());
  },

  /* ------------------------------------------------------------------ view */

  /** 视角切换。按钮画在画布里（engine/stage.js 的 views()），所以入口只有命中测试这一个。 */
  pickView: function (v) {
    var self = this;
    if (!this.stage || !this.stage.setView(v)) return;
    if (this._charts) this._charts.helpKey = null;
    /* 单图 / 双图 / 前视 2×2 的排布由 charts.js 在同一块整宽画布里完成，这里只需把曲线重画一遍。 */
    this.setData({ view: v }, function () {
      self.paintCharts(true);
    });
  },

  /** 前/后悬架切换：画布与曲线图各自换一套模型，版式不动。 */
  pickSusp: function (a) {
    var self = this;
    if (a && a.currentTarget && a.currentTarget.dataset) a = a.currentTarget.dataset.a;
    if (!this.stage || (a !== 'front' && a !== 'rear') || a === this.data.susp ||
        !this.stage.setSusp(a)) return;
    this._pill = false;
    if (this._charts) this._charts.helpKey = null;
    this._chartRel = undefined;
    this.setData({ susp: a }, function () {
      self.paintCharts(true);
    });
  },

  /* ------------------------------------------------------------------ adj */

  syncAdj: function (sliders) {
    if (!this.stage || !this.stage.ADJ) return;
    var d = { adjFv: fmtShift(this.stage.sf), adjRv: fmtShift(this.stage.sr),
              adjUFv: fmtShift(this.stage.uf), adjURv: fmtShift(this.stage.ur) };
    if (sliders) {
      var st = this.stage;
      var limF = st.lcaOn ? st.LCA_RANGE : st.ADJ.front.half_travel_mm;
      var limR = st.lcaOn ? st.LCA_RANGE : st.ADJ.rear.half_travel_mm;
      d.adjF = st.sf; d.adjR = st.sr;
      d.adjMinF = -limF; d.adjMaxF = limF;
      d.adjMinR = -limR; d.adjMaxR = limR;
      d.adjFr = st.lcaOn ? '±' + st.LCA_RANGE + ' mm' : '±' + limF.toFixed(2) + ' mm';
      d.adjRr = st.lcaOn ? '±' + st.LCA_RANGE + ' mm' : '±' + limR.toFixed(2) + ' mm';
      d.lcaOn = st.lcaOn;
      d.ucaOn = st.ucaOn;
      d.adjUF = st.uf; d.adjUR = st.ur;
    }
    this.setData(d);
  },

  onAdjF: function (e) {
    if (!this.stage || !this.stage.ADJ) return;
    var v = parseFloat(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(v)) return;
    this.stage.applyAdj(v, null);
    this.syncAdj(false);
    this.paintCharts(true);
  },

  onAdjR: function (e) {
    if (!this.stage || !this.stage.ADJ) return;
    var v = parseFloat(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(v)) return;
    this.stage.applyAdj(null, v);
    this.syncAdj(false);
    this.paintCharts(true);
  },

  onLcaToggle: function () {
    if (!this.stage || !this.stage.ADJ) return;
    this.stage.applyLca(!this.stage.lcaOn, null, null);
    this.syncAdj(true);
    this.paintCharts(true);
  },

  onUcaToggle: function () {
    if (!this.stage || !this.stage.ADJ) return;
    this.stage.applyUca(!this.stage.ucaOn, null, null);
    this.syncAdj(true);
    this.paintCharts(true);
  },

  onAdjUF: function (e) {
    if (!this.stage || !this.stage.ADJ || !this.stage.ucaOn) return;
    var v = parseFloat(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(v)) return;
    this.stage.applyUca(this.stage.ucaOn, v, null);
    this.syncAdj(false);
    this.paintCharts(true);
  },

  onAdjUR: function (e) {
    if (!this.stage || !this.stage.ADJ || !this.stage.ucaOn) return;
    var v = parseFloat(e && e.detail ? e.detail.value : NaN);
    if (!isFinite(v)) return;
    this.stage.applyUca(this.stage.ucaOn, null, v);
    this.syncAdj(false);
    this.paintCharts(true);
  },

  onAdjAlign: function () {
    if (!this.stage || !this.stage.ADJ) return;
    this.stage.alignAdj();
    this.syncAdj(true);
    this.paintCharts(true);
  },

  onAdjReset: function () {
    if (!this.stage || !this.stage.ADJ) return;
    this.stage.resetAdj();
    this.syncAdj(true);
    this.paintCharts(true);
  },

  onAdjHelp: function () {
    this.setData({ adjNote: !this.data.adjNote });
  },

  onAdjToggle: function () {
    var self = this, open = !this.data.adjOpen;
    this.setData({ adjOpen: open, adjNote: open ? this.data.adjNote : false }, function () {
      self.realignPlot();
    });
  },

  /** 折叠/展开会改变卡片高度，重新量一次曲线画布的原生层位置（模拟器里它不跟重排走）。 */
  realignPlot: function () {
    var self = this;
    if (!wx.createSelectorQuery) return;
    var q = wx.createSelectorQuery().in(this);
    q.select('#plot').fields({ node: true, size: true, rect: true });
    q.exec(function (res) {
      var r = res && res[0];
      if (!r || !r.node) return;
      self._cell = cell(r);
      self._plotRect = r;
      self._plotScrollAt = self._scroll || 0;
      self.paintCharts(true);
    });
  },

  noop: function () {},

  /* ----------------------------------------------------------------- touch */

  onTouch: function (e) {
    if (!this.stage || !this.rect) return;
    var t = (e.touches && e.touches.length) ? e.touches : e.changedTouches;
    if (!t || !t.length) return this.stage.endDrag();

    /* Two fingers zoom - there is no shift+wheel on a phone. */
    if (t.length >= 2) {
      var d = dist(t[0], t[1]);
      if (this._pinch) this.stage.zoomBy(d / this._pinch);
      this._pinch = d;
      return;
    }
    this._pinch = 0;

    if (e.type === 'touchstart') {
      var self = this, s0 = this.local(t[0]);
      var v = this.stage.viewAt(s0.x, s0.y);
      if (v) { this.pickView(v); return; }
      if (this.stage.susp === 'rear') {
        var rp = this.stage.rearPresetAt(s0.x, s0.y);
        if (rp) {
          this._pill = true;
          var rr = this.stage.PRESETS[rp.i].rel;
          this.stage.glideRear(rr, rr, function () { self.paintCharts(); });
          this.paintCharts(true);
          return;
        }
      } else {
        var k = this.stage.presetAt(s0.x, s0.y);
        if (k >= 0) {
          this._pill = true;
          this.stage.glideTo(this.stage.PRESETS[k].rel, function () { self.paintCharts(); });
          this.paintCharts(true);
          return;
        }
      }
      this._pill = false;
      this.stage.beginDrag(s0.x, s0.y);
      this.paintCharts();
      return;
    }
    if (this._pill) {
      if (e.type !== 'touchmove') this._pill = false;
      return;
    }
    var s1 = this.local(t[0]);
    if (e.type === 'touchmove') { this.stage.moveDrag(s1.x, s1.y); this.paintCharts(); }
    else { this._pill = false; this.stage.endDrag(s1.x, s1.y); this.paintCharts(true); }
  },

  /** 曲线图里的 ? 命中测试与说明浮层都在画布内完成，不走 setData。 */
  onPlotTouch: function (e) {
    if (!this._charts || !this._plotRect) return;
    if (e && e.type && e.type !== 'touchstart' && e.type !== 'tap') return;
    var t = (e && e.touches && e.touches.length) ? e.touches : (e && e.changedTouches);
    if (!t || !t.length) return;
    var p = at(t[0], this._plotRect, (this._scroll || 0) - (this._plotScrollAt || 0));
    var hit = this._charts.hit(p.x, p.y);
    if (!hit || hit.type === 'inside') return;
    if (hit.type === 'help') this._charts.toggleHelp(hit.key);
    else if (hit.type === 'close') this._charts.toggleHelp(null);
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
    wx.setNavigationBarColor && wx.setNavigationBarColor({
      backgroundColor: nav.backgroundColor, frontColor: nav.frontColor,
      animation: { duration: 0, timingFunc: 'linear' }
    });
  },

  onYear: function (e) {
    if (Number(e.detail.value) === this.data.yearIdx) return;
    /* Only one scanned year so far: the choice is remembered, the geometry is not swapped. */
    this.setData({ yearIdx: Number(e.detail.value) || 0 });
    wx.showToast({ title: '该年款几何数据同 2021 款', icon: 'none', duration: 1400 });
  },

  /* ---------------------------------------------------------------- charts */

  /**
   * The curves only need repainting when the marker actually moves on screen, so a drag that stays
   * inside a third of a millimetre costs nothing. force skips the check (view and theme change).
   */
  paintCharts: function (force) {
    if (!this._charts || !this.stage) return;
    var c = this._cell;
    if (!c || !c.ctx || !c.w) return;
    var rel = this.stage.chartRel();
    if (!force && this._chartRel !== undefined && Math.abs(rel - this._chartRel) < .35) return;
    this._chartRel = rel;
    this._charts.draw(c, this.stage.pose());
  },

  /* ------------------------------------------------------------- measuring */

  /**
   * 触点 → 画布内坐标。
   *
   * rect 是测量那一刻的视口位置，触点坐标却随手指来，中间页面可能已经滚走了：把滚过的量补回去，
   * 否则滚到曲线卡再回来看，滑轨和预设按钮就全点不着。
   */
  local: function (t) { return at(t, this.rect, (this._scroll || 0) - (this._scrollAt || 0)); },

  remeasure: function () {
    if (!this.stage) return;
    var self = this;
    this.setData({ stageH: stageHeight() });
    setTimeout(function () {
      var q = wx.createSelectorQuery().in(self);
      CANVASES.forEach(function (s) { q.select(s).fields({ size: true, rect: true }); });
      q.exec(function (res) {
        res = res || [];
        if (!res[0] || !res[0].width) return;
        self.rect = res[0];
        self._scrollAt = self._scroll || 0;
        size(self._cell, res[1]);
        self._plotRect = res[1];
        self._plotScrollAt = self._scroll || 0;
        self.stage.resize(res[0].width, res[0].height, dpr());
        self.paintCharts(true);
      });
    }, 80);
  },

  /* ----------------------------------------------------------------- share */

  onShareAppMessage: function () {
    return {
      title: '悬架升高改装计算器 · ' + GEO.vehicle.model + ' 升高后四轮定位怎么变',
      path: '/pages/index/index?' + this.shareQuery()
    };
  },

  onShareTimeline: function () {
    return { title: '悬架升高改装计算器', query: this.shareQuery() };
  },

  shareQuery: function () {
    var q = 'v=' + this.data.view + '&theme=' + this._theme;
    if (this.data.susp === 'rear') q += '&susp=rear';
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

function cell(res) {
  var out = { key: '', slot: null, visible: false, ctx: null, node: null, w: 0, h: 0 };
  if (!res || !res.node || !res.node.getContext || !res.width) return out;
  out.node = res.node;
  out.ctx = res.node.getContext('2d');
  size(out, res);
  return out;
}

/** A canvas node's width/height are its backing store in device px and only ever set from JS. */
function size(c, rect) {
  if (!c || !c.node || !rect || !rect.width) return;
  var d = dpr();
  c.node.width = Math.round(rect.width * d);
  c.node.height = Math.round(rect.height * d);
  c.w = rect.width; c.h = rect.height;
  c.ctx.setTransform(d, 0, 0, d, 0, 0);
}

function dpr() {
  var i = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()) || {};
  return Math.max(1, Math.min(i.pixelRatio || 2, 2.5));
}

function stageHeight() {
  var i = {};
  try { i = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()) || {}; } catch (e) {}
  var h = (i.windowHeight || 667) * STAGE_FRAC;
  return Math.round(Math.max(STAGE_MIN, Math.min(STAGE_MAX, h)));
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
