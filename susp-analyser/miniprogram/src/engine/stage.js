/* The stage card, ported from viewer/app.js.
 *
 * Everything app.js drew *around* the model was DOM - the four angle rows, the ride-height pills,
 * the millimetre readout - and those change on every frame of a drag. Re-rendering them with
 * setData would put a bridge round-trip in the middle of the animation, so they are drawn into the
 * canvas instead and the page only calls setData for the view switch. The pill hit boxes come back
 * out of the same layout pass, so what you tap is exactly what was painted.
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
var THUMB_R = 13, TOE_GAIN = 12;
/* #live: 2x2 grid of (label + delta) over value, at the offsets app.html gives the chip. */
var LIVE = { x0: 0, y0: 58, cw: 62, rh: 26, gx: 9, gy: 3, px: 8, pt: 6, pb: 5 };

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function signed(v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d); }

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

/* ------------------------------------------------------------------ model */

function Stage(o) {
  var G = o.GEO;
  this.o = o;
  this.G = G;
  this.K = o.kin;
  this.M3D = o.M3D;
  this.ctx = o.ctx;
  this.wb = new o.Wishbone(G);
  this.FAC = G.factory_travel_mm;
  this.SPEC = G.align;
  this.RAIL = TH.LAYOUT.rail;
  this.INSET = TH.LAYOUT.inset;

  this.th = 0; this.view = 'front'; this.zoom = 1;
  this.cam = null; this.W = 0; this.H = 0; this.ms = 0;
  this.soft = null; this.softCtx = null;
  this.dragging = false;
  this.glideId = 0;
  this.presets = [];
  this._theme = null;
  this._draw = null;

  this._limits();
  this.setTheme(o.theme || 'gold');
  this._seek();
}

var P = Stage.prototype;

/** The rail's span and where the presets fall on it - the same derivation app.js does at boot. */
P._limits = function () {
  var wb = this.wb, G = this.G;
  var at = wb.solveWheelHeight(G.spec_pose.wheel_centre[2]) || wb.solve(0);
  this.AT_SPEC = at;
  this.Z_SPEC = at.wheelCentre[2];

  var W0 = wb.angleWindow();
  this.W0 = W0;
  var EW = [wb.solve(W0[0]).travel - this.FAC, wb.solve(W0[1]).travel - this.FAC];
  this.MECH_DROP = Math.min(EW[0], EW[1]);
  var solid = wb.solveShockLength(this.M3D.DAMPER.solid_mm) || at;
  this.BUMP_STOP = solid.travel - this.FAC;
  this.REL_DROP = this.MECH_DROP + .1;
  this.REL_BUMP = this.BUMP_STOP - .1;

  var d = this.poseAtRel(this.REL_DROP), b = this.poseAtRel(this.REL_BUMP);
  this.LO_TH = Math.min(d.theta, b.theta);
  this.HI_TH = Math.max(d.theta, b.theta);
  this.Z_FACTORY = this.contact(at)[2];

  /* A lift kit raises the body, so relative to the chassis the wheel drops: the marked ride
     heights all sit on the droop side of the scale. */
  this.PRESETS = [0, 1.5, 2.0, 2.5, 3.0].map(function (inch) {
    return { rel: -inch * 25.4, label: inch ? inch.toFixed(1) + '″' : '原厂' };
  });
};

P._seek = function () {
  var s = this.poseAtRel(0);
  this.th = s ? s.theta : this.AT_SPEC.theta;
};

P.poseAtRel = function (r) { return this.wb.solveWheelHeight(this.Z_SPEC + r) || null; };
P.solve = function (th) { return this.wb.solve(th); };
P.pose = function () { return this.wb.solve(this.th); };
P.rel = function () { var s = this.pose(); return s ? s.travel - this.FAC : 0; };

/* ----------------------------------------------------------------- theme */

P.setTheme = function (name) {
  var T = TH.palette(name);
  this.T = T;
  this.PAL = {
    metal: this.M3D.shadeStyle(T.shell, T.alpha, .34, .62, T.lightVec, .58),
    rubber: this.M3D.shadeStyle(T.rubber, Math.min(.4, T.alpha + .06), .28, .56, T.lightVec, .5),
    dim: T.dim, accent: T.accent, card: T.card, card2: T.card2, txt: T.txt,
    good: T.good, bad: T.bad,
    arm: T.arm, tube: T.tube, rod: T.rod, knu: T.knu, frame: T.frame
  };
  if (this.asm) this.asm.theme(this.PAL.metal, this.PAL.rubber, this.PAL.metal);
  this._theme = name;
  if (this.W) this.draw();
  return this;
};

/* The shells are only decoded once a canvas exists to draw them into, so the assembly is built
   lazily - which means it has to pick up the theme the constructor already installed. */
P._assembly = function () {
  if (!this.asm) {
    this.asm = new this.M3D.Assembly(this.G, this.o.MESH)
      .theme(this.PAL.metal, this.PAL.rubber, this.PAL.metal);
  }
  return this.asm;
};

/* ----------------------------------------------------------------- camera */

