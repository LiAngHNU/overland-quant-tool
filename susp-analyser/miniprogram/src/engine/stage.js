/* The stage card model renderer, ported from viewer/app.js.
 *
 * The page lays out the controls around the canvas as DOM (view pills, suspension switch, the
 * vertical travel bars on the left — and on the right for the rear axle — plus the alignment
 * readout strip below the canvas); the canvas itself only carries
 * the model and the single annotation belonging to the chart currently shown in 图表分析. Touch
 * drags the wheels/axle: front by the wheel only, rear by either wheel moving the whole axle.
 * Travel is always relative to the factory static height (0 = factory static, positive =
 * compression, negative = droop).
 *
 * The height setting (10 levels, -1.5″ .. +3.0″) and the adjustable upper/lower arm mounts are
 * held here; staticRel is where the wheel rests in a static stance for the chosen height.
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
var HP_R = 3.2, TOE_GAIN = 12, CAMBER_GAIN = 5, PROPULSION_GAIN = 10;

/* 减振改装的高度档位（英寸），负值降低、正值升高。 */
var HEIGHT_INCH = [-1.5, -1.0, -0.5, 0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0];

var ANGLE_KEYS = ['sai_deg', 'caster_deg', 'camber_deg', 'toe_deg'];
var SCRUB_KEY = 'scrub_mm', LONG_SCRUB_KEY = 'long_scrub_mm', KP_OFFSET_KEY = 'kp_offset_mm';
var TRAIL_KEY = 'trail_mm', MOTION_KEY = 'motion_ratio', ROLL_KEY = 'roll_center_mm';
var ANTI_DIVE_KEY = 'anti_dive_pct';
var EXTRA_KEYS = [KP_OFFSET_KEY, SCRUB_KEY, TRAIL_KEY, LONG_SCRUB_KEY, MOTION_KEY, ROLL_KEY,
                  ANTI_DIVE_KEY];
var CG_HEIGHT_MM = 800, RC_SPAN_MM = 400, WHEELBASE_MM = 2749.8;

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function signed(v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d); }
function alignDelta(a, v) {
  var d = v - a.target_deg;
  return a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°';
}
function alignOk(a, v) { return Math.abs(v - a.target_deg) <= a.tol_deg + 1e-9; }

/* 四轮定位的目标角与公差：主销内倾 / 主销后倾 / 前轮外倾（束角要等转向拉杆引入后才可调，不参与）。 */
function alignTargets(spec) {
  return { sai: spec.sai_deg.target_deg, caster: spec.caster_deg.target_deg,
           camber: spec.camber_deg.target_deg };
}
function alignTols(spec) {
  return { sai: spec.sai_deg.tol_deg, caster: spec.caster_deg.tol_deg,
           camber: spec.camber_deg.tol_deg };
}

/* 原厂默认安装位：原厂高度、原厂上下支臂下，用一键定位的同一套目标与权重求出的最小误差位置。
   它是整个 app 的「原厂」基准（原厂曲线 wbBase、复位与改装判定），扫描到的孔位只是求解起点。 */
var STOCK_SHIFT = null, STOCK_SHIFT_G = null;
function stockShift(G, W) {
  var adj = G && G.lca_adjust;
  if (!adj) return { front: 0, rear: 0 };
  var scan = { front: adj.front.current_mm, rear: adj.rear.current_mm };
  if (!W || !W.fitMounts || !G.align || !G.spec_pose || !G.spec_pose.wheel_centre) return scan;
  if (STOCK_SHIFT && STOCK_SHIFT_G === G) return STOCK_SHIFT;
  var res = null;
  try {
    res = W.fitMounts(G, { shift: scan, ucaOn: false, lcaOn: false,
      targets: alignTargets(G.align), tolerances: alignTols(G.align),
      z: G.spec_pose.wheel_centre[2] });
  } catch (e) { res = null; }
  STOCK_SHIFT_G = G;
  STOCK_SHIFT = (res && isFinite(res.sf) && isFinite(res.sr))
    ? { front: res.sf, rear: res.sr } : scan;
  return STOCK_SHIFT;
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

  /* The lower-arm pivots slide along the measured eccentric-bolt slots; their factory positions
     are the stock-height fit that puts the alignment as close to the targets as the slot allows.
     Both the live solver and the fixed factory-mount reference start from those positions. The
     optional adjustable upper arm shifts its two chassis mounts laterally (±UCA_RANGE mm,
     + inboard). */
  this.ADJ = G.lca_adjust || null;
  this.FSHIFT = this.ADJ ? stockShift(G, o.Wishbone) : { front: 0, rear: 0 };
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
  this.heightInch = 0;
  if (isFinite(o.heightInch)) {
    var hb = HEIGHT_INCH[0], hd = 1e9;
    for (var hi = 0; hi < HEIGHT_INCH.length; hi++) {
      var hdiff = Math.abs(HEIGHT_INCH[hi] - o.heightInch);
      if (hdiff < hd) { hd = hdiff; hb = HEIGHT_INCH[hi]; }
    }
    this.heightInch = hb;
  }
  this.staticRel = -this.heightInch * 25.4;
  this.mark = typeof o.mark === 'string' ? o.mark : null;
  this.th = 0; this.tL = 0; this.tR = 0;
  this.view = VIEWS[o.view] ? o.view : 'front';
  this.zoom = 1;
  this.cam = null; this.W = 0; this.H = 0; this.ms = 0;
  this.soft = null; this.softCtx = null;
  this.dragging = false;
  this.glideId = 0;
  this._theme = null;
  this._draw = null;
  this._SER = null; this._BASER = null;
  this.RPTS = null;

  this._limits();
  this.setTheme(o.theme || 'gold');
  this._seek();
}

