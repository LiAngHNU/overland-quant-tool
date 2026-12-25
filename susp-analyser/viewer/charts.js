(function (root) {
'use strict';
/* The curve card, ported from viewer/app.js's chart() / rearChart().
 *
 * Every cell is a self-contained window: title, ? button, axes, tick labels, captions and the
 * help panel all live inside the same full-width canvas, so the card stays out of setData and a
 * help panel can open in one cell without turning into a modal over its neighbours.
 *
 * Cells keep a fixed 2:1 width/height ratio and stack in a single full-width column.
 * Opening a help panel lets that cell grow to fit its text while the cells below shift down.
 */
var signed = function (v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d); };

var CURVES = [['sai_deg', '主销内倾'], ['caster_deg', '主销后倾'],
              ['camber_deg', '前轮外倾'], ['toe_deg', '前轮前束']];
var SCRUB_KEY = 'scrub_mm', KP_OFFSET_KEY = 'kp_offset_mm', TRAIL_KEY = 'trail_mm';
var MOTION_KEY = 'motion_ratio', ROLL_KEY = 'roll_center_mm';
var ANTI_DIVE_KEY = 'anti_dive_pct', ANTI_SQUAT_KEY = 'anti_squat_pct';
var VIEW_CURVES = { front: ['sai_deg', 'camber_deg', SCRUB_KEY, KP_OFFSET_KEY, MOTION_KEY, ROLL_KEY],
                    side: ['caster_deg', TRAIL_KEY, ANTI_DIVE_KEY],
                    top: ['toe_deg'], iso: [] };
var REAR_VIEW_CURVES = { top: ['thrust'], side: ['longitudinal', ANTI_SQUAT_KEY],
                         front: ['camber', 'lateral'], iso: [] };
var R_TITLE = { camber: '左右车轮外倾角', lateral: '后桥横向位移',
                longitudinal: '后桥纵向位移', thrust: '后桥推进角',
                anti_squat_pct: 'Anti-Squat' };
var NAME = {};
CURVES.forEach(function (c) { NAME[c[0]] = c[1]; });
NAME[SCRUB_KEY] = '横向位移';
NAME[KP_OFFSET_KEY] = '主销偏距';
NAME[TRAIL_KEY] = '主销拖距';
NAME[MOTION_KEY] = '压缩比';
NAME[ROLL_KEY] = '侧倾中心';
NAME[ANTI_DIVE_KEY] = 'Anti-Dive';
var HELP = {
  sai_deg: {
    intro: '主销内倾是前视方向主销轴线与铅垂线的夹角，轴线上端向车内倾斜；它提供回正力矩并减轻转向时车身抬升。',
    high: '转向变重、回正过猛，低速打方向时轮胎内侧刮擦和车身抬升更明显，胎面内侧肩部偏磨。',
    low: '回正力不足，直线行驶容易发飘、路感变弱，制动或过坎时方向稳定性下降。'
  },
  caster_deg: {
    intro: '主销后倾是侧视方向主销轴线与铅垂线的夹角，轴线上端向后倾斜；正后倾角通过拖距产生回正力矩。',
    high: '转向沉重、入弯反应迟钝，方向盘回正过强，过坎时打手感明显，前轮胎肩磨损加快。',
    low: '直线稳定性变差、方向盘发飘，回正变慢，高速或侧风下容易跑偏。'
  },
  camber_deg: {
    intro: '前轮外倾是前视方向车轮中心面与铅垂线的夹角，上端向车内为负外倾；适当负外倾可补偿弯道侧倾。',
    high: '外倾角过大（向正外倾方向偏太多）：胎面外侧肩部偏磨，直线抓地与制动稳定性下降，转向变轻发飘。',
    low: '外倾角过小（负外倾太大）：胎面内侧肩部偏磨，直线加速和制动时接地面积减小。'
  },
  toe_deg: {
    intro: '前轮前束是俯视方向两前轮前端比后端内收的量，少量前束可抵消行驶中车轮外张的趋势。',
    high: '前束过大（内束太多）：直线行驶轮胎外侧刮擦、转向变钝，胎肩羽毛状偏磨，油耗和胎噪上升。',
    low: '前束过小或变成前束负值（外张）：直线发飘、方向敏感，过坎或制动时易跑偏，胎面内侧磨损。'
  },
  scrub_mm: {
    intro: '横向位移（Scrub）是车轮上下跳动时轮胎接地点的横向移动量；以原厂高度为零位，向外为正、向内为负。',
    high: '向外移动过大：跳动时轮胎横向滑擦明显，过坎方向发拽、胎面偏磨，车身横向不稳。',
    low: '向内移动过大（负值过大）：同样会增加接地点的横向刮擦与胎面偏磨，制动或过坎时方向盘易被带动。'
  },
  kp_offset_mm: {
    intro: '主销偏距是主销落地点与轮胎接地中心之间的横向距离；落地点在轮胎中心内侧为正（内偏），外侧为负（外偏）。',
    high: '内偏（正值）过大：制动力臂变长，转向变重，原地打方向轮胎刮擦和抬升明显，刹车或过坎时方向易被拉起。',
    low: '外偏（负值）过大：力臂同样变长，过坎和单侧冲击打手、胎面偏磨；虽能减弱单侧制动跑偏趋势，但路感杂乱。'
  },
  trail_mm: {
    intro: '主销拖距是主销落地点与轮胎接地中心之间的纵向距离，落地点在前方为正拖距；它提供直线回正力矩。',
    high: '正拖距过大：转向沉重、入弯迟钝，回正力过强，路面颠簸和单侧冲击对方向盘的反作用更明显。',
    low: '拖距过小或变成负拖距：回正力不足，方向盘发飘，直线稳定性差，高速或过坎时容易跑偏。'
  },
  motion_ratio: {
    intro: '压缩比（Motion Ratio）是车轮压缩量与减振器压缩量之比，即车轮跳动一个单位时减振器压缩多少；这里取当前行程附近的瞬时比值，大于 1 说明车轮行程大于减振器行程。',
    high: '压缩比过大：减振器相对车轮的传动比变小，轮端刚度与阻尼变软，车身侧倾、制动点头和多余晃动增加，减振器需要更强阻尼才能控制车身。',
    low: '压缩比过小（接近 1）：减振器几乎随车轮同步压缩，轮端刚度和阻尼偏硬，过坎冲击直接、舒适性下降，同时减振器活塞速度更高、易触底。'
  },
  roll_center_mm: {
    intro: '侧倾中心（Roll Center）这里指前视图中左右车轮接地点与上下控制臂瞬心连线在车辆中心线上的交点高度，以当前接地面为零位、高于地面为正；图中虚线为原厂高度侧倾中心。',
    high: '侧倾中心过高：侧倾力臂缩短、车身侧倾变小，但侧倾时车身被几何“顶起”（jacking）的趋势增强，轮距变化和轮胎横向刮擦加大，操控容易突然。',
    low: '侧倾中心过低（甚至低于地面）：侧倾力臂变长，车身侧倾变大、响应变慢，外侧车轮外倾损失和胎肩偏磨增加；接近机械极限时上下摆臂趋于平行，侧倾中心会急剧下降。'
  },
  anti_dive_pct: {
    intro: 'Anti-Dive（刹车抗点头）由侧视图中上下控制臂安装轴线交点（侧视瞬心）到前轮接地点的连线估算，表示制动时几何抵抗车头下沉的比例；按 100% 前轴制动力、轴距约 2750 mm、质心高度约 800 mm 计算，正值抑制点头，0% 表示不提供几何抗点头。',
    high: '抗点头率过高（尤其接近或超过 100%）：制动时前悬几乎不下沉甚至向上顶起，车头冲击感硬、路面跟随变差，前轮载荷变化不线性，弯中制动容易发飘或跑偏。',
    low: '抗点头率过低：制动时车头明显下沉，前悬压缩行程被大量占用，主销后倾和外倾变化增大，转向发沉、车尾易抬，制动距离和稳定性变差。'
  },
  anti_squat_pct: {
    intro: 'Anti-Squat（加速抗下蹲）由侧视图中上下推力杆/控制臂连线交点（侧视瞬心）到后轮接地点的连线估算，表示加速时几何抵抗车尾下沉的比例；按 100% 后轴驱动力、轴距约 2750 mm、质心高度约 800 mm、后桥整体压缩计算，正值抑制下蹲，0% 表示不提供几何抗下蹲。',
    high: '抗下蹲率过高（超过 100%）：加速时后悬几乎不下沉甚至向上顶起，后桥容易跳动、传动系冲击和噪声变大，后轮抓地随路面起伏变差，弯中加速车尾更活跃。',
    low: '抗下蹲率过低：加速时车尾明显下蹲，后悬压缩行程被占用，后轮外倾和推进角变化增大，动力响应变钝、后轮易打滑或触底。'
  },
  camber: {
    intro: '左右车轮外倾角：后桥两侧车轮中心面与铅垂线的夹角，反映后轴在左右轮高差下的外倾变化。',
    high: '两侧外倾过大或差值过大：后轮胎肩偏磨，直线行驶抓地下降，车尾循迹性变差。',
    low: '两侧外倾不足（负外倾过大）：弯道外侧轮胎支撑变弱，后轴侧向稳定性下降，内侧胎面磨损加快。'
  },
  thrust: {
    intro: '后桥推进角是后桥行驶方向与车辆前进方向的夹角；推进角偏离零位会让车尾朝一侧偏置。',
    high: '正推进角过大（后桥行驶方向偏右）：直线行驶时车尾会被带向一侧，方向盘需要歪着修正，轮胎偏磨并影响高速稳定性。',
    low: '负推进角绝对值过大（后桥行驶方向偏左）：同样会造成跑偏、方向盘不正和轮胎异常磨损；接近零位最理想。'
  },
  lateral: {
    intro: '后桥横向位移是后桥中心相对原厂位置在车辆横向（左右）的偏移量；曲线只按后桥整体压缩（左右轮同行程、不计扭转）计算，右移为正、左移为负。',
    high: '横向位移过大（后桥明显偏向一侧）：车轮在轮拱内偏置，轮胎与车身间隙不均，侧倾时车尾横向晃动、循迹性下降。',
    low: '反向横向位移过大（后桥偏向另一侧）：同样会造成两侧间隙不均、胎面偏磨，过弯或单侧起伏时车尾不稳定。'
  },
  longitudinal: {
    intro: '后桥纵向位移是后桥中心相对原厂位置在车辆纵向（前后）的偏移量；曲线只按后桥整体压缩（左右轮同行程、不计扭转）计算，后移为正、前移为负。',
    high: '后移过大：后轴相对车身向后偏，轴距与传动系夹角变化，传动轴工作角变大、振动和万向节磨损增加，制动与过弯时后轴稳定性变差。',
    low: '前移过大：后轴相对车身向前偏，同样改变轴距和传动轴夹角，压缩行程中后轮易与轮拱干涉，车尾循迹与舒适性下降。'
  }
};
function scrubWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '外移' : '内移'; }
function scrubText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
function scrubTick(v) {
  return (Math.abs(v) < .05 ? '0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(0)) + 'mm';
}
function kpOffsetWord(v) { return Math.abs(v) < .05 ? '零位' : v > 0 ? '内偏' : '外偏'; }
function trailWord(v) { return Math.abs(v) < .05 ? '零拖距' : v > 0 ? '正拖距' : '负拖距'; }
function metricText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
function pctText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + '%'; }
function pctTick(v) { return (Math.abs(v) < .05 ? '0' : signed(v, 0)) + '%'; }
function mmTick(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + 'mm'; }
function dispText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }

