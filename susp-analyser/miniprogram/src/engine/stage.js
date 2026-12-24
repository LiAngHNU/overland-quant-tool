/* The stage card, ported from viewer/app.js.
 *
 * Everything app.js drew *around* the model was DOM - the four angle rows, the ride-height pills,
 * the millimetre readout - and those change on every frame of a drag. Re-rendering them with
 * setData would put a bridge round-trip in the middle of the animation, so they are drawn into the
 * canvas instead and the page only calls setData for the view switch. The pill hit boxes come back
 * out of the same layout pass, so what you tap is exactly what was painted.
 *
 * Both axles live here: the front double wishbone with one travel rail, and the rear five-link
 * live axle with two rails and its own charts. The eccentric-bolt mount shift of the front lower
 * arm is carried by this.wb, rebuilt whenever the page moves one of the two sliders.
 *
 * ctx-injected throughout (no document, no window) so test-mp.js can run it against a recording
 * stub in Node, the same way test-app.js covers the web page.
 */
var TH = require('./theme');

var DEG = 180 / Math.PI;
var TAU = 6.283185307179586;
var FONT = 'sans-serif';

/* app.js's own constants. LO is the grey model's resolution as a fraction of the overlay's,
   drawPx / dragPx are the sub-pixel triangle cull - coarser while a finger is down. */
var LO = 0.62, DRAW_PX = 1.1, DRAG_PX = 2.2;
var THUMB_R = 13, TOE_GAIN = 12, CAMBER_GAIN = 5, PROPULSION_GAIN = 10;
var REAR_RAIL = 84, RPILL_W = 25;
/* #live: 2x2 grid of (label + delta) over value, at the offsets app.html gives the chip. */
var LIVE = { x0: 0, y0: 58, cw: 62, rh: 26, gx: 9, gy: 3, px: 8, pt: 6, pb: 5 };
var S45 = Math.SQRT2 / 2;

var CURVES = [['sai_deg', '主销内倾'], ['caster_deg', '主销后倾'],
              ['camber_deg', '前轮外倾'], ['toe_deg', '前轮前束']];
var SCRUB_KEY = 'scrub_mm', KP_OFFSET_KEY = 'kp_offset_mm', TRAIL_KEY = 'trail_mm';
var MOTION_KEY = 'motion_ratio', ROLL_KEY = 'roll_center_mm', ANTI_DIVE_KEY = 'anti_dive_pct';
var EXTRA_KEYS = [SCRUB_KEY, KP_OFFSET_KEY, TRAIL_KEY, MOTION_KEY, ROLL_KEY, ANTI_DIVE_KEY];
var CG_HEIGHT_MM = 800, RC_SPAN_MM = 400, WHEELBASE_MM = 2749.8;

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function signed(v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d); }
function alignDelta(a, v) {
  var d = v - a.target_deg;
  return a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°';
}
function alignOk(a, v) { return Math.abs(v - a.target_deg) <= a.tol_deg + 1e-9; }

/** Millimetres, sign out front, integer part padded, so a stack keeps its decimal point aligned. */
function fmtMm(v, sign) {
  var p = Math.abs(v).toFixed(1).split('.');
  return (v < 0 ? '−' : sign ? '+' : '') + ('00' + p[0]).slice(-3) + '.' + p[1] + 'mm';
}

/** Rounded rect, since ctx.roundRect is not universal across the two engines. */
function rrect(c, x, y, w, h, r) {
  var k = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + k, y);
  c.lineTo(x + w - k, y); c.arcTo(x + w, y, x + w, y + k, k);
  c.lineTo(x + w, y + h - k); c.arcTo(x + w, y + h, x + w - k, y + h, k);
  c.lineTo(x + k, y + h); c.arcTo(x, y + h, x, y + h - k, k);
  c.lineTo(x, y + k); c.arcTo(x, y, x + k, y, k);
  c.closePath();
}

/* Grid footprint for the 三维 ground plane, rounded out to whole steps of 100 mm (200 mm once
   the span gets long) so the lines read as a scale rather than arbitrary strokes. */
function footBounds(x0, x1, y0, y1) {
  var span = Math.max(x1 - x0, y1 - y0), s = 100;
  while (span / s > 12) s *= 2;
  return { x0: Math.floor(x0 / s) * s, x1: Math.ceil(x1 / s) * s,
           y0: Math.floor(y0 / s) * s, y1: Math.ceil(y1 / s) * s, step: s };
}

/* ------------------------------------------------------------------ model */

function Stage(o) {
  var G = o.GEO, GR = o.GR;
  this.o = o;
  this.G = G;
  this.GR = GR;
  this.K = o.kin;
  this.M3D = o.M3D;
  this.MESH = o.MESH;
  this.MR = o.MR;
  this.ctx = o.ctx;
  this.FAC = G.factory_travel_mm;
  this.SPEC = G.align;
  this.STOCK = (G.original_travel_mm && G.original_travel_mm.range) || [-103.0, 102.0];
  this.RAIL = TH.LAYOUT.rail;
  this.INSET = TH.LAYOUT.inset;
  this.REAR_RAIL = REAR_RAIL;
  this.thumbR = THUMB_R;

  /* The lower-arm pivots slide along the measured eccentric-bolt slots. Both the live solver and
     the fixed factory-mount reference start from the scanned mount positions. The optional
     adjustable upper arm shifts its two chassis mounts laterally (±UCA_RANGE mm, + inboard). */
  this.ADJ = G.lca_adjust || null;
  this.FSHIFT = this.ADJ ? { front: this.ADJ.front.current_mm, rear: this.ADJ.rear.current_mm }
                         : { front: 0, rear: 0 };
  this.UCA_RANGE = (o.Wishbone && o.Wishbone.UCA_RANGE_MM) || 20;
  this.LCA_RANGE = (o.Wishbone && o.Wishbone.LCA_RANGE_MM) || 20;
  this.sf = this.FSHIFT.front;
  this.sr = this.FSHIFT.rear;
  this.lcaOn = !!o.lcaOn;
  this.ucaOn = !!o.ucaOn;
  this.uf = 0;
  this.ur = 0;
  if (this.ADJ) {
    var limF0 = this.lcaOn ? this.LCA_RANGE : this.ADJ.front.half_travel_mm;
    var limR0 = this.lcaOn ? this.LCA_RANGE : this.ADJ.rear.half_travel_mm;
    if (o.sf !== undefined && o.sf !== null && isFinite(o.sf))
      this.sf = clamp(o.sf, -limF0, limF0);
    if (o.sr !== undefined && o.sr !== null && isFinite(o.sr))
      this.sr = clamp(o.sr, -limR0, limR0);
    if (this.ucaOn) {
      if (o.uf !== undefined && o.uf !== null && isFinite(o.uf))
        this.uf = clamp(o.uf, -this.UCA_RANGE, this.UCA_RANGE);
      if (o.ur !== undefined && o.ur !== null && isFinite(o.ur))
        this.ur = clamp(o.ur, -this.UCA_RANGE, this.UCA_RANGE);
    }
    this.wbBase = new o.Wishbone(G, { front: this.FSHIFT.front, rear: this.FSHIFT.rear });
    this.wb = (this.ucaOn || Math.abs(this.sf - this.FSHIFT.front) > 1e-9 ||
               Math.abs(this.sr - this.FSHIFT.rear) > 1e-9)
      ? this._makeWb() : this.wbBase;
  } else {
    this.wbBase = new o.Wishbone(G);
    this.wb = this.wbBase;
  }

  if (GR && o.SolidAxle) {
    this.axle = new o.SolidAxle(GR);
    this.RANGE = GR.travel_range_mm;
    this.RSTOCK = (GR.original_travel_mm && GR.original_travel_mm.range) || [-110.4, 106.6];
    this.REF = GR.reference;
    this.RSPEC = GR.align || {};
  }

  this.susp = o.susp === 'rear' ? 'rear' : 'front';
  this.th = 0; this.tL = 0; this.tR = 0;
  this.view = VIEWS[o.view] ? o.view : 'front';
  this.zoom = 1;
  this.cam = null; this.W = 0; this.H = 0; this.ms = 0;
  this.soft = null; this.softCtx = null;
  this.dragging = false;
  this.glideId = 0;
  this.presets = [];
  this._theme = null;
  this._draw = null;
  this._SER = null; this._BASER = null;
  this.RPTS = null;

  this._limits();
  this.setTheme(o.theme || 'gold');
  this._seek();
}

var P = Stage.prototype;

/** The rail's span and where the presets fall on it - the same derivation app.js does at boot. */
P._limits = function () {
  var wb = this.wb, G = this.G;
  this.Z_SPEC = G.spec_pose.wheel_centre[2];
  var at = wb.solveWheelHeight(this.Z_SPEC) || wb.solve(0);
  this.AT_SPEC = at;
  var atBase = this.wbBase.solveWheelHeight(this.Z_SPEC) || this.wbBase.solve(0);
  this.AT_BASE = atBase;                 // factory-mount pose, kept as the datum after rebuilds
  this.Z_FACTORY = this.contact(atBase)[2];

  /* A lift kit raises the body, so relative to the chassis the wheel drops: the marked ride
     heights all sit on the droop side of the scale. */
  this.PRESETS = [0, 1.5, 2.0, 2.5, 3.0].map(function (inch) {
    return { rel: -inch * 25.4, label: inch ? inch.toFixed(1) + '″' : '原厂' };
  });
  this._domain();
};

/** Stroke limits and the theta window for the current lower-arm mount shift. */
P._domain = function () {
  var wb = this.wb, at = this.AT_SPEC;
  var W0 = wb.angleWindow();
  this.W0 = W0;
  var EW = [wb.solve(W0[0]).travel - this.FAC, wb.solve(W0[1]).travel - this.FAC];
  this.MECH_DROP = Math.min(EW[0], EW[1]);
  /* The lower arm meets the frame-mounted bump stop at G.bump_stop.rel_mm; the damper's own
     solid length (423.92 mm eye-to-eye = +225.7 mm) is well beyond the 205 mm total and only
     acts as a backup. Fall back to it when the bump stop was not exported. */
  this.BUMP_STOP = this.G.bump_stop ? this.G.bump_stop.rel_mm
    : (wb.solveShockLength(this.M3D.DAMPER.solid_mm) || at).travel - this.FAC;
  this.REL_DROP = this.MECH_DROP + .1;
  this.REL_BUMP = Math.max(this.BUMP_STOP - .1, this.STOCK[1]);

  var d = this.poseAtRel(this.REL_DROP), b = this.poseAtRel(this.REL_BUMP);
  this.LO_TH = Math.min(d.theta, b.theta);
  this.HI_TH = Math.max(d.theta, b.theta);
};

P._seek = function () {
  var s = this.poseAtRel(0);
  this.th = s ? s.theta : this.AT_SPEC.theta;
};

P.poseAtRel = function (r) { return this.wb.solveWheelHeight(this.Z_SPEC + r) || null; };
P.solve = function (th) { return this.wb.solve(th); };
P.pose = function () {
  if (this.susp === 'rear') return this.axle ? this.axle.solve(this.tL, this.tR) : null;
  return this.wb.solve(this.th);
};
P.rel = function () { var s = this.wb.solve(this.th); return s ? s.travel - this.FAC : 0; };
/** The scalar the charts throttle on: front travel, or rear wheel-height difference. */
P.chartRel = function () {
  if (this.susp === 'rear') return this.tL - this.tR;
  return this.rel();
};

P._makeWb = function () {
  return new this.o.Wishbone(this.G, this.ADJ ? { front: this.sf, rear: this.sr } : null,
    this.ucaOn ? { front: this.uf, rear: this.ur } : null);
};

