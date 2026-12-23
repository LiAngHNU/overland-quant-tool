/* The curve card, ported from viewer/app.js's chart() / rearChart().
 *
 * The web page wrote the caption row (<b>current</b> <i>standard</i> / 偏差, and the rear readouts)
 * into DOM nodes under each canvas. That row moves with the drag, so it is drawn here instead and
 * the canvas is 32 px taller to hold it - which keeps the whole curve card out of setData. The
 * 16 px above the plot is the curve's own name, which the page had in a DOM node *above* the
 * canvas: inside a mini program card that node gets painted over by the canvas' native layer, so
 * it moved in here too. Rear charts share this one full-width canvas and switch their series and
 * captions on the active axle.
 */
var signed = function (v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d); };

var CURVES = [['sai_deg', '主销内倾'], ['caster_deg', '主销后倾'],
              ['camber_deg', '前轮外倾'], ['toe_deg', '前轮前束']];
var SCRUB_KEY = 'scrub_mm', KP_OFFSET_KEY = 'kp_offset_mm', TRAIL_KEY = 'trail_mm';
var VIEW_CURVES = { front: ['sai_deg', 'camber_deg', SCRUB_KEY, KP_OFFSET_KEY],
                    side: ['caster_deg', TRAIL_KEY],
                    top: ['toe_deg'], iso: ['sai_deg', 'camber_deg'] };
var REAR_VIEW_CURVES = { top: ['thrust'], side: ['placeholder'],
                         front: ['camber'], iso: ['camber'] };