var P = Stage.prototype;

/** Static stance and the mechanical limits the fit and drag helpers need. */
P._limits = function () {
  var wb = this.wb, G = this.G;
  this.Z_SPEC = G.spec_pose.wheel_centre[2];
  var at = wb.solveWheelHeight(this.Z_SPEC) || wb.solve(0);
  this.AT_SPEC = at;
  var atBase = this.wbBase.solveWheelHeight(this.Z_SPEC) || this.wbBase.solve(0);
  this.AT_BASE = atBase;                 // factory-mount pose, kept as the datum after rebuilds
  this.Z_FACTORY = this.contact(atBase)[2];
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
  var s = this.poseAtRel(this.clampRel(this.staticRel));
  this.th = s ? s.theta : this.AT_SPEC.theta;
  this.tL = this.RANGE ? this.clampT(this.staticRel) : 0;
  this.tR = this.tL;
};

P.poseAtRel = function (r) { return this.wb.solveWheelHeight(this.Z_SPEC + r) || null; };
P.solve = function (th) { return this.wb.solve(th); };
P.pose = function () {
  if (this.susp === 'rear' && this.axle) return this.axle.solve(this.tL, this.tR);
  return this.wb.solve(this.th);
};
P.rel = function () { var s = this.wb.solve(this.th); return s ? s.travel - this.FAC : 0; };
/** The scalar the charts throttle on: front travel, or rear mean wheel travel. */
P.chartRel = function () {
  if (this.susp === 'rear') return (this.tL + this.tR) / 2;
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

/** One-click alignment: fit the enabled mounts so the static rest stance of the current build
    (the wheel-travel 0 point of the chosen height, staticRel) meets the factory targets, then
    snap the wheel back to that rest position. Solving only at rest keeps the result stable: it
    depends on the build, not on where the travel bar happened to be dragged. */
P.alignAdj = function () {
  if (!this.ADJ || !this.o.Wishbone || !this.o.Wishbone.fitMounts) return null;
  this.cancelGlide();
  var rest = this.clampRel(this.staticRel);
  /* 求解起点固定为原厂默认安装位（theta 也不传，从 0 起算）：只由改装组合决定，
     与滑块当前位置、车轮行程条位置无关，同一组合反复点击得到完全相同的解。 */
  var res = this.o.Wishbone.fitMounts(this.G, {
    shift: { front: this.FSHIFT.front, rear: this.FSHIFT.rear }, uca: { front: 0, rear: 0 },
    ucaOn: this.ucaOn, lcaOn: this.lcaOn, ucaRange: this.UCA_RANGE, lcaRange: this.LCA_RANGE,
    targets: alignTargets(this.SPEC), tolerances: alignTols(this.SPEC),
    z: this.Z_SPEC + rest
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
  this._settle(rest);
  return res;
};

/** 静止姿态（当前高度下的行程 0 点）三个定位角相对原厂目标的偏差。 */
P.restResidual = function () {
  var s = this.poseAtRel(this.clampRel(this.staticRel));
  if (!s || !this.SPEC) return null;
  var rows = [['sai_deg', '内倾', '主销内倾', s.sai],
              ['caster_deg', '后倾', '主销后倾', s.caster],
              ['camber_deg', '外倾', '前轮外倾', s.camber]];
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i], a = this.SPEC[r[0]];
    if (!a) continue;
    var d = r[3] - a.target_deg;
    out.push({ key: r[0], short: r[1], label: r[2], delta: d, tol: a.tol_deg,
               asMinutes: !!a.as_minutes, ok: Math.abs(d) <= a.tol_deg + 1e-9 });
  }
  return out;
};

/** 恢复原厂：原厂高度、原厂上下支臂、默认安装位，车轮回到原厂静态位置。 */
P.resetAll = function () {
  this.cancelGlide();
  this.heightInch = 0;
  this.staticRel = 0;
  if (this.ADJ) {
    this.ucaOn = false; this.lcaOn = false;
    this.uf = 0; this.ur = 0;
    this.sf = this.FSHIFT.front; this.sr = this.FSHIFT.rear;
  }
  this.rebuild();
  this._seek();
  if (this.W && this.H) { this.fit(); this.draw(); }
};

/** One solve per sample, cached: sampled uniformly over the factory travel band so the
    numerical Gain derivative in plots.js stays well behaved near the stroke limits. */
P.series = function () {
  if (this._SER) return this._SER;
  var n = 121, t = [], s = {}, i, j;
  for (j = 0; j < ANGLE_KEYS.length; j++) s[ANGLE_KEYS[j]] = [];
  for (j = 0; j < EXTRA_KEYS.length; j++) s[EXTRA_KEYS[j]] = [];
  for (i = 0; i < n; i++) {
    var rel = this.STOCK[0] + (this.STOCK[1] - this.STOCK[0]) * i / (n - 1);
    var p = this.poseAtRel(rel);
    if (!p) continue;
    t.push(rel);
    for (j = 0; j < ANGLE_KEYS.length; j++)
      s[ANGLE_KEYS[j]].push(p[ANGLE_KEYS[j].slice(0, -4)]);
    for (j = 0; j < EXTRA_KEYS.length; j++)
      s[EXTRA_KEYS[j]].push(this.metricValue(EXTRA_KEYS[j], p, false));
  }
  return (this._SER = { t: t, s: s });
};

/** Factory-mount reference curve, only while the eccentric bolts are moved away from stock. */
P.baseSeries = function () {
  if (!this.adjShifted()) return null;
  if (this._BASER) return this._BASER;
  var n = 61, t = [], s = {}, i, j;
  for (j = 0; j < ANGLE_KEYS.length; j++) s[ANGLE_KEYS[j]] = [];
  for (j = 0; j < EXTRA_KEYS.length; j++) s[EXTRA_KEYS[j]] = [];
  for (i = 0; i < n; i++) {
    var rel = this.STOCK[0] + (this.STOCK[1] - this.STOCK[0]) * i / (n - 1);
    var p = this.wbBase.solveWheelHeight(this.Z_SPEC + rel);
    t.push(rel);
    for (j = 0; j < ANGLE_KEYS.length; j++)
      s[ANGLE_KEYS[j]].push(p ? p[ANGLE_KEYS[j].slice(0, -4)] : null);
    for (j = 0; j < EXTRA_KEYS.length; j++)
      s[EXTRA_KEYS[j]].push(p ? this.metricValue(EXTRA_KEYS[j], p, true) : null);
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
   后视 stands behind the axle and looks forward, so the car's right hand is on screen right -
   the mirror image of the front view, which looks rearward into the nose. */
var VIEWS = { front: { f: [1, 0, 0], up: [0, 0, 1] },
              side: { f: [0, 1, 0], up: [0, 0, 1] },
              top: { f: [0, 0, -1], up: [-1, 0, 0] } };
var REAR_VIEWS = { front: { f: [-1, 0, 0], up: [0, 0, 1] },
                   side: { f: [0, 1, 0], up: [0, 0, 1] },
                   top: { f: [0, 0, -1], up: [-1, 0, 0] } };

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
/** 纵向位移：接地点相对原厂高度接地点的前后位移，后移为正（+X 为车尾方向）。 */
P.longScrub = function (pose) { return this.contact(pose)[0] - this.contact(this.AT_SPEC)[0]; };
P.longScrubBase = function (pose) { return this.contact(pose)[0] - this.contact(this.AT_BASE)[0]; };
function scrubWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '外移' : '内移'; }
function scrubText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
function longWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '后移' : '前移'; }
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
  if (key === LONG_SCRUB_KEY) return base ? this.longScrubBase(pose) : this.longScrub(pose);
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
  var area = { x: 8, y: 8, w: w - 16, h: h - 16 };
  var lo = [1e9, 1e9], hi = [-1e9, -1e9], pts = [wb.uf, wb.ur, wb.lf, wb.lr, wb.su], i, j, a;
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
  }
  if (!(hi[0] > lo[0]) || !(hi[1] > lo[1]) || area.w <= 0 || area.h <= 0) return false;
  var px = Math.min(area.w / (hi[0] - lo[0]), area.h / (hi[1] - lo[1])) * .95 * this.zoom;
  if (!isFinite(px) || px <= 0) return false;
  this.cam = { right: r, up: u, fwd: f,
               target: K.add(K.mul(r, (lo[0] + hi[0]) / 2), K.mul(u, (lo[1] + hi[1]) / 2)),
               off: [0, 0, 0], px: px,
               cx: area.x + area.w / 2, cy: area.y + area.h / 2, area: area };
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
  /* 后悬架左右行程条已是画布外的 DOM 控件，模型用满整块画布。 */
  var area = { x: 8, y: 8, w: w - 16, h: Math.max(80, h - 16) };
  var pts = this.rearPoints(), lo = [1e9, 1e9], hi = [-1e9, -1e9], i, a2, b2;
  for (i = 0; i < pts.length; i++) {
    a2 = K.dot(pts[i], r); b2 = K.dot(pts[i], u);
    if (a2 < lo[0]) lo[0] = a2; if (a2 > hi[0]) hi[0] = a2;
    if (b2 < lo[1]) lo[1] = b2; if (b2 > hi[1]) hi[1] = b2;
  }
  if (!(hi[0] > lo[0]) || !(hi[1] > lo[1]) || area.w <= 0 || area.h <= 0) return false;
  var px = Math.min(area.w / (hi[0] - lo[0]), area.h / (hi[1] - lo[1])) * .95 * this.zoom;
  if (!isFinite(px) || px <= 0) return false;
  this.cam = { right: r, up: u, fwd: f,
               target: K.add(K.mul(r, (lo[0] + hi[0]) / 2), K.mul(u, (lo[1] + hi[1]) / 2)),
               off: [0, 0, 0], px: px,
               cx: area.x + area.w / 2, cy: area.y + area.h / 2, area: area };
  return true;
};