P.rebuild = function () {
  if (!this.ADJ) return;
  this.wb = this._makeWb();
  this.AT_SPEC = this.wb.solveWheelHeight(this.Z_SPEC) || this.wb.solve(0);
  this._domain();
  this._SER = null; this._BASER = null;
};

P.adjShifted = function () {
  if (!this.ADJ) return false;
  var ucaMoved = this.ucaOn && (Math.abs(this.uf) > 1e-6 || Math.abs(this.ur) > 1e-6);
  return Math.abs(this.sf - this.FSHIFT.front) > 1e-6 ||
         Math.abs(this.sr - this.FSHIFT.rear) > 1e-6 || ucaMoved;
};

/** Re-solve at the current wheel height after the mounts moved, then repaint. */
P._settle = function (relNow) {
  this.rebuild();
  var s = this.poseAtRel(this.clampRel(relNow));
  if (s) this.th = s.theta;
  if (this.W && this.H) { this.fit(); this.draw(); }
};

/** Move the eccentric bolts, keep the wheel at the same height, and repaint. */
P.applyAdj = function (sf, sr) {
  if (!this.ADJ) return;
  this.cancelGlide();
  var relNow = this.rel();
  var limF = this.lcaOn ? this.LCA_RANGE : this.ADJ.front.half_travel_mm;
  var limR = this.lcaOn ? this.LCA_RANGE : this.ADJ.rear.half_travel_mm;
  if (sf !== null && sf !== undefined && isFinite(sf))
    this.sf = clamp(sf, -limF, limF);
  if (sr !== null && sr !== undefined && isFinite(sr))
    this.sr = clamp(sr, -limR, limR);
  this._settle(relNow);
};

/** Expand or shrink the lower-arm adjustment range (±LCA_RANGE when selected). */
P.applyLca = function (on, sf, sr) {
  if (!this.ADJ) return;
  this.cancelGlide();
  var relNow = this.rel();
  if (on !== null && on !== undefined) this.lcaOn = !!on;
  if (sf !== undefined && sf !== null && isFinite(sf)) this.sf = sf;
  if (sr !== undefined && sr !== null && isFinite(sr)) this.sr = sr;
  var limF = this.lcaOn ? this.LCA_RANGE : this.ADJ.front.half_travel_mm;
  var limR = this.lcaOn ? this.LCA_RANGE : this.ADJ.rear.half_travel_mm;
  this.sf = clamp(this.sf, -limF, limF);
  this.sr = clamp(this.sr, -limR, limR);
  this._settle(relNow);
};

/** Toggle the adjustable upper arm and/or slide its two chassis mounts (±UCA_RANGE mm). */
P.applyUca = function (on, uf, ur) {
  if (!this.ADJ) return;
  this.cancelGlide();
  var relNow = this.rel();
  if (on !== null && on !== undefined) this.ucaOn = !!on;
  if (!this.ucaOn) {
    this.uf = 0; this.ur = 0;
  } else {
    if (uf !== null && uf !== undefined && isFinite(uf))
      this.uf = clamp(uf, -this.UCA_RANGE, this.UCA_RANGE);
    if (ur !== null && ur !== undefined && isFinite(ur))
      this.ur = clamp(ur, -this.UCA_RANGE, this.UCA_RANGE);
  }
  this._settle(relNow);
};

/** One-click alignment: fit the enabled mounts to the factory targets at the current wheel height. */
P.alignAdj = function () {
  if (!this.ADJ || !this.o.Wishbone || !this.o.Wishbone.fitMounts) return null;
  this.cancelGlide();
  var relNow = this.rel();
  var res = this.o.Wishbone.fitMounts(this.G, {
    shift: { front: this.sf, rear: this.sr }, uca: { front: this.uf, rear: this.ur },
    ucaOn: this.ucaOn, lcaOn: this.lcaOn, ucaRange: this.UCA_RANGE, lcaRange: this.LCA_RANGE,
    targets: { sai: this.SPEC.sai_deg.target_deg, caster: this.SPEC.caster_deg.target_deg,
               camber: this.SPEC.camber_deg.target_deg },
    z: this.Z_SPEC + relNow, theta: this.th
  });
  if (!res) return null;
  var limF = this.lcaOn ? this.LCA_RANGE : this.ADJ.front.half_travel_mm;
  var limR = this.lcaOn ? this.LCA_RANGE : this.ADJ.rear.half_travel_mm;
  this.sf = clamp(res.sf, -limF, limF);
  this.sr = clamp(res.sr, -limR, limR);
  if (this.ucaOn) {
    this.uf = clamp(res.uf, -this.UCA_RANGE, this.UCA_RANGE);
    this.ur = clamp(res.ur, -this.UCA_RANGE, this.UCA_RANGE);
  } else {
    this.uf = 0; this.ur = 0;
  }
  this._settle(relNow);
  return res;
};

P.resetAdj = function () {
  if (!this.ADJ) return;
  this.cancelGlide();
  var relNow = this.rel();
  this.sf = this.FSHIFT.front;
  this.sr = this.FSHIFT.rear;
  this.uf = 0;
  this.ur = 0;
  this._settle(relNow);
};

/** One solve per sample, cached: the domain does not change until the eccentric bolts move. */
P.series = function () {
  if (this._SER) return this._SER;
  var wb = this.wb, n = 121, t = [], s = {};
  var self = this;
  CURVES.forEach(function (c) { s[c[0]] = []; });
  EXTRA_KEYS.forEach(function (k) { s[k] = []; });
  for (var i = 0; i < n; i++) {
    var p = wb.solve(this.LO_TH + (this.HI_TH - this.LO_TH) * i / (n - 1));
    if (!p) continue;
    t.push(p.travel - this.FAC);
    CURVES.forEach(function (c) { s[c[0]].push(p[c[0].slice(0, -4)]); });
    EXTRA_KEYS.forEach(function (k) { s[k].push(self.metricValue(k, p, false)); });
  }
  return (this._SER = { t: t, s: s });
};

/** Factory-mount reference curve, only while the eccentric bolts are moved away from stock. */
P.baseSeries = function () {
  if (!this.adjShifted()) return null;
  if (this._BASER) return this._BASER;
  var S = this.series(), n = 61, t = [], s = {}, i, self = this;
  CURVES.forEach(function (c) { s[c[0]] = []; });
  EXTRA_KEYS.forEach(function (k) { s[k] = []; });
  for (i = 0; i < n; i++) {
    var rel = S.t[Math.round(i * (S.t.length - 1) / (n - 1))];
    var p = this.wbBase.solveWheelHeight(this.Z_SPEC + rel);
    t.push(rel);
    CURVES.forEach(function (c) { s[c[0]].push(p ? p[c[0].slice(0, -4)] : null); });
    EXTRA_KEYS.forEach(function (k) { s[k].push(p ? self.metricValue(k, p, true) : null); });
  }
  return (this._BASER = { t: t, s: s });
};

/* ----------------------------------------------------------------- theme */

P.setTheme = function (name) {
  var T = TH.palette(name);
  this.T = T;
  this.PAL = {
    metal: this.M3D.shadeStyle(T.shell, T.alpha, .34, .62, T.lightVec, .58),
    rubber: this.M3D.shadeStyle(T.rubber, Math.min(.4, T.alpha + .06), .28, .56, T.lightVec, .5),
    dim: T.dim, accent: T.accent, alt: T.alt, card: T.card, card2: T.card2, txt: T.txt,
    good: T.good, bad: T.bad,
    arm: T.arm, tube: T.tube, rod: T.rod, knu: T.knu, frame: T.frame
  };
  if (this.asm) this.asm.theme(this.PAL.metal, this.PAL.rubber, this.PAL.metal);
  if (this.rasm) this.rasm.theme(this.PAL.metal, this.PAL.rubber, this.PAL.metal);
  this._theme = name;
  if (this.W) this.draw();
  return this;
};

/* The shells are only decoded once a canvas exists to draw them into, so the assembly is built
   lazily - which means it has to pick up the theme the constructor already installed. */
P._assembly = function () {
  if (!this.asm) {
    this.asm = new this.M3D.Assembly(this.G, this.MESH)
      .theme(this.PAL.metal, this.PAL.rubber, this.PAL.metal);
  }
  return this.asm;
};

P._rearAssembly = function () {
  if (!this.rasm) {
    this.rasm = new this.M3D.RearAssembly(this.GR, this.MR, { cap: 60000 });
    this.rasm.theme(this.PAL.metal, this.PAL.rubber, this.PAL.metal);
  }
  return this.rasm;
};

/* ----------------------------------------------------------------- camera */

/* Per view: the direction the camera looks and what it calls up. 俯视 has to give up world +Z,
   since that is the axis it looks down, so the car's nose carries the top of the screen.
   三维 is a true orthographic 45° view: the camera sits off the front-left corner, 45° round in
   plan and 45° up, so depth and wheel travel read together. */
var VIEWS = { front: { f: [1, 0, 0], up: [0, 0, 1] },
              side: { f: [0, 1, 0], up: [0, 0, 1] },
              top: { f: [0, 0, -1], up: [-1, 0, 0] },
              iso: { f: [0.5, 0.5, -S45], up: [0, 0, 1] } };
/* 后视 stands behind the axle and looks forward, so the car's right hand is on screen right -
   the mirror image of the front view, which looks rearward into the nose. */
var REAR_VIEWS = { front: { f: [-1, 0, 0], up: [0, 0, 1] },
                   side: { f: [0, 1, 0], up: [0, 0, 1] },
                   top: { f: [0, 0, -1], up: [-1, 0, 0] },
                   iso: { f: [-0.5, 0.5, -S45], up: [0, 0, 1] } };
var VIEW_TABS = [['front', '前视'], ['side', '侧视'], ['top', '俯视'], ['iso', '三维']];
/* 右上角的视角开关，尺寸照 app.html 的 #views：容器内边距 2、按钮 5px 8px、11px 字。 */
var VU = { top: 9, right: 9, pad: 2, gap: 2, bh: 23, fs: 11, bpx: 8, rad: 8 };

P.viewLabel = function (k) {
  if (k === 'front') return this.susp === 'rear' ? '后视' : '前视';
  for (var i = 0; i < VIEW_TABS.length; i++) if (VIEW_TABS[i][0] === k) return VIEW_TABS[i][1];
  return k;
};

/**
 * 视角开关画进画布，而不是叠一层 DOM。
 *
 * 悬浮层要盖住 <canvas type="2d"> 全指望同层渲染，而它在开发者工具的模拟器和一部分老内核上并不
 * 生效，按钮会被灰模整个盖掉。行程药丸本来就是「画布绘制 + 命中测试」，两套控件走同一条路，
 * 层级关系也就只剩一种可能。
 */
P.views = function () {
  var ctx = this.ctx, T = this.T, i, w = [], labels = [];
  for (i = 0; i < VIEW_TABS.length; i++) {
    labels.push(this.viewLabel(VIEW_TABS[i][0]));
    w.push(this.measure(labels[i], VU.fs) + VU.bpx * 2);
  }
  var tw = VU.pad * 2 + w[0] + w[1] + w[2] + w[3] + VU.gap * 3;
  var x0 = this.W - VU.right - tw, y0 = VU.top, h = VU.bh + VU.pad * 2;

  rrect(ctx, x0, y0, tw, h, VU.rad + VU.pad);
  ctx.fillStyle = this.fade(T.card2, .94); ctx.fill();
  ctx.strokeStyle = this.fade(T.dim, .38); ctx.lineWidth = 1; ctx.stroke();

  this._viewBox = { x: x0, y: y0, w: tw, h: h, xs: [] };
  this._viewLabels = labels;
  for (i = 0, x = x0 + VU.pad; i < VIEW_TABS.length; i++) {
    var on = this.view === VIEW_TABS[i][0];
    if (on) {
      rrect(ctx, x, y0 + VU.pad, w[i], VU.bh, VU.rad);
      ctx.fillStyle = T.accent; ctx.fill();
    }
    this.txt(labels[i], x + w[i] / 2, y0 + VU.pad + VU.bh / 2 + VU.fs * .36,
             on ? T.card : T.dim, VU.fs, 'center', on);
    this._viewBox.xs.push({ v: VIEW_TABS[i][0], a: x, b: x + w[i] });
    x += w[i] + VU.gap;
  }
};

