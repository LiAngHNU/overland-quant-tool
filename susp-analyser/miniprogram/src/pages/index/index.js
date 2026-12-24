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
/* 曲线图窗按 2:1 的宽高比排：卡片内宽只能估算，onReady 量到真实宽度后会重算高度并 setData。 */
var WIN0 = (function () {
  try { return (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()) || {}; }
  catch (e) { return {}; }
})();
var CHART_W = Math.max(260, Math.min(436, (WIN0.windowWidth || 375) - 48));
var CHART_H = Math.ceil(CH.baseHeight(CH.keysFor('front', 'front').length, CHART_W));
var STAGE_MIN = 330, STAGE_MAX = 480, STAGE_FRAC = .54;
var CHART_THROTTLE_MS = 90;

/* 首帧数据就是终态数据：模拟器里 <canvas type="2d"> 的原生层按首帧布局落位，onLoad 里再 setData
   改高度/车型会让 DOM 挪走而画布留在原地（标题被盖、按钮错位）。车型、舞台与曲线画布高度都是启动时
   已知的，直接写进 data 初值；深链接只按目标视角重算一次 chartH，onReady 量到真实卡片宽度后再校正。 */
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
    plotAlt: false,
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
      chartH: view === 'iso' ? 0 :
        Math.ceil(CH.baseHeight(CH.keysFor(susp, view).length, CHART_W)),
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
    q.select('#stage').fields({ node: true, size: true, rect: true });
    if (this.data.view !== 'iso') q.select(this.plotSel()).fields({ node: true, size: true, rect: true });
    q.exec(function (res) {
      res = res || [];
      var n = res[0];
      if (!n || !n.node || !n.node.getContext) {
        self.setData({ err: '当前微信版本不支持 canvas type="2d"，请升级微信后重试。' });
        return;
      }
      self.boot(n.node, n);
      if (self.data.view !== 'iso' && res[1] && res[1].node) {
        var plotH = self.data.chartH || res[1].height;
        self._cell = cell(res[1], plotH);
        self._plotRect = res[1];
        if (plotH) self._plotRect.height = plotH;
        self._plotScrollAt = self._scroll || 0;
      } else {
        self._cell = null;
        self._plotRect = null;
      }
      if (self.data.view !== self.stage.view) self.stage.setView(self.data.view);
      if (self._lift !== null && self.stage.susp === 'front') self.stage.setRel(-self._lift * 25.4);
      self.syncAdj(true);
      self.setData({ ready: true }, function () {
        if (self.data.view === 'iso') return;
        if (!self._cell) { self.realignPlot(true); return; }
        self.syncCharts(true);
      });
    });
  },

  onUnload: function () {
    this._cancelDrag();
    if (this.stage) this.stage.dispose();
    this._charts = null;
    this._cell = null;
    wx.offWindowResize && this._onResize && wx.offWindowResize(this._onResize);
  },

  onHide: function () {
    this._cancelDrag();
    if (this.stage) this.stage.cancelGlide();
  },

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

  plotSel: function () { return this.data.plotAlt ? '#plotB' : '#plotA'; },

  /** 原生层不跟 CSS 高度/位置变化，换一张 wx:if 的另一张画布，新层按最终布局重建。 */
  remountPlot: function (patch) {
    var self = this;
    patch = patch || {};
    patch.plotAlt = !this.data.plotAlt;
    this._cell = null;
    this._plotRect = null;
    this.setData(patch, function () {
      if (self.data.view === 'iso') return;
      self.realignPlot(true);
    });
  },

  /** 视角切换。按钮画在画布里（engine/stage.js 的 views()），所以入口只有命中测试这一个。 */
  pickView: function (v) {
    var self = this;
    if (!this.stage || !this.stage.setView(v)) return;
    this._cancelDrag();
    if (this._charts) this._charts.clear();
    this._chartRel = undefined;
    var need = this.chartNeed(this.data.susp, v);
    if (v === 'iso') {
      this._cell = null;
      this._plotRect = null;
      this.setData({ view: v, chartH: 0 });
      return;
    }
    if (Math.abs(need - this.data.chartH) > .5 || !this._plotRect) {
      this.remountPlot({ view: v, chartH: need });
      return;
    }
    this.setData({ view: v }, function () {
      self.realignPlot(true);
    });
  },

  /** 前/后悬架切换：画布与曲线图各自换一套模型，曲线高度随图数重算。 */
  pickSusp: function (a) {
    if (a && a.currentTarget && a.currentTarget.dataset) a = a.currentTarget.dataset.a;
    if (!this.stage || (a !== 'front' && a !== 'rear') || a === this.data.susp ||
        !this.stage.setSusp(a)) return;
    this._cancelDrag();
    this._pill = false;
    if (this._charts) this._charts.clear();
    this._chartRel = undefined;
    var need = this.chartNeed(a, this.data.view);
    if (this.data.view === 'iso') {
      this._cell = null;
      this._plotRect = null;
      this.setData({ susp: a, chartH: 0 });
      return;
    }
    this.remountPlot({ susp: a, chartH: need });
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
    var open = !this.data.adjOpen;
    var patch = { adjOpen: open, adjNote: open ? this.data.adjNote : false };
    if (this.data.view === 'iso') { this.setData(patch); return; }
    this.remountPlot(patch);
  },

  /** 折叠/展开、切换视图与图窗高度变化都会移动或改变曲线画布；重建换掉旧原生层后再按 chartH 定高重画。 */
  realignPlot: function (repaint) {
    var self = this;
    if (!wx.createSelectorQuery || this.data.view === 'iso') return;
    var q = wx.createSelectorQuery().in(this);
    q.select(this.plotSel()).fields({ node: true, size: true, rect: true });
    q.exec(function (res) {
      var r = res && res[0];
      if (!r || !r.node || !r.width) return;
      var h = self.data.chartH || r.height || 0;
      if (!h) return;
      r.height = h;
      var next = cell(r, h);
      if (!next.ctx || !next.w) return;
      var need = self._charts ? self._charts.height(r.width, next.ctx) : h;
      if (Math.abs(need - self.data.chartH) > .5) {
        self._cell = null;
        self._plotRect = null;
        self.setData({ chartH: need, plotAlt: !self.data.plotAlt }, function () {
          self.realignPlot(true);
        });
        return;
      }
      self._cell = next;
      self._plotRect = r;
      self._plotScrollAt = self._scroll || 0;
      if (repaint !== false) self.paintCharts(true);
    });
  },

  noop: function () {},

  /* ----------------------------------------------------------------- touch */

  /** Coalesce touchmove to one stage+charts repaint per frame, always consulting the latest point. */
  _queueDrag: function (x, y) {
    var self = this;
    this._dragPt = { x: x, y: y };
    this._dragPending = true;
    if (this._dragRaf) return;
    var node = this.node || (this.stage && this.stage.o && this.stage.o.canvas);
    if (!node) return;
    this._dragRaf = raf(node, function () {
      self._dragRaf = 0;
      var p = self._dragPt;
      if (!p || !self._dragPending || !self.stage) return;
      self._dragPending = false;
      self.stage.moveDrag(p.x, p.y);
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
    if (!t || !t.length) { this._cancelDrag(); return this.stage.endDrag(); }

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
      var self = this, s0 = this.local(t[0]);
      this._cancelDrag();
      var v = this.stage.viewAt(s0.x, s0.y);
      if (v) { this.pickView(v); return; }
      if (this.stage.susp === 'rear') {
        var rp = this.stage.rearPresetAt(s0.x, s0.y);
        if (rp) {
          this._pill = true;
          var rr = this.stage.PRESETS[rp.i].rel;
          this.stage.glideRear(rr, rr, function (p) { self.paintCharts(p === 1); });
          this.paintCharts(true);
          return;
        }
      } else {
        var k = this.stage.presetAt(s0.x, s0.y);
        if (k >= 0) {
          this._pill = true;
          this.stage.glideTo(this.stage.PRESETS[k].rel, function (p) { self.paintCharts(p === 1); });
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
    if (e.type === 'touchmove') { this._queueDrag(s1.x, s1.y); }
    else {
      this._pill = false;
      this._cancelDrag();
      this.stage.endDrag(s1.x, s1.y);
      this.paintCharts(true);
    }
  },

  /** 曲线图里的 ? 命中测试与说明面板都在画布内完成；开合后高度随内容伸缩。 */
  onPlotTouch: function (e) {
    if (!this._charts || !this._plotRect) return;
    if (e && e.type && e.type !== 'touchstart' && e.type !== 'tap') return;
    var t = (e && e.touches && e.touches.length) ? e.touches : (e && e.changedTouches);
    if (!t || !t.length) return;
    var p = at(t[0], this._plotRect, (this._scroll || 0) - (this._plotScrollAt || 0));
    var hit = this._charts.hit(p.x, p.y);
    if (!hit || hit.type !== 'help') return;
    this._charts.toggleHelp(hit.key);
    this.syncCharts(true);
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

  /** 曲线画布的逻辑宽度：优先用实测矩形，量不到时用舞台同宽卡片或启动时按窗口宽度估的值。 */
  plotWidth: function () {
    if (this._plotRect && this._plotRect.width) return this._plotRect.width;
    if (this._cell && this._cell.w) return this._cell.w;
    if (this.rect && this.rect.width) return this.rect.width;
    return CHART_W;
  },

  /** 不含说明浮层时曲线卡应有的高度；三维视图没有曲线，高度为 0。 */
  chartNeed: function (susp, view) {
    var n = CH.keysFor(susp, view).length;
    if (!n) return 0;
    return Math.ceil(CH.baseHeight(n, this.plotWidth()));
  },

  /**
   * 重画曲线，并在问号说明开合后把画布高度调到内容所需值。
   * Dragging repaints the curves only at a coarse cadence: the stage is the feedback that matters,
   * and repainting four to six charts on every frame is what made the phone queue up touch events.
   */
  paintCharts: function (force) {
    if (!this._charts || !this.stage) return;
    var c = this._cell;
    if (!c || !c.ctx || !c.w) return;
    if (this.data.view === 'iso' || !this._charts.keys().length) return;
    /* 画布显示高度就是 chartH；量取回调若拿到旧的 rect 高度，这里再对齐一次后备位图。 */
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
    this._charts.draw(c, this.stage.pose());
  },

  /** 说明面板开合后调用：先按内容重算高度（变化则重建换画布并重排后再画），高度没变就直接重画。 */
  syncCharts: function (force) {
    if (!this._charts || !this.stage) return;
    var c = this._cell;
    if (!c || !c.ctx || !c.w) return;
    if (this.data.view === 'iso' || !this._charts.keys().length) return;
    var need = this._charts.height(c.w, c.ctx);
    if (Math.abs(need - this.data.chartH) > .5) {
      this.remountPlot({ chartH: need });
      return;
    }
    this.paintCharts(force !== false);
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
      q.select('#stage').fields({ size: true, rect: true });
      if (self.data.view !== 'iso') q.select(self.plotSel()).fields({ size: true, rect: true });
      q.exec(function (res) {
        res = res || [];
        if (!res[0] || !res[0].width) return;
        self.rect = res[0];
        self._scrollAt = self._scroll || 0;
        self.stage.resize(res[0].width, res[0].height, dpr());
        if (self.data.view === 'iso' || !self._charts) {
          self._cell = null;
          self._plotRect = null;
          return;
        }
        var r = res[1];
        if (!r || !r.width) return;
        var ctx = self._cell ? self._cell.ctx : null;
        var need = ctx ? self._charts.height(r.width, ctx)
          : Math.ceil(CH.baseHeight(self._charts.keys().length, r.width));
        self.remountPlot({ chartH: need });
      });
    }, 80);
  },

  /* ----------------------------------------------------------------- share */

  onShareAppMessage: function () {
    return {
      title: '悬架改装计算器 · ' + GEO.vehicle.model + ' 改装后四轮定位怎么变',
      path: '/pages/index/index?' + this.shareQuery()
    };
  },

  onShareTimeline: function () {
    return { title: '悬架改装计算器', query: this.shareQuery() };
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
  /* 六张整宽图纵向排开后画布很高，限制后备位图最长边，避免超出低端 GPU 的纹理上限。 */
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