/* Y range: always enclose every finite sample, then pad by 3.5% per side so the curve uses
   almost the whole plot height. Reference/band/zero lines never stretch the range. */
var FIT_PAD = .035;
function fitYRange(lo, hi) {
  if (!isFinite(lo) || !isFinite(hi)) return null;
  if (!(hi > lo)) {
    var half = Math.max(Math.abs(lo) * .02, .05);
    lo -= half; hi += half;
  }
  var pad = (hi - lo) * FIT_PAD;
  return [lo - pad, hi + pad];
}
function yTicks(lo, hi, ref, fmt) {
  var span = hi - lo, out = [], seen = {};
  function add(v, force) {
    if (!force && !(isFinite(v) && v >= lo + span * .08 && v <= hi - span * .08)) return;
    var s = fmt(v);
    if (seen[s]) return;
    seen[s] = 1;
    out.push({ v: v, s: s, ref: v === ref });
  }
  add(hi, true); add(lo, true); add(ref, false);
  out.sort(function (a, b) { return b.v - a.v; });
  return out;
}
function rearLateralWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '右移' : '左移'; }
function rearLongWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '后移' : '前移'; }

function rrect(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y); c.arcTo(x + w, y, x + w, y + r, r);
  c.lineTo(x + w, y + h - r); c.arcTo(x + w, y + h, x + w - r, y + h, r);
  c.lineTo(x + r, y + h); c.arcTo(x, y + h, x, y + h - r, r);
  c.lineTo(x, y + r); c.arcTo(x, y, x + r, y, r);
  c.closePath();
}