/** 命中的视角按钮，没落在按钮上则 null。 */
P.viewAt = function (x, y) {
  var b = this._viewBox, i;
  if (!b || x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h) return null;
  for (i = 0; i < b.xs.length; i++) if (x >= b.xs[i].a && x <= b.xs[i].b) return b.xs[i].v;
  return null;
};

P.measure = function (s, size) {
  var c = this.ctx;
  c.font = (size || 11) + 'px ' + FONT;
  var m = c.measureText(s);
  return m && isFinite(m.width) ? m.width : s.length * (size || 11);
};

P.fitLabel = function (s, x, a, size) {
  var half = this.measure(s, size || 10) / 2;
  return Math.max(a.x + half + 4, Math.min(a.x + a.w - half - 4, x));
};

/** Frame of the wheel plane, so the tread ring can be laid out at three axial stations. */
P.frameOf = function (pose) {
  var K = this.K, h = pose.spinAxis, k = pose.kingpin;
  var u1 = K.unit(K.sub(k, K.mul(h, K.dot(k, h))));
  return { u1: u1, u2: K.cross(h, u1), h: h };
};
/** ET on the factory wheel: the hub plane the scan found is outboard of the tyre's mid-plane. */
P.tyreMid = function (pose) {
  var w = this.MESH.wheel;
  var et = w.et_mm === undefined ? 36 : w.et_mm;
  return this.K.add(pose.wheelCentre, this.K.mul(this.K.unit(pose.spinAxis), et));
};
/** The tread circle is tilted by camber, so "down" is projected into the wheel plane. */
P.contact = function (pose) {
  var K = this.K, h = pose.spinAxis, R = this.MESH.wheel.tyre_radius_mm;
  var d = K.sub([0, 0, 1], K.mul(h, h[2])), l = K.len(d), c = this.tyreMid(pose);
  if (l < 1e-6) return K.add(c, [0, 0, -R]);
  return K.sub(c, K.mul(K.unit(d), R));
};
/** 接地点相对当前安装位原厂高度接地点的横向位移，向外为正（左角在 -Y）。 */
P.scrub = function (pose) { return this.contact(this.AT_SPEC)[1] - this.contact(pose)[1]; };
/** 同一个零点定义，但用固定的原厂安装位，作灰虚线参照。 */
P.scrubBase = function (pose) { return this.contact(this.AT_BASE)[1] - this.contact(pose)[1]; };
function scrubWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '外移' : '内移'; }
function scrubText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
/** 转向轴（上下球头连线）与当前接地点所在水平面的交点。 */
P.kingpinGround = function (pose) {
  var K = this.K, c = this.contact(pose), b = pose.ballLower, k = pose.kingpin;
  if (Math.abs(k[2]) < 1e-6) return [b[0], b[1], c[2]];
  var t = (c[2] - b[2]) / k[2];
  return [b[0] + k[0] * t, b[1] + k[1] * t, c[2]];
};
/** 主销偏距（scrub radius）：接地点到转向轴落地点的横向距离，落地点在轮胎中心内侧为正。 */
P.kpOffset = function (pose) {
  var c = this.contact(pose), g = this.kingpinGround(pose);
  return (g[1] - c[1]) * (c[1] <= 0 ? 1 : -1);
};
/** 主销拖距（mechanical trail）：接地点到转向轴落地点的纵向距离，落地点在前方为正。 */
P.trail = function (pose) {
  var c = this.contact(pose), g = this.kingpinGround(pose);
  return c[0] - g[0];
};
function kpOffsetWord(v) { return Math.abs(v) < .05 ? '零位' : v > 0 ? '内偏' : '外偏'; }
function trailWord(v) { return Math.abs(v) < .05 ? '零拖距' : v > 0 ? '正拖距' : '负拖距'; }
function metricText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
function pctText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + '%'; }
function pctTick(v) { return (Math.abs(v) < .05 ? '0' : signed(v, 0)) + '%'; }
function dispText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
function rearLateralWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '右移' : '左移'; }
function rearLongWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '后移' : '前移'; }

function lineInt2(a, b, c, d) {
  var r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
  var det = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(det) < 1e-12) return null;
  var t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / det;
  return [a[0] + r[0] * t, a[1] + r[1] * t];
}
P.dThetaPose = function (pose, solver) {
  var eps = 1e-4;
  var a = solver.solve(pose.theta - eps), b = solver.solve(pose.theta + eps);
  if (!a && !b) return null;
  if (!a) a = pose;
  if (!b) b = pose;
  var dt = b.theta - a.theta;
  return Math.abs(dt) > 1e-12 ? { a: a, b: b, dt: dt } : null;
};
/** 压缩比：当前行程附近车轮压缩量 / 减振器压缩量。 */
P.motionRatio = function (pose, base) {
  var solver = base ? this.wbBase : this.wb, d = this.dThetaPose(pose, solver);
  if (!d) return NaN;
  var dz = (d.b.wheelCentre[2] - d.a.wheelCentre[2]) / d.dt;
  var ds = (d.b.shockLength - d.a.shockLength) / d.dt;
  if (Math.abs(ds) < 1e-9) return NaN;
  return -dz / ds;
};
/** 侧倾中心高度：前视图上由上下球头投影速度求瞬心，再与接地点连线交于车辆中心线。 */
P.rollCenter = function (pose, base) {
  var solver = base ? this.wbBase : this.wb, d = this.dThetaPose(pose, solver);
  if (!d) return NaN;
  var a = d.a, b = d.b, dt = d.dt;
  var uy = (b.ballUpper[1] - a.ballUpper[1]) / dt, uz = (b.ballUpper[2] - a.ballUpper[2]) / dt;
  var ly = (b.ballLower[1] - a.ballLower[1]) / dt, lz = (b.ballLower[2] - a.ballLower[2]) / dt;
  var det = uy * lz - uz * ly;
  if (Math.abs(det) < 1e-14) return NaN;
  var cu = uy * a.ballUpper[1] + uz * a.ballUpper[2];
  var cl = ly * a.ballLower[1] + lz * a.ballLower[2];
  var iy = (cu * lz - uz * cl) / det;
  var iz = (uy * cl - cu * ly) / det;
  var c = this.contact(pose);
  if (Math.abs(iy - c[1]) < 1e-9) return NaN;
  var t = (0 - c[1]) / (iy - c[1]);
  return t * (iz - c[2]);
};
P.wheelbase = function () {
  var a = this.GR && this.GR.reference && this.GR.reference.axle_centre;
  return a && a[0] ? a[0] : WHEELBASE_MM;
};
/** 侧视瞬心：上、下控制臂安装轴线在 XZ 平面的交点。 */
P.frontSideIC = function (solver) {
  return lineInt2([solver.uf[0], solver.uf[2]], [solver.ur[0], solver.ur[2]],
                  [solver.lf[0], solver.lf[2]], [solver.lr[0], solver.lr[2]]);
};
/** 刹车抗点头：侧视瞬心到前轮接地点的连线斜率折算的抗点头率。 */
P.antiDive = function (pose, base) {
  var solver = base ? this.wbBase : this.wb, ic = this.frontSideIC(solver);
  if (!ic) return NaN;
  var c = this.contact(pose), c0 = this.contact(base ? this.AT_BASE : this.AT_SPEC);
  var dx = ic[0] - c[0];
  if (Math.abs(dx) < 1e-6) return NaN;
  var tan = (ic[1] - c[2]) / dx;
  var h = CG_HEIGHT_MM + c0[2] - c[2];
  if (Math.abs(h) < 1e-6) return NaN;
  return tan * this.wheelbase() / h * 100;
};
/** 后桥加速抗下蹲：上下连杆平均线的侧视瞬心到后轮平均接地点的连线。 */
P.rearAntiSquat = function (pose) {
  var axle = this.axle, ch = axle.chassis, pts = pose.points;
  var u0 = [(ch.ul[0] + ch.ur[0]) / 2, (ch.ul[2] + ch.ur[2]) / 2],
      u1 = [(pts.ul[0] + pts.ur[0]) / 2, (pts.ul[2] + pts.ur[2]) / 2];
  var l0 = [(ch.ll[0] + ch.lr[0]) / 2, (ch.ll[2] + ch.lr[2]) / 2],
      l1 = [(pts.ll[0] + pts.lr[0]) / 2, (pts.ll[2] + pts.lr[2]) / 2];
  var ic = lineInt2(u0, u1, l0, l1);
  if (!ic) return NaN;
  var cl = this.rearContact(pose);
  var cx = (cl[0][0] + cl[1][0]) / 2, cz = (cl[0][2] + cl[1][2]) / 2;
  var dx = cx - ic[0];
  if (Math.abs(dx) < 1e-6) return NaN;
  var tan = (ic[1] - cz) / dx;
  if (this.R_Z_FACTORY === undefined) this.R_Z_FACTORY = this.rearGroundZ(axle.solve(0, 0));
  var h = CG_HEIGHT_MM + this.R_Z_FACTORY - cz;
  if (Math.abs(h) < 1e-6) return NaN;
  return tan * this.wheelbase() / h * 100;
};
P.metricValue = function (key, pose, base) {
  if (key === SCRUB_KEY) return base ? this.scrubBase(pose) : this.scrub(pose);
  if (key === KP_OFFSET_KEY) return this.kpOffset(pose);
  if (key === TRAIL_KEY) return this.trail(pose);
  if (key === MOTION_KEY) return this.motionRatio(pose, base);
  if (key === ROLL_KEY) return this.rollCenter(pose, base);
  if (key === ANTI_DIVE_KEY) return this.antiDive(pose, base);
  return NaN;
};

/**
 * Frame the whole travel sweep, not just the current pose, so the model neither jumps nor
 * rescales while the finger moves. The loop runs once per resize / view change.
 */
