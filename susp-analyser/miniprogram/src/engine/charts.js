/* The curve card, ported from viewer/app.js's series() / chart().
 *
 * The web page wrote the caption row (<b>current</b> <i>standard</i> / 偏差) into a DOM node under
 * each canvas. That row moves with the drag, so it is drawn here instead and the canvas is 32 px
 * taller to hold it - which keeps the whole curve card out of setData. The 16 px above the plot is
 * the curve's own name, which the page had in a DOM node *above* the canvas: inside a mini program
 * card that node gets painted over by the canvas' native layer, so it moved in here too.
 */
var signed = function (v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d); };

var CURVES = [['sai_deg', '主销内倾'], ['caster_deg', '主销后倾'],
              ['camber_deg', '前轮外倾'], ['toe_deg', '前轮前束']];
var VIEW_CURVES = { front: ['sai_deg', 'camber_deg'], side: ['caster_deg'], top: ['toe_deg'] };
var NAME = {};
CURVES.forEach(function (c) { NAME[c[0]] = c[1]; });

function Charts(st) {
  this.st = st;
  this.SER = null;
}

var C = Charts.prototype;

/** One solve per sample, cached: the domain does not change once the hard points are fixed. */
C.series = function () {
  if (this.SER) return this.SER;
  var st = this.st, wb = st.wb, n = 121, t = [], s = {};
  CURVES.forEach(function (c) { s[c[0]] = []; });
  for (var i = 0; i < n; i++) {
    var p = wb.solve(st.LO_TH + (st.HI_TH - st.LO_TH) * i / (n - 1));
    if (!p) continue;
    t.push(p.travel - st.FAC);
    CURVES.forEach(function (c) { s[c[0]].push(p[c[0].slice(0, -4)]); });
  }
  return (this.SER = { t: t, s: s });
};

C.keys = function () { return VIEW_CURVES[this.st.view] || ['sai_deg']; };

function specText(a) {
  return a.as_minutes ? Math.round(a.target_deg * 60) + '′ ± ' + Math.round(a.tol_deg * 60) + '′'
                      : a.target_deg.toFixed(1) + '° ± ' + a.tol_deg.toFixed(1) + '°';
}

/**
 * cell = { ctx, w, h } - the page owns the backing-store size and the dpr transform, so the plot
 * stays in CSS pixels here. Every curve of the current view is drawn into this one canvas: a
 * single-curve view (侧视/俯视) spans the full card width, a two-curve view (前视) splits it with
 * the web page's 10px gutter. Two DOM canvases would be resized by the view switch, and the
 * simulator's native canvas layer does not follow a reflow - one fixed full-width canvas avoids it.
 */
var GAP = 10;

C.draw = function (cell, pose) {
  var keys = this.keys(), n = keys.length, c = cell && cell.ctx;
  if (!c || !cell.w || !cell.h || !pose || !n) return;
  var sub = n > 1 ? (cell.w - GAP * (n - 1)) / n : cell.w;
  c.clearRect(0, 0, cell.w, cell.h);
  for (var i = 0; i < n; i++) this.one(cell, keys[i], pose, i * (sub + GAP), sub);
};

C.one = function (cell, key, pose, x, w) {
  var st = this.st, c = cell.ctx, h = cell.h, P = st.PAL;
  var S = this.series(), a = st.SPEC[key], yv = S.s[key];
  if (!S.t.length) return;
  var x0 = 38, x1 = w - 10, y0 = 28, y1 = h - 52;
  var tx = Math.min.apply(null, S.t), tX = Math.max.apply(null, S.t);
  var band = [a.target_deg - a.tol_deg, a.target_deg + a.tol_deg];
  var lo = Math.min.apply(null, yv), hi = Math.max.apply(null, yv);
  lo = Math.min(lo, band[0]) - Math.max((hi - lo) * .12, .05);
  hi = Math.max(hi, band[1]) + Math.max((hi - lo) * .12, .05);
  if (!(hi > lo) || !(tX > tx)) return;
  var X = function (v) { return x0 + (v - tx) / (tX - tx) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - lo) / (hi - lo) * (y1 - y0); };

  c.save();
  c.translate(x, 0);
  c.beginPath(); c.rect(0, 0, w, h); c.clip();
  /* 曲线名顶在画布第一行。app.html 把它写在 canvas 之前的 DOM 里，小程序这样写就会被原生层盖掉，
     所以 y0 比网页版低了 16px —— 那 16px 连同 CHART_H 一起从卡片外搬了进来。 */
  c.font = 'bold 11px sans-serif'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillStyle = P.txt;
  c.fillText(NAME[key] || '', 0, 17);
  c.fillStyle = st.fade(P.accent, .15);
  c.fillRect(x0, Y(band[1]), x1 - x0, Y(band[0]) - Y(band[1]));
  c.setLineDash([4, 4]); c.strokeStyle = st.fade(P.accent, .85); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x0, Y(a.target_deg)); c.lineTo(x1, Y(a.target_deg)); c.stroke();
  c.setLineDash([]);

  c.font = '9.5px sans-serif'; c.textAlign = 'right'; c.textBaseline = 'middle';
  [hi, a.target_deg, lo].forEach(function (v) {
    c.fillStyle = v === a.target_deg ? P.accent : st.fade(P.dim, .9);
    c.fillText(v.toFixed(2) + '°', x0 - 5, Y(v));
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

  c.beginPath();
  for (var i = 0; i < yv.length; i++) {
    if (!isFinite(yv[i]) || !isFinite(S.t[i])) continue;
    i ? c.lineTo(X(S.t[i]), Y(yv[i])) : c.moveTo(X(S.t[i]), Y(yv[i]));
  }
  c.strokeStyle = P.accent; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();

  var cur = pose[key.slice(0, -4)], cx = X(pose.travel - st.FAC), cy = Y(cur);
  c.setLineDash([2, 3]); c.strokeStyle = st.fade(P.dim, .55); c.lineWidth = 1;
  c.beginPath(); c.moveTo(cx, y0); c.lineTo(cx, y1); c.stroke(); c.setLineDash([]);
  c.beginPath(); c.arc(cx, cy, 4, 0, 6.2832);
  c.fillStyle = P.accent; c.fill();
  c.strokeStyle = P.card; c.lineWidth = 1.6; c.stroke();

  var d = cur - a.target_deg, inTol = Math.abs(d) <= a.tol_deg + 1e-9;
  c.font = 'bold 10.5px sans-serif'; c.textBaseline = 'alphabetic';
  c.textAlign = 'left'; c.fillStyle = P.txt;
  c.fillText(cur.toFixed(2) + '°', x0, h - 21);
  c.textAlign = 'right'; c.fillStyle = inTol ? P.good : P.bad;
  c.fillText('偏差 ' + (a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°'), x1, h - 21);
  c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
  c.fillText('标准 ' + specText(a), x0, h - 8);
  c.restore();
};

module.exports = { Charts: Charts, CURVES: CURVES, VIEW_CURVES: VIEW_CURVES, NAME: NAME };