function wrapFirst(c, text, firstW, maxW) {
  var lines = [], cur = '', i, ch, lim = firstW;
  for (i = 0; i < text.length; i++) {
    ch = text.charAt(i);
    if (cur && c.measureText(cur + ch).width > lim) { lines.push(cur); cur = ch; lim = maxW; }
    else cur += ch;
  }
  if (cur) lines.push(cur);
  return lines;
}

var PAD = 12, TITLE_Y = 17, HELP_TOP = 26, RATIO = 2, GAP = 6;
var BTN_R = 7.5, BTN_CY = 12, HELP_X = 6, HELP_PAD = 10, LINE_H = 14, CHIP_H = 14, CHIP_GAP = 5;

function keysFor(susp, view) {
  var map = susp === 'rear' ? REAR_VIEW_CURVES : VIEW_CURVES;
  return (map[view] || []).slice();
}

/** Height of the closed (chart-only) cells for n curves across width W. */
function baseHeight(n, W) {
  if (!n || !W) return 0;
  return n * (W / RATIO) + (n - 1) * GAP;
}

function helpMetrics(c, key, w) {
  var h = HELP[key];
  var panelW = w - 12, pad = HELP_PAD, textX = HELP_X + pad, avail = panelW - pad * 2;
  var secs = [['介绍', h.intro], ['过大会怎样', h.high], ['过小会怎样', h.low]];
  var blocks = [], content = 0, i;
  for (i = 0; i < secs.length; i++) {
    c.font = 'bold 9.5px sans-serif';
    var chipW = Math.ceil(c.measureText(secs[i][0]).width) + 10;
    c.font = '10.5px sans-serif';
    var lines = wrapFirst(c, secs[i][1], Math.max(20, avail - chipW - CHIP_GAP), avail);
    blocks.push({ label: secs[i][0], chipW: chipW, lines: lines });
    content += lines.length * LINE_H;
    if (i) content += CHIP_GAP;
  }
  return { x: HELP_X, y: HELP_TOP, pad: pad, panelW: panelW, textX: textX,
           blocks: blocks, h: pad + content + pad };
}