P.fit = function () {
  if (this.susp === 'rear') return this.fitRear();
  var wb = this.wb, K = this.K, MESH = this.MESH, w = this.W, h = this.H;
  var V = VIEWS[this.view] || VIEWS.front;
  var f = V.f, r = K.unit(K.cross(f, V.up)), u = K.cross(r, f);
  var area = { x: this.RAIL + 10, y: this.INSET, w: w - this.RAIL - 22, h: h - this.INSET - 30 };
  var lo = [1e9, 1e9], hi = [-1e9, -1e9], pts = [wb.uf, wb.ur, wb.lf, wb.lr, wb.su], i, j, a, k;
  var bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9;
  for (i = 0; i <= 40; i++) {
    var s = wb.solve(this.LO_TH + (this.HI_TH - this.LO_TH) * i / 40);
    if (!s) continue;
    var fr = this.frameOf(s), mid = this.tyreMid(s);
    var hw = MESH.wheel.section_width_mm / 2, R = MESH.wheel.tyre_radius_mm * 1.02;
    pts.push(s.ballUpper, s.ballLower, s.shockLower, this.contact(s), s.wheelCentre);
    /* 俯视 sees the tyre as a rectangle whose width is the section, not the tread ring, so the
       ring is sampled at three axial stations instead of one. */
    for (a = -1; a <= 1; a++) {
      var c0 = K.add(mid, K.mul(s.spinAxis, a * hw));
      for (j = 0; j < 24; j++) {
        var t = j / 24 * TAU;
        pts.push(K.add(c0, K.add(K.mul(fr.u1, R * Math.cos(t)), K.mul(fr.u2, R * Math.sin(t)))));
      }
    }
  }
  for (i = 0; i < pts.length; i++) {
    var p = pts[i], x = K.dot(p, r), y = K.dot(p, u);
    if (x < lo[0]) lo[0] = x; if (x > hi[0]) hi[0] = x;
    if (y < lo[1]) lo[1] = y; if (y > hi[1]) hi[1] = y;
    if (p[0] < bx0) bx0 = p[0]; if (p[0] > bx1) bx1 = p[0];
    if (p[1] < by0) by0 = p[1]; if (p[1] > by1) by1 = p[1];
  }
  if (!(hi[0] > lo[0]) || !(hi[1] > lo[1]) || area.w <= 0 || area.h <= 0) return false;
  var px = Math.min(area.w / (hi[0] - lo[0]), area.h / (hi[1] - lo[1])) * .95 * this.zoom;
  if (!isFinite(px) || px <= 0) return false;
  this.cam = { right: r, up: u, fwd: f,
               target: K.add(K.mul(r, (lo[0] + hi[0]) / 2), K.mul(u, (lo[1] + hi[1]) / 2)),
               off: [0, 0, 0], px: px,
               cx: area.x + area.w / 2, cy: area.y + area.h / 2, area: area,
               foot: footBounds(bx0, bx1, by0, by1) };
  return true;
};

/** The five-link envelope, solved once: the camera depends on geometry, not on the current travel. */
P.rearPoints = function () {
  if (this.RPTS) return this.RPTS;
  var K = this.K, MR = this.MR, GR = this.GR, axle = this.axle;
  var pts = [], ts = [this.RANGE[0], 0, this.RANGE[1]], i, j, k, a;
  var R = MR.wheel.tyre_radius_mm * 1.02, hw = MR.wheel.section_width_mm / 2;
  for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) {
    var pose = axle.solve(ts[i], ts[j]);
    pts.push(pose.centre, pose.wheelL, pose.wheelR);
    for (k in pose.points) pts.push(pose.points[k]);
    var h = K.unit(pose.spinAxis), e = Math.abs(h[2]) < .9 ? [0, 0, 1] : [1, 0, 0];
    var u1 = K.unit(K.sub(e, K.mul(h, K.dot(e, h)))), u2 = K.cross(h, u1);
    for (var side = 0; side < 2; side++) {
      var c = side ? pose.wheelR : pose.wheelL;
      for (a = -1; a <= 1; a += 2) {
        var c0 = K.add(c, K.mul(h, a * hw));
        for (k = 0; k < 24; k++) {
          var t = k / 24 * TAU;
          pts.push(K.add(c0, K.add(K.mul(u1, R * Math.cos(t)), K.mul(u2, R * Math.sin(t)))));
        }
      }
    }
  }
  for (k in GR.chassis) pts.push(GR.chassis[k]);
  return (this.RPTS = pts);
};

P.fitRear = function () {
  var K = this.K, MR = this.MR, axle = this.axle, w = this.W, h = this.H;
  var V = REAR_VIEWS[this.view] || REAR_VIEWS.front;
  var f = V.f, r = K.unit(K.cross(f, V.up)), u = K.cross(r, f);
  var area = { x: REAR_RAIL + 4, y: this.INSET, w: w - 2 * (REAR_RAIL + 4), h: h - this.INSET - 30 };
  var pts = this.rearPoints(), lo = [1e9, 1e9], hi = [-1e9, -1e9], i, a2, b2;
  for (i = 0; i < pts.length; i++) {
    a2 = K.dot(pts[i], r); b2 = K.dot(pts[i], u);
    if (a2 < lo[0]) lo[0] = a2; if (a2 > hi[0]) hi[0] = a2;
    if (b2 < lo[1]) lo[1] = b2; if (b2 > hi[1]) hi[1] = b2;
  }
  if (!(hi[0] > lo[0]) || !(hi[1] > lo[1]) || area.w <= 0 || area.h <= 0) return false;
  var f0 = axle.solve(0, 0), fR = MR.wheel.tyre_radius_mm * 1.02, fhw = MR.wheel.section_width_mm / 2 + 30;
  var fx0 = Math.min(f0.wheelL[0], f0.wheelR[0]) - fR, fx1 = Math.max(f0.wheelL[0], f0.wheelR[0]) + fR;
  var fy0 = Math.min(f0.wheelL[1], f0.wheelR[1]) - fhw, fy1 = Math.max(f0.wheelL[1], f0.wheelR[1]) + fhw;
  var px = Math.min(area.w / (hi[0] - lo[0]), area.h / (hi[1] - lo[1])) * .95 * this.zoom;
  if (!isFinite(px) || px <= 0) return false;
  this.cam = { right: r, up: u, fwd: f,
               target: K.add(K.mul(r, (lo[0] + hi[0]) / 2), K.mul(u, (lo[1] + hi[1]) / 2)),
               off: [0, 0, 0], px: px,
               cx: area.x + area.w / 2, cy: area.y + area.h / 2, area: area,
               foot: footBounds(fx0, fx1, fy0, fy1) };
  return true;
};

P.proj = function (p) { return this.M3D.project(this.cam, p); };

/* ----------------------------------------------------------------- size */

/**
 * The host gives CSS pixels and the device ratio; the canvas carries dpr-scaled backing store and
 * the drawing stays in CSS units. The soft layer is the same camera at LO scale.
 */
P.resize = function (w, h, dpr) {
  this.W = Math.max(260, Math.round(w));
  this.H = Math.max(200, Math.round(h));
  this.dpr = clamp(dpr || 1, 1, 2.5);
  var cv = this.o.canvas;
  if (cv) {
    cv.width = Math.round(this.W * this.dpr);
    cv.height = Math.round(this.H * this.dpr);
  }
  this.devW = cv ? cv.width : Math.round(this.W * this.dpr);
  this.devH = cv ? cv.height : Math.round(this.H * this.dpr);
  this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

  var sw = Math.round(this.W * this.dpr * LO), sh = Math.round(this.H * this.dpr * LO);
  var sf = this.o.makeSoft ? this.o.makeSoft(sw, sh) : null;
  this.soft = sf && sf.canvas ? sf : null;
  this.softCtx = this.soft ? this.soft.ctx : null;
  if (this.softCtx) this.softCtx.setTransform(this.dpr * LO, 0, 0, this.dpr * LO, 0, 0);
  this.softW = sw; this.softH = sh;

  if (this.susp === 'front') this._assembly();
  if (!this.fit()) return false;
  this.draw();
  return true;
};

/* ----------------------------------------------------------------- draw */

P.minPx = function () { return this.dragging ? DRAG_PX : DRAW_PX; };

P.draw = function () {
  if (this.susp === 'rear') return this.drawRear();
  var pose = this.pose();
  if (!this.cam || !pose) return;
  var asm = this._assembly();
  var t0 = this.o.now();
  var ctx = this.ctx, T = this.T, W = this.W, H = this.H;

  var g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, T.card2); g.addColorStop(1, T.card);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  var thr = this.minPx(), drew = false;
  var opt = { hideWheels: this.view === 'iso' };
  if (this.softCtx) {
    var sc = this.softCtx;
    sc.save(); sc.setTransform(1, 0, 0, 1, 0, 0); sc.clearRect(0, 0, this.softW, this.softH); sc.restore();
    this.asm.draw(sc, this.cam, this.wb, pose, thr, opt);
    /* The upscale is the only drawImage in the app; where the host cannot blit a canvas we fall
       back to rasterising the shells straight at full density. */
    drew = this.o.blit(ctx, this.soft.canvas, this.devW, this.devH);
    if (!drew) this.soft = this.softCtx = null;
  }
  if (!drew) asm.draw(ctx, this.cam, this.wb, pose, thr, opt);

  if (this.view === 'iso') this.isoFloor(pose);
  else if (this.view !== 'top') this.ground(pose);
  else this.plan(pose);
  if (this.view === 'front') this.scrubMark(pose);
  if (this.view === 'front') {
    this.metricMark(pose, this.kpOffset(pose), '主销偏距', kpOffsetWord(this.kpOffset(pose)), true);
  } else if (this.view === 'side') {
    this.metricMark(pose, this.trail(pose), '主销拖距', trailWord(this.trail(pose)), false);
  }
  this.asm.overlay(ctx, this.cam, this.wb, pose,
    { arm: this.PAL.arm, tube: this.PAL.tube, rod: this.PAL.rod, knu: this.PAL.knu, frame: this.PAL.frame });
  this.protractor(pose);
  this.wheelTravelMark(pose);
  this.rail(pose, this.liftRows(this.railGeom(), pose));
  this.readout(pose);
  this.views();
  this.ms = this.o.now() - t0;
};

P.drawRear = function () {
  if (!this.axle) return;
  var pose = this.pose();
  if (!this.cam || !pose) return;
  var rasm = this._rearAssembly();
  var t0 = this.o.now();
  var ctx = this.ctx, T = this.T, W = this.W, H = this.H;

  var g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, T.card2); g.addColorStop(1, T.card);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  var thr = this.minPx(), drew = false;
  var opt = { hideWheels: this.view === 'iso' };
  if (this.softCtx) {
    var sc = this.softCtx;
    sc.save(); sc.setTransform(1, 0, 0, 1, 0, 0); sc.clearRect(0, 0, this.softW, this.softH); sc.restore();
    rasm.draw(sc, this.cam, pose, thr, opt);
    drew = this.o.blit(ctx, this.soft.canvas, this.devW, this.devH);
    if (!drew) this.soft = this.softCtx = null;
  }
  if (!drew) rasm.draw(ctx, this.cam, pose, thr, opt);

  if (this.view === 'iso') this.rearIsoFloor(pose);
  else if (this.view !== 'top') this.rearGround(pose);
  else this.rearPlan(pose);
  rasm.overlay(ctx, this.cam, pose,
    { arm: this.PAL.arm, tube: this.PAL.tube, rod: this.PAL.rod, knu: this.PAL.knu, frame: this.PAL.frame });
  this.rearProtractor(pose);
  this.rearTravelMarks(pose);
  this.rearDispMark(pose);
  this.rearRails(pose);
  this.rearReadout(pose);
  this.views();
  this.ms = this.o.now() - t0;
};

/* ----------------------------------------------------------------- ground */

P.ground = function (pose) {
  var a = this.cam.area, y = this.proj(this.contact(pose))[1];
  var yr = this.proj([0, 0, this.Z_FACTORY])[1];
  var c = this.fade(this.T.dim, .22);
  var g = this.ctx.createLinearGradient(0, y, 0, a.y + a.h);
  g.addColorStop(0, c); g.addColorStop(1, this.fade(this.T.dim, 0));
  this.ctx.fillStyle = g;
  this.ctx.fillRect(a.x, Math.min(y, a.y + a.h), a.w, Math.max(0, a.y + a.h - y));
  this.seg([a.x, y], [a.x + a.w, y], this.fade(this.T.dim, .85), 1.4);
  if (Math.abs(yr - y) > 1.5) {
    this.seg([a.x, yr], [a.x + a.w, yr], this.fade(this.T.accent, .55), 1, [4, 5]);
    this.txt('原厂接地面', a.x + a.w, yr - 5, this.fade(this.T.accent, .8), 10, 'right');
  }
};