var R_TITLE = { camber: '左右车轮外倾角', placeholder: '侧视曲线（待定义）', thrust: '后桥推力角' };
var NAME = {};
CURVES.forEach(function (c) { NAME[c[0]] = c[1]; });
NAME[SCRUB_KEY] = 'Scrub 横向位移';
NAME[KP_OFFSET_KEY] = '主销偏距';
NAME[TRAIL_KEY] = '主销拖距';
function scrubWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '外移' : '内移'; }
function scrubText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
function scrubTick(v) {
  return (Math.abs(v) < .05 ? '0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(0)) + 'mm';
}
function kpOffsetWord(v) { return Math.abs(v) < .05 ? '零位' : v > 0 ? '内偏' : '外偏'; }
function trailWord(v) { return Math.abs(v) < .05 ? '零拖距' : v > 0 ? '正拖距' : '负拖距'; }
function metricText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
function mmTick(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + 'mm'; }

function Charts(st) {
  this.st = st;
  this.RSER = null;
}

var C = Charts.prototype;

/** Front curves come straight from the stage, which invalidates them when the eccentrics move. */
C.series = function () { return this.st.series(); };

/** Rear curves: wheel-height difference tL - tR with the mean held at the factory pose. */
C.rearSeries = function () {
  if (this.RSER) return this.RSER;
  var st = this.st, axle = st.axle, range = st.RANGE || [-200, 200];
  var n = 81, d = [], s = { camberL: [], camberR: [], thrust: [] };
  for (var i = 0; i < n; i++) {
    var diff = range[0] + (range[1] - range[0]) * i / (n - 1);
    var p = axle.solve(diff / 2, -diff / 2);
    d.push(diff);
    s.camberL.push(p.camberL); s.camberR.push(p.camberR); s.thrust.push(p.thrust);
  }
  return (this.RSER = { d: d, s: s });
};

C.keys = function () {
  var st = this.st;
  if (st.susp === 'rear') return REAR_VIEW_CURVES[st.view] || ['camber'];
  return VIEW_CURVES[st.view] || ['sai_deg'];
};

function specText(a) {
  return a.as_minutes ? Math.round(a.target_deg * 60) + '′ ± ' + Math.round(a.tol_deg * 60) + '′'
                      : a.target_deg.toFixed(1) + '° ± ' + a.tol_deg.toFixed(1) + '°';
}

/**
 * cell = { ctx, w, h } - the page owns the backing-store size and the dpr transform, so the plot
 * stays in CSS pixels here. Every curve of the current view is drawn into this one canvas: a
 * single-curve view spans the full card width, a two-curve view splits it with the web page's
 * 10px gutter. Two DOM canvases would be resized by the view switch, and the simulator's native
 * canvas layer does not follow a reflow - one fixed full-width canvas avoids it.
 */
var GAP = 10;

C.draw = function (cell, pose) {
  var keys = this.keys(), n = keys.length, c = cell && cell.ctx;
  if (!c || !cell.w || !cell.h || !pose || !n) return;
  c.clearRect(0, 0, cell.w, cell.h);
  /* 前视四图按 2×2 排布（角度两张在上，Scrub 与主销偏距在下），三图时 Scrub 整宽占第二行，
     免得三列挤成看不清的窄条。 */
  if (this.st.susp !== 'rear' && (n === 3 || n === 4)) {
    var rowH = (cell.h - GAP) / 2, side = (cell.w - GAP) / 2;
    if (n === 4) {
      this.one(cell, keys[0], pose, 0, side, 0, rowH);
      this.one(cell, keys[1], pose, side + GAP, side, 0, rowH);
      this.one(cell, keys[2], pose, 0, side, rowH + GAP, rowH);
      this.one(cell, keys[3], pose, side + GAP, side, rowH + GAP, rowH);
    } else {
      this.one(cell, keys[0], pose, 0, side, 0, rowH);
      this.one(cell, keys[1], pose, side + GAP, side, 0, rowH);
      this.one(cell, keys[2], pose, 0, cell.w, rowH + GAP, rowH);
    }
    return;
  }
  var sub = n > 1 ? (cell.w - GAP * (n - 1)) / n : cell.w;
  for (var i = 0; i < n; i++) {
    if (this.st.susp === 'rear') this.rearOne(cell, keys[i], pose, i * (sub + GAP), sub);
    else this.one(cell, keys[i], pose, i * (sub + GAP), sub);
  }
};

C.one = function (cell, key, pose, x, w, oy, oh) {
  var st = this.st, c = cell.ctx, h = oh || cell.h, P = st.PAL;
  oy = oy || 0;
  var S = this.series(), isScrub = key === SCRUB_KEY, isKpOff = key === KP_OFFSET_KEY,
      isTrail = key === TRAIL_KEY, isGeo = isKpOff || isTrail, isMetric = isScrub || isGeo;
  var a = st.SPEC[key], yv = S.s[key];
  if (!S.t.length || (!isMetric && !a) || !yv) return;
  var x0 = isGeo ? 48 : 38, x1 = w - 10, y0 = 28, y1 = h - 52;
  var tx = Math.min.apply(null, S.t), tX = Math.max.apply(null, S.t);
  var band = isMetric ? null : [a.target_deg - a.tol_deg, a.target_deg + a.tol_deg];
  var ref = isScrub ? 0 : isKpOff ? st.kpOffset(st.AT_SPEC) : isTrail ? st.trail(st.AT_SPEC) : a.target_deg;
  var lo = Math.min.apply(null, yv), hi = Math.max.apply(null, yv);
  var base = st.baseSeries ? st.baseSeries() : null, bi, bv;
  if (base) {
    for (bi = 0; bi < base.t.length; bi++) {
      bv = base.s[key][bi];
      if (bv === null || bv === undefined || !isFinite(bv)) continue;
      if (bv < lo) lo = bv; if (bv > hi) hi = bv;
    }
  }
  if (isScrub) {
    var span0 = hi - lo, pad0 = Math.max(span0 * .12, .5);
    lo = Math.min(lo, 0) - pad0;
    hi = Math.max(hi, 0) + pad0;
  } else if (isGeo) {
    lo = Math.min(lo, ref); hi = Math.max(hi, ref);
    var span1 = hi - lo, pad1 = Math.max(span1 * .12, .3);
    lo -= pad1; hi += pad1;
  } else {
    lo = Math.min(lo, band[0]) - Math.max((hi - lo) * .12, .05);
    hi = Math.max(hi, band[1]) + Math.max((hi - lo) * .12, .05);
  }
  if (!(hi > lo) || !(tX > tx)) return;
  var X = function (v) { return x0 + (v - tx) / (tX - tx) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - lo) / (hi - lo) * (y1 - y0); };

  c.save();
  c.translate(x, oy);
  c.beginPath(); c.rect(0, 0, w, h); c.clip();
  /* 曲线名顶在画布第一行。app.html 把它写在 canvas 之前的 DOM 里，小程序这样写就会被原生层盖掉，
     所以 y0 比网页版低了 16px —— 那 16px 连同 CHART_H 一起从卡片外搬了进来。 */
  c.font = 'bold 11px sans-serif'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillStyle = P.txt;
  c.fillText(NAME[key] || '', 0, 17);
  if (!isMetric) {
    c.fillStyle = st.fade(P.accent, .15);
    c.fillRect(x0, Y(band[1]), x1 - x0, Y(band[0]) - Y(band[1]));
  }
  c.setLineDash([4, 4]); c.strokeStyle = st.fade(isScrub ? P.alt : P.accent, isMetric ? .7 : .85); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x0, Y(ref)); c.lineTo(x1, Y(ref)); c.stroke();
  c.setLineDash([]);

  c.font = '9.5px sans-serif'; c.textAlign = 'right'; c.textBaseline = 'middle';
  [hi, ref, lo].forEach(function (v) {
    c.fillStyle = v === ref ? P.accent : st.fade(P.dim, .9);
    c.fillText(isScrub ? scrubTick(v) : isGeo ? mmTick(v) : v.toFixed(2) + '°', x0 - 5, Y(v));
  });
  c.textBaseline = 'alphabetic';

  c.font = '9.5px sans-serif';
  [[tx, 'left'], [0, 'center'], [tX, 'right']].forEach(function (v) {
    c.textAlign = v[1];
    c.fillStyle = st.fade(P.dim, .9);
    c.fillText((v[0] > 0 ? '+' : '') + v[0].toFixed(0) + (v[1] === 'right' ? ' mm' : ''),
      X(v[0]), h - 38);
  });
  c.textAlign = 'center';
  c.fillStyle = st.fade(P.dim, .6);
  c.fillText('拉伸', X(tx + (tX - tx) * .13), y0 + 6);
  c.fillText('压缩', X(tx + (tX - tx) * .87), y0 + 6);

  c.strokeStyle = st.fade(P.dim, .35); c.lineWidth = 1;
  c.beginPath(); c.moveTo(X(0), y0); c.lineTo(X(0), y1); c.stroke();
  st.PRESETS.forEach(function (pr) {                    // the marked heights, on the shared axis
    if (pr.rel < tx || pr.rel > tX) return;
    c.strokeStyle = st.fade(P.dim, .3);
    c.beginPath(); c.moveTo(X(pr.rel), y1); c.lineTo(X(pr.rel), y1 + 4); c.stroke();
  });

  /* Once the eccentrics move, the factory-mount curve stays on as a faint dashed reference. */
  if (base) {
    c.beginPath();
    var started = false;
    for (bi = 0; bi < base.t.length; bi++) {
      bv = base.s[key][bi];
      if (bv === null || bv === undefined || !isFinite(bv)) continue;
      if (!started) { c.moveTo(X(base.t[bi]), Y(bv)); started = true; }
      else c.lineTo(X(base.t[bi]), Y(bv));
    }
    c.setLineDash([3, 3]); c.strokeStyle = st.fade(P.dim, .7); c.lineWidth = 1.2;
    c.lineJoin = 'round'; c.stroke(); c.setLineDash([]);
  }

  c.beginPath();
  for (var i = 0; i < yv.length; i++) {
    if (!isFinite(yv[i]) || !isFinite(S.t[i])) continue;
    i ? c.lineTo(X(S.t[i]), Y(yv[i])) : c.moveTo(X(S.t[i]), Y(yv[i]));
  }
  c.strokeStyle = isScrub ? P.alt : P.accent; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();

  var cur = isScrub ? st.scrub(pose) : isKpOff ? st.kpOffset(pose) : isTrail ? st.trail(pose)
                                                     : pose[key.slice(0, -4)];
  var cx = X(pose.travel - st.FAC), cy = Y(cur);
  c.setLineDash([2, 3]); c.strokeStyle = st.fade(P.dim, .55); c.lineWidth = 1;
  c.beginPath(); c.moveTo(cx, y0); c.lineTo(cx, y1); c.stroke(); c.setLineDash([]);
  c.beginPath(); c.arc(cx, cy, 4, 0, 6.2832);
  c.fillStyle = isScrub ? P.alt : P.accent; c.fill();
  c.strokeStyle = P.card; c.lineWidth = 1.6; c.stroke();

  c.font = 'bold 10.5px sans-serif'; c.textBaseline = 'alphabetic';
  if (isScrub) {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(scrubText(cur), x0, h - 21);
    c.textAlign = 'right'; c.fillStyle = P.alt;
    c.fillText(scrubWord(cur), x1, h - 21);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('零位=原厂高度', x0, h - 8);
  } else if (isGeo) {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(metricText(cur), x0, h - 21);
    c.textAlign = 'right'; c.fillStyle = P.accent;
    c.fillText(isKpOff ? kpOffsetWord(cur) : trailWord(cur), x1, h - 21);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('虚线=原厂高度', x0, h - 8);
  } else {
    var d = cur - a.target_deg, inTol = Math.abs(d) <= a.tol_deg + 1e-9;
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(cur.toFixed(2) + '°', x0, h - 21);
    c.textAlign = 'right'; c.fillStyle = inTol ? P.good : P.bad;
    c.fillText('偏差 ' + (a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°'), x1, h - 21);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('标准 ' + specText(a), x0, h - 8);
  }
  c.restore();
};

/* ------------------------------------------------------------------ rear */

C.rearOne = function (cell, key, pose, x, w) {
  var st = this.st, c = cell.ctx, h = cell.h, P = st.PAL;
  c.save();
  c.translate(x, 0);
  c.beginPath(); c.rect(0, 0, w, h); c.clip();
  c.font = 'bold 11px sans-serif'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillStyle = P.txt;
  c.fillText(R_TITLE[key] || '', 0, 17);
  if (key === 'placeholder') { this.placeholder(c, pose, w, h); c.restore(); return; }

  var S = this.rearSeries(), series, cols, i, j;
  if (key === 'camber') {
    series = [S.s.camberL, S.s.camberR]; cols = [P.accent, P.alt];
  } else {
    series = [S.s.thrust]; cols = [P.accent];
  }
  var x0 = 38, x1 = w - 10, y0 = 28, y1 = h - 52;
  var lo = 1e9, hi = -1e9;
  for (i = 0; i < series.length; i++) for (j = 0; j < series[i].length; j++) {
    var v = series[i][j];
    if (v < lo) lo = v; if (v > hi) hi = v;
  }
  lo = Math.min(lo, 0); hi = Math.max(hi, 0);
  var pad = Math.max((hi - lo) * .12, .05);
  lo -= pad; hi += pad;
  if (!(hi > lo)) { c.restore(); return; }
  var d0 = S.d[0], d1 = S.d[S.d.length - 1];
  var X = function (v) { return x0 + (v - d0) / (d1 - d0) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - lo) / (hi - lo) * (y1 - y0); };

  c.setLineDash([4, 4]); c.strokeStyle = st.fade(P.dim, .5); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x0, Y(0)); c.lineTo(x1, Y(0)); c.stroke();
  c.setLineDash([]);

  c.font = '9.5px sans-serif'; c.textAlign = 'right'; c.textBaseline = 'middle';
  [hi, 0, lo].forEach(function (v) {
    c.fillStyle = st.fade(P.dim, .9);
    c.fillText(v.toFixed(2) + '°', x0 - 5, Y(v));
  });
  c.textBaseline = 'alphabetic';
  [[d0, 'left'], [0, 'center'], [d1, 'right']].forEach(function (v) {
    c.textAlign = v[1];
    c.fillStyle = st.fade(P.dim, .9);
    c.fillText((v[0] > 0 ? '+' : '') + v[0].toFixed(0) + (v[1] === 'right' ? ' mm' : ''),
      X(v[0]), h - 38);
  });
  c.textAlign = 'center';
  c.fillStyle = st.fade(P.dim, .6);
  c.fillText('右高', X(-100), y0 + 6);
  c.fillText('左高', X(100), y0 + 6);
  c.strokeStyle = st.fade(P.dim, .35); c.lineWidth = 1;
  c.beginPath(); c.moveTo(X(0), y0); c.lineTo(X(0), y1); c.stroke();

  for (i = 0; i < series.length; i++) {
    c.beginPath();
    for (j = 0; j < series[i].length; j++) {
      j ? c.lineTo(X(S.d[j]), Y(series[i][j])) : c.moveTo(X(S.d[j]), Y(series[i][j]));
    }
    c.strokeStyle = cols[i]; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();
  }

  var diff = pose.travelL - pose.travelR, cx = X(diff);
  c.setLineDash([2, 3]); c.strokeStyle = st.fade(P.dim, .55); c.lineWidth = 1;
  c.beginPath(); c.moveTo(cx, y0); c.lineTo(cx, y1); c.stroke(); c.setLineDash([]);
  var cur = key === 'camber' ? [pose.camberL, pose.camberR] : [pose.thrust];
  for (i = 0; i < cur.length; i++) {
    c.beginPath(); c.arc(cx, Y(cur[i]), 4, 0, 6.2832);
    c.fillStyle = cols[i]; c.fill();
    c.strokeStyle = P.card; c.lineWidth = 1.6; c.stroke();
  }

  c.textBaseline = 'alphabetic'; c.font = 'bold 10.5px sans-serif';
  if (key === 'camber') {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText('左 ' + pose.camberL.toFixed(2) + '°', x0, h - 21);
    c.textAlign = 'right'; c.fillText('右 ' + pose.camberR.toFixed(2) + '°', x1, h - 21);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('轮高差 ' + signed(diff, 1) + ' mm', x0, h - 8);
  } else {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(pose.thrust.toFixed(2) + '°', x0, h - 21);
    c.textAlign = 'right'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('基准 ' + (st.REF ? st.REF.thrust_deg.toFixed(2) : '0.00') + '°', x1, h - 21);
    c.fillText('偏差 ' + signed(pose.thrust - (st.REF ? st.REF.thrust_deg : 0), 2) + '°', x1, h - 8);
  }
  c.restore();
};

