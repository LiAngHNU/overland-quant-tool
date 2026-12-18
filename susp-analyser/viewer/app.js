(function () {
'use strict';
var G = window.GEO, MESH = window.MESH, K = window.kin, M3D = window.M3D;
var app = document.getElementById('app');
if (!G || !window.Wishbone || !M3D || !MESH) {
  app.innerHTML = '<p style="padding:20px">缺少 geometry.js / kinematics.js / meshes.js / mesh3d.js，' +
    '请先运行 hardpoints/gwm-tank-300-2021/front-susp/steps/41_export_js.py 与 50_meshes.py。</p>';
  return;
}

var wb = new window.Wishbone(G);
var FAC = G.factory_travel_mm, SPEC = G.align;

/* The rail is a wheel-height scale, so its ends are the two limits that genuinely bind:
 *  - droop: the mechanism itself closes at about -106 mm (601 mm eye-to-eye) - the wishbone
 *    loop, not the damper;
 *  - bump: the damper goes solid at 435 mm eye-to-eye, which is +202 mm of wheel height.
 * Every height in between solves, which is what stops the drag stalling mid-gesture.
 * See mesh3d.js DAMPER for how the 435 comes out of 悬架_减振器.stl. */
var AT_SPEC = wb.solveWheelHeight(G.spec_pose.wheel_centre[2]) || wb.solve(0);
var Z_SPEC = AT_SPEC.wheelCentre[2];
function poseAtRel(r) { return wb.solveWheelHeight(Z_SPEC + r) || null; }

var W0 = wb.angleWindow(), EW = [wb.solve(W0[0]).travel - FAC, wb.solve(W0[1]).travel - FAC];
var MECH_DROP = Math.min(EW[0], EW[1]);               // the loop binds here
var BUMP_STOP = (wb.solveShockLength(M3D.DAMPER.solid_mm) || AT_SPEC).travel - FAC;
var REL_DROP = MECH_DROP + .1, REL_BUMP = BUMP_STOP - .1;
var AT_DROP = poseAtRel(REL_DROP), AT_BUMP = poseAtRel(REL_BUMP);
var LO_TH = Math.min(AT_DROP.theta, AT_BUMP.theta), HI_TH = Math.max(AT_DROP.theta, AT_BUMP.theta);

/* A lift kit raises the body, so relative to the chassis the wheel drops and the damper extends:
   the marked ride heights sit on the negative, droop side of the scale. */
var PRESETS = [0, 1.5, 2.0, 2.5, 3.0].map(function (inch) {
  return { rel: -inch * 25.4, label: inch ? inch.toFixed(1) + '″' : '原厂' };
});

var CURVES = [['sai_deg', '主销内倾'], ['caster_deg', '主销后倾'],
              ['camber_deg', '前轮外倾'], ['toe_deg', '前轮前束']];
var CURVE_NAME = {};
CURVES.forEach(function (c) { CURVE_NAME[c[0]] = c[1]; });
/* The bottom row charts the angles the current view is actually looking at. */
var VIEW_CURVES = { front: ['sai_deg', 'camber_deg'], side: ['caster_deg'], top: ['toe_deg'] };
/* Per view: the direction the camera looks and what it calls up. 俯视 has to give up world +Z,
   since that is the axis it looks down, so the car's nose carries the top of the screen. */
var VIEWS = { front: { f: [1, 0, 0], up: [0, 0, 1] },
              side: { f: [0, 1, 0], up: [0, 0, 1] },
              top: { f: [0, 0, -1], up: [-1, 0, 0] } };
var RAIL = parseInt(css('--rail'), 10) || 112;

var st = { th: AT_SPEC.theta, view: 'front', zoom: 1 };

/** Deep link, so one exact state can be shared or re-rendered: ?v=side&theme=green&lift=2.5 */
function qp(k) {
  var m = String(location.search).match(new RegExp('[?&]' + k + '=([^&]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}

/* ---------------------------------------------------------------- colours */

var PAL = {};
/* The palette lives in CSS custom properties, so canvas needs the same two syntaxes:
   #rrggbb for the flat colours, "r,g,b" for the shell tints. */
function nums(s) {
  s = String(s).trim();
  var h = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (h) {
    var t = h[1];
    if (t.length === 3) t = t[0] + t[0] + t[1] + t[1] + t[2] + t[2];
    return [parseInt(t.substr(0, 2), 16), parseInt(t.substr(2, 2), 16), parseInt(t.substr(4, 2), 16)];
  }
  var m = s.match(/[\d.]+/g) || [];
  return m.length >= 3 ? [Number(m[0]), Number(m[1]), Number(m[2])] : [128, 128, 128];
}
function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function fade(c, a) { return 'rgba(' + nums(c).join(',') + ',' + a + ')'; }

function readPal() {
  var light = document.documentElement.getAttribute('data-theme') === 'green';
  var lightVec = K.unit([0.38, 0.44, 0.81]);
  PAL.metal = M3D.shadeStyle(nums(css('--shell')), parseFloat(css('--alpha')), .34, .62, lightVec, .58);
  PAL.rubber = M3D.shadeStyle(nums(css('--rubber')), Math.min(.4, parseFloat(css('--alpha')) + .06),
                              .28, .56, lightVec, .5);
  PAL.dim = css('--dim'); PAL.accent = css('--accent'); PAL.card = css('--card'); PAL.txt = css('--txt');
  PAL.bad = css('--bad');
  /* the three overlay colours the layout calls for, held apart in both palettes */
  PAL.arm = { line: light ? 'rgba(21,86,170,.95)' : 'rgba(104,176,255,.95)',
              fill: light ? 'rgba(21,86,170,.13)' : 'rgba(104,176,255,.13)', w: 2 };
  PAL.tube = { line: light ? 'rgba(176,124,10,.95)' : 'rgba(240,200,110,.95)',
               fill: light ? 'rgba(176,124,10,.16)' : 'rgba(240,200,110,.15)', w: 2 };
  /* the piston rod: same hue, thinner wall, so the two halves of the damper tell each other apart */
  PAL.rod = { line: PAL.tube.line, fill: light ? 'rgba(176,124,10,.09)' : 'rgba(240,200,110,.09)',
              w: 1.4 };
  PAL.knu = { line: light ? 'rgba(182,52,44,.95)' : 'rgba(255,112,106,.95)',
              fill: light ? 'rgba(182,52,44,.12)' : 'rgba(255,112,106,.12)', w: 2 };
  PAL.frame = { line: fade(PAL.dim, light ? .6 : .55), w: 1.4 };
}

var asm = new M3D.Assembly(G, MESH);
function repaintTheme() { readPal(); asm.theme(PAL.metal, PAL.rubber, PAL.metal); }

/* ---------------------------------------------------------------- camera
 * 前视 looks rearward, so camber and the kingpin's tilt open up; 侧视 looks inboard and opens up
 * caster; 俯视 looks down the steering axis region from above, which is the only way toe shows at
 * all. The first two keep world +Z as screen up; the third makes the nose up instead. */
var cam = null;
function fit(w, h) {
  var V = VIEWS[st.view] || VIEWS.front;
  var inset = parseInt(css('--inset'), 10) || 88;   /* the media query moves the panel, not this */
  var f = V.f, r = K.unit(K.cross(f, V.up)), u = K.cross(r, f);
  var area = { x: RAIL + 10, y: inset, w: w - RAIL - 22, h: h - inset - 30 };
  var lo = [1e9, 1e9], hi = [-1e9, -1e9], pts = [wb.uf, wb.ur, wb.lf, wb.lr, wb.su], i, k, a;
  for (i = 0; i <= 40; i++) {
    var s = wb.solve(LO_TH + (HI_TH - LO_TH) * i / 40);
    var fr = frameOf(s), mid = tyreMid(s), hw = MESH.wheel.section_width_mm / 2;
    var R = MESH.wheel.tyre_radius_mm * 1.02;
    pts.push(s.ballUpper, s.ballLower, s.shockLower, contact(s), s.wheelCentre);
    /* Three axial stations, because in 俯视 the tyre is a rectangle whose width is the section,
       not the tread ring - one ring alone would project to a hairline. */
    for (a = -1; a <= 1; a++) {
      var c0 = K.add(mid, K.mul(s.spinAxis, a * hw));
      for (k = 0; k < 24; k++) {
        var t = k / 24 * 6.2832;
        pts.push(K.add(c0, K.add(K.mul(fr.u1, R * Math.cos(t)), K.mul(fr.u2, R * Math.sin(t)))));
      }
    }
  }
  for (i = 0; i < pts.length; i++) {
    var a2 = K.dot(pts[i], r), b2 = K.dot(pts[i], u);
    if (a2 < lo[0]) lo[0] = a2; if (a2 > hi[0]) hi[0] = a2;
    if (b2 < lo[1]) lo[1] = b2; if (b2 > hi[1]) hi[1] = b2;
  }
  cam = { right: r, up: u, fwd: f,
          target: K.add(K.mul(r, (lo[0] + hi[0]) / 2), K.mul(u, (lo[1] + hi[1]) / 2)),
          off: [0, 0, 0],
          px: Math.min(area.w / (hi[0] - lo[0]), area.h / (hi[1] - lo[1])) * .95 * st.zoom,
          cx: area.x + area.w / 2, cy: area.y + area.h / 2, area: area };
}
function proj(p) { return M3D.project(cam, p); }

/* ------------------------------------------------------------- mechanism */

function frameOf(pose) {
  var h = pose.spinAxis, k = pose.kingpin;
  var u1 = K.unit(K.sub(k, K.mul(h, K.dot(k, h))));
  return { u1: u1, u2: K.cross(h, u1), h: h };
}
/* ET = +36 on the factory wheel: the hub mounting plane the scan found is 36 mm outboard of the
   tyre's mid-plane, so the rubber - and the footprint under it - sits inboard of the hub. */
var ET = MESH.wheel.et_mm === undefined ? 36 : MESH.wheel.et_mm;
/** The tyre's own centre plane, which is where the load actually reaches the ground. */
function tyreMid(pose) { return K.add(pose.wheelCentre, K.mul(K.unit(pose.spinAxis), ET)); }
/** The tread circle is tilted by camber, so "down" is projected into the wheel plane. */
function contact(pose) {
  var h = pose.spinAxis, R = MESH.wheel.tyre_radius_mm;
  var d = K.sub([0, 0, 1], K.mul(h, h[2])), l = K.len(d);
  var c = tyreMid(pose);
  if (l < 1e-6) return K.add(c, [0, 0, -R]);
  return K.sub(c, K.mul(K.unit(d), R));
}
function signed(v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d); }

/* ---------------------------------------------------------------- canvas */

var cv = document.getElementById('stage'), ctx = cv.getContext('2d');
var soft = document.createElement('canvas'), sctx = soft.getContext('2d');
var LO = 0.62;                    // the grey model rasterises at 0.62 scale, then upscales:
                                  // fills are what cost, and the overlay stays at full density
var dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2.5));
var W = 0, H = 0, ms = 0;

function resize() {
  var r = cv.getBoundingClientRect();
  W = Math.max(260, r.width); H = Math.max(200, r.height);
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  soft.width = Math.round(W * dpr * LO); soft.height = Math.round(H * dpr * LO);
  sctx.setTransform(dpr * LO, 0, 0, dpr * LO, 0, 0);
  fit(W, H);
  draw();
}

function draw() {
  var pose = wb.solve(st.th);
  if (!cam || !pose) return;
  var t0 = performance.now();

  var g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, css('--card2')); g.addColorStop(1, css('--card'));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  sctx.save(); sctx.setTransform(1, 0, 0, 1, 0, 0); sctx.clearRect(0, 0, soft.width, soft.height);
  sctx.restore();
  /* sctx already carries the dpr*LO scale, so the camera stays in CSS units here */
  asm.draw(sctx, cam, wb, pose, 1.1);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(soft, 0, 0, cv.width, cv.height);
  ctx.restore();

  if (st.view !== 'top') ground(pose); else plan(pose);
  asm.overlay(ctx, cam, wb, pose, { arm: PAL.arm, tube: PAL.tube, rod: PAL.rod, knu: PAL.knu, frame: PAL.frame });
  protractor(pose);
  rail(pose);
  live(pose); charts(pose);
  ms = performance.now() - t0;
}

/* ---------------------------------------------------------------- ground */

var Z_FACTORY = contact(AT_SPEC)[2];

function ground(pose) {
  var a = cam.area, y = proj(contact(pose))[1], yr = proj([0, 0, Z_FACTORY])[1];
  var g = ctx.createLinearGradient(0, y, 0, a.y + a.h);
  g.addColorStop(0, fade(PAL.dim, .22)); g.addColorStop(1, fade(PAL.dim, 0));
  ctx.fillStyle = g; ctx.fillRect(a.x, Math.min(y, a.y + a.h), a.w, Math.max(0, a.y + a.h - y));
  seg([a.x, y], [a.x + a.w, y], fade(PAL.dim, .85), 1.4);
  if (Math.abs(yr - y) > 1.5) {
    seg([a.x, yr], [a.x + a.w, yr], fade(PAL.accent, .55), 1, [4, 5]);
    txt('原厂接地面', a.x + a.w, yr - 5, fade(PAL.accent, .8), 10, 'right');
  }
}
/* Seen from above there is no horizon to draw, so the datum becomes the direction the car is
   pointing: a straight-ahead line through the tyre's own centre plane, which is where ET puts it. */
function plan(pose) {
  var a = cam.area, c = proj(tyreMid(pose)), f = proj(tyreMid(AT_SPEC));
  seg([c[0], a.y + 6], [c[0], a.y + a.h], fade(PAL.dim, .3), 1, [5, 5]);
  if (Math.abs(f[0] - c[0]) > 1.5) {
    seg([f[0], a.y + 6], [f[0], a.y + a.h], fade(PAL.accent, .45), 1, [3, 6]);
    txt('原厂轮位', f[0] + 5, a.y + 16, fade(PAL.accent, .75), 9.5);
  }
  txt('↑ 行驶方向', a.x + 6, a.y + 15, fade(PAL.dim, .85), 10);
}
function seg(p, q, col, w, dash) {
  ctx.save(); if (dash) ctx.setLineDash(dash);
  ctx.strokeStyle = col; ctx.lineWidth = w || 1; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.restore();
}
function txt(s, x, y, col, size, align) {
  ctx.font = (size || 11) + 'px -apple-system, "SF Pro Text", system-ui, sans-serif';
  ctx.fillStyle = col; ctx.textAlign = align || 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(s, x, y);
}

/* ------------------------------------------------------------------ rail
 * A wheel-height scale in its own right: the track runs the full stage and sets its own
 * millimetres-per-pixel, so a finger crossing the whole 300 mm of travel gets the entire card to
 * work with instead of the ~75 px the model's projection would allow. The ride heights are no
 * longer printed against it - they are the buttons down the left, and the two scales have nothing
 * to say about each other any more, so neither is the thumb tied to the wheel by a leader. */
var THUMB_R = 13;
function railGeom() {
  var top = 30, bot = Math.max(top + 80, H - 24);
  return { x: RAIL - 38, top: top, bot: bot, pmm: (bot - top) / (REL_BUMP - REL_DROP) };
}
function relY(g, rel) { return g.bot - (rel - REL_DROP) * g.pmm; }
function yToRel(g, y) { return REL_DROP + (g.bot - y) / g.pmm; }

function rail(pose) {
  var g = railGeom(), rel = pose.travel - FAC, yc = relY(g, rel);

  seg([g.x, g.top], [g.x, g.bot], fade(PAL.dim, .26), 9);
  /* the whole column is usable, so the accent only thins out where a stop is within reach */
  seg([g.x, relY(g, Math.min(BUMP_STOP, REL_BUMP))], [g.x, relY(g, MECH_DROP)],
      fade(PAL.accent, .3), 9);

  /* graduations every 25 mm, numbered every 50, on the right of the track */
  for (var mm = Math.ceil(REL_DROP / 25) * 25; mm <= REL_BUMP; mm += 25) {
    var y = relY(g, mm);
    seg([g.x + 8, y], [g.x + (mm % 50 ? 13 : 17), y], fade(PAL.dim, mm % 50 ? .35 : .6), 1);
    if (mm % 50 === 0 && mm !== 0) {          // zero is already where 原厂 sits
      txt((mm > 0 ? '+' : '−') + Math.abs(mm), g.x + 21, y + 3, fade(PAL.dim, .85), 8.5);
    }
  }
  /* the ride heights, ticked where they truly fall so the pills down the left name the same points */
  for (var i = 0; i < PRESETS.length; i++) {
    var py = relY(g, PRESETS[i].rel);
    seg([g.x - 6, py], [g.x - 15, py], fade(PAL.accent, .55), 1.6);
  }
  /* the two ends, since the numbers alone do not say why the thumb stops */
  seg([g.x - 7, g.top], [g.x + 7, g.top], fade(PAL.bad, .6), 2);
  seg([g.x - 7, g.bot], [g.x + 7, g.bot], fade(PAL.dim, .55), 2);

  ctx.beginPath(); ctx.arc(g.x, yc, THUMB_R, 0, 6.2832);
  ctx.fillStyle = PAL.accent; ctx.fill();
  ctx.strokeStyle = PAL.card; ctx.lineWidth = 2.6; ctx.stroke();
  ctx.beginPath(); ctx.arc(g.x, yc, 3.6, 0, 6.2832); ctx.fillStyle = PAL.card; ctx.fill();

  txt('轮心行程', g.x + 1, g.top - 11, fade(PAL.dim, .95), 9.5, 'center');
}

/* ------------------------------------------------------------- protractor
 * Put the angle the current view is looking at onto the drawing. SAI and caster are degrees-wide
 * and read at true scale; toe is under a degree, so 俯视 draws it at a gain and says so. */
var TOE_GAIN = 12;
function protractor(pose) {
  if (st.view === 'top') return toeWedge(pose);
  var front = st.view === 'front';
  var v = K.unit(K.sub(pose.ballUpper, pose.ballLower));
  var ref = front ? [0, 0, 1] : [1, 0, 0];
  var p = proj(pose.ballLower);
  /* canvas angles run clockwise with y down, so the up component negates */
  var a0 = Math.atan2(-K.dot(ref, cam.up), K.dot(ref, cam.right));
  var a1 = Math.atan2(-K.dot(v, cam.up), K.dot(v, cam.right));
  var lo = Math.min(a0, a1), hi = Math.max(a0, a1);
  if (hi - lo > Math.PI) { var t = lo; lo = hi; hi = t + 6.2832; }
  var r = Math.min(cam.area.w * .36, 168) * cam.px;
  ctx.beginPath(); ctx.arc(p[0], p[1], r, lo, hi);
  ctx.strokeStyle = fade(PAL.dim, .5); ctx.lineWidth = 1.2; ctx.stroke();
  seg(p, [p[0] + Math.cos(a0) * r, p[1] + Math.sin(a0) * r], fade(PAL.dim, .45), 1, [3, 4]);
  var mid = (lo + hi) / 2;
  txt(front ? '主销内倾' : '主销后倾', p[0] + Math.cos(mid) * (r + 7),
      p[1] + Math.sin(mid) * (r + 7) + 4, fade(PAL.txt, .9), 10.5, 'center');
}
/** The wheel's heading in the ground plane: forward, swung inboard by toe. */
function wheelHeading(pose) { return K.unit(K.cross([0, 0, 1], pose.spinAxis)); }
function toeWedge(pose) {
  var a = cam.area, p = proj(tyreMid(pose));
  var r = Math.min(a.w, a.h) * .42;
  var v = wheelHeading(pose);
  var a0 = -Math.PI / 2;                                   // straight ahead is screen up
  var a1 = Math.atan2(-K.dot(v, cam.up), K.dot(v, cam.right));
  var swing = (a1 - a0) * TOE_GAIN;
  seg(p, [p[0], p[1] - r], fade(PAL.dim, .5), 1, [4, 4]);
  var q = [p[0] + Math.cos(a0 + swing) * r, p[1] + Math.sin(a0 + swing) * r];
  seg(p, q, PAL.accent, 1.8);
  ctx.beginPath(); ctx.arc(p[0], p[1], r * .62, Math.min(a0, a0 + swing), Math.max(a0, a0 + swing));
  ctx.strokeStyle = fade(PAL.dim, .55); ctx.lineWidth = 1.2; ctx.stroke();
  txt('前轮前束 ' + pose.toe.toFixed(2) + '°（放大 ' + TOE_GAIN + '×）',
      q[0] + (swing >= 0 ? 6 : -6), q[1] - 5, fade(PAL.txt, .9), 10.5, swing >= 0 ? 'left' : 'right');
}

/* ------------------------------------------------------------------ live */

var liveRows = null, readEl = document.getElementById('read'), lenEl = document.getElementById('len');
var liftBtns = null;
/** Millimetres with the sign out front and the integer part padded, so a stack of readings keeps
    its decimal point in one column: +000.0mm, −038.1mm, +201.5mm. */
function fmtMm(v, sign) {
  var p = Math.abs(v).toFixed(1).split('.');
  return (v < 0 ? '−' : sign ? '+' : '') + ('00' + p[0]).slice(-3) + '.' + p[1] + 'mm';
}
/** Where each ride-height pill goes. The marks start at their true heights; only enough of a
    nudge is given to stop two labels landing on each other, and the track keeps the exact point. */
function liftRows(g) {
  var ys = PRESETS.map(function (p) { return relY(g, p.rel); }), step = 21, i;
  for (i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + step);
  var over = ys[ys.length - 1] - g.bot;
  if (over > 0) for (i = 0; i < ys.length; i++) ys[i] = Math.max(g.top, ys[i] - over);
  return ys;
}
function live(pose) {
  var box = document.getElementById('live'), rel = pose.travel - FAC;
  readEl.textContent = '轮心行程：' + fmtMm(rel, true);
  lenEl.textContent = '减震长度：' + fmtMm(pose.shockLength, false);
  if (!liftBtns) {
    var chip = document.getElementById('lifts');
    chip.innerHTML = PRESETS.map(function (p) {
      return '<button data-rel="' + p.rel + '">' + p.label + '</button>';
    }).join('');
    liftBtns = [].map.call(chip.querySelectorAll('button'), function (b, i) {
      b.onclick = function () { glideTo(PRESETS[i].rel); };
      return b;
    });
  }
  liftRows(railGeom()).forEach(function (y, i) {
    var b = liftBtns[i];
    b.style.top = y.toFixed(1) + 'px';
    b.className = Math.abs(PRESETS[i].rel - rel) < 0.4 ? 'on' : '';
  });
  if (!liveRows) {
    box.innerHTML = CURVES.map(function () {
      return '<div class="r"><div class="h"><i></i><em></em></div><b></b></div>';
    }).join('');
    liveRows = [].map.call(box.querySelectorAll('.r'), function (r) {
      return { i: r.querySelector('i'), b: r.querySelector('b'), e: r.querySelector('em') };
    });
    liveRows.forEach(function (r, i) { r.i.textContent = CURVES[i][1]; });
  }
  [['sai_deg', pose.sai], ['caster_deg', pose.caster],
   ['camber_deg', pose.camber], ['toe_deg', pose.toe]].forEach(function (row, i) {
    var a = SPEC[row[0]], d = row[1] - a.target_deg, r = liveRows[i];
    var inTol = Math.abs(d) <= a.tol_deg + 1e-9;
    r.b.textContent = row[1].toFixed(2) + '°';
    r.e.textContent = a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°';
    r.e.className = inTol ? 'ok' : 'no';
  });
}

/* ------------------------------------------------------------------ charts
 * One chart per angle the current view is about, so 前视 carries 内倾 and 外倾 side by side while
 * 侧视 and 俯视 each take the whole row. Same x axis for all of them: wheel height against the
 * factory pose, so a mark on the rail reads straight across. */

var SER = null;

function series() {
  if (SER) return SER;
  var n = 121, t = [], s = {};
  CURVES.forEach(function (c) { s[c[0]] = []; });
  for (var i = 0; i < n; i++) {
    var p = wb.solve(LO_TH + (HI_TH - LO_TH) * i / (n - 1));
    t.push(p.travel - FAC);
    CURVES.forEach(function (c) { s[c[0]].push(p[c[0].slice(0, -4)]); });
  }
  return (SER = { t: t, s: s });
}

var CHARTS = null;
function chartKeys() { return VIEW_CURVES[st.view] || ['sai_deg']; }
function buildCharts() {
  var keys = chartKeys(), box = document.getElementById('plots');
  box.innerHTML = keys.map(function (k) {
    return '<div class="cell"><div class="ph">' + CURVE_NAME[k] + '</div>' +
      '<canvas></canvas><div class="spec"></div></div>';
  }).join('');
  CHARTS = [].map.call(box.querySelectorAll('.cell'), function (cell, i) {
    var cv = cell.querySelector('canvas');
    return { key: keys[i], cv: cv, c2: cv.getContext('2d'), spec: cell.querySelector('.spec'),
             w: 0, h: 0 };
  });
}

function charts(pose) {
  if (!CHARTS) buildCharts();
  CHARTS.forEach(function (c) { chart(c, pose); });
}

function chart(cell, pose) {
  var w = cell.cv.clientWidth, h = cell.cv.clientHeight;
  if (!w || !h) return;
  if (w !== cell.w || h !== cell.h) {
    cell.w = w; cell.h = h;
    cell.cv.width = Math.round(w * dpr); cell.cv.height = Math.round(h * dpr);
  }
  var p2 = cell.c2;
  p2.setTransform(dpr, 0, 0, dpr, 0, 0);
  p2.clearRect(0, 0, w, h);

  var S = series(), key = cell.key, a = SPEC[key], yv = S.s[key];
  var x0 = 38, x1 = w - 10, y0 = 12, y1 = h - 22;
  var tx = Math.min(S.t[0], S.t[S.t.length - 1]), tX = Math.max(S.t[0], S.t[S.t.length - 1]);
  var band = [a.target_deg - a.tol_deg, a.target_deg + a.tol_deg];
  var lo = Math.min.apply(null, yv), hi = Math.max.apply(null, yv);
  lo = Math.min(lo, band[0]) - Math.max((hi - lo) * .12, .05);
  hi = Math.max(hi, band[1]) + Math.max((hi - lo) * .12, .05);
  var X = function (v) { return x0 + (v - tx) / ((tX - tx) || 1) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - lo) / ((hi - lo) || 1) * (y1 - y0); };

  p2.fillStyle = fade(PAL.accent, .15);
  p2.fillRect(x0, Y(band[1]), x1 - x0, Y(band[0]) - Y(band[1]));
  p2.setLineDash([4, 4]); p2.strokeStyle = fade(PAL.accent, .85); p2.lineWidth = 1;
  p2.beginPath(); p2.moveTo(x0, Y(a.target_deg)); p2.lineTo(x1, Y(a.target_deg)); p2.stroke();
  p2.setLineDash([]);

  p2.font = '9.5px system-ui'; p2.textAlign = 'right'; p2.textBaseline = 'middle';
  [hi, a.target_deg, lo].forEach(function (v) {
    p2.fillStyle = v === a.target_deg ? PAL.accent : fade(PAL.dim, .9);
    p2.fillText(v.toFixed(2) + '°', x0 - 5, Y(v));
  });
  p2.textBaseline = 'alphabetic';
  /* Two charts share one card, so the axis gets its unit once - on the end that has room for it. */
  [[tx, 'left'], [0, 'center'], [tX, 'right']].forEach(function (v) {
    p2.textAlign = v[1];
    p2.fillStyle = fade(PAL.dim, .9);
    p2.fillText((v[0] > 0 ? '+' : '') + v[0].toFixed(0) + (v[1] === 'right' ? ' mm' : ''), X(v[0]), h - 6);
  });
  p2.textAlign = 'center';
  p2.fillStyle = fade(PAL.dim, .6);
  p2.fillText('拉伸', X(tx + (tX - tx) * .13), y0 + 6);
  p2.fillText('压缩', X(tx + (tX - tx) * .87), y0 + 6);
  p2.strokeStyle = fade(PAL.dim, .35); p2.lineWidth = 1;
  p2.beginPath(); p2.moveTo(X(0), y0); p2.lineTo(X(0), y1); p2.stroke();
  PRESETS.forEach(function (pr) {                       // the marked heights, on the shared axis
    if (pr.rel < tx || pr.rel > tX) return;
    p2.strokeStyle = fade(PAL.dim, .3);
    p2.beginPath(); p2.moveTo(X(pr.rel), y1); p2.lineTo(X(pr.rel), y1 + 4); p2.stroke();
  });

  p2.beginPath();
  for (var i = 0; i < yv.length; i++) {
    i ? p2.lineTo(X(S.t[i]), Y(yv[i])) : p2.moveTo(X(S.t[i]), Y(yv[i]));
  }
  p2.strokeStyle = PAL.accent; p2.lineWidth = 2; p2.lineJoin = 'round'; p2.stroke();

  var cur = pose[key.slice(0, -4)], cx = X(pose.travel - FAC), cy = Y(cur);
  p2.setLineDash([2, 3]); p2.strokeStyle = fade(PAL.dim, .55);
  p2.beginPath(); p2.moveTo(cx, y0); p2.lineTo(cx, y1); p2.stroke(); p2.setLineDash([]);
  p2.beginPath(); p2.arc(cx, cy, 4, 0, 6.2832);
  p2.fillStyle = PAL.accent; p2.fill();
  p2.strokeStyle = PAL.card; p2.lineWidth = 1.6; p2.stroke();

  var d = cur - a.target_deg, inTol = Math.abs(d) <= a.tol_deg + 1e-9;
  cell.spec.innerHTML = '<span><b>' + cur.toFixed(2) + '°</b> <i>标准 ' + specText(a) + '</i></span>' +
    '<span class="' + (inTol ? 'ok' : 'no') + '">偏差 ' +
    (a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°') + '</span>';
}
function specText(a) {
  return a.as_minutes ? Math.round(a.target_deg * 60) + '′ ± ' + Math.round(a.tol_deg * 60) + '′'
                      : a.target_deg.toFixed(1) + '° ± ' + a.tol_deg.toFixed(1) + '°';
}

/* --------------------------------------------------------------- inverse */

function curRel() { return wb.solve(st.th).travel - FAC; }
function clampRel(r) { return Math.max(REL_DROP, Math.min(REL_BUMP, r)); }
function setTheta(th) {
  st.th = Math.max(LO_TH, Math.min(HI_TH, th));
  draw();
}
/** Command a wheel height above factory. The rail only spans heights the loop closes on, so this
 *  always lands where the finger asked and the thumb never has to sit still while it catches up. */
function setRel(rel) {
  var s = poseAtRel(clampRel(rel));
  if (s) st.th = s.theta;
  draw();
}

/** Presets jump with a short eased run, so the mechanism reads as moving rather than teleporting. */
var glideRAF = 0;
function glideTo(rel) {
  var s = poseAtRel(clampRel(rel));
  if (!s) return;
  cancelAnimationFrame(glideRAF);
  var from = st.th, to = s.theta, t0 = performance.now();
  (function step(now) {
    var k = Math.min(1, (now - t0) / 260), e = 1 - Math.pow(1 - k, 3);
    st.th = from + (to - from) * e;
    draw();
    if (k < 1) glideRAF = requestAnimationFrame(step);
  })(t0);
}

/* ---------------------------------------------------------------- inputs */

var drag = null;
function stagePt(e) {
  var r = cv.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
cv.addEventListener('pointerdown', function (e) {
  cv.setPointerCapture(e.pointerId);
  cancelAnimationFrame(glideRAF);
  var p = stagePt(e), g = railGeom();
  drag = { mode: p.x <= RAIL ? 'rail' : 'wheel', x: p.x, y: p.y, th: st.th, g: g };
  if (drag.mode === 'rail') {
    /* Grabbing the thumb itself keeps the offset under the finger; pressing bare track jumps. */
    drag.grab = Math.abs(p.y - relY(g, curRel())) <= THUMB_R + 8;
    drag.rel0 = curRel();
    if (!drag.grab) setRel(yToRel(g, p.y));
  }
});
cv.addEventListener('pointermove', function (e) {
  if (!drag) return;
  var p = stagePt(e);
  if (drag.mode === 'rail') {
    if (drag.grab) setRel(drag.rel0 + (drag.y - p.y) / drag.g.pmm);
    else setRel(yToRel(drag.g, p.y));
  } else setTheta(drag.th - (drag.y - p.y) / cam.px);      // on the model the wheel follows the finger
});
['pointerup', 'pointercancel'].forEach(function (t) {
  cv.addEventListener(t, function () { drag = null; });
});
cv.addEventListener('wheel', function (e) {
  e.preventDefault();
  if (e.shiftKey) {
    st.zoom = Math.max(.65, Math.min(2.2, st.zoom * (e.deltaY < 0 ? 1.08 : .92)));
    fit(W, H); draw();
  } else {
    setRel(curRel() - e.deltaY / 400);
  }
}, { passive: false });
window.addEventListener('keydown', function (e) {
  var d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
  if (d) { e.preventDefault(); setRel(curRel() + d * (e.shiftKey ? 25 : 5)); }
});

function setView(v) {
  if (!VIEWS[v]) return;
  st.view = v;
  [].forEach.call(document.querySelectorAll('#views button'), function (x) {
    x.className = x.dataset.v === v ? 'on' : '';
  });
  buildCharts();
  fit(W, H); draw();
}
[].forEach.call(document.querySelectorAll('#views button'), function (b) {
  b.onclick = function () { setView(b.dataset.v); };
});
var nightBtn = document.getElementById('night');
/* One switch, two palettes: night on is the dark 黑金 set, off is the daylight 白绿. */
nightBtn.onclick = function () {
  setTheme(document.documentElement.getAttribute('data-theme') === 'gold' ? 'green' : 'gold');
};
function syncNight() {
  var on = document.documentElement.getAttribute('data-theme') === 'gold';
  nightBtn.className = 'switch' + (on ? ' on' : '');
}
/* 小工具容器禁掉了浏览器存储，主题偏好只能走端上的 Storage（客户端 9.46+）。
   端能力不在时就不持久化，也不回退到 localStorage。 */
var THEME_KEY = 'susp-theme';
function saveTheme(t) {
  var m = window.xhs && window.xhs.miniTool;
  if (!m || typeof m.setStorage !== 'function') return;
  try { m.setStorage({ key: THEME_KEY, data: JSON.stringify(t) }); } catch (e) {}
}
function loadTheme(done) {
  var m = window.xhs && window.xhs.miniTool;
  if (!m || typeof m.getStorage !== 'function' || typeof Promise !== 'function') { done(null); return; }
  try {
    Promise.resolve(m.getStorage({ key: THEME_KEY })).then(function (r) {
      var v = null;
      try { v = r && r.data == null ? null : JSON.parse(r.data); } catch (e) {}
      done(v === 'green' || v === 'gold' ? v : null);
    }, function () { done(null); });
  } catch (e) { done(null); }
}
function setTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  syncNight();
  repaintTheme();
  saveTheme(t);
  draw();
}

(function dropdowns() {
  var v = G.vehicle;
  /* The unselectable tail row says what is coming without pretending to be a choice. */
  var soon = '<option disabled="disabled">更多车型待开发</option>';
  document.getElementById('car').innerHTML = '<option>' + v.model + '</option>' + soon;
  document.getElementById('year').innerHTML = v.years.map(function (y, i) {
    return '<option value="' + y.id + '"' + (i ? '' : ' selected') + '>' + y.name + '</option>';
  }).join('') + soon;
})();

(function bootState() {
  var linked = qp('theme');
  var t = linked;
  if (t === 'green' || t === 'gold') document.documentElement.setAttribute('data-theme', t);
  if (VIEWS[qp('v')]) st.view = qp('v');
  /* ?lift keeps its old meaning - inches of body lift - so it lands on the droop side. */
  var lf = parseFloat(qp('lift'));
  if (isFinite(lf)) {
    var s = poseAtRel(clampRel(-lf * 25.4));
    if (s) st.th = s.theta;
  }
  repaintTheme();
  [].forEach.call(document.querySelectorAll('#views button'), function (x) {
    x.className = x.dataset.v === st.view ? 'on' : '';
  });
  syncNight();
  /* 端上的缓存是异步的：深链接已经定了配色就不再读，否则读回来再切。 */
  if (linked === 'green' || linked === 'gold') return;
  loadTheme(function (saved) { if (saved) setTheme(saved); });
})();
if (typeof window.ResizeObserver === 'function') new ResizeObserver(resize).observe(cv);
window.addEventListener('resize', resize);
resize();

if (window.location.search.indexOf('dbg') >= 0) {
  /* ?dbg doubles as the seam the headless harness (test-app.js) reads through, so it can check
     the drawn geometry against the model instead of only checking that something was drawn. */
  window.__app = { st: st, wb: wb, G: G, cam: function () { return cam; }, proj: proj,
    tyreMid: tyreMid, contact: contact,
    railGeom: railGeom, relY: relY, yToRel: yToRel, thumbR: THUMB_R, railWidth: RAIL,
    rel: function () { return wb.solve(st.th).travel - FAC; },
    domain: [REL_DROP, REL_BUMP], stroke: [MECH_DROP, BUMP_STOP], presets: PRESETS,
    et: ET, views: VIEWS, curves: function () { return CHARTS.map(function (c) { return c.key; }); } };
  setInterval(function () {
    console.log('faces ' + asm.faces + ' in ' + asm.runs + ' fills, ' + ms.toFixed(1) + ' ms, θ=' +
      (st.th * 180 / Math.PI).toFixed(2) + '°, travel=' + (wb.solve(st.th).travel - FAC).toFixed(1));
  }, 2000);
}
})();