/** 前视的 Scrub 标尺：原厂高度接地点为竖虚线，两点之间画横向位移量。 */
P.scrubMark = function (pose) {
  if (this.view !== 'front') return;
  var ctx = this.ctx, a = this.cam.area, K = this.K;
  var c0 = this.contact(this.AT_SPEC), c1 = this.contact(pose);
  var p0 = this.proj(c0), p1 = this.proj(c1), y = p1[1], cur = this.scrub(pose);
  var col = this.PAL.alt;
  this.seg([p0[0], y - 24], [p0[0], y + 14], this.fade(col, .55), 1, [3, 4]);
  this.seg([p0[0], y - 5], [p0[0], y + 5], this.fade(col, .85), 1.4);
  this.seg([p1[0], y - 5], [p1[0], y + 5], this.fade(col, .85), 1.4);
  if (Math.abs(p1[0] - p0[0]) > .8) this.seg([p0[0], y], [p1[0], y], col, 2);
  ctx.beginPath(); ctx.arc(p1[0], y, 3.4, 0, TAU);
  ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = this.PAL.card; ctx.lineWidth = 1.4; ctx.stroke();
  var label = 'Scrub ' + scrubText(cur) + '（' + scrubWord(cur) + '）';
  var half = this.measure(label, 10) / 2;
  var lx = Math.max(a.x + half + 4, Math.min(a.x + a.w - half - 4, (p0[0] + p1[0]) / 2));
  this.txt(label, lx, Math.max(a.y + 14, y - 10), this.fade(this.PAL.txt, .95), 10, 'center');
};

/** 前视的主销偏距与侧视的主销拖距共用同一套标尺：转向轴延长线、落地点与跨度。 */
P.metricMark = function (pose, value, name, word, below) {
  if (this.view !== 'front' && this.view !== 'side') return;
  var ctx = this.ctx, a = this.cam.area;
  var c = this.contact(pose), g = this.kingpinGround(pose);
  var pc = this.proj(c), pg = this.proj(g), y = pc[1], col = this.PAL.accent;
  var pb = this.proj(pose.ballLower);
  this.seg(pb, pg, this.fade(col, .45), 1, [3, 4]);
  this.seg([pg[0], y - 5], [pg[0], y + 5], this.fade(col, .85), 1.4);
  this.seg([pc[0], y - 5], [pc[0], y + 5], this.fade(col, .85), 1.4);
  if (Math.abs(pg[0] - pc[0]) > .8) this.seg([pc[0], y], [pg[0], y], col, 2);
  ctx.beginPath(); ctx.arc(pg[0], y, 3.4, 0, TAU);
  ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = this.PAL.card; ctx.lineWidth = 1.4; ctx.stroke();
  var label = name + ' ' + metricText(value) + '（' + word + '）';
  var half = this.measure(label, 10) / 2;
  var lx = Math.max(a.x + half + 4, Math.min(a.x + a.w - half - 4, (pg[0] + pc[0]) / 2));
  var ly = below ? Math.min(this.H - 4, Math.max(a.y + 14, y + 16))
                 : Math.max(a.y + 14, y - 10);
  this.txt(label, lx, ly, this.fade(this.PAL.txt, .95), 10, 'center');
};

/** Seen from above there is no horizon, so the datum becomes the heading the car is pointing. */
P.plan = function (pose) {
  var a = this.cam.area, c = this.proj(this.tyreMid(pose)), f = this.proj(this.tyreMid(this.AT_BASE));
  this.seg([c[0], a.y + 6], [c[0], a.y + a.h], this.fade(this.T.dim, .3), 1, [5, 5]);
  if (Math.abs(f[0] - c[0]) > 1.5) {
    this.seg([f[0], a.y + 6], [f[0], a.y + a.h], this.fade(this.T.accent, .45), 1, [3, 6]);
    this.txt('原厂轮位', f[0] + 5, a.y + 16, this.fade(this.T.accent, .75), 9.5);
  }
  /* A drawn arrow rather than ↑: the glyph is not in every Android fallback stack. */
  var ax = a.x + 14, ay = a.y + 24;
  this.seg([ax, ay], [ax, ay - 12], this.fade(this.T.dim, .85), 1.2);
  this.seg([ax - 3.4, ay - 8.4], [ax, ay - 12], this.fade(this.T.dim, .85), 1.2);
  this.seg([ax + 3.4, ay - 8.4], [ax, ay - 12], this.fade(this.T.dim, .85), 1.2);
  this.txt('行驶方向', ax + 8, ay - 6, this.fade(this.T.dim, .85), 10);
};

/* ----------------------------------------------------------------- 三维 floor
 * 三维 looks along a 45° diagonal, so a horizon line would cut straight across the model. A faint
 * grid on the ground plane takes its place, riding with the tyre contact so the wheel always sits
 * on it, with the factory plane dashed underneath once the wheel has moved away. The canvas has
 * no clip path in the container, so segments are trimmed to the stage box by hand. */