P.proj = function (p) { return this.M3D.project(this.cam, p); };

/** 硬点小圆圈：统一在装配体与标注之上描白环，底盘硬点与球头一眼可辨。 */
P.hardpoint = function (pt) {
  var p = this.proj(pt), ctx = this.ctx;
  if (!p || !isFinite(p[0]) || !isFinite(p[1])) return;
  ctx.beginPath(); ctx.arc(p[0], p[1], HP_R, 0, TAU);
  ctx.fillStyle = this.fade(this.PAL.card, .9); ctx.fill();
  ctx.strokeStyle = this.fade(this.PAL.txt, .9); ctx.lineWidth = 1.4; ctx.stroke();
};
P.hardpoints = function (pts) {
  for (var i = 0; i < pts.length; i++) if (pts[i]) this.hardpoint(pts[i]);
};

/* ----------------------------------------------------------------- size */

/**
 * The host gives CSS pixels and the device ratio; the canvas carries dpr-scaled backing store and
 * the drawing stays in CSS units. The soft layer is the same camera at LO scale.
 */
P.resize = function (w, h, dpr) {
  /* 后悬架多一根右侧行程条，画布比前悬窄（390 屏 248px、360 屏 218px），下限跟着放宽。 */
  this.W = Math.max(160, Math.round(w));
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
  if (this.softCtx) {
    var sc = this.softCtx;
    sc.save(); sc.setTransform(1, 0, 0, 1, 0, 0); sc.clearRect(0, 0, this.softW, this.softH); sc.restore();
    this.asm.draw(sc, this.cam, this.wb, pose, thr);
    /* The upscale is the only drawImage in the app; where the host cannot blit a canvas we fall
       back to rasterising the shells straight at full density. */
    drew = this.o.blit(ctx, this.soft.canvas, this.devW, this.devH);
    if (!drew) this.soft = this.softCtx = null;
  }
  if (!drew) asm.draw(ctx, this.cam, this.wb, pose, thr);

  if (this.view !== 'top') this.ground(pose);
  else this.plan(pose);
  this.asm.overlay(ctx, this.cam, this.wb, pose,
    { arm: this.PAL.arm, tube: this.PAL.tube, rod: this.PAL.rod, knu: this.PAL.knu, frame: this.PAL.frame });
  this.hardpoints([this.wb.uf, this.wb.ur, this.wb.lf, this.wb.lr, this.wb.su,
                   pose.ballUpper, pose.ballLower, pose.shockLower]);
  this.marks(pose);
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
  if (this.softCtx) {
    var sc = this.softCtx;
    sc.save(); sc.setTransform(1, 0, 0, 1, 0, 0); sc.clearRect(0, 0, this.softW, this.softH); sc.restore();
    rasm.draw(sc, this.cam, pose, thr);
    drew = this.o.blit(ctx, this.soft.canvas, this.devW, this.devH);
    if (!drew) this.soft = this.softCtx = null;
  }
  if (!drew) rasm.draw(ctx, this.cam, pose, thr);

  if (this.view !== 'top') this.rearGround(pose);
  else this.rearPlan(pose);
  rasm.overlay(ctx, this.cam, pose,
    { arm: this.PAL.arm, tube: this.PAL.tube, rod: this.PAL.rod, knu: this.PAL.knu, frame: this.PAL.frame });
  var hp = [], k;
  for (k in this.GR.chassis) hp.push(this.GR.chassis[k]);
  for (k in pose.points) hp.push(pose.points[k]);
  this.hardpoints(hp);
  this.marks(pose);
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
  var a = this.cam.area;
  var c = this.proj(this.tyreMid(pose)), f = this.proj(this.tyreMid(this.AT_BASE));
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

/* ----------------------------------------------------------------- clip */

/** Trim a screen-space segment to the camera box (no clip path available in the canvas layer). */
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

/* ------------------------------------------------------------------ drag scale */

/** 前悬轮心拖曳的比例尺：整段原厂行程映射到画布高度，手指拖动换算成毫米。 */
P.railGeom = function () {
  var top = 20, bot = Math.max(top + 80, this.H - 20);
  return { top: top, bot: bot, pmm: (bot - top) / (this.STOCK[1] - this.STOCK[0]) };
};

/* ------------------------------------------------------------------ rear travel */

/** 后悬架左右车轮行程：由舞台两侧的 DOM 行程条或直接拖车轮驱动。 */
P.clampT = function (t) { return clamp(t, this.RANGE[0], this.RANGE[1]); };
P.setRear = function (tL, tR) { this.tL = this.clampT(tL); this.tR = this.clampT(tR); this.draw(); };
P.setRearSide = function (side, t) {
  t = this.clampT(t);
  if (side === 'L') this.tL = t; else this.tR = t;
  this.draw();
};

/* ------------------------------------------------------------ chart marks
 * 舞台只画当前图表对应的那一条标注；切换图表由页面调 setMark 切过来。 */
P.defaultMark = function () {
  if (this.susp === 'rear') {
    return this.view === 'front' ? 'rear_lateral' : this.view === 'side' ? 'rear_longitudinal'
                                                                         : 'rear_thrust';
  }
  return this.view === 'front' ? 'sai_deg' : this.view === 'side' ? 'caster_deg' : 'toe_deg';
};

P.marks = function (pose) {
  var k = this.mark || this.defaultMark();
  if (this.susp === 'rear') {
    if (k === 'rear_camber') this.rearCamberWedge(pose);
    else if (k === 'rear_lateral' || k === 'rear_longitudinal') this.rearDispMark(pose);
    else if (k === 'anti_squat_pct') this.antiSquatMark(pose);
    else if (k === 'rear_thrust') this.rearPropulsionWedge(pose);
    return;
  }
  if (k === 'sai_deg' || k === 'sai_gain' || k === 'caster_deg' || k === 'caster_gain')
    this.protractor(pose);
  else if (k === 'camber_deg' || k === 'camber_gain') this.camberMark(pose);
  else if (k === 'kp_offset_mm')
    this.metricMark(pose, this.kpOffset(pose), '主销偏距', kpOffsetWord(this.kpOffset(pose)), true);
  else if (k === 'scrub_mm') this.scrubMark(pose);
  else if (k === 'motion_ratio') this.damperMark(pose);
  else if (k === 'roll_center_mm' || k === 'roll_gain') this.rollCenterMark(pose);
  else if (k === 'trail_mm')
    this.metricMark(pose, this.trail(pose), '主销拖距', trailWord(this.trail(pose)), false);
  else if (k === 'long_scrub_mm') this.longScrubMark(pose);
  else if (k === 'anti_dive_pct') this.antiDiveMark(pose);
  else if (k === 'toe_deg' || k === 'toe_gain') this.toeWedge(pose);
};

/* ------------------------------------------------------------ model labels */
P.rearDispMark = function (pose) {
  if (this.view !== 'front' && this.view !== 'side') return;
  if (!this._RREF) this._RREF = this.axle.solve(0, 0);
  var front = this.view === 'front';
  var v = front ? pose.d[1] : pose.d[0];
  var name = front ? '后桥横向位移' : '后桥纵向位移';
  var word = front ? rearLateralWord(v) : rearLongWord(v);
  var a = this.cam.area, p0 = this.proj(this._RREF.centre), p1 = this.proj(pose.centre);
  var y = Math.min(this.H - 22, a.y + a.h + 4);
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
  this.txt(label, lx, Math.min(this.H - 4, y + 16), this.fade(this.PAL.txt, .95), 10, 'center');
};

/** 前视前轮外倾：车轮中心面上端的倾斜弧，角度放大 CAMBER_GAIN 倍便于读数。 */
P.camberMark = function (pose) {
  if (this.view !== 'front') return;
  var K = this.K, a = this.cam.area, cam = this.cam;
  var h = K.unit(pose.spinAxis), z = [0, 0, 1];
  var u = K.unit(K.sub(z, K.mul(h, K.dot(h, z))));
  var D = K.unit(K.add(z, K.mul(K.sub(u, z), CAMBER_GAIN)));
  var r = Math.min(a.h * .26, 78), p = this.proj(this.tyreMid(pose));
  var q0 = [p[0], p[1] - r];
  var q1 = [p[0] + K.dot(D, cam.right) * r, p[1] - K.dot(D, cam.up) * r];
  this.seg(p, q0, this.fade(this.PAL.dim, .5), 1, [4, 4]);
  this.seg(p, q1, this.PAL.accent, 1.8);
  var a0 = -Math.PI / 2;
  var a1 = Math.atan2(-K.dot(D, cam.up), K.dot(D, cam.right));
  var lo = Math.min(a0, a1), hi = Math.max(a0, a1);
  this.ctx.beginPath(); this.ctx.arc(p[0], p[1], r * .68, lo, hi);
  this.ctx.strokeStyle = this.fade(this.PAL.dim, .5); this.ctx.lineWidth = 1.1; this.ctx.stroke();
  var label = '前轮外倾 ' + signed(pose.camber, 2) + '°';
  var lx = this.fitLabel(label, p[0], a, 10.5);
  var ly = Math.max(a.y + 14, Math.min(q1[1], q0[1]) - 8);
  this.txt(label, lx, ly, this.fade(this.PAL.txt, .9), 10.5, 'center');
};

/** 瞬时压缩比：减振器下支点到上安装点的连线，两端刻度 + 中点旁的读数。 */
P.damperMark = function (pose) {
  var a = this.cam.area, p0 = this.proj(pose.shockLower), p1 = this.proj(this.wb.su);
  var col = this.PAL.accent, s = this.clipSeg(p0, p1, a);
  if (s) this.seg(s[0], s[1], this.fade(col, .9), 2);
  this.seg([p0[0] - 4, p0[1] + 4], [p0[0] + 4, p0[1] - 4], col, 1.6);
  this.seg([p1[0] - 4, p1[1] + 4], [p1[0] + 4, p1[1] - 4], col, 1.6);
  var c = this.ctx;
  c.beginPath(); c.arc(p0[0], p0[1], 3.2, 0, TAU); c.fillStyle = col; c.fill();
  c.strokeStyle = this.PAL.card; c.lineWidth = 1.4; c.stroke();
  c.beginPath(); c.arc(p1[0], p1[1], 3.2, 0, TAU); c.fillStyle = col; c.fill();
  c.strokeStyle = this.PAL.card; c.lineWidth = 1.4; c.stroke();
  var mr = this.motionRatio(pose, false);
  var label = '瞬时压缩比 ' + (isFinite(mr) ? mr.toFixed(2) : '—');
  var lx = this.fitLabel(label, (p0[0] + p1[0]) / 2 + 24, a, 10);
  var ly = Math.max(a.y + 14, Math.min(this.H - 6, (p0[1] + p1[1]) / 2 - 6));
  this.txt(label, lx, ly, this.fade(this.PAL.txt, .95), 10, 'center');
};

/** 侧倾中心：前视图上接地点—瞬心连线与车辆中心线的交点，及原厂/瞬心构造虚线。 */
P.rollCenterMark = function (pose) {
  if (this.view !== 'front') return;
  var d = this.dThetaPose(pose, this.wb);
  if (!d) return;
  var a = this.cam.area, A = d.a, B = d.b, dt = d.dt;
  var uy = (B.ballUpper[1] - A.ballUpper[1]) / dt, uz = (B.ballUpper[2] - A.ballUpper[2]) / dt;
  var ly = (B.ballLower[1] - A.ballLower[1]) / dt, lz = (B.ballLower[2] - A.ballLower[2]) / dt;
  var det = uy * lz - uz * ly;
  if (Math.abs(det) < 1e-14) return;
  var cu = uy * A.ballUpper[1] + uz * A.ballUpper[2];
  var cl = ly * A.ballLower[1] + lz * A.ballLower[2];
  var iy = (cu * lz - uz * cl) / det, iz = (uy * cl - cu * ly) / det;
  var c = this.contact(pose);
  if (Math.abs(iy - c[1]) < 1e-9) return;
  var t = (0 - c[1]) / (iy - c[1]);
  var rcZ = c[2] + t * (iz - c[2]), x0 = c[0];
  var pC = this.proj(c), pIC = this.proj([x0, iy, iz]), pRC = this.proj([x0, 0, rcZ]);
  var s = this.clipSeg(this.proj([x0, 0, rcZ - 280]), this.proj([x0, 0, rcZ + 280]), a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.dim, .35), 1, [4, 5]);
  s = this.clipSeg(pC, pIC, a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.alt, .55), 1, [3, 4]);
  s = this.clipSeg(pC, pRC, a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.accent, .8), 1.4);
  var ctx = this.ctx;
  if (pIC[0] > a.x && pIC[0] < a.x + a.w && pIC[1] > a.y && pIC[1] < a.y + a.h) {
    ctx.beginPath(); ctx.arc(pIC[0], pIC[1], 2.8, 0, TAU);
    ctx.fillStyle = this.fade(this.PAL.alt, .9); ctx.fill();
  }
  ctx.beginPath(); ctx.arc(pRC[0], pRC[1], 3.8, 0, TAU);
  ctx.fillStyle = this.PAL.accent; ctx.fill();
  ctx.strokeStyle = this.PAL.card; ctx.lineWidth = 1.4; ctx.stroke();
  var h = t * (iz - c[2]);
  var label = '侧倾中心 ' + (Math.abs(h) < .05 ? '0.0' : signed(h, 1)) + ' mm';
  var lx = this.fitLabel(label, pRC[0] + 30, a, 10);
  var ty = pRC[1] - 9 < a.y + 14 ? pRC[1] + 16 : pRC[1] - 9;
  this.txt(label, lx, Math.max(a.y + 14, Math.min(this.H - 6, ty)),
    this.fade(this.PAL.txt, .95), 10, 'center');
};