function helpHeight(key, w, ctx) {
  if (!HELP[key] || !ctx) return 0;
  return HELP_TOP + helpMetrics(ctx, key, w).h + 8;
}

function Charts(st) {
  this.st = st;
  this.RSER = null;
  this.open = {};
  this._btns = [];
  this._layout = null;
}

var C = Charts.prototype;

/** Front curves come straight from the stage, which invalidates them when the eccentrics move. */
C.series = function () { return this.st.series(); };

/** Rear curves: camber/thrust sweep the roll difference tL - tR with zero mean; lateral and
    longitudinal sweep pure heave tL = tR = t (no roll), so their x axis is overall compression. */
C.rearSeries = function () {
  if (this.RSER) return this.RSER;
  var st = this.st, axle = st.axle, range = st.RANGE || [-200, 200];
  var n = 81, d = [], t = [], lo = range[0], hi = range[1];
  var s = { camberL: [], camberR: [], thrust: [], lateral: [], longitudinal: [], antiSquat: [] };
  for (var i = 0; i < n; i++) {
    var diff = lo + (hi - lo) * i / (n - 1);
    var p = axle.solve(diff / 2, -diff / 2);
    d.push(diff);
    s.camberL.push(p.camberL); s.camberR.push(p.camberR); s.thrust.push(p.thrust);
  }
  for (i = 0; i < n; i++) {
    var tr = lo + (hi - lo) * i / (n - 1);
    var q = axle.solve(tr, tr);
    t.push(tr);
    s.lateral.push(q.d[1]); s.longitudinal.push(q.d[0]);
    s.antiSquat.push(st.rearAntiSquat(q));
  }
  return (this.RSER = { d: d, t: t, s: s });
};

C.keys = function () { return keysFor(this.st.susp, this.st.view); };

C.isOpen = function (key) { return !!this.open[key]; };
C.clearHelp = function () { this.open = {}; };
C.clear = function () { this.open = {}; this._btns = []; this._layout = null; };
C.toggleHelp = function (key) {
  if (!key) { this.open = {}; return null; }
  if (this.open[key]) delete this.open[key];
  else this.open[key] = true;
  return this.open[key] ? key : null;
};

/** Cells for the current keys, stacked vertically at full width. */
C.layout = function (W, ctx) {
  var keys = this.keys(), n = keys.length, cells = [], y = 0, i;
  if (!W || !n) return { cells: cells, height: 0 };
  var wide = W / RATIO;
  for (i = 0; i < n; i++) {
    var key = keys[i], open = this.isOpen(key);
    var h = (open && HELP[key] && ctx) ? Math.max(wide, helpHeight(key, W, ctx)) : wide;
    cells.push({ key: key, x: 0, y: y, w: W, h: h, open: open });
    y += h + GAP;
  }
  return { cells: cells, height: Math.max(0, y - GAP) };
};

C.height = function (W, ctx) { return Math.ceil(this.layout(W, ctx).height); };

function specText(a) {
  if (a.as_minutes) {
    var tolMin = Math.round(a.tol_deg * 60);
    if (a.target_unit === 'deg') {
      return (Math.round(a.target_deg * 10) / 10) + '° ± ' + tolMin + '′';
    }
    return Math.round(a.target_deg * 60) + '′ ± ' + tolMin + '′';
  }
  return a.target_deg.toFixed(1) + '° ± ' + a.tol_deg.toFixed(1) + '°';
}
function alignDelta(a, v) {
  var d = v - a.target_deg;
  return a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°';
}
function alignOk(a, v) { return Math.abs(v - a.target_deg) <= a.tol_deg + 1e-9; }

C.draw = function (cell, pose) {
  var keys = this.keys(), n = keys.length, c = cell && cell.ctx;
  if (!c || !cell.w || !cell.h) return;
  this._btns = [];
  c.clearRect(0, 0, cell.w, cell.h);
  if (!pose || !n) { this._layout = null; return; }
  var k;
  for (k in this.open) if (this.open.hasOwnProperty(k) && keys.indexOf(k) < 0) delete this.open[k];
  var lay = this.layout(cell.w, c);
  this._layout = lay;
  var rear = this.st.susp === 'rear', i;
  for (i = 0; i < lay.cells.length; i++) {
    var cl = lay.cells[i];
    c.save();
    c.translate(cl.x, cl.y);
    c.beginPath(); c.rect(0, 0, cl.w, cl.h); c.clip();
    this.frame(c, cl.w, cl.h, cl.open);
    this.header(c, cl.key, cl.w, cl.open, cl.x, cl.y);
    if (cl.open) this.helpPanel(c, cl.key, cl.w);
    else if (rear) this.rearOne(c, cl.key, pose, cl.w, cl.h);
    else this.one(c, cl.key, pose, cl.w, cl.h);
    c.restore();
  }
};