P.clipSeg = function (p, q, r) {
  var t0 = 0, t1 = 1, dx = q[0] - p[0], dy = q[1] - p[1];
  var pp = [-dx, dx, -dy, dy];
  var qq = [p[0] - r.x, r.x + r.w - p[0], p[1] - r.y, r.y + r.h - p[1]];
  for (var i = 0; i < 4; i++) {
    if (pp[i] === 0) { if (qq[i] < 0) return null; continue; }
    var t = qq[i] / pp[i];
    if (pp[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
    else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [[p[0] + t0 * dx, p[1] + t0 * dy], [p[0] + t1 * dx, p[1] + t1 * dy]];
};

P.isoGrid = function (z, foot, col, w, dash) {
  var b = foot, i, c;
  for (i = b.x0; i <= b.x1; i += b.step) {
    c = this.clipSeg(this.proj([i, b.y0, z]), this.proj([i, b.y1, z]), this.cam.area);
    if (c) this.seg(c[0], c[1], col, w, dash);
  }
  for (i = b.y0; i <= b.y1; i += b.step) {
    c = this.clipSeg(this.proj([b.x0, i, z]), this.proj([b.x1, i, z]), this.cam.area);
    if (c) this.seg(c[0], c[1], col, w, dash);
  }
};

P.isoFloor = function (pose) {
  var a = this.cam.area, z = this.contact(pose)[2], c = this.proj(this.contact(pose));
  this.isoGrid(z, this.cam.foot, this.fade(this.PAL.dim, .22), 1);
  if (Math.abs(z - this.Z_FACTORY) > 1.5) {
    this.isoGrid(this.Z_FACTORY, this.cam.foot, this.fade(this.PAL.accent, .32), 1, [4, 5]);
    this.txt('虚线为原厂接地面', a.x + 4, a.y + 27, this.fade(this.PAL.accent, .75), 9);
  }
  this.ctx.beginPath(); this.ctx.arc(c[0], c[1], 3.4, 0, TAU);
  this.ctx.fillStyle = this.PAL.accent; this.ctx.fill();
  this.txt('三维 · 正交 45°', a.x + 4, a.y + 14, this.fade(this.PAL.dim, .85), 10);
};

/* ----------------------------------------------------------------- rear stage */

P.rearContact = function (pose) {
  var K = this.K, R = this.MR.wheel.tyre_radius_mm, h = K.unit(pose.spinAxis);
  var d = K.sub([0, 0, 1], K.mul(h, h[2])), l = K.len(d);
  if (l < 1e-6) return [K.add(pose.wheelL, [0, 0, -R]), K.add(pose.wheelR, [0, 0, -R])];
  var u = K.unit(d);
  return [K.sub(pose.wheelL, K.mul(u, R)), K.sub(pose.wheelR, K.mul(u, R))];
};

P.rearGroundZ = function (pose) {
  var c = this.rearContact(pose);
  return (c[0][2] + c[1][2]) / 2;
};

P.rearIsoFloor = function (pose) {
  var a = this.cam.area, c = this.rearContact(pose), z = (c[0][2] + c[1][2]) / 2;
  if (this.R_Z_FACTORY === undefined) this.R_Z_FACTORY = this.rearGroundZ(this.axle.solve(0, 0));
  var f = this.R_Z_FACTORY;
  this.isoGrid(z, this.cam.foot, this.fade(this.PAL.dim, .22), 1);
  if (Math.abs(z - f) > 1.5) {
    this.isoGrid(f, this.cam.foot, this.fade(this.PAL.accent, .32), 1, [4, 5]);
    this.txt('虚线为原厂接地面', a.x + 4, a.y + 27, this.fade(this.PAL.accent, .75), 9);
  }
  var pL = this.proj(c[0]), pR = this.proj(c[1]);
  this.ctx.beginPath(); this.ctx.arc(pL[0], pL[1], 3.4, 0, TAU); this.ctx.fillStyle = this.PAL.accent; this.ctx.fill();
  this.ctx.beginPath(); this.ctx.arc(pR[0], pR[1], 3.4, 0, TAU); this.ctx.fillStyle = this.PAL.alt; this.ctx.fill();
  this.txt('三维 · 正交 45°', a.x + 4, a.y + 14, this.fade(this.PAL.dim, .85), 10);
};

P.rearGround = function (pose) {
  var a = this.cam.area, c = this.rearContact(pose);
  if (!this._RREF) this._RREF = this.axle.solve(0, 0);
  var f = this.rearContact(this._RREF);
  var y = Math.max(this.proj(c[0])[1], this.proj(c[1])[1]);
  var yr = Math.max(this.proj(f[0])[1], this.proj(f[1])[1]);
  var g = this.ctx.createLinearGradient(0, y, 0, a.y + a.h);
  g.addColorStop(0, this.fade(this.PAL.dim, .22)); g.addColorStop(1, this.fade(this.PAL.dim, 0));
  this.ctx.fillStyle = g;
  this.ctx.fillRect(a.x, Math.min(y, a.y + a.h), a.w, Math.max(0, a.y + a.h - y));
  this.seg([a.x, y], [a.x + a.w, y], this.fade(this.PAL.dim, .85), 1.4);
  if (Math.abs(yr - y) > 1.5) {
    this.seg([a.x, yr], [a.x + a.w, yr], this.fade(this.PAL.accent, .55), 1, [4, 5]);
    this.txt('原厂接地面', a.x + a.w, yr - 5, this.fade(this.PAL.accent, .8), 10, 'right');
  }
};

P.rearPlan = function (pose) {
  var a = this.cam.area, K = this.K;
  if (!this._RREF) this._RREF = this.axle.solve(0, 0);
  var m = K.mul(K.add(pose.wheelL, pose.wheelR), .5);
  var rm = K.mul(K.add(this._RREF.wheelL, this._RREF.wheelR), .5);
  var c = this.proj(m), f = this.proj(rm);
  this.seg([c[0], a.y + 6], [c[0], a.y + a.h], this.fade(this.T.dim, .3), 1, [5, 5]);
  if (Math.abs(f[0] - c[0]) > 1.5) {
    this.seg([f[0], a.y + 6], [f[0], a.y + a.h], this.fade(this.T.accent, .45), 1, [3, 6]);
    this.txt('原厂轮位', f[0] + 5, a.y + 16, this.fade(this.T.accent, .75), 9.5);
  }
  var ax = a.x + 14, ay = a.y + 24;
  this.seg([ax, ay], [ax, ay - 12], this.fade(this.T.dim, .85), 1.2);
  this.seg([ax - 3.4, ay - 8.4], [ax, ay - 12], this.fade(this.T.dim, .85), 1.2);
  this.seg([ax + 3.4, ay - 8.4], [ax, ay - 12], this.fade(this.T.dim, .85), 1.2);
  this.txt('车辆前进方向', ax + 8, ay - 6, this.fade(this.T.dim, .85), 10);
};

/* ------------------------------------------------------------------ rail */

P.railGeom = function () {
  var top = 30, bot = Math.max(top + 80, this.H - 24);
  return { x: this.RAIL - 38, top: top, bot: bot, pmm: (bot - top) / (this.REL_BUMP - this.REL_DROP) };
};
P.relY = function (g, rel) { return g.bot - (rel - this.REL_DROP) * g.pmm; };
P.yToRel = function (g, y) { return this.REL_DROP + (g.bot - y) / g.pmm; };

/** Where the pills go: true heights first, then only enough nudge to stop labels landing on each other. */
P.liftRows = function (g, pose) {
  var rel = pose ? pose.travel - this.FAC : 0, self = this;
  var ys = this.PRESETS.map(function (p) { return self.relY(g, p.rel); });
  var step = 21, i, on = [];
  for (i = 0; i < ys.length; i++) {
    on.push(Math.abs(this.PRESETS[i].rel - rel) < 0.4);
    if (i) ys[i] = Math.max(ys[i], ys[i - 1] + step);
  }
  var over = ys[ys.length - 1] - g.bot;
  if (over > 0) for (i = 0; i < ys.length; i++) ys[i] = Math.max(g.top, ys[i] - over);
  this._pills = [];
  for (i = 0; i < ys.length; i++) {
    /* The pill is 19 tall in the page; the touch box is taller, since it is aimed at a thumb. */
    this._pills.push({ i: i, rel: this.PRESETS[i].rel, on: on[i],
                       x: 0, y: ys[i] - 9.5, w: this.RAIL - 66, h: 19,
                       tx: 0, ty: ys[i] - 14, tw: this.RAIL - 66, th: 28 });
  }
  return this._pills;
};

P.rail = function (pose, pills) {
  var g = this.railGeom(), rel = pose.travel - this.FAC, yc = this.relY(g, rel), P = this.PAL, i;

  this.seg([g.x, g.top], [g.x, g.bot], this.fade(P.dim, .26), 9);
  /* the whole column is usable, so the accent only thickens where a stop is within reach */
  this.seg([g.x, this.relY(g, Math.min(this.BUMP_STOP, this.REL_BUMP))], [g.x, this.relY(g, this.MECH_DROP)],
      this.fade(P.accent, .3), 9);

  for (var mm = Math.ceil(this.REL_DROP / 25) * 25; mm <= this.REL_BUMP; mm += 25) {
    var y = this.relY(g, mm);
    this.seg([g.x + 8, y], [g.x + (mm % 50 ? 13 : 17), y], this.fade(P.dim, mm % 50 ? .35 : .6), 1);
    if (mm % 50 === 0 && mm !== 0) {          // zero is already where 原厂 sits
      this.txt((mm > 0 ? '+' : '−') + Math.abs(mm), g.x + 21, y + 3, this.fade(P.dim, .85), 8.5);
    }
  }
  for (i = 0; i < pills.length; i++) {
    var py = pills[i].y + pills[i].h / 2;
    this.seg([g.x - 6, py], [g.x - 15, py], this.fade(P.accent, .55), 1.6);
    this.pill(pills[i]);
  }
  /* factory travel limits: the upper line is the frame bump-stop contact, the 205 mm total
     stroke puts the droop limit at the lower line */
  for (i = 0; i < this.STOCK.length; i++) {
    var lv = this.STOCK[i];
    if (lv < this.REL_DROP || lv > this.REL_BUMP) continue;
    var ly = this.relY(g, lv);
    this.seg([g.x - 13, ly], [g.x + 13, ly], this.fade(P.bad, .95), 2.4);
  }
  /* the two ends, since the numbers alone do not say why the thumb stops */
  this.seg([g.x - 7, g.top], [g.x + 7, g.top], this.fade(P.bad, .6), 2);
  this.seg([g.x - 7, g.bot], [g.x + 7, g.bot], this.fade(P.dim, .55), 2);

  var c = this.ctx;
  c.beginPath(); c.arc(g.x, yc, THUMB_R, 0, TAU);
  c.fillStyle = P.accent; c.fill();
  c.strokeStyle = P.card; c.lineWidth = 2.6; c.stroke();
  c.beginPath(); c.arc(g.x, yc, 3.6, 0, TAU); c.fillStyle = P.card; c.fill();

  this.txt('轮心行程', g.x + 1, g.top - 11, this.fade(P.dim, .95), 9.5, 'center');
};

P.pill = function (b) {
  var c = this.ctx, P = this.PAL, col = b.col || P.accent;
  rrect(c, b.x + .5, b.y + .5, b.w - 1, b.h - 1, 8);
  c.fillStyle = b.on ? col : P.card2; c.fill();
  c.strokeStyle = b.on ? col : this.fade(P.dim, .45); c.lineWidth = 1; c.stroke();
  this.txt(this.PRESETS[b.i].label, b.x + b.w / 2, b.y + b.h / 2 + 3.5,
    b.on ? P.card : this.fade(P.dim, .95), b.fs || 10.5, 'center', b.on);
};

/* ----------------------------------------------------------------- rear rails
 * Two wheel-height scales, one per side: the left rail hugs the left edge with the accent thumb,
 * the right rail hugs the right edge with the blue secondary thumb. Each maps the full +-200 mm
 * band across the stage height, so a finger still gets the whole card per wheel. */
P.rearRailGeom = function (side) {
  var top = 30, bot = Math.max(top + 80, this.H - 34);
  var range = this.RANGE || [-200, 200];
  return { x: side === 'L' ? 40 : this.W - 40, top: top, bot: bot, side: side,
           pmm: (bot - top) / (range[1] - range[0]) };
};
P.rrelY = function (g, t) { return g.bot - (t - this.RANGE[0]) * g.pmm; };
P.ryToRel = function (g, y) { return this.RANGE[0] + (g.bot - y) / g.pmm; };
P.clampT = function (t) { return clamp(t, this.RANGE[0], this.RANGE[1]); };
P.setRearRail = function (side, t) {
  t = this.clampT(t);
  if (side === 'L') this.tL = t; else this.tR = t;
  this.draw();
};
P.setRear = function (tL, tR) { this.tL = this.clampT(tL); this.tR = this.clampT(tR); this.draw(); };

P.rearRail = function (side, t, title, col) {
  var g = this.rearRailGeom(side), yc = this.rrelY(g, t), left = side === 'L', sgn = left ? 1 : -1;
  this.seg([g.x, g.top], [g.x, g.bot], this.fade(this.PAL.dim, .26), 9);
  this.seg([g.x, this.rrelY(g, this.RANGE[1])], [g.x, this.rrelY(g, this.RANGE[0])],
      this.fade(col, .3), 9);
  for (var mm = Math.ceil(this.RANGE[0] / 25) * 25; mm <= this.RANGE[1]; mm += 25) {
    var y = this.rrelY(g, mm);
    this.seg([g.x + sgn * 8, y], [g.x + sgn * (mm % 50 ? 13 : 17), y],
        this.fade(this.PAL.dim, mm % 50 ? .35 : .6), 1);
    if (mm % 50 === 0) {
      this.txt(mm === 0 ? '0' : (mm > 0 ? '+' : '−') + Math.abs(mm), g.x + sgn * 21, y + 3,
          this.fade(this.PAL.dim, .85), 8.5, left ? 'left' : 'right');
    }
  }
  /* the ride heights, ticked on the outer side where the pills name the same points */
  for (var py = 0; py < this.PRESETS.length; py++) {
    var yy = this.rrelY(g, this.PRESETS[py].rel);
    this.seg([g.x - sgn * 6, yy], [g.x - sgn * 15, yy], this.fade(col, .55), 1.6);
  }
  /* factory travel limits: the damper going solid above, the 217 mm total stroke for droop */
  for (var li = 0; li < this.RSTOCK.length; li++) {
    var lv = this.RSTOCK[li];
    if (lv < this.RANGE[0] || lv > this.RANGE[1]) continue;
    var ly = this.rrelY(g, lv);
    this.seg([g.x - 13, ly], [g.x + 13, ly], this.fade(this.PAL.bad, .95), 2.4);
  }
  this.seg([g.x - 7, g.top], [g.x + 7, g.top], this.fade(this.PAL.bad, .6), 2);
  this.seg([g.x - 7, g.bot], [g.x + 7, g.bot], this.fade(this.PAL.dim, .55), 2);
  var c = this.ctx;
  c.beginPath(); c.arc(g.x, yc, THUMB_R, 0, TAU);
  c.fillStyle = col; c.fill();
  c.strokeStyle = this.PAL.card; c.lineWidth = 2.6; c.stroke();
  c.beginPath(); c.arc(g.x, yc, 3.6, 0, TAU); c.fillStyle = this.PAL.card; c.fill();
  this.txt(title, g.x, g.bot + 24, this.fade(this.PAL.dim, .95), 9.5, 'center');
};

P.rearLiftRows = function (g) {
  var self = this;
  var ys = this.PRESETS.map(function (p) { return self.rrelY(g, p.rel); }), step = 21, i;
  for (i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + step);
  var over = ys[ys.length - 1] - g.bot;
  if (over > 0) for (i = 0; i < ys.length; i++) ys[i] = Math.max(g.top, ys[i] - over);
  return ys;
};

P.rearRails = function (pose) {
  this.rearRail('L', pose.travelL, '左轮行程', this.PAL.accent);
  this.rearRail('R', pose.travelR, '右轮行程', this.PAL.alt);
  var ys = this.rearLiftRows(this.rearRailGeom('L'));
  this._rpills = { L: [], R: [] };
  for (var i = 0; i < this.PRESETS.length; i++) {
    var pr = this.PRESETS[i];
    ['L', 'R'].forEach(function (side) {
      var x = side === 'L' ? 0 : this.W - RPILL_W;
      var tr = side === 'L' ? pose.travelL : pose.travelR;
      var b = { i: i, rel: pr.rel, side: side, on: Math.abs(pr.rel - tr) < 0.4,
                x: x, y: ys[i] - 9.5, w: RPILL_W, h: 19,
                tx: x, ty: ys[i] - 14, tw: RPILL_W, th: 28,
                col: side === 'L' ? this.PAL.accent : this.PAL.alt, fs: 9.5 };
      this._rpills[side].push(b);
      this.pill(b);
    }, this);
  }
};

/* ------------------------------------------------------------ model labels
 * 轮心行程读在轮心旁，主销内倾/后倾读在主销上；底部不再堆叠文字块。
 * 后视把横向位移标在车桥中线，侧视把纵向位移标在同一条屏幕水平轴（侧视屏幕横向即车辆纵向）。 */
P.wheelTravelMark = function (pose) {
  if (!pose || !pose.wheelCentre) return;
  var a = this.cam.area, p = this.proj(pose.wheelCentre);
  var label = '轮心行程 ' + fmtMm(pose.travel - this.FAC, true);
  this.txt(label, this.fitLabel(label, p[0], a, 10),
    Math.max(a.y + 14, Math.min(this.H - 8, p[1] - 12)), this.fade(this.PAL.txt, .95), 10, 'center');
};

P.rearTravelMarks = function (pose) {
  var a = this.cam.area;
  if (this.view === 'side') {
    var p = this.proj(this.K.mul(this.K.add(pose.wheelL, pose.wheelR), .5));
    var label = '轮心行程 左 ' + fmtMm(pose.travelL, true) + ' / 右 ' + fmtMm(pose.travelR, true);
    this.txt(label, this.fitLabel(label, p[0], a, 10),
      Math.max(a.y + 14, Math.min(this.H - 8, p[1] - 12)), this.fade(this.PAL.txt, .95), 10, 'center');
    return;
  }
  var items = [
    { c: pose.wheelL, s: '左轮行程 ' + fmtMm(pose.travelL, true) },
    { c: pose.wheelR, s: '右轮行程 ' + fmtMm(pose.travelR, true) }
  ];
  for (var i = 0; i < 2; i++) {
    var q = this.proj(items[i].c);
    this.txt(items[i].s, this.fitLabel(items[i].s, q[0], a, 10),
      Math.max(a.y + 14, Math.min(this.H - 8, q[1] - 12)), this.fade(this.PAL.txt, .9), 10, 'center');
  }
};

P.rearDispMark = function (pose) {
  if (this.view !== 'front' && this.view !== 'side') return;
  if (!this._RREF) this._RREF = this.axle.solve(0, 0);
  var front = this.view === 'front';
  var v = front ? pose.d[1] : pose.d[0];
  var name = front ? '后桥横向位移' : '后桥纵向位移';
  var word = front ? rearLateralWord(v) : rearLongWord(v);
  var a = this.cam.area, p0 = this.proj(this._RREF.centre), p1 = this.proj(pose.centre);
  var y = Math.min(this.H - 26, a.y + a.h + 8);
  this.seg([p0[0], y - 4], [p0[0], y + 4], this.fade(this.PAL.dim, .8), 1.2);
  this.seg([p1[0], y - 4], [p1[0], y + 4], this.PAL.accent, 1.5);
  if (Math.abs(p1[0] - p0[0]) > .8) {
    this.seg([p0[0], y], [p1[0], y], this.PAL.accent, 2);
    var dir = p1[0] >= p0[0] ? 1 : -1;
    this.seg([p1[0], y], [p1[0] - dir * 5, y - 3], this.PAL.accent, 1.5);
    this.seg([p1[0], y], [p1[0] - dir * 5, y + 3], this.PAL.accent, 1.5);
  }
  var label = name + ' ' + dispText(v) + '（' + word + '）';
  var lx = this.fitLabel(label, (p0[0] + p1[0]) / 2, a, 10);
  this.txt(label, lx, this.H - 8, this.fade(this.PAL.txt, .95), 10, 'center');
};

/* -------------------------------------------------------------- protractor */

P.protractor = function (pose) {
  if (this.view === 'top') return this.toeWedge(pose);
  if (this.view === 'iso') return;
  var K = this.K, cam = this.cam, front = this.view === 'front';
  var v = K.unit(K.sub(pose.ballUpper, pose.ballLower));
  var ref = front ? [0, 0, 1] : [1, 0, 0];
  var p = this.proj(pose.ballLower);
  /* canvas angles run clockwise with y down, so the up component negates */
  var a0 = Math.atan2(-K.dot(ref, cam.up), K.dot(ref, cam.right));
  var a1 = Math.atan2(-K.dot(v, cam.up), K.dot(v, cam.right));
  var lo = Math.min(a0, a1), hi = Math.max(a0, a1);
  if (hi - lo > Math.PI) { var t = lo; lo = hi; hi = t + TAU; }
  var r = Math.min(cam.area.w * .36, 168) * cam.px, c = this.ctx;
  c.beginPath(); c.arc(p[0], p[1], r, lo, hi);
  c.strokeStyle = this.fade(this.PAL.dim, .5); c.lineWidth = 1.2; c.stroke();
  this.seg(p, [p[0] + Math.cos(a0) * r, p[1] + Math.sin(a0) * r], this.fade(this.PAL.dim, .45), 1, [3, 4]);
  var mid = (lo + hi) / 2;
  var label = (front ? '主销内倾 ' : '主销后倾 ') + (front ? pose.sai : pose.caster).toFixed(2) + '°';
  var lx = this.fitLabel(label, p[0] + Math.cos(mid) * (r + 7), cam.area, 10.5);
  var ly = Math.max(cam.area.y + 14, Math.min(this.H - 6, p[1] + Math.sin(mid) * (r + 7) + 4));
  this.txt(label, lx, ly, this.fade(this.PAL.txt, .9), 10.5, 'center');
};

P.wheelHeading = function (pose) { return this.K.unit(this.K.cross([0, 0, 1], pose.spinAxis)); };

P.toeWedge = function (pose) {
  var a = this.cam.area, K = this.K, P = this.PAL, c = this.ctx, cam = this.cam;
  var p = this.proj(this.tyreMid(pose)), r = Math.min(a.w, a.h) * .42;
  var v = this.wheelHeading(pose);
  var a0 = -Math.PI / 2;                                   // straight ahead is screen up
  var a1 = Math.atan2(-K.dot(v, cam.up), K.dot(v, cam.right));
  var swing = (a1 - a0) * TOE_GAIN;
  this.seg(p, [p[0], p[1] - r], this.fade(P.dim, .5), 1, [4, 4]);
  var q = [p[0] + Math.cos(a0 + swing) * r, p[1] + Math.sin(a0 + swing) * r];
  this.seg(p, q, P.accent, 1.8);
  c.beginPath(); c.arc(p[0], p[1], r * .62, Math.min(a0, a0 + swing), Math.max(a0, a0 + swing));
  c.strokeStyle = this.fade(P.dim, .55); c.lineWidth = 1.2; c.stroke();
  this.txt('前轮前束 ' + pose.toe.toFixed(2) + '°（放大 ' + TOE_GAIN + '×）',
    q[0] + (swing >= 0 ? 6 : -6), q[1] - 5, this.fade(P.txt, .9), 10.5, swing >= 0 ? 'left' : 'right');
};

/* ------------------------------------------------------------- rear angles
 * 后视 shows each wheel's camber as the tilt of its own wheel-plane vertical against the
 * plumb line, magnified so a fraction of a degree reads; 俯视 shows the rear axle's travel
 * direction against the vehicle's forward direction (后桥推进角), magnified to read a
 * fraction of a degree. No spec for 侧视 yet. */
P.rearProtractor = function (pose) {
  if (this.view === 'top') return this.rearPropulsionWedge(pose);
  if (this.view === 'side' || this.view === 'iso') return;
  this.rearCamberWedge(pose);
};

P.rearCamberWedge = function (pose) {
  var K = this.K, a = this.cam.area, cam = this.cam, W = this.W;
  var h = K.unit(pose.spinAxis), z = [0, 0, 1];
  var u = K.unit(K.sub(z, K.mul(h, K.dot(h, z))));
  var D = K.unit(K.add(z, K.mul(K.sub(u, z), CAMBER_GAIN)));
  var r = Math.min(a.h * .26, 78);
  var sides = [
    { c: pose.wheelL, v: pose.camberL, name: '左外倾', col: this.PAL.accent },
    { c: pose.wheelR, v: pose.camberR, name: '右外倾', col: this.PAL.alt }
  ];
  for (var i = 0; i < 2; i++) {
    var s = sides[i], p = this.proj(s.c);
    var q0 = [p[0], p[1] - r];
    var q1 = [p[0] + K.dot(D, cam.right) * r, p[1] - K.dot(D, cam.up) * r];
    this.seg([p[0], p[1]], q0, this.fade(this.PAL.dim, .5), 1, [4, 4]);
    this.seg([p[0], p[1]], q1, s.col, 1.8);
    var a0 = -Math.PI / 2;
    var a1 = Math.atan2(-K.dot(D, cam.up), K.dot(D, cam.right));
    var lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    this.ctx.beginPath(); this.ctx.arc(p[0], p[1], r * .68, lo, hi);
    this.ctx.strokeStyle = this.fade(this.PAL.dim, .5); this.ctx.lineWidth = 1.1; this.ctx.stroke();
    var val = signed(s.v, 2) + '°', label = s.name + ' ' + val;
    var half = (s.name.length * 10 + 4 + val.length * 5.4) / 2;
    var cx = Math.max(REAR_RAIL + 6 + half, Math.min(W - REAR_RAIL - 6 - half, p[0]));
    var ly = Math.max(a.y + 14, Math.min(q1[1], q0[1]) - 8);
    this.txt(label, cx, ly, this.fade(this.PAL.txt, .9), 10, 'center');
  }
};

P.rearPropulsionWedge = function (pose) {
  var K = this.K, a = this.cam.area, cam = this.cam;
  var m = K.mul(K.add(pose.wheelL, pose.wheelR), .5);
  var p = this.proj(m);
  /* 推进角 = 后桥行驶方向与车辆前进方向的夹角。后桥行驶方向与车轴垂直，位于地面内；
     俯视里车辆前进方向（-X）朝屏幕上方。 */
  var v = K.unit(K.cross([0, 0, 1], pose.spinAxis));
  var r = Math.min(a.w, a.h) * .34;
  var a0 = -Math.PI / 2;                                 // vehicle forward is screen up
  var a1 = Math.atan2(-K.dot(v, cam.up), K.dot(v, cam.right));
  var wrap = a1 - a0;
  while (wrap > Math.PI) wrap -= TAU;
  while (wrap < -Math.PI) wrap += TAU;
  var swing = wrap * PROPULSION_GAIN;
  this.seg(p, [p[0], p[1] - r], this.fade(this.PAL.dim, .5), 1, [4, 4]);
  var q = [p[0] + Math.cos(a0 + swing) * r, p[1] + Math.sin(a0 + swing) * r];
  this.seg(p, q, this.PAL.accent, 1.8);
  var lo = Math.min(a0, a0 + swing), hi = Math.max(a0, a0 + swing);
  this.ctx.beginPath(); this.ctx.arc(p[0], p[1], r * .62, lo, hi);
  this.ctx.strokeStyle = this.fade(this.PAL.dim, .55); this.ctx.lineWidth = 1.2; this.ctx.stroke();
  var label = '后桥推进角 ' + signed(pose.thrust, 2) + '°（放大 ' + PROPULSION_GAIN + '×）';
  var half = 0, j, ch;
  for (j = 0; j < label.length; j++) {
    ch = label.charCodeAt(j);
    half += (ch > 255 ? 10.5 : 5.8) * .5;
  }
  var tx = Math.max(a.x + half, Math.min(a.x + a.w - half, p[0]));
  this.txt(label, tx, Math.max(a.y + 14, p[1] - r - 10), this.fade(this.PAL.txt, .9), 10.5, 'center');
};

/* ---------------------------------------------------------------- readout */

/** The four angle rows - app.js's #live, drawn here. Travel and kingpin readings sit on the model. */
P.readout = function (pose) {
  var ctx = this.ctx, P = this.PAL, i;
  var CURVES = [['sai_deg', '主销内倾', pose.sai], ['caster_deg', '主销后倾', pose.caster],
                ['camber_deg', '前轮外倾', pose.camber], ['toe_deg', '前轮前束', pose.toe]];

  /* #live: 2 columns, each a 9px label + 9px delta over a 13px value.
     列宽跟着画布宽度收：320 宽的机器上，写死 62 会让右列被画布边缘切掉半截。 */
  var x0 = this.RAIL + 14 + LIVE.x0, y0 = LIVE.y0;
  var cw = Math.max(46, Math.min(LIVE.cw, (this.W - x0 - 10 - LIVE.gx - LIVE.px * 2) / 2));
  var w = LIVE.px * 2 + cw * 2 + LIVE.gx, h = LIVE.pt + LIVE.pb + LIVE.rh * 2 + LIVE.gy;
  this._liveBox = { x: x0, y: y0, w: w, h: h, cw: cw };
  rrect(ctx, x0, y0, w, h, 10);
  ctx.fillStyle = this.fade(P.card2, .94); ctx.fill();
  ctx.strokeStyle = this.fade(P.dim, .38); ctx.lineWidth = 1; ctx.stroke();
  for (i = 0; i < 4; i++) {
    var a = this.SPEC[CURVES[i][0]], d = CURVES[i][2] - a.target_deg;
    var inTol = Math.abs(d) <= a.tol_deg + 1e-9;
    var cx = x0 + LIVE.px + (i % 2) * (cw + LIVE.gx);
    var cy = y0 + LIVE.pt + Math.floor(i / 2) * (LIVE.rh + LIVE.gy);
    this.txt(CURVES[i][1], cx, cy + 8, this.fade(P.dim, 1), 9);
    this.txt(a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°',
      cx + cw, cy + 8, inTol ? P.good : P.bad, 9, 'right');
    this.txt(CURVES[i][2].toFixed(2) + '°', cx, cy + 24, P.txt, 13, 'left', true);
  }

};

P.rearReadout = function (pose) {
  var ctx = this.ctx, P = this.PAL, i, REF = this.REF || {}, RSPEC = this.RSPEC || {};
  var rows = [
    { label: '左轮外倾', v: pose.camberL, spec: RSPEC.camber_deg },
    { label: '右轮外倾', v: pose.camberR, spec: RSPEC.camber_deg },
    { label: '左轮前束', v: pose.toeL, spec: RSPEC.toe_deg },
    { label: '右轮前束', v: pose.toeR, spec: RSPEC.toe_deg },
    { label: '后桥推进角', v: pose.thrust, spec: RSPEC.thrust_deg },
    { label: '轮距', v: pose.track, spec: null }
  ];
  var x0 = 80, y0 = 54, px = 4, pt = 3, pb = 2, gx = 4, gy = 2;
  var w = this.W - 160;
  var cw = Math.max(38, (w - px * 2 - gx) / 2);
  var rh = 22, h = pt + pb + rh * 3 + gy * 2;
  var lfs = cw < 58 ? 7.2 : 8;
  this._liveBox = { x: x0, y: y0, w: w, h: h, cw: cw };
  rrect(ctx, x0, y0, w, h, 10);
  ctx.fillStyle = this.fade(P.card2, .94); ctx.fill();
  ctx.strokeStyle = this.fade(P.dim, .38); ctx.lineWidth = 1; ctx.stroke();
  for (i = 0; i < rows.length; i++) {
    var row = rows[i], a = row.spec;
    var cx = x0 + px + (i % 2) * (cw + gx);
    var cy = y0 + pt + Math.floor(i / 2) * (rh + gy);
    var delta = a ? alignDelta(a, row.v) : signed(row.v - REF.track_mm, 1) + 'mm';
    var dcol = a ? (alignOk(a, row.v) ? P.good : P.bad) : this.fade(P.dim, .95);
    this.txt(row.label, cx, cy + 7, this.fade(P.dim, 1), lfs);
    this.txt(delta, cx + cw, cy + 7, dcol, 8, 'right');
    this.txt(row.v.toFixed(a ? 2 : 1) + (a ? '°' : 'mm'), cx, cy + 20, P.txt, 12.5, 'left', true);
  }
};

/* ----------------------------------------------------------------- paint */

P.fade = function (c, a) { return TH.fade(c, a); };

P.seg = function (p, q, col, w, dash) {
  var c = this.ctx;
  c.save();
  if (dash) c.setLineDash(dash);
  c.strokeStyle = col; c.lineWidth = w || 1; c.lineCap = 'round';
  c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); c.stroke();
  c.restore();
};

/** weight is a boolean: the page uses 600/650 for every number, which canvas spells bold. */
P.txt = function (s, x, y, col, size, align, weight) {
  var c = this.ctx;
  if (!isFinite(x) || !isFinite(y)) return;
  c.font = (weight ? 'bold ' : '') + (size || 11) + 'px ' + FONT;
  c.fillStyle = col;
  c.textAlign = align || 'left';
  c.textBaseline = 'alphabetic';
  c.fillText(s, x, y);
};

/* ----------------------------------------------------------------- state */

P.clampRel = function (r) { return clamp(r, this.REL_DROP, this.REL_BUMP); };

P.setTheta = function (th) {
  this.th = clamp(th, this.LO_TH, this.HI_TH);
  this.draw();
};

/** Command a wheel height above factory; the rail only spans heights the loop closes on. */
P.setRel = function (rel) {
  var s = this.poseAtRel(this.clampRel(rel));
  if (s) this.th = s.theta;
  this.draw();
  return s;
};

P.cancelGlide = function () {
  if (this.glideId && this.o.caf) this.o.caf(this.glideId);
  this.glideId = 0;
};

/** Presets jump with a short eased run, so the mechanism reads as moving rather than teleporting. */
P.glideTo = function (rel, onFrame) {
  var s = this.poseAtRel(this.clampRel(rel));
  if (!s) { this.setRel(rel); return; }
  this.cancelGlide();
  var self = this, from = this.th, to = s.theta, t0 = this.o.now();
  (function step(n) {
    var k = Math.min(1, (n - t0) / 260), e = 1 - Math.pow(1 - k, 3);
    self.th = from + (to - from) * e;
    self.draw();
    if (onFrame) onFrame(k);
    if (k < 1) self.glideId = self.o.raf(step);
  })(t0);
};

/** Rear presets: both wheels glide to the marked ride height together. */
P.glideRear = function (tL, tR, onFrame) {
  tL = this.clampT(tL); tR = this.clampT(tR);
  this.cancelGlide();
  var self = this, a0 = this.tL, b0 = this.tR, t0 = this.o.now();
  (function step(n) {
    var k = Math.min(1, (n - t0) / 260), e = 1 - Math.pow(1 - k, 3);
    self.tL = a0 + (tL - a0) * e; self.tR = b0 + (tR - b0) * e;
    self.draw();
    if (onFrame) onFrame(k);
    if (k < 1) self.glideId = self.o.raf(step);
  })(t0);
};

P.setView = function (v) {
  if (!VIEWS[v] || v === this.view) return false;
  this.view = v;
  this.fit();
  this.draw();
  return true;
};

P.setSusp = function (a) {
  if (a !== 'front' && a !== 'rear') return false;
  if (a === this.susp) return false;
  this.cancelGlide();
  this._drag = null; this.dragging = false;
  this.susp = a;
  if (this.W && this.H) { this.fit(); this.draw(); }
  return true;
};

/* ----------------------------------------------------------------- touch */

/** Which ride-height pill, if any, is under (x, y) - measured from the canvas' top-left. */
P.presetAt = function (x, y) {
  var b = this._pills || [], i;
  for (i = 0; i < b.length; i++) {
    if (x >= b[i].tx && x <= b[i].tx + b[i].tw && y >= b[i].ty && y <= b[i].ty + b[i].th) return b[i].i;
  }
  return -1;
};

/** Rear has two pill columns; returns {side, i} or null. */
P.rearPresetAt = function (x, y) {
  var rp = this._rpills || { L: [], R: [] }, sides = ['L', 'R'], si, i, b;
  for (si = 0; si < 2; si++) for (i = 0; i < rp[sides[si]].length; i++) {
    b = rp[sides[si]][i];
    if (x >= b.tx && x <= b.tx + b.tw && y >= b.ty && y <= b.ty + b.th) return { side: sides[si], i: b.i };
  }
  return null;
};

/** 轮胎在屏幕上的投影圆：轮心（胎面中面）投影，半径是毫米半径乘相机比例尺（正交投影）。 */
P.wheelCircle = function () {
  var s = this.pose();
  if (!s || !this.cam) return null;
  return { x: this.proj(this.tyreMid(s)), r: this.MESH.wheel.tyre_radius_mm * this.cam.px };
};

/** 按下点是否落在车轮附近——轮胎投影圆外再放宽一成半径加 6px 当手指余量。 */
P.wheelAt = function (x, y) {
  var w = this.wheelCircle();
  if (!w) return false;
  var dx = x - w.x[0], dy = y - w.x[1], r = w.r * 1.12 + 6;
  return dx * dx + dy * dy <= r * r;
};

P.rearWheelAt = function (x, y) {
  var s = this.pose();
  if (!s || !this.cam) return false;
  var R = this.MR.wheel.tyre_radius_mm * this.cam.px;
  var r = R * 1.12 + 6, r2 = r * r;
  var pL = this.proj(s.wheelL), pR = this.proj(s.wheelR);
  var dLx = x - pL[0], dLy = y - pL[1];
  var dRx = x - pR[0], dRy = y - pR[1];
  return dLx * dLx + dLy * dLy <= r2 || dRx * dRx + dRy * dRy <= r2;
};

/** 'rail' on the rail column, 'wheel' only when the finger lands on the wheel, null otherwise. */
P.beginDrag = function (x, y) {
  this.cancelGlide();
  if (this.susp === 'rear') return this.rearDown(x, y);
  var g = this.railGeom();
  if (x > this.RAIL) {
    if (!this.wheelAt(x, y)) { this._drag = null; this.dragging = false; return null; }
    this.dragging = true;
    this._drag = { mode: 'wheel', x: x, y: y, rel0: this.rel(), g: g };
    this.draw();
    return 'wheel';
  }
  this.dragging = true;
  this._drag = { mode: 'rail', x: x, y: y, rel0: this.rel(), g: g };
  /* Grabbing the thumb keeps the offset under the finger; pressing bare track jumps. */
  this._drag.grab = Math.abs(y - this.relY(g, this.rel())) <= THUMB_R + 8;
  if (!this._drag.grab) this.setRel(this.yToRel(g, y));
  return 'rail';
};

P.rearDown = function (x, y) {
  var mode = 'wheel', side = null;
  if (x <= REAR_RAIL) { mode = 'rail'; side = 'L'; }
  else if (x >= this.W - REAR_RAIL) { mode = 'rail'; side = 'R'; }
  else if (!this.rearWheelAt(x, y)) {
    this._drag = null; this.dragging = false; return null;
  }
  this.dragging = true;
  this._drag = { susp: 'rear', mode: mode, side: side, x: x, y: y, tL: this.tL, tR: this.tR };
  if (mode === 'rail') {
    var g = this.rearRailGeom(side), cur = side === 'L' ? this.tL : this.tR;
    this._drag.g = g;
    this._drag.grab = Math.abs(y - this.rrelY(g, cur)) <= THUMB_R + 8;
    this._drag.t0 = cur;
    if (!this._drag.grab) this.setRearRail(side, this.ryToRel(g, y));
    else this.draw();
  } else {
    this.draw();
  }
  return mode;
};

P.moveDrag = function (x, y) {
  var d = this._drag;
  if (!d) return null;
  if (d.susp === 'rear') {
    if (d.mode === 'rail') {
      this.setRearRail(d.side, d.grab ? d.t0 + (d.y - y) / d.g.pmm : this.ryToRel(d.g, y));
    } else {
      var dd = (d.y - y) / this.cam.px;
      this.setRear(d.tL + dd, d.tR + dd);
    }
    return d.mode;
  }
  if (d.mode === 'rail') {
    if (d.grab) this.setRel(d.rel0 + (d.y - y) / d.g.pmm);
    else this.setRel(this.yToRel(d.g, y));
  } else {
    /* 轮心拖曳与滑轨共用整张画布的毫米比例尺：相机投影只有约 0.2 px/mm，按 cam.px 换算
       一划手就会跨完 300 mm 行程；用 d.g.pmm 才能精细调节。 */
    this.setRel(d.rel0 + (d.y - y) / d.g.pmm);
  }
  return d.mode;
};

/** Releasing paints at full precision again. The up-event carries its own coordinates, and a
    quick flick can end with more of them than there were move events, so honour the last point. */
P.endDrag = function (x, y) {
  if (!this._drag) {
    this.dragging = false;
    this.draw();
    return;
  }
  /* Switching off dragging first makes the release draw at full precision in one pass. */
  this.dragging = false;
  if (x !== undefined && y !== undefined) this.moveDrag(x, y);
  else this.draw();
  this._drag = null;
};

/** Shift+wheel on the web page zooms; here a two-finger pinch maps to the same thing. */
P.zoomBy = function (f) {
  this.zoom = clamp(this.zoom * f, .65, 2.2);
  this.fit();
  this.draw();
};

P.dispose = function () { this.cancelGlide(); };

module.exports = Stage;