/** 侧视纵向位移标尺：与横向 Scrub 同一套画法，屏幕横向即车辆纵向（+X 为车尾）。 */
P.longScrubMark = function (pose) {
  if (this.view !== 'side') return;
  var ctx = this.ctx, a = this.cam.area;
  var c0 = this.contact(this.AT_SPEC), c1 = this.contact(pose);
  var p0 = this.proj(c0), p1 = this.proj(c1), y = p1[1], cur = this.longScrub(pose);
  var col = this.PAL.alt;
  this.seg([p0[0], y - 24], [p0[0], y + 14], this.fade(col, .55), 1, [3, 4]);
  this.seg([p0[0], y - 5], [p0[0], y + 5], this.fade(col, .85), 1.4);
  this.seg([p1[0], y - 5], [p1[0], y + 5], this.fade(col, .85), 1.4);
  if (Math.abs(p1[0] - p0[0]) > .8) this.seg([p0[0], y], [p1[0], y], col, 2);
  ctx.beginPath(); ctx.arc(p1[0], y, 3.4, 0, TAU);
  ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = this.PAL.card; ctx.lineWidth = 1.4; ctx.stroke();
  var label = '纵向位移 ' + scrubText(cur) + '（' + longWord(cur) + '）';
  var lx = this.fitLabel(label, (p0[0] + p1[0]) / 2, a, 10);
  var ty = y - 10 < a.y + 14 ? y + 18 : y - 10;
  this.txt(label, lx, Math.max(a.y + 14, Math.min(this.H - 6, ty)),
    this.fade(this.PAL.txt, .95), 10, 'center');
};