C.frame = function (c, w, h, open) {
  var st = this.st, P = st.PAL;
  rrect(c, .5, .5, w - 1, h - 1, 9);
  c.fillStyle = st.fade(P.card2, .55); c.fill();
  c.strokeStyle = st.fade(P.dim, open ? .5 : .28); c.lineWidth = 1; c.stroke();
};

C.header = function (c, key, w, open, gx, gy) {
  var st = this.st, P = st.PAL;
  var title = R_TITLE[key] || NAME[key] || key;
  c.font = 'bold 12px sans-serif'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillStyle = P.txt;
  c.fillText(title, PAD, TITLE_Y);
  var cx = w - PAD - BTN_R, cy = BTN_CY;
  c.beginPath(); c.arc(cx, cy, BTN_R, 0, 6.2832);
  c.fillStyle = open ? P.accent : st.fade(P.dim, .12); c.fill();
  c.strokeStyle = open ? P.accent : st.fade(P.dim, .45); c.lineWidth = 1; c.stroke();
  c.font = 'bold 10px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = open ? P.card : P.dim;
  c.fillText('?', cx, cy + .5);
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  this._btns.push({ key: key, x: gx + cx, y: gy + cy, r: BTN_R + 4 });
};

C.helpPanel = function (c, key, w) {
  var st = this.st, P = st.PAL, m = helpMetrics(c, key, w);
  var cy = m.y + m.pad, i, j;
  rrect(c, m.x, m.y, m.panelW, m.h, 8);
  c.fillStyle = P.card2; c.fill();
  c.strokeStyle = st.fade(P.dim, .35); c.lineWidth = 1; c.stroke();
  for (i = 0; i < m.blocks.length; i++) {
    var b = m.blocks[i];
    rrect(c, m.textX, cy, b.chipW, CHIP_H, 4);
    c.fillStyle = st.fade(P.accent, .16); c.fill();
    c.font = 'bold 9.5px sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillStyle = P.accent;
    c.fillText(b.label, m.textX + 5, cy + CHIP_H / 2 + .5);
    c.font = '10.5px sans-serif'; c.textBaseline = 'alphabetic'; c.fillStyle = P.txt;
    for (j = 0; j < b.lines.length; j++) {
      c.fillText(b.lines[j], j === 0 ? m.textX + b.chipW + CHIP_GAP : m.textX,
        cy + 11 + j * LINE_H);
    }
    cy += b.lines.length * LINE_H + CHIP_GAP;
  }
};

C.hit = function (x, y) {
  var b, dx, dy, i;
  for (i = 0; i < this._btns.length; i++) {
    b = this._btns[i]; dx = x - b.x; dy = y - b.y;
    if (Math.sqrt(dx * dx + dy * dy) <= b.r) return { type: 'help', key: b.key };
  }
  return null;
};