C.placeholder = function (c, pose, w, h) {
  var st = this.st, P = st.PAL, top = 30, bot = h - 46, cy = (top + bot) / 2;
  c.setLineDash([5, 5]); c.strokeStyle = st.fade(P.dim, .45); c.lineWidth = 1;
  c.beginPath(); c.moveTo(12, top); c.lineTo(w - 12, top); c.lineTo(w - 12, bot);
  c.lineTo(12, bot); c.closePath(); c.stroke(); c.setLineDash([]);
  c.font = '11.5px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = st.fade(P.dim, .95);
  c.fillText('侧视曲线占位 · 待定义', w / 2, cy - 6);
  c.font = '9.5px sans-serif';
  c.fillStyle = st.fade(P.dim, .8);
  c.fillText('减震长度 左 ' + pose.shockL.toFixed(1) + ' / 右 ' + pose.shockR.toFixed(1) + ' mm',
             w / 2, cy + 12);
  c.textBaseline = 'alphabetic'; c.fillStyle = st.fade(P.dim, .9);
  c.fillText('占位', w / 2, h - 21);
  c.fillText('减震 左 ' + pose.shockL.toFixed(1) + ' mm / 右 ' + pose.shockR.toFixed(1) + ' mm',
             w / 2, h - 8);
};

module.exports = { Charts: Charts, CURVES: CURVES, VIEW_CURVES: VIEW_CURVES, NAME: NAME };