/** 侧视抗点头：上下臂安装轴线交点（侧视瞬心）到前轮接地点的连线。 */
P.antiDiveMark = function (pose) {
  if (this.view !== 'side') return;
  var a = this.cam.area, wb = this.wb, ic = this.frontSideIC(wb);
  if (!ic) return;
  var c = this.contact(pose), pC = this.proj(c);
  var pIC = this.proj([ic[0], c[1], ic[1]]), pU = this.proj(wb.uf), pL = this.proj(wb.lf);
  var s = this.clipSeg(pIC, pU, a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.alt, .5), 1, [3, 4]);
  s = this.clipSeg(pIC, pL, a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.alt, .5), 1, [3, 4]);
  s = this.clipSeg(pIC, pC, a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.accent, .85), 1.6);
  var ctx = this.ctx;
  if (pIC[0] > a.x && pIC[0] < a.x + a.w && pIC[1] > a.y && pIC[1] < a.y + a.h) {
    ctx.beginPath(); ctx.arc(pIC[0], pIC[1], 3, 0, TAU);
    ctx.fillStyle = this.fade(this.PAL.alt, .9); ctx.fill();
  }
  ctx.beginPath(); ctx.arc(pC[0], pC[1], 3.4, 0, TAU);
  ctx.fillStyle = this.PAL.accent; ctx.fill();
  ctx.strokeStyle = this.PAL.card; ctx.lineWidth = 1.4; ctx.stroke();
  var v = this.antiDive(pose, false);
  var label = '抗点头 ' + (isFinite(v) ? (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) : '—') + '%';
  var lx = this.fitLabel(label, (pIC[0] + pC[0]) / 2, a, 10);
  var ty = Math.max(a.y + 14, Math.min(this.H - 6, (pIC[1] + pC[1]) / 2 - 6));
  this.txt(label, lx, ty, this.fade(this.PAL.txt, .95), 10, 'center');
};