C.one = function (c, key, pose, w, h) {
  var st = this.st, P = st.PAL;
  var S = this.series(), isScrub = key === SCRUB_KEY, isKpOff = key === KP_OFFSET_KEY,
      isTrail = key === TRAIL_KEY, isRatio = key === MOTION_KEY, isRoll = key === ROLL_KEY,
      isPct = key === ANTI_DIVE_KEY, isGeo = isKpOff || isTrail,
      isMetric = isScrub || isGeo || isRatio || isRoll || isPct;
  var a = st.SPEC[key], yv = S.s[key];
  if (!S.t.length || (!isMetric && !a) || !yv) return;
  var x1 = w - PAD, y0 = 32, y1 = h - 50;
  var tx = Math.min.apply(null, S.t), tX = Math.max.apply(null, S.t);
  var band = isMetric ? null : [a.target_deg - a.tol_deg, a.target_deg + a.tol_deg];
  var ref = isScrub ? 0 : isKpOff ? st.kpOffset(st.AT_SPEC) : isTrail ? st.trail(st.AT_SPEC) :
            isRatio ? st.motionRatio(st.AT_SPEC) : isRoll ? st.rollCenter(st.AT_SPEC) :
            isPct ? 0 : a.target_deg;
  var lo = 1e9, hi = -1e9, bi, bv, i;
  for (i = 0; i < yv.length; i++) {
    var val = yv[i];
    if (val === null || val === undefined || !isFinite(val)) continue;
    if (val < lo) lo = val; if (val > hi) hi = val;
  }
  var base = st.baseSeries ? st.baseSeries() : null;
  if (base && base.s[key]) {
    for (bi = 0; bi < base.t.length; bi++) {
      bv = base.s[key][bi];
      if (bv === null || bv === undefined || !isFinite(bv)) continue;
      if (bv < lo) lo = bv; if (bv > hi) hi = bv;
    }
  }
  var fit = fitYRange(lo, hi);
  if (!fit || !(tX > tx)) return;
  lo = fit[0]; hi = fit[1];
  var fmtY = function (v) {
    return isScrub ? scrubTick(v) : isGeo || isRoll ? mmTick(v) :
      isRatio ? v.toFixed(2) : isPct ? pctTick(v) : v.toFixed(2) + '°';
  };
  var ticks = yTicks(lo, hi, ref, fmtY), yW = 0, yi;
  c.font = '9.5px sans-serif';
  for (yi = 0; yi < ticks.length; yi++) yW = Math.max(yW, c.measureText(ticks[yi].s).width);
  var x0 = PAD + Math.ceil(yW) + 5;
  if (x1 <= x0 + 24) return;
  var X = function (v) { return x0 + (v - tx) / (tX - tx) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - lo) / (hi - lo) * (y1 - y0); };

  var stock = st.STOCK || [-103.0, 102.0];
  var sLo = Math.max(tx, stock[0]), sHi = Math.min(tX, stock[1]);
  if (sHi > sLo) {
    c.fillStyle = st.fade(P.dim, .12);
    c.fillRect(X(sLo), y0, X(sHi) - X(sLo), y1 - y0);
  }
  if (!isMetric) {
    var byTop = Math.max(y0, Math.min(y1, Y(band[1])));
    var byBot = Math.max(y0, Math.min(y1, Y(band[0])));
    if (byBot > byTop + .01) {
      c.fillStyle = st.fade(P.accent, .15);
      c.fillRect(x0, byTop, x1 - x0, byBot - byTop);
    }
  }
  if (ref >= lo && ref <= hi) {
    c.setLineDash([4, 4]); c.strokeStyle = st.fade(P.accent, isMetric ? .7 : .85); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x0, Y(ref)); c.lineTo(x1, Y(ref)); c.stroke();
    c.setLineDash([]);
  }

  /* axes: left and bottom edge with short ticks, then labels right-aligned outside the plot */
  c.strokeStyle = st.fade(P.dim, .35); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0, y1); c.lineTo(x1, y1); c.stroke();
  for (yi = 0; yi < ticks.length; yi++) {
    var yy = Y(ticks[yi].v);
    c.beginPath(); c.moveTo(x0 - 3, yy); c.lineTo(x0, yy); c.stroke();
  }
  c.font = '9.5px sans-serif'; c.textAlign = 'right'; c.textBaseline = 'middle';
  for (yi = 0; yi < ticks.length; yi++) {
    c.fillStyle = ticks[yi].ref ? P.accent : st.fade(P.dim, .9);
    c.fillText(ticks[yi].s, x0 - 6, Y(ticks[yi].v));
  }
  c.textBaseline = 'alphabetic';

  c.font = '9.5px sans-serif';
  [[tx, 'left'], [0, 'center'], [tX, 'right']].forEach(function (v) {
    var xx = X(v[0]);
    c.beginPath(); c.moveTo(xx, y1); c.lineTo(xx, y1 + 4); c.stroke();
    c.textAlign = v[1];
    c.fillStyle = st.fade(P.dim, .9);
    c.fillText((v[0] > 0 ? '+' : '') + v[0].toFixed(0) + (v[1] === 'right' ? ' mm' : ''),
      xx, y1 + 12);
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

  c.save();
  c.beginPath(); c.rect(x0, y0, x1 - x0, y1 - y0); c.clip();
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
  c.strokeStyle = P.accent; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();
  c.restore();

  var cur = isMetric ? st.metricValue(key, pose, false) : pose[key.slice(0, -4)];
  var cx = X(pose.travel - st.FAC), cy = Y(cur);
  if (isRoll) cy = Math.max(y0, Math.min(y1, cy));
  c.setLineDash([2, 3]); c.strokeStyle = st.fade(P.dim, .55); c.lineWidth = 1;
  c.beginPath(); c.moveTo(cx, y0); c.lineTo(cx, y1); c.stroke(); c.setLineDash([]);
  c.beginPath(); c.arc(cx, cy, 4, 0, 6.2832);
  c.fillStyle = P.accent; c.fill();
  c.strokeStyle = P.card; c.lineWidth = 1.6; c.stroke();

  c.font = 'bold 10.5px sans-serif'; c.textBaseline = 'alphabetic';
  if (isScrub) {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(scrubText(cur), x0, h - 21);
    c.textAlign = 'right'; c.fillStyle = P.accent;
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
  } else if (isRoll) {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(metricText(cur), x0, h - 21);
    c.textAlign = 'right'; c.fillStyle = P.accent;
    c.fillText('离地高度', x1, h - 21);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('虚线=原厂高度', x0, h - 8);
  } else if (isRatio) {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(cur.toFixed(2), x0, h - 21);
    c.textAlign = 'right'; c.fillStyle = P.accent;
    c.fillText('车轮/减振器', x1, h - 21);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('虚线=原厂高度', x0, h - 8);
  } else if (isPct) {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(pctText(cur), x0, h - 21);
    c.textAlign = 'right'; c.fillStyle = P.accent;
    c.fillText('刹车抗点头', x1, h - 21);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('零线=无抗点头', x0, h - 8);
  } else {
    var d = cur - a.target_deg, inTol = Math.abs(d) <= a.tol_deg + 1e-9;
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(cur.toFixed(2) + '°', x0, h - 21);
    c.textAlign = 'right'; c.fillStyle = inTol ? P.good : P.bad;
    c.fillText('偏差 ' + (a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°'), x1, h - 21);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('标准 ' + specText(a), x0, h - 8);
  }
};

/* ------------------------------------------------------------------ rear */

C.rearOne = function (c, key, pose, w, h) {
  var st = this.st, P = st.PAL;
  var S = this.rearSeries(), series, cols, i, j;
  var isDisp = key === 'lateral' || key === 'longitudinal';
  var isAs = key === ANTI_SQUAT_KEY, isHeave = isDisp || isAs;
  var xs = isHeave ? S.t : S.d;
  var diff = pose.travelL - pose.travelR, mean = (pose.travelL + pose.travelR) / 2;
  var heavePose = isHeave ? st.axle.solve(mean, mean) : pose;
  if (key === 'camber') {
    series = [S.s.camberL, S.s.camberR]; cols = [P.accent, P.alt];
  } else if (key === 'lateral') {
    series = [S.s.lateral]; cols = [P.accent];
  } else if (key === 'longitudinal') {
    series = [S.s.longitudinal]; cols = [P.accent];
  } else if (isAs) {
    series = [S.s.antiSquat]; cols = [P.accent];
  } else {
    series = [S.s.thrust]; cols = [P.accent];
  }
  var x1 = w - PAD, y0 = 32, capH = key === 'camber' ? 60 : 50, y1 = h - capH;
  var a = isHeave ? null : (st.RSPEC || {})[key === 'camber' ? 'camber_deg' : 'thrust_deg'];
  var band = isHeave ? null : [a.target_deg - a.tol_deg, a.target_deg + a.tol_deg];
  var ref = isHeave ? 0 : a.target_deg;
  var lo = 1e9, hi = -1e9;
  for (i = 0; i < series.length; i++) for (j = 0; j < series[i].length; j++) {
    var v = series[i][j];
    if (!isFinite(v)) continue;
    if (v < lo) lo = v; if (v > hi) hi = v;
  }
  var fit = fitYRange(lo, hi);
  if (!fit) return;
  lo = fit[0]; hi = fit[1];
  var fmtY = function (v) {
    return isDisp ? mmTick(v) : isAs ? pctTick(v) : v.toFixed(2) + '°';
  };
  var ticks = yTicks(lo, hi, ref, fmtY), yW = 0, yi;
  c.font = '9.5px sans-serif';
  for (yi = 0; yi < ticks.length; yi++) yW = Math.max(yW, c.measureText(ticks[yi].s).width);
  var x0 = PAD + Math.ceil(yW) + 5;
  if (x1 <= x0 + 24) return;
  var X = function (v) { return x0 + (v - xs[0]) / (xs[xs.length - 1] - xs[0]) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - lo) / (hi - lo) * (y1 - y0); };

  /* Original travel range: pure-heave charts use the travel axis; roll charts sweep
     tL = diff/2, tR = -diff/2, so both wheels stay inside the range up to |diff| = 2 * upper. */
  var rstock = st.RSTOCK || [-110.4, 106.6];
  var stockX = isHeave ? rstock :
    [Math.max(2 * rstock[0], -2 * rstock[1]), Math.min(2 * rstock[1], -2 * rstock[0])];
  var sxLo = Math.max(xs[0], stockX[0]), sxHi = Math.min(xs[xs.length - 1], stockX[1]);
  if (sxHi > sxLo) {
    c.fillStyle = st.fade(P.dim, .12);
    c.fillRect(X(sxLo), y0, X(sxHi) - X(sxLo), y1 - y0);
  }
  if (!isHeave) {
    var byTop = Math.max(y0, Math.min(y1, Y(band[1])));
    var byBot = Math.max(y0, Math.min(y1, Y(band[0])));
    if (byBot > byTop + .01) {
      c.fillStyle = st.fade(P.accent, .15);
      c.fillRect(x0, byTop, x1 - x0, byBot - byTop);
    }
  }
  if (ref >= lo && ref <= hi) {
    c.setLineDash([4, 4]); c.strokeStyle = st.fade(P.accent, .85); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x0, Y(ref)); c.lineTo(x1, Y(ref)); c.stroke();
    c.setLineDash([]);
  }

  c.strokeStyle = st.fade(P.dim, .35); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0, y1); c.lineTo(x1, y1); c.stroke();
  for (yi = 0; yi < ticks.length; yi++) {
    var yy = Y(ticks[yi].v);
    c.beginPath(); c.moveTo(x0 - 3, yy); c.lineTo(x0, yy); c.stroke();
  }
  c.font = '9.5px sans-serif'; c.textAlign = 'right'; c.textBaseline = 'middle';
  for (yi = 0; yi < ticks.length; yi++) {
    c.fillStyle = ticks[yi].ref ? P.accent : st.fade(P.dim, .9);
    c.fillText(ticks[yi].s, x0 - 6, Y(ticks[yi].v));
  }
  c.textBaseline = 'alphabetic';

  [[xs[0], 'left'], [0, 'center'], [xs[xs.length - 1], 'right']].forEach(function (v) {
    var xx = X(v[0]);
    c.beginPath(); c.moveTo(xx, y1); c.lineTo(xx, y1 + 4); c.stroke();
    c.textAlign = v[1];
    c.fillStyle = st.fade(P.dim, .9);
    c.fillText((v[0] > 0 ? '+' : '') + v[0].toFixed(0) + (v[1] === 'right' ? ' mm' : ''),
      xx, y1 + 12);
  });
  c.textAlign = 'center';
  c.fillStyle = st.fade(P.dim, .6);
  if (isHeave) {
    c.fillText('后桥整体压缩行程', X(0), y0 + 6);
  } else {
    c.fillText('右高', X(-100), y0 + 6);
    c.fillText('左高', X(100), y0 + 6);
  }
  c.strokeStyle = st.fade(P.dim, .35); c.lineWidth = 1;
  c.beginPath(); c.moveTo(X(0), y0); c.lineTo(X(0), y1); c.stroke();

  for (i = 0; i < series.length; i++) {
    c.beginPath();
    for (j = 0; j < series[i].length; j++) {
      j ? c.lineTo(X(xs[j]), Y(series[i][j])) : c.moveTo(X(xs[j]), Y(series[i][j]));
    }
    c.strokeStyle = cols[i]; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();
  }

  var cx = X(isHeave ? mean : diff);
  c.setLineDash([2, 3]); c.strokeStyle = st.fade(P.dim, .55); c.lineWidth = 1;
  c.beginPath(); c.moveTo(cx, y0); c.lineTo(cx, y1); c.stroke(); c.setLineDash([]);
  var cur = key === 'camber' ? [pose.camberL, pose.camberR] :
            key === 'lateral' ? [heavePose.d[1]] :
            key === 'longitudinal' ? [heavePose.d[0]] :
            isAs ? [st.rearAntiSquat(heavePose)] : [pose.thrust];
  for (i = 0; i < cur.length; i++) {
    c.beginPath(); c.arc(cx, Y(cur[i]), 4, 0, 6.2832);
    c.fillStyle = cols[i]; c.fill();
    c.strokeStyle = P.card; c.lineWidth = 1.6; c.stroke();
  }

  c.textBaseline = 'alphabetic'; c.font = 'bold 10.5px sans-serif';
  if (key === 'camber') {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText('左 ' + pose.camberL.toFixed(2) + '°', x0, h - 34);
    c.textAlign = 'right'; c.fillText('右 ' + pose.camberR.toFixed(2) + '°', x1, h - 34);
    c.textAlign = 'left'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('标准 ' + specText(a) + ' · 轮高差 ' + signed(diff, 1) + ' mm', x0, h - 22);
    c.textAlign = 'right'; c.font = 'bold 10.5px sans-serif';
    c.fillStyle = alignOk(a, pose.camberL) && alignOk(a, pose.camberR) ? P.good : P.bad;
    c.fillText('偏差 ' + alignDelta(a, pose.camberL) + ' / ' + alignDelta(a, pose.camberR),
      x1, h - 10);
  } else if (isDisp) {
    var dv = key === 'lateral' ? heavePose.d[1] : heavePose.d[0];
    var dw = key === 'lateral' ? rearLateralWord(dv) : rearLongWord(dv);
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(dispText(dv), x0, h - 21);
    c.textAlign = 'right'; c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('（' + dw + '）', x1, h - 21);
    c.textAlign = 'left'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText((key === 'lateral' ? '右移为正' : '后移为正') + ' · 零线=原厂', x0, h - 8);
  } else if (isAs) {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(pctText(cur[0]), x0, h - 21);
    c.textAlign = 'right'; c.font = '9.5px sans-serif'; c.fillStyle = P.accent;
    c.fillText('加速抗下蹲', x1, h - 21);
    c.textAlign = 'left'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('零线=无抗下蹲', x0, h - 8);
  } else {
    c.textAlign = 'left'; c.fillStyle = P.txt;
    c.fillText(pose.thrust.toFixed(2) + '°', x0, h - 21);
    c.textAlign = 'right'; c.font = '9.5px sans-serif';
    c.fillStyle = alignOk(a, pose.thrust) ? P.good : P.bad;
    c.fillText('偏差 ' + alignDelta(a, pose.thrust), x1, h - 21);
    c.textAlign = 'left'; c.fillStyle = st.fade(P.dim, .9);
    c.fillText('标准 ' + specText(a), x0, h - 8);
  }
};

var API = { Charts: Charts, CURVES: CURVES, VIEW_CURVES: VIEW_CURVES, NAME: NAME, HELP: HELP,
            keysFor: keysFor, baseHeight: baseHeight };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.ChartsModule = API;
})(typeof window !== 'undefined' ? window : this);