var VIEWS = { front: { f: [1, 0, 0], up: [0, 0, 1] },
              side: { f: [0, 1, 0], up: [0, 0, 1] },
              top: { f: [0, 0, -1], up: [-1, 0, 0] } };
var VIEW_TABS = [['front', '前视'], ['side', '侧视'], ['top', '俯视']];
/* 右上角的视角开关，尺寸照 app.html 的 #views：容器内边距 2、按钮 5px 8px、11px 字。 */
var VU = { top: 9, right: 9, pad: 2, gap: 2, bh: 23, fs: 11, bpx: 8, rad: 8 };

/**
 * 视角开关画进画布，而不是叠一层 DOM。
 *
 * 悬浮层要盖住 <canvas type="2d"> 全指望同层渲染，而它在开发者工具的模拟器和一部分老内核上并不
 * 生效，按钮会被灰模整个盖掉。行程药丸本来就是「画布绘制 + 命中测试」，两套控件走同一条路，
 * 层级关系也就只剩一种可能。
 */
P.views = function () {
  var ctx = this.ctx, T = this.T, i, w = [];
  for (i = 0; i < VIEW_TABS.length; i++) w.push(this.measure(VIEW_TABS[i][1], VU.fs) + VU.bpx * 2);
  var tw = VU.pad * 2 + w[0] + w[1] + w[2] + VU.gap * 2;
  var x0 = this.W - VU.right - tw, y0 = VU.top, h = VU.bh + VU.pad * 2;

  rrect(ctx, x0, y0, tw, h, VU.rad + VU.pad);
  ctx.fillStyle = this.fade(T.card2, .94); ctx.fill();
  ctx.strokeStyle = this.fade(T.dim, .38); ctx.lineWidth = 1; ctx.stroke();

  this._viewBox = { x: x0, y: y0, w: tw, h: h, xs: [] };
  for (i = 0, x = x0 + VU.pad; i < VIEW_TABS.length; i++) {
    var on = this.view === VIEW_TABS[i][0];
    if (on) {
      rrect(ctx, x, y0 + VU.pad, w[i], VU.bh, VU.rad);
      ctx.fillStyle = T.accent; ctx.fill();
    }
    this.txt(VIEW_TABS[i][1], x + w[i] / 2, y0 + VU.pad + VU.bh / 2 + VU.fs * .36,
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

/** Frame of the wheel plane, so the tread ring can be laid out at three axial stations. */
P.frameOf = function (pose) {
  var K = this.K, h = pose.spinAxis, k = pose.kingpin;
  var u1 = K.unit(K.sub(k, K.mul(h, K.dot(k, h))));
  return { u1: u1, u2: K.cross(h, u1), h: h };
};
/** ET on the factory wheel: the hub plane the scan found is outboard of the tyre's mid-plane. */
P.tyreMid = function (pose) {
  var w = this.o.MESH.wheel;
  var et = w.et_mm === undefined ? 36 : w.et_mm;
  return this.K.add(pose.wheelCentre, this.K.mul(this.K.unit(pose.spinAxis), et));
};
/** The tread circle is tilted by camber, so "down" is projected into the wheel plane. */
P.contact = function (pose) {
  var K = this.K, h = pose.spinAxis, R = this.o.MESH.wheel.tyre_radius_mm;
  var d = K.sub([0, 0, 1], K.mul(h, h[2])), l = K.len(d), c = this.tyreMid(pose);
  if (l < 1e-6) return K.add(c, [0, 0, -R]);
  return K.sub(c, K.mul(K.unit(d), R));
};

/**
 * Frame the whole travel sweep, not just the current pose, so the model neither jumps nor
 * rescales while the finger moves. The loop runs once per resize / view change.
 */
P.fit = function () {
  var wb = this.wb, K = this.K, MESH = this.o.MESH, w = this.W, h = this.H;
  var V = VIEWS[this.view] || VIEWS.front;
  var f = V.f, r = K.unit(K.cross(f, V.up)), u = K.cross(r, f);
  var area = { x: this.RAIL + 10, y: this.INSET, w: w - this.RAIL - 22, h: h - this.INSET - 30 };
  var lo = [1e9, 1e9], hi = [-1e9, -1e9], pts = [wb.uf, wb.ur, wb.lf, wb.lr, wb.su], i, j, a, k;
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

  this._assembly();
  if (!this.fit()) return false;
  this.draw();
  return true;
};

/* ----------------------------------------------------------------- draw */

P.minPx = function () { return this.dragging ? DRAG_PX : DRAW_PX; };

P.draw = function () {
  var pose = this.pose();
  if (!this.cam || !pose || !this.asm) return;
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
  if (!drew) this.asm.draw(ctx, this.cam, this.wb, pose, thr);

  if (this.view !== 'top') this.ground(pose); else this.plan(pose);
  this.asm.overlay(ctx, this.cam, this.wb, pose,
    { arm: this.PAL.arm, tube: this.PAL.tube, rod: this.PAL.rod, knu: this.PAL.knu, frame: this.PAL.frame });
  this.protractor(pose);
  this.rail(pose, this.liftRows(this.railGeom(), pose));
  this.readout(pose);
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

/** Seen from above there is no horizon, so the datum becomes the heading the car is pointing. */
P.plan = function (pose) {
  var a = this.cam.area, c = this.proj(this.tyreMid(pose)), f = this.proj(this.tyreMid(this.AT_SPEC));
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
  var c = this.ctx, P = this.PAL;
  rrect(c, b.x + .5, b.y + .5, b.w - 1, b.h - 1, 8);
  c.fillStyle = b.on ? P.accent : P.card2; c.fill();
  c.strokeStyle = b.on ? P.accent : this.fade(P.dim, .45); c.lineWidth = 1; c.stroke();
  this.txt(this.PRESETS[b.i].label, b.x + b.w / 2, b.y + b.h / 2 + 3.5,
    b.on ? P.card : this.fade(P.dim, .95), 10.5, 'center', b.on);
};

/* -------------------------------------------------------------- protractor */

P.protractor = function (pose) {
  if (this.view === 'top') return this.toeWedge(pose);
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
  this.txt(front ? '主销内倾' : '主销后倾', p[0] + Math.cos(mid) * (r + 7),
    p[1] + Math.sin(mid) * (r + 7) + 4, this.fade(this.PAL.txt, .9), 10.5, 'center');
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

/* ---------------------------------------------------------------- readout */

/** The four angle rows plus the two millimetre lines - app.js's #live and #hint, drawn here. */
P.readout = function (pose) {
  var ctx = this.ctx, P = this.PAL, T = this.T, i;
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

  /* #hint, bottom-left of the stage: the two numbers the rail is actually about. */
  var hx = this.RAIL + 20, hb = this.H - 6 - 4;
  this.txt('轮心行程：' + fmtMm(pose.travel - this.FAC, true), hx, hb - 17, T.txt, 11, 'left', true);
  this.txt('减震长度：' + fmtMm(pose.shockLength, false), hx, hb, T.txt, 11, 'left', true);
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
P.glideTo = function (rel) {
  var s = this.poseAtRel(this.clampRel(rel));
  if (!s) { this.setRel(rel); return; }
  this.cancelGlide();
  var self = this, from = this.th, to = s.theta, t0 = this.o.now();
  (function step(n) {
    var k = Math.min(1, (n - t0) / 260), e = 1 - Math.pow(1 - k, 3);
    self.th = from + (to - from) * e;
    self.draw();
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

/* ----------------------------------------------------------------- touch */

/** Which ride-height pill, if any, is under (x, y) - measured from the canvas' top-left. */
P.presetAt = function (x, y) {
  var b = this._pills || [], i;
  for (i = 0; i < b.length; i++) {
    if (x >= b[i].tx && x <= b[i].tx + b[i].tw && y >= b[i].ty && y <= b[i].ty + b[i].th) return b[i].i;
  }
  return -1;
};

/** 轮胎在屏幕上的投影圆：轮心（胎面中面）投影，半径是毫米半径乘相机比例尺（正交投影）。 */
P.wheelCircle = function () {
  var s = this.pose();
  if (!s || !this.cam) return null;
  return { x: this.proj(this.tyreMid(s)), r: this.o.MESH.wheel.tyre_radius_mm * this.cam.px };
};

/** 按下点是否落在车轮附近——轮胎投影圆外再放宽一成半径加 6px 当手指余量。 */
P.wheelAt = function (x, y) {
  var w = this.wheelCircle();
  if (!w) return false;
  var dx = x - w.x[0], dy = y - w.x[1], r = w.r * 1.12 + 6;
  return dx * dx + dy * dy <= r * r;
};

/** 'rail' on the rail column, 'wheel' only when the finger lands on the wheel, null otherwise. */
P.beginDrag = function (x, y) {
  this.cancelGlide();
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

P.moveDrag = function (x, y) {
  var d = this._drag;
  if (!d) return null;
  if (d.mode === 'rail') {
    if (d.grab) this.setRel(d.rel0 + (d.y - y) / d.g.pmm);
    else this.setRel(this.yToRel(d.g, y));
  } else {
    /* 屏幕上的一段像素先按相机比例尺换成轮心的毫米位移，再反解下臂角度 —— 这才是「轮子跟着手指走」。
       app.js 把 dy/px 的毫米数直接当弧度加给了 theta，等于把 500 mm 的臂长当成 1 mm，
       在手机上一点就顶到行程尽头，所以这里改走 setRel。 */
    this.setRel(d.rel0 + (d.y - y) / this.cam.px);
  }
  return d.mode;
};

/** Releasing paints at full precision again. The up-event carries its own coordinates, and a
    quick flick can end with more of them than there were move events, so honour the last point. */
P.endDrag = function (x, y) {
  if (x !== undefined && y !== undefined) this.moveDrag(x, y);
  this._drag = null;
  this.dragging = false;
  this.draw();
};

/** Shift+wheel on the web page zooms; here a two-finger pinch maps to the same thing. */
P.zoomBy = function (f) {
  this.zoom = clamp(this.zoom * f, .65, 2.2);
  this.fit();
  this.draw();
};

P.dispose = function () { this.cancelGlide(); };

module.exports = Stage;