/** 侧视抗抬头（后悬）：上下连杆平均线瞬心到后轮平均接地点的连线。 */
P.antiSquatMark = function (pose) {
  if (this.view !== 'side') return;
  var a = this.cam.area, ch = this.axle.chassis, pts = pose.points;
  var u0 = [(ch.ul[0] + ch.ur[0]) / 2, (ch.ul[2] + ch.ur[2]) / 2],
      u1 = [(pts.ul[0] + pts.ur[0]) / 2, (pts.ul[2] + pts.ur[2]) / 2],
      l0 = [(ch.ll[0] + ch.lr[0]) / 2, (ch.ll[2] + ch.lr[2]) / 2],
      l1 = [(pts.ll[0] + pts.lr[0]) / 2, (pts.ll[2] + pts.lr[2]) / 2];
  var ic = lineInt2(u0, u1, l0, l1);
  if (!ic) return;
  var cl = this.rearContact(pose);
  var cx = (cl[0][0] + cl[1][0]) / 2, cy = (cl[0][1] + cl[1][1]) / 2, cz = (cl[0][2] + cl[1][2]) / 2;
  var pC = this.proj([cx, cy, cz]), pIC = this.proj([ic[0], cy, ic[1]]);
  var pU = this.proj([u0[0], cy, u0[1]]), pL = this.proj([l0[0], cy, l0[1]]);
  var s = this.clipSeg(pIC, pU, a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.alt, .5), 1, [3, 4]);
  s = this.clipSeg(pIC, pL, a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.alt, .5), 1, [3, 4]);
  s = this.clipSeg(pIC, pC, a);
  if (s) this.seg(s[0], s[1], this.fade(this.PAL.accent, .85), 1.6);
  var ctx = this.ctx;
  if (pIC[0] > a.x && pIC[0] < a.x + a.w && pIC[1] > a.y && pIC[1] < a.y + a.h) {
    ctx.beginPath(); ctx.arc(pIC[0], pIC[1], 3, 0, TAU);
    ctx.fillStyle = this.fade(this.PAL.alt, .9); ctx.fill();
  }
  ctx.beginPath(); ctx.arc(pC[0], pC[1], 3.4, 0, TAU);
  ctx.fillStyle = this.PAL.accent; ctx.fill();
  ctx.strokeStyle = this.PAL.card; ctx.lineWidth = 1.4; ctx.stroke();
  var v = this.rearAntiSquat(pose);
  var label = '抗抬头 ' + (isFinite(v) ? (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) : '—') + '%';
  var lx = this.fitLabel(label, (pIC[0] + pC[0]) / 2, a, 10);
  var ty = Math.max(a.y + 14, Math.min(this.H - 6, (pIC[1] + pC[1]) / 2 - 6));
  this.txt(label, lx, ty, this.fade(this.PAL.txt, .95), 10, 'center');
};

