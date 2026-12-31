(function (root) {
'use strict';
/* 单图表面板引擎：图表分析页一次只画一张图。
 *
 * 坐标轴按新版式约定：Y 轴 = 车轮行程（向上压缩、向下拉伸、0 为静态），X 轴 = 参数值。
 * 原厂曲线是实线（accent）；改装曲线是虚线（alt），并沿 Y 平移 staticRel，使改装后静态
 * 位置与原厂静态 0 对齐，两条曲线因此按「相对各自静态位置的行程」比较。
 * 高亮：改装曲线上实心点、原厂曲线上空心点，旁边签出差值；无改装时只亮原厂曲线上的实心点。
 *
 * 引擎的 series() 只负责把参数随行程的曲线和原厂安装位曲线算出来；Gain 增益由行程序列求得：
 * 取当前车轮行程下的参数值减去车轮行程 0 点的参数值（原厂曲线以原厂静态 0 为基准；升高或
 * 降低后，改装曲线以改装后的静态位置 staticRel 为基准），不回到求解器里改公式。
 */
var signed = function (v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d); };

/* 侧倾中心高度增益、阿克曼率与后悬架左右车轮外倾角暂时从视角列表里隐藏（定义与说明保留）。 */
var VIEW_CURVES = {
  front: ['sai_deg', 'sai_gain', 'camber_deg', 'camber_gain', 'kp_offset_mm', 'scrub_mm',
          'motion_ratio', 'roll_center_mm'],
  side: ['caster_deg', 'caster_gain', 'trail_mm', 'long_scrub_mm', 'anti_dive_pct'],
  top: ['toe_deg', 'toe_gain']
};
var REAR_VIEW_CURVES = {
  front: ['rear_lateral'],
  side: ['rear_longitudinal', 'anti_squat_pct'],
  top: ['rear_thrust']
};

var KIND = {
  deg: { unit: '°', dec: 2 },
  mm: { unit: 'mm', dec: 1 },
  ratio: { unit: '', dec: 2 },
  pct: { unit: '%', dec: 1 }
};

var CHARTS = {
  sai_deg: { name: '主销内倾', src: 'sai_deg', kind: 'deg', band: 'sai_deg', delta: '内倾差' },
  sai_gain: { name: '主销内倾角增益', src: 'sai_deg', gain: true, kind: 'deg', delta: '内倾差' },
  camber_deg: { name: '前轮外倾', src: 'camber_deg', kind: 'deg', band: 'camber_deg', delta: '外倾差' },
  camber_gain: { name: '前轮外倾角增益', src: 'camber_deg', gain: true, kind: 'deg', delta: '外倾差' },
  kp_offset_mm: { name: '主销偏距', src: 'kp_offset_mm', kind: 'mm', delta: '偏距差' },
  scrub_mm: { name: '横向位移量', src: 'scrub_mm', kind: 'mm', zero: true, delta: '横移差' },
  motion_ratio: { name: '瞬时压缩比', src: 'motion_ratio', kind: 'ratio', delta: '压缩比差' },
  roll_center_mm: { name: '侧倾中心高度', src: 'roll_center_mm', kind: 'mm', delta: '侧倾中心差' },
  roll_gain: { name: '侧倾中心高度增益', src: 'roll_center_mm', gain: true, kind: 'mm',
               delta: '侧倾中心差' },
  caster_deg: { name: '主销后倾', src: 'caster_deg', kind: 'deg', band: 'caster_deg', delta: '后倾差' },
  caster_gain: { name: '主销后倾角增益', src: 'caster_deg', gain: true, kind: 'deg', delta: '后倾差' },
  trail_mm: { name: '主销拖距', src: 'trail_mm', kind: 'mm', delta: '拖距差' },
  long_scrub_mm: { name: '纵向位移量', src: 'long_scrub_mm', kind: 'mm', zero: true, delta: '纵移差' },
  anti_dive_pct: { name: '抗点头', src: 'anti_dive_pct', kind: 'pct', zero: true, delta: '抗点头差' },
  toe_deg: { name: '前束', src: 'toe_deg', kind: 'deg', band: 'toe_deg', delta: '前束差' },
  toe_gain: { name: '前束角增益', src: 'toe_deg', gain: true, kind: 'deg', delta: '前束差' },
  ackermann_pct: { name: '阿克曼率', kind: 'pct', placeholder: true },

  rear_camber: { name: '左右车轮外倾角', rear: 'roll', rsrc: 'camber', kind: 'deg',
                 band: 'camber_deg', delta: '外倾差' },
  rear_lateral: { name: '后桥横向位移', rear: 'heave', rsrc: 'lateral', kind: 'mm',
                  zero: true, delta: '横移差' },
  rear_longitudinal: { name: '后桥纵向位移', rear: 'heave', rsrc: 'longitudinal', kind: 'mm',
                       zero: true, delta: '纵移差' },
  anti_squat_pct: { name: '抗抬头', rear: 'heave', rsrc: 'antiSquat', kind: 'pct',
                    zero: true, delta: '抗抬头差' },
  rear_thrust: { name: '后桥推进角', rear: 'roll', rsrc: 'thrust', kind: 'deg',
                 band: 'thrust_deg', delta: '推进角差' }
};

var NAME = {};
(function () {
  for (var k in CHARTS) if (CHARTS.hasOwnProperty(k)) NAME[k] = CHARTS[k].name;
})();

/* 15 条沿用旧版文案；Gain 类（增益）、纵向位移、阿克曼占位文案为本次起草，待审。 */
var HELP = {
  sai_deg: {
    intro: '主销内倾是前视方向主销轴线与铅垂线的夹角，轴线上端向车内倾斜；它提供回正力矩并减轻转向时车身抬升。',
    high: '转向变重、回正过猛，低速打方向时轮胎内侧刮擦和车身抬升更明显，胎面内侧肩部偏磨。',
    low: '回正力不足，直线行驶容易发飘、路感变弱，制动或过坎时方向稳定性下降。'
  },
  sai_gain: {
    intro: '主销内倾角增益表示当前车轮行程下的主销内倾相对车轮行程 0 点的变化量（单位 °）；原厂曲线以原厂静态位置为基准，升高或降低后以改装后的静态位置为 0 点。',
    high: '增益绝对值过大：车轮跳动时主销内倾相对零位变化剧烈，回正力和方向盘手感随路面起伏明显变化，过坎时方向容易发紧或被拉起，动态定位不稳定。',
    low: '增益接近 0：主销内倾随行程几乎不变，动态回正特性平稳；若符号在行程中反转，说明内倾在某一高度附近拐弯，需结合内倾实际值一起看。'
  },
  caster_deg: {
    intro: '主销后倾是侧视方向主销轴线与铅垂线的夹角，轴线上端向后倾斜；正后倾角通过拖距产生回正力矩。',
    high: '转向沉重、入弯反应迟钝，方向盘回正过强，过坎时打手感明显，前轮胎肩磨损加快。',
    low: '直线稳定性变差、方向盘发飘，回正变慢，高速或侧风下容易跑偏。'
  },
  caster_gain: {
    intro: '主销后倾角增益表示当前车轮行程下的主销后倾相对车轮行程 0 点的变化量（单位 °）；原厂曲线以原厂静态位置为基准，升高或降低后以改装后的静态位置为 0 点。',
    high: '增益绝对值过大：车轮压缩时后倾角相对零位快速增大，转向变沉、回正过强，制动点头时方向手感突变，前后轴响应不线性。',
    low: '增益接近 0：后倾随行程几乎不变，回正力稳定；若行程两端后倾明显下降，高速直线稳定性仍会变差。'
  },
  camber_deg: {
    intro: '前轮外倾是前视方向车轮中心面与铅垂线的夹角，上端向车内为负外倾；适当负外倾可补偿弯道侧倾。',
    high: '外倾角过大（向正外倾方向偏太多）：胎面外侧肩部偏磨，直线抓地与制动稳定性下降，转向变轻发飘。',
    low: '外倾角过小（负外倾太大）：胎面内侧肩部偏磨，直线加速和制动时接地面积减小。'
  },
  camber_gain: {
    intro: '前轮外倾角增益表示当前车轮行程下的前轮外倾相对车轮行程 0 点的变化量（单位 °）；原厂曲线以原厂静态位置为基准，升高或降低后以改装后的静态位置为 0 点。',
    high: '增益绝对值过大：压缩时外倾相对零位变化剧烈，弯道中轮胎接地角度随侧倾波动，胎肩偏磨、抓地不稳，直行过坎也会感到方向发飘。',
    low: '增益接近 0：外倾随行程几乎不变，接地角度稳定；仍需结合极限行程下的外倾值判断，避免压缩到底时外倾不足。'
  },
  toe_deg: {
    intro: '前轮前束是俯视方向两前轮前端比后端内收的量，少量前束可抵消行驶中车轮外张的趋势。',
    high: '前束过大（内束太多）：直线行驶轮胎外侧刮擦、转向变钝，胎肩羽毛状偏磨，油耗和胎噪上升。',
    low: '前束过小或变成前束负值（外张）：直线发飘、方向敏感，过坎或制动时易跑偏，胎面内侧磨损。'
  },
  toe_gain: {
    intro: '前束角增益表示当前车轮行程下的前轮前束相对车轮行程 0 点的变化量（单位 °）；原厂曲线以原厂静态位置为基准，升高或降低后以改装后的静态位置为 0 点。',
    high: '增益绝对值过大：车轮跳动时前束相对零位快速变化，直线行驶方向敏感、容易跑偏，过坎打手，轮胎出现羽毛状偏磨。',
    low: '增益接近 0：跳动时前束稳定，方向感更沉稳；若压缩时前束不随行程补偿，弯道外侧轮胎的侧偏磨损仍可能增加。'
  },
  scrub_mm: {
    intro: '横向位移（Scrub）是车轮上下跳动时轮胎接地点的横向移动量；以原厂高度为零位，向外为正、向内为负。',
    high: '向外移动过大：跳动时轮胎横向滑擦明显，过坎方向发拽、胎面偏磨，车身横向不稳。',
    low: '向内移动过大（负值过大）：同样会增加接地点的横向刮擦与胎面偏磨，制动或过坎时方向盘易被带动。'
  },
  long_scrub_mm: {
    intro: '纵向位移量（Scrub longitudinal）是车轮上下跳动时轮胎接地点在车辆纵向（前后）的移动量；以原厂高度为零位，后移为正、前移为负。',
    high: '后移过大：跳动时轮胎纵向滑擦明显，制动或过坎时前轮会被向后拽，方向发飘并伴随胎面纵向刮磨。',
    low: '前移过大（负值过大）：同样增加接地点纵向刮擦与胎面偏磨，过坎时冲击更直接，制动稳定性下降。'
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
  roll_gain: {
    intro: '侧倾中心高度增益表示当前车轮行程下的侧倾中心高度相对车轮行程 0 点的变化量（单位 mm）；原厂曲线以原厂静态位置为基准，升高或降低后以改装后的静态位置为 0 点。',
    high: '增益绝对值过大：车轮跳动时侧倾中心高度相对零位急剧变化，车身侧倾响应不线性，过弯或单侧起伏时路感突变、容易突然失去支撑感。',
    low: '增益接近 0：侧倾中心高度随行程稳定，车身侧倾线性可控；若增益虽小但高度本身过低，侧倾力臂过大仍需关注。'
  },
  anti_dive_pct: {
    intro: 'Anti-Dive（刹车抗点头）由侧视图中上下控制臂安装轴线交点（侧视瞬心）到前轮接地点的连线估算，表示制动时几何抵抗车头下沉的比例；按 100% 前轴制动力、轴距约 2750 mm、质心高度约 800 mm 计算，正值抑制点头，0% 表示不提供几何抗点头。',
    high: '抗点头率过高（尤其接近或超过 100%）：制动时前悬几乎不下沉甚至向上顶起，车头冲击感硬、路面跟随变差，前轮载荷变化不线性，弯中制动容易发飘或跑偏。',
    low: '抗点头率过低：制动时车头明显下沉，前悬压缩行程被大量占用，主销后倾和外倾变化增大，转向发沉、车尾易抬，制动距离和稳定性变差。'
  },
  ackermann_pct: {
    intro: '阿克曼率描述转弯时内外前轮转角差与理想阿克曼几何的接近程度；当前模型转向角固定、未含转向拉杆与齿条几何，因此本项为占位，暂不计算。',
    high: '阿克曼率过高：低速转弯时内轮拖滑明显，轮胎磨损加快；高速时车头响应偏钝。',
    low: '阿克曼率过低（接近平行转向）：低速转弯半径偏大、内轮外侧刮擦，轮胎偏磨加剧。'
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

var HELP_FOR = {
  rear_camber: 'camber', rear_lateral: 'lateral', rear_longitudinal: 'longitudinal',
  rear_thrust: 'thrust'
};
function helpFor(key) { return HELP[HELP_FOR[key] || key] || null; }

function keysFor(susp, view) {
  var map = susp === 'rear' ? REAR_VIEW_CURVES : VIEW_CURVES;
  return (map[view] || []).slice();
}
function nameOf(key) { return CHARTS[key] ? CHARTS[key].name : key; }

/* --------------------------------------------------------------- scale bits */

function niceStep(raw) {
  if (!(raw > 0)) return 1;
  var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
  var f = raw / p;
  var m = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return m * p;
}
function stepDecimals(step) {
  if (!(step > 0)) return 0;
  var d = 0, s = step;
  while (Math.abs(s - Math.round(s)) > 1e-9 && d < 6) { s *= 10; d++; }
  return d;
}
function ticks(lo, hi, step) {
  var out = [], i0 = Math.ceil(lo / step - 1e-9), i1 = Math.floor(hi / step + 1e-9), i;
  for (i = i0; i <= i1 && out.length < 40; i++) {
    var v = i * step;
    out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  }
  return out;
}
function plain(v, dec) {
  var s = Math.abs(v).toFixed(dec);
  return (v < 0 ? '−' : '') + s;
}
function travelLabel(v) {
  if (Math.abs(v) < 1e-6) return '0';
  return (v > 0 ? '+' : '−') + Math.abs(v).toFixed(0);
}
function interp(t, v, x) {
  var n = t.length, lo, hi, mid;
  if (!n) return NaN;
  if (x <= t[0]) return v[0];
  if (x >= t[n - 1]) return v[n - 1];
  lo = 0; hi = n - 1;
  while (hi - lo > 1) {
    mid = (lo + hi) >> 1;
    if (t[mid] <= x) lo = mid; else hi = mid;
  }
  var span = t[hi] - t[lo];
  if (Math.abs(span) < 1e-12) return v[lo];
  return v[lo] + (v[hi] - v[lo]) * (x - t[lo]) / span;
}
/** 增益：当前车轮行程下的参数值减去车轮行程 0 点（base）的参数值。 */
function deltaSeries(t, v, base) {
  var n = t.length, ref = interp(t, v, base), out = [], i;
  for (i = 0; i < n; i++) out.push(isFinite(ref) && isFinite(v[i]) ? v[i] - ref : NaN);
  return out;
}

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

/* ------------------------------------------------------------------- Plots */

function Plots(st) {
  this.st = st;
  this._RSER = null;
}

var PL = Plots.prototype;

/** Rear curves: roll sweeps tL = d/2, tR = -d/2 (the wheel-difference axis); heave sweeps
    tL = tR = t over the factory travel limits. Cached: rear geometry never changes with the
    front arm adjustments. */
PL.rearSeries = function () {
  if (this._RSER) return this._RSER;
  var st = this.st, axle = st.axle, RSTOCK = st.RSTOCK || [-110.4, 106.6];
  var RANGE = st.RANGE || [-200, 200], n = 81;
  var r = { d: [], t: [], camber: [], camberR: [], thrust: [], lateral: [], longitudinal: [],
            antiSquat: [] };
  var dLo = Math.max(2 * RANGE[0], -2 * RANGE[1]), dHi = Math.min(2 * RANGE[1], -2 * RANGE[0]);
  var i, p;
  for (i = 0; i < n; i++) {
    var d = dLo + (dHi - dLo) * i / (n - 1);
    p = axle.solve(d / 2, -d / 2);
    r.d.push(d);
    r.camber.push(p.camberL); r.camberR.push(p.camberR);
    r.thrust.push(p.thrust);
  }
  for (i = 0; i < n; i++) {
    var t = RSTOCK[0] + (RSTOCK[1] - RSTOCK[0]) * i / (n - 1);
    p = axle.solve(t, t);
    r.t.push(t);
    r.lateral.push(p.d[1]); r.longitudinal.push(p.d[0]);
    r.antiSquat.push(st.rearAntiSquat(p));
  }
  return (this._RSER = r);
};

/** Front chart data: one factory curve, plus the shifted modified curve only when something moved. */
PL.frontData = function (def, pose) {
  var st = this.st, P = st.PAL;
  var S = st.series();
  var adj = st.adjShifted();
  var fac = adj ? (st.baseSeries() || S) : S;
  var staticRel = st.staticRel || 0;
  var fv = def.gain ? deltaSeries(fac.t, fac.s[def.src], 0) : fac.s[def.src];
  var mv = def.gain ? deltaSeries(S.t, S.s[def.src], staticRel) : S.s[def.src];
  var hasMod = Math.abs(staticRel) > 1e-6 || adj;
  var curves = [{ xs: fv, ys: fac.t, yShift: 0, col: P.accent, dash: false, w: 2 }];
  if (hasMod) {
    curves.push({ xs: mv, ys: S.t, yShift: staticRel, col: P.alt, dash: true, w: 1.8 });
  }
  var band = null;
  if (def.band && st.SPEC && st.SPEC[def.band]) {
    var a = st.SPEC[def.band];
    band = { lo: a.target_deg - a.tol_deg, hi: a.target_deg + a.tol_deg, target: a.target_deg };
  }
  var m = pose.travel - st.FAC;
  var yCur = hasMod ? m - staticRel : m;
  var modVal = interp(S.t, mv, m);
  var facVal = interp(fac.t, fv, yCur);
  var yInFac = yCur >= fac.t[0] - 1e-6 && yCur <= fac.t[fac.t.length - 1] + 1e-6;
  var hl = [], delta = null;
  if (hasMod) {
    hl.push({ x: modVal, y: yCur, col: P.alt, hollow: false });
    if (yInFac && isFinite(facVal)) {
      hl.push({ x: facVal, y: yCur, col: P.accent, hollow: true });
      delta = { value: modVal - facVal };
    }
  } else {
    hl.push({ x: modVal, y: yCur, col: P.accent, hollow: false });
  }
  return { curves: curves, band: band, highlights: hl, delta: delta };
};

PL.rearData = function (def, pose) {
  var st = this.st, P = st.PAL, RS = this.rearSeries();
  var staticRel = st.staticRel || 0;
  var hasMod = Math.abs(staticRel) > 1e-6;
  var curves, band = null, hl = [], delta = null, i;
  if (def.rear === 'roll') {
    var isCam = def.rsrc === 'camber';
    var ls = isCam ? [RS.camber, RS.camberR] : [RS.thrust];
    var cols = isCam ? [P.accent, P.alt] : [P.accent];
    curves = [];
    for (i = 0; i < ls.length; i++) {
      curves.push({ xs: ls[i], ys: RS.d, yShift: 0, col: cols[i], dash: false, w: 2 });
    }
    if (def.band && st.RSPEC && st.RSPEC[def.band]) {
      var a = st.RSPEC[def.band];
      band = { lo: a.target_deg - a.tol_deg, hi: a.target_deg + a.tol_deg, target: a.target_deg };
    }
    var d = pose.travelL - pose.travelR;
    var vs = isCam ? [pose.camberL, pose.camberR] : [pose.thrust];
    for (i = 0; i < vs.length; i++) {
      hl.push({ x: vs[i], y: d, col: cols[i], hollow: false });
    }
  } else {
    var vals = RS[def.rsrc];
    curves = [{ xs: vals, ys: RS.t, yShift: 0, col: P.accent, dash: false, w: 2 }];
    if (hasMod) {
      curves.push({ xs: vals, ys: RS.t, yShift: staticRel, col: P.alt, dash: true, w: 1.8 });
    }
    var m = (pose.travelL + pose.travelR) / 2;
    var yCur = hasMod ? m - staticRel : m;
    var modVal = interp(RS.t, vals, m);
    var yIn = yCur >= RS.t[0] - 1e-6 && yCur <= RS.t[RS.t.length - 1] + 1e-6;
    if (hasMod) {
      hl.push({ x: modVal, y: yCur, col: P.alt, hollow: false });
      if (yIn) {
        var facVal = interp(RS.t, vals, yCur);
        if (isFinite(facVal)) {
          hl.push({ x: facVal, y: yCur, col: P.accent, hollow: true });
          delta = { value: modVal - facVal };
        }
      }
    } else {
      hl.push({ x: modVal, y: yCur, col: P.accent, hollow: false });
    }
  }
  return { curves: curves, band: band, highlights: hl, delta: delta };
};

PL.data = function (key, pose) {
  var def = CHARTS[key];
  if (!def || def.placeholder) return null;
  return (def.rear ? this.rearData(def, pose) : this.frontData(def, pose));
};

/** Draw one chart across the whole canvas cell. */
PL.draw = function (cell, key) {
  var st = this.st, P = st.PAL, c = cell && cell.ctx, w = cell && cell.w, h = cell && cell.h;
  if (!c || !w || !h) return;
  c.clearRect(0, 0, w, h);
  rrect(c, .5, .5, w - 1, h - 1, 12);
  c.fillStyle = P.card2; c.fill();
  c.strokeStyle = st.fade(P.dim, .28); c.lineWidth = 1; c.stroke();
  var def = CHARTS[key];
  if (!def) return;
  if (def.placeholder) return this.placeholder(c, w, h);
  var pose = st.pose();
  if (!pose) return;
  var d = this.data(key, pose);
  if (!d || !d.curves.length) return;
  var kind = KIND[def.kind], i, j;

  /* X range: every finite curve sample plus the allowed band, padded 10%. */
  var xLo = 1e9, xHi = -1e9, yLo = 1e9, yHi = -1e9;
  for (i = 0; i < d.curves.length; i++) {
    var cv = d.curves[i], xs = cv.xs, ys = cv.ys, ys2 = cv.yShift;
    for (j = 0; j < xs.length; j++) {
      var xv = xs[j], yv = ys[j] - ys2;
      if (!isFinite(xv) || !isFinite(yv)) continue;
      if (xv < xLo) xLo = xv; if (xv > xHi) xHi = xv;
      if (yv < yLo) yLo = yv; if (yv > yHi) yHi = yv;
    }
  }
  if (d.band) {
    if (d.band.lo < xLo) xLo = d.band.lo;
    if (d.band.hi > xHi) xHi = d.band.hi;
  }
  if (!isFinite(xLo) || !isFinite(xHi) || !isFinite(yLo) || !isFinite(yHi)) return;
  if (!(xHi > xLo)) {
    var xh = Math.max(Math.abs(xLo) * .05, kind.dec ? Math.pow(10, -kind.dec) : .1);
    xLo -= xh; xHi += xh;
  }
  var xpad = (xHi - xLo) * .10;
  xLo -= xpad; xHi += xpad;
  if (yLo > 0) yLo = 0;                         // zero travel is always on the axis
  if (yHi < 0) yHi = 0;
  var ypad = Math.max((yHi - yLo) * .04, 2);
  yLo -= ypad; yHi += ypad;

  var x1 = w - 12, y0 = 12, y1 = h - 20;

  var xStep = niceStep((xHi - xLo) / Math.max(2, Math.floor((x1 - 40) / 62)));
  var xTicks = ticks(xLo, xHi, xStep);
  var xDec = stepDecimals(xStep);
  var yStep = niceStep((yHi - yLo) / 7);
  var yTicks = ticks(yLo, yHi, yStep);

  /* left axis: travel ticks are short signed integers */
  var yW = 0, tw;
  c.font = '9px sans-serif';
  for (i = 0; i < yTicks.length; i++) {
    tw = c.measureText(travelLabel(yTicks[i])).width;
    if (tw > yW) yW = tw;
  }
  var x0 = 12 + Math.ceil(yW) + 5;
  if (x1 <= x0 + 30) return;
  var X = function (v) { return x0 + (v - xLo) / (xHi - xLo) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - yLo) / (yHi - yLo) * (y1 - y0); };

  /* allowed band, then zero reference */
  if (d.band) {
    var bx0 = Math.max(x0, Math.min(x1, X(d.band.lo)));
    var bx1 = Math.max(x0, Math.min(x1, X(d.band.hi)));
    if (bx1 > bx0) {
      c.fillStyle = st.fade(P.accent, .14);
      c.fillRect(bx0, y0, bx1 - bx0, y1 - y0);
      c.setLineDash([3, 3]); c.strokeStyle = st.fade(P.accent, .5); c.lineWidth = 1;
      c.beginPath(); c.moveTo(X(d.band.target), y0); c.lineTo(X(d.band.target), y1); c.stroke();
      c.setLineDash([]);
    }
  }
  if (def.zero && xLo < 0 && xHi > 0) {
    c.setLineDash([2, 4]); c.strokeStyle = st.fade(P.dim, .5); c.lineWidth = 1;
    c.beginPath(); c.moveTo(X(0), y0); c.lineTo(X(0), y1); c.stroke();
    c.setLineDash([]);
  }

  /* axes */
  c.strokeStyle = st.fade(P.dim, .38); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0, y1); c.lineTo(x1, y1); c.stroke();
  c.textBaseline = 'middle'; c.font = '9px sans-serif'; c.textAlign = 'right';
  for (i = 0; i < yTicks.length; i++) {
    var yt = yTicks[i], yy = Y(yt);
    if (yy < y0 - .5 || yy > y1 + .5) continue;
    c.strokeStyle = st.fade(P.dim, .38); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x0 - 3, yy); c.lineTo(x0, yy); c.stroke();
    c.fillStyle = yt === 0 ? P.accent : st.fade(P.dim, .9);
    c.fillText(travelLabel(yt), x0 - 5, yy);
  }
  c.textBaseline = 'alphabetic'; c.textAlign = 'center';
  c.fillStyle = st.fade(P.dim, .9);
  for (i = 0; i < xTicks.length; i++) {
    var xt = xTicks[i], xx = X(xt);
    c.strokeStyle = st.fade(P.dim, .38); c.lineWidth = 1;
    c.beginPath(); c.moveTo(xx, y1); c.lineTo(xx, y1 + 4); c.stroke();
    if (i === 0 && xTicks.length > 1) c.textAlign = 'left';
    else if (i === xTicks.length - 1 && xTicks.length > 1) c.textAlign = 'right';
    else c.textAlign = 'center';
    c.fillText(plain(xt, xDec), xx, y1 + 13);
  }
  c.textAlign = 'right'; c.font = '8px sans-serif'; c.fillStyle = st.fade(P.dim, .75);
  if (kind.unit) c.fillText(kind.unit, x1, h - 3);

  /* direction hints inside the plot corner */
  c.textAlign = 'left'; c.font = '8.5px sans-serif'; c.fillStyle = st.fade(P.dim, .7);
  c.fillText('压缩', x0 + 4, y0 + 10);
  c.fillText('拉伸', x0 + 4, y1 - 4);

  /* zero travel line */
  if (yLo < 0 && yHi > 0) {
    c.setLineDash([3, 3]); c.strokeStyle = st.fade(P.dim, .35); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x0, Y(0)); c.lineTo(x1, Y(0)); c.stroke();
    c.setLineDash([]);
  }

  /* current travel cursor on the shared Y axis */
  if (d.highlights.length) {
    var hy = Y(Math.max(yLo, Math.min(yHi, d.highlights[0].y)));
    c.setLineDash([2, 3]); c.strokeStyle = st.fade(P.dim, .45); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x0, hy); c.lineTo(x1, hy); c.stroke();
    c.setLineDash([]);
  }

  /* curves */
  for (i = 0; i < d.curves.length; i++) {
    var cu = d.curves[i];
    c.beginPath();
    var started = false;
    for (j = 0; j < cu.xs.length; j++) {
      var xj = cu.xs[j], yj = cu.ys[j] - cu.yShift;
      if (!isFinite(xj) || !isFinite(yj)) continue;
      var px = Math.max(x0, Math.min(x1, X(xj)));
      var py = Math.max(y0, Math.min(y1, Y(yj)));
      if (!started) { c.moveTo(px, py); started = true; } else c.lineTo(px, py);
    }
    if (!started) continue;
    if (cu.dash) c.setLineDash([5, 4]);
    c.strokeStyle = cu.col; c.lineWidth = cu.w || 2; c.lineJoin = 'round';
    c.stroke();
    if (cu.dash) c.setLineDash([]);
  }

  /* highlight dots */
  for (i = 0; i < d.highlights.length; i++) {
    var hpt = d.highlights[i];
    if (!isFinite(hpt.x) || !isFinite(hpt.y)) continue;
    var dx = Math.max(x0 + 2, Math.min(x1 - 2, X(hpt.x)));
    var dy = Math.max(y0 + 2, Math.min(y1 - 2, Y(hpt.y)));
    c.beginPath(); c.arc(dx, dy, 4, 0, 6.2832);
    if (hpt.hollow) {
      c.fillStyle = P.card2; c.fill();
      c.strokeStyle = hpt.col; c.lineWidth = 1.8; c.stroke();
    } else {
      c.fillStyle = hpt.col; c.fill();
      c.strokeStyle = P.card; c.lineWidth = 1.4; c.stroke();
    }
  }

  /* delta tag next to the dots */
  if (d.delta && isFinite(d.delta.value)) {
    var txt = def.delta + ' ' + signed(d.delta.value, kind.dec) + kind.unit;
    var col = P.alt;
    c.font = 'bold 9.5px sans-serif';
    var tw2 = c.measureText(txt).width, chipW = Math.ceil(tw2) + 12, chipH = 16;
    var midX = 0, nHl = 0;
    for (i = 0; i < d.highlights.length; i++) {
      midX += Math.max(x0 + 2, Math.min(x1 - 2, X(d.highlights[i].x)));
      nHl++;
    }
    midX = nHl ? midX / nHl : x0 + 40;
    var hy0 = Y(Math.max(yLo, Math.min(yHi, d.highlights[0].y)));
    var cx = Math.max(x0 + 2, Math.min(x1 - chipW - 2, midX - chipW / 2));
    var cy = hy0 - 10 - chipH;
    if (cy < y0 + 2) cy = Math.min(y1 - chipH - 2, hy0 + 10);
    rrect(c, cx, cy, chipW, chipH, 6);
    c.fillStyle = st.fade(P.card, .94); c.fill();
    c.strokeStyle = st.fade(col, .55); c.lineWidth = 1; c.stroke();
    c.fillStyle = col; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(txt, cx + 6, cy + chipH / 2 + .5);
    c.textBaseline = 'alphabetic';
  }
};

PL.placeholder = function (c, w, h) {
  var st = this.st, P = st.PAL, cx = w / 2, cy = h / 2;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = 'bold 11px sans-serif'; c.fillStyle = st.fade(P.dim, .95);
  c.fillText('阿克曼率 · 占位', cx, cy - 16);
  c.font = '9.5px sans-serif'; c.fillStyle = st.fade(P.dim, .8);
  c.fillText('需要转向几何 / 齿条模型', cx, cy + 2);
  c.fillText('当前转向角固定，暂未计算', cx, cy + 17);
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
};

var API = { Plots: Plots, CHARTS: CHARTS, VIEW_CURVES: VIEW_CURVES,
            REAR_VIEW_CURVES: REAR_VIEW_CURVES, NAME: NAME, HELP: HELP,
            keysFor: keysFor, nameOf: nameOf, helpFor: helpFor };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.PlotsModule = API;
})(typeof window !== 'undefined' ? window : this);