/* -------------------------------------------------------------- protractor */

P.protractor = function (pose) {
  if (this.view !== 'front' && this.view !== 'side') return;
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
  var p = this.proj(this.tyreMid(pose));
  var r = Math.min(a.w, a.h) * .42;
  var v = this.wheelHeading(pose);
  var a0 = -Math.PI / 2;                                   // straight ahead is screen up
  var a1 = Math.atan2(-K.dot(v, cam.up), K.dot(v, cam.right));
  var swing = (a1 - a0) * TOE_GAIN;
  this.seg(p, [p[0], p[1] - r], this.fade(P.dim, .5), 1, [4, 4]);
  var q = [p[0] + Math.cos(a0 + swing) * r, p[1] + Math.sin(a0 + swing) * r];
  this.seg(p, q, P.accent, 1.8);
  c.beginPath(); c.arc(p[0], p[1], r * .62, Math.min(a0, a0 + swing), Math.max(a0, a0 + swing));
  c.strokeStyle = this.fade(P.dim, .55); c.lineWidth = 1.2; c.stroke();
  var label = '前轮前束 ' + pose.toe.toFixed(2) + '°（放大 ' + TOE_GAIN + '×）';
  var tw = this.measure(label, 10.5);
  var lx = Math.max(a.x + 2, Math.min(a.x + a.w - tw - 2, p[0] + 52));
  this.txt(label, lx, Math.max(a.y + 14, q[1] + 6), this.fade(P.txt, .9), 10.5);
};

/* ------------------------------------------------------------- rear angles
 * 后视 shows each wheel's camber as the tilt of its own wheel-plane vertical against the
 * plumb line, magnified so a fraction of a degree reads; 俯视 shows the rear axle's travel
 * direction against the vehicle's forward direction (后桥推进角), magnified to read a
 * fraction of a degree. */
P.rearCamberWedge = function (pose) {
  var K = this.K, a = this.cam.area, cam = this.cam;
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
    var cx = Math.max(a.x + 6 + half, Math.min(a.x + a.w - 6 - half, p[0]));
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

/**
 * 舞台下方读数条的数据：前悬四项（2 列 × 2 行），后悬六项（3 列 × 2 行）。
 * 以前画在画布上是盖住模型的悬浮卡片，现在交给 DOM 渲染，画布只留几何与标注。
 */
P.readoutData = function () {
  var pose = this.pose(), i, cells = [];
  if (!pose) return null;
  if (this.susp === 'rear') {
    var RSPEC = this.RSPEC || {}, REF = this.REF || {};
    var rows = [
      { key: 'camber_l', label: '左轮外倾', v: pose.camberL, spec: RSPEC.camber_deg },
      { key: 'camber_r', label: '右轮外倾', v: pose.camberR, spec: RSPEC.camber_deg },
      { key: 'toe_l', label: '左轮前束', v: pose.toeL, spec: RSPEC.toe_deg },
      { key: 'toe_r', label: '右轮前束', v: pose.toeR, spec: RSPEC.toe_deg },
      { key: 'thrust', label: '后桥推进角', v: pose.thrust, spec: RSPEC.thrust_deg },
      { key: 'track', label: '轮距', v: pose.track, spec: null }
    ];
    for (i = 0; i < rows.length; i++) {
      var row = rows[i], a = row.spec;
      cells.push({
        key: row.key, label: row.label,
        value: row.v.toFixed(a ? 2 : 1) + (a ? '°' : 'mm'),
        delta: a ? alignDelta(a, row.v) : signed(row.v - REF.track_mm, 1) + 'mm',
        tone: a ? (alignOk(a, row.v) ? 'good' : 'bad') : 'dim'
      });
    }
    return { cols: 3, cells: cells };
  }
  var CURVES = [['sai_deg', '主销内倾', pose.sai], ['caster_deg', '主销后倾', pose.caster],
                ['camber_deg', '前轮外倾', pose.camber], ['toe_deg', '前轮前束', pose.toe]];
  for (i = 0; i < CURVES.length; i++) {
    var c = CURVES[i], spec = this.SPEC[c[0]], d = c[2] - spec.target_deg;
    cells.push({
      key: c[0], label: c[1], value: c[2].toFixed(2) + '°',
      delta: spec.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°',
      tone: Math.abs(d) <= spec.tol_deg + 1e-9 ? 'good' : 'bad'
    });
  }
  return { cols: 2, cells: cells };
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

/** Front travel is clamped to the factory stroke band, which is also the travel bar's range. */
P.clampRel = function (r) { return clamp(r, this.STOCK[0], this.STOCK[1]); };

P.setTheta = function (th) {
  this.th = clamp(th, this.LO_TH, this.HI_TH);
  this.draw();
};

/** Command a wheel height relative to the factory static height. */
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

/** 减振改装的高度档位：车轮相对簧上质量整体升降，静态位置 staticRel = −英寸×25.4。 */
P.setHeight = function (inch) {
  var v = clamp(Number(inch) || 0, HEIGHT_INCH[0], HEIGHT_INCH[HEIGHT_INCH.length - 1]);
  var best = HEIGHT_INCH[0], bd = 1e9, i;
  for (i = 0; i < HEIGHT_INCH.length; i++) {
    var dd = Math.abs(HEIGHT_INCH[i] - v);
    if (dd < bd) { bd = dd; best = HEIGHT_INCH[i]; }
  }
  this.heightInch = best;
  this.staticRel = -best * 25.4;
  this.cancelGlide();
  if (this.susp === 'rear') {
    this.tL = this.clampT(this.staticRel);
    this.tR = this.tL;
  } else {
    var s = this.poseAtRel(this.clampRel(this.staticRel));
    if (s) this.th = s.theta;
  }
  if (this.W && this.H) this.draw();
  return this.heightInch;
};

/** 当前是否有改装（高度或可调安装点偏离原厂）。 */
P.hasMod = function () {
  return Math.abs(this.staticRel) > 1e-6 || this.adjShifted();
};

/** 切换舞台标注（charts 当前图表的 key），立即重画。 */
P.setMark = function (key) {
  this.mark = key || null;
  if (this.W && this.H) this.draw();
  return this.mark || this.defaultMark();
};

P.travelRange = function () { return this.susp === 'rear' ? this.RSTOCK : this.STOCK; };
P.travelValue = function () {
  if (this.susp === 'rear') return (this.tL + this.tR) / 2;
  return this.rel();
};
/** 行程条拖动：前悬直接设轮心行程；后悬整体移动并保留左右高差。 */
P.setTravel = function (v) {
  if (!isFinite(v)) return;
  this.cancelGlide();
  if (this.susp === 'rear') {
    var r = this.RSTOCK, m = clamp(v, r[0], r[1]), d = this.tL - this.tR;
    this.tL = this.clampT(m + d / 2);
    this.tR = this.clampT(m - d / 2);
    this.draw();
    return;
  }
  this.setRel(v);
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
  this._seek();
  if (this.W && this.H) { this.fit(); this.draw(); }
  return true;
};

/* ----------------------------------------------------------------- touch */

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

/** 前悬只认车轮：按在轮胎投影圆附近才进入拖曳，否则返回 null。 */
P.beginDrag = function (x, y) {
  this.cancelGlide();
  if (this.susp === 'rear') return this.rearDown(x, y);
  if (!this.wheelAt(x, y)) { this._drag = null; this.dragging = false; return null; }
  this.dragging = true;
  this._drag = { mode: 'wheel', x: x, y: y, rel0: this.rel(), g: this.railGeom() };
  this.draw();
  return 'wheel';
};

P.rearDown = function (x, y) {
  if (!this.rearWheelAt(x, y)) {
    this._drag = null; this.dragging = false; return null;
  }
  this.dragging = true;
  this._drag = { susp: 'rear', mode: 'wheel', x: x, y: y, tL: this.tL, tR: this.tR };
  this.draw();
  return 'wheel';
};

P.moveDrag = function (x, y) {
  var d = this._drag;
  if (!d) return null;
  if (d.susp === 'rear') {
    var dd = (d.y - y) / this.cam.px;
    this.setRear(d.tL + dd, d.tR + dd);
    return d.mode;
  }
  /* 相机投影只有约 0.1~0.3 px/mm，按 cam.px 换算一划手就会跨完整个行程；用 d.g.pmm（整段
     原厂行程映射画布高度）才能精细调节。 */
  this.setRel(d.rel0 + (d.y - y) / d.g.pmm);
  return 'wheel';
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
Stage.HEIGHT_INCH = HEIGHT_INCH;
Stage.stockShift = stockShift;
