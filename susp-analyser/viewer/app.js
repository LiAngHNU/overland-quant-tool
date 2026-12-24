(function () {
'use strict';
var G = window.GEO, MESH = window.MESH, K = window.kin, M3D = window.M3D;
var GR = window.GEO_REAR, MR = window.MESH_REAR;
var app = document.getElementById('app');
if (!G || !window.Wishbone || !M3D || !MESH || !GR || !MR || !window.SolidAxle) {
  app.innerHTML = '<p style="padding:20px">缺少 geometry.js / kinematics.js / geometry_rear.js / ' +
    'kinematics_rear.js / meshes.js / meshes_rear.js / mesh3d.js，请先运行各 steps 目录下的导出脚本。</p>';
  return;
}

var ADJ = G.lca_adjust || null;
var FACTORY_SHIFT = ADJ ? { front: ADJ.front.current_mm, rear: ADJ.rear.current_mm } : null;
var UCA_RANGE = window.Wishbone.UCA_RANGE_MM || 20;
var LCA_RANGE = window.Wishbone.LCA_RANGE_MM || 20;
function makeWb(sf, sr, ucaOn, uf, ur) {
  return new window.Wishbone(G, ADJ ? { front: sf, rear: sr } : null,
    ucaOn ? { front: uf, rear: ur } : null);
}
var wb = ADJ ? makeWb(FACTORY_SHIFT.front, FACTORY_SHIFT.rear, false, 0, 0)
             : new window.Wishbone(G);
var wbBase = wb;                    // factory-mount solver, kept for the faint reference curve
var axle = new window.SolidAxle(GR);
var RANGE = GR.travel_range_mm, REF = GR.reference;
var FAC = G.factory_travel_mm, SPEC = G.align, R_SPEC = GR.align || {};
/* Factory wheel travel between the frame bump-stop contact and the droop limit set by the
   205 mm total stroke: +102.0 / -103.0 mm front; rear metal-to-metal at 403.6 mm gives
   +106.6 mm and -110.4 mm of droop from its 217 mm total. */
var STOCK = (G.original_travel_mm && G.original_travel_mm.range) || [-103.0, 102.0];
var RSTOCK = (GR.original_travel_mm && GR.original_travel_mm.range) || [-110.4, 106.6];
/* Anti-dive / anti-squat are quoted against a nominal CG height and the scanned wheelbase; the
   CG height is an estimate, not a scanned hardpoint, so the help text states the assumption. */
var CG_HEIGHT_MM = 800, RC_SPAN_MM = 400;
var WB_MM = (GR.reference && GR.reference.axle_centre && GR.reference.axle_centre[0]) || 2749.8;

/* The rail is a wheel-height scale, so its ends are the two limits that genuinely bind:
 *  - droop: the mechanism itself closes at about -106 mm (601 mm eye-to-eye) - the wishbone
 *    loop, not the damper;
 *  - bump: the lower arm meets the frame-mounted bump stop at +102.0 mm of wheel height
 *    (geometry.js bump_stop). The damper's own stack goes solid at 423.92 mm eye-to-eye, which
 *    is +225.7 mm - well outside the 205 mm total stroke, so it is only a backup.
 * Every height in between solves, which is what stops the drag stalling mid-gesture.
 * See mesh3d.js DAMPER for how the 423.92 comes out of the scanned parts. */
var Z_SPEC = G.spec_pose.wheel_centre[2];
var AT_SPEC = wb.solveWheelHeight(Z_SPEC) || wb.solve(0);
var AT_BASE = AT_SPEC;              // factory-mount pose at factory height, for the datum lines
function poseAtRel(r) { return wb.solveWheelHeight(Z_SPEC + r) || null; }

var W0 = wb.angleWindow(), EW = [wb.solve(W0[0]).travel - FAC, wb.solve(W0[1]).travel - FAC];
var MECH_DROP = Math.min(EW[0], EW[1]);               // the loop binds here
var BUMP_STOP = G.bump_stop ? G.bump_stop.rel_mm
  : (wb.solveShockLength(M3D.DAMPER.solid_mm) || AT_SPEC).travel - FAC;
var REL_DROP = MECH_DROP + .1, REL_BUMP = Math.max(BUMP_STOP - .1, STOCK[1]);
var AT_DROP = poseAtRel(REL_DROP), AT_BUMP = poseAtRel(REL_BUMP);
var LO_TH = Math.min(AT_DROP.theta, AT_BUMP.theta), HI_TH = Math.max(AT_DROP.theta, AT_BUMP.theta);

/* A lift kit raises the body, so relative to the chassis the wheel drops and the damper extends:
   the marked ride heights sit on the negative, droop side of the scale. */
var PRESETS = [0, 1.5, 2.0, 2.5, 3.0].map(function (inch) {
  return { rel: -inch * 25.4, label: inch ? inch.toFixed(1) + '″' : '原厂' };
});

var CURVES = [['sai_deg', '主销内倾'], ['caster_deg', '主销后倾'],
              ['camber_deg', '前轮外倾'], ['toe_deg', '前轮前束']];
var SCRUB_KEY = 'scrub_mm', KP_OFFSET_KEY = 'kp_offset_mm', TRAIL_KEY = 'trail_mm';
var MOTION_KEY = 'motion_ratio', ROLLCENTER_KEY = 'roll_center_mm';
var ANTI_DIVE_KEY = 'anti_dive_pct', ANTI_SQUAT_KEY = 'anti_squat_pct';
var EXTRA_KEYS = [SCRUB_KEY, KP_OFFSET_KEY, TRAIL_KEY, MOTION_KEY, ROLLCENTER_KEY, ANTI_DIVE_KEY];
var CURVE_NAME = {};
CURVES.forEach(function (c) { CURVE_NAME[c[0]] = c[1]; });
CURVE_NAME[SCRUB_KEY] = '横向位移';
CURVE_NAME[KP_OFFSET_KEY] = '主销偏距';
CURVE_NAME[TRAIL_KEY] = '主销拖距';
CURVE_NAME[MOTION_KEY] = '压缩比';
CURVE_NAME[ROLLCENTER_KEY] = '侧倾中心';
CURVE_NAME[ANTI_DIVE_KEY] = 'Anti-Dive';
CURVE_NAME[ANTI_SQUAT_KEY] = 'Anti-Squat';
var CURVE_HELP = {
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
function curveHelpHTML(key) {
  var h = CURVE_HELP[key];
  if (!h) return '';
  return '<p><em>介绍</em>' + h.intro + '</p>' +
         '<p><em>过大会怎样</em>' + h.high + '</p>' +
         '<p><em>过小会怎样</em>' + h.low + '</p>';
}
/* The bottom row charts the angles and distances the current view is actually looking at:
   前视 sees SAI, camber, scrub, kingpin offset, motion ratio and roll centre; 侧视 sees caster,
   trail and anti-dive. */
var VIEW_CURVES = { front: ['sai_deg', 'camber_deg', SCRUB_KEY, KP_OFFSET_KEY, MOTION_KEY, ROLLCENTER_KEY],
                    side: ['caster_deg', TRAIL_KEY, ANTI_DIVE_KEY],
                    top: ['toe_deg'], iso: ['sai_deg', 'camber_deg'] };
/* Per view: the direction the camera looks and what it calls up. 俯视 has to give up world +Z,
   since that is the axis it looks down, so the car's nose carries the top of the screen.
   三维 is a true orthographic 45° view: the camera sits off the front-left corner, 45° round in
   plan and 45° up, so depth and wheel travel read together. */
var S45 = Math.SQRT2 / 2;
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
var RAIL = parseInt(css('--rail'), 10) || 112;
var REAR_RAIL = 84;

var st = { susp: 'front', th: AT_SPEC.theta, view: 'front', zoom: 1, tL: 0, tR: 0,
           sf: FACTORY_SHIFT ? FACTORY_SHIFT.front : 0,
           sr: FACTORY_SHIFT ? FACTORY_SHIFT.rear : 0,
           lcaOn: false, ucaOn: false, uf: 0, ur: 0 };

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
  PAL.alt = css('--alt') || (light ? '#1556aa' : '#68b0ff');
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
var rasm = new M3D.RearAssembly(GR, MR, { cap: 60000 });
function repaintTheme() {
  readPal();
  asm.theme(PAL.metal, PAL.rubber, PAL.metal);
  rasm.theme(PAL.metal, PAL.rubber, PAL.metal);
}

/* ---------------------------------------------------------------- camera
 * 前视 looks rearward, so camber and the kingpin's tilt open up; 侧视 looks inboard and opens up
 * caster; 俯视 looks down the steering axis region from above, which is the only way toe shows at
 * all. The first two keep world +Z as screen up; the third makes the nose up instead. */
/* Grid footprint for the 三维 ground plane, rounded out to whole steps of 100 mm (200 mm once
   the span gets long) so the lines read as a scale rather than arbitrary strokes. */
function footBounds(x0, x1, y0, y1) {
  var span = Math.max(x1 - x0, y1 - y0), s = 100;
  while (span / s > 12) s *= 2;
  return { x0: Math.floor(x0 / s) * s, x1: Math.ceil(x1 / s) * s,
           y0: Math.floor(y0 / s) * s, y1: Math.ceil(y1 / s) * s, step: s };
}

var cam = null;
function fit(w, h) {
  if (st.susp === 'rear') return fitRear(w, h);
  var V = VIEWS[st.view] || VIEWS.front;
  var inset = parseInt(css('--inset'), 10) || 88;   /* the media query moves the panel, not this */
  var f = V.f, r = K.unit(K.cross(f, V.up)), u = K.cross(r, f);
  var area = { x: RAIL + 10, y: inset, w: w - RAIL - 22, h: h - inset - 30 };
  var lo = [1e9, 1e9], hi = [-1e9, -1e9], pts = [wb.uf, wb.ur, wb.lf, wb.lr, wb.su], i, k, a;
  var bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9;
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
    var pt = pts[i];
    var a2 = K.dot(pt, r), b2 = K.dot(pt, u);
    if (a2 < lo[0]) lo[0] = a2; if (a2 > hi[0]) hi[0] = a2;
    if (b2 < lo[1]) lo[1] = b2; if (b2 > hi[1]) hi[1] = b2;
    if (pt[0] < bx0) bx0 = pt[0]; if (pt[0] > bx1) bx1 = pt[0];
    if (pt[1] < by0) by0 = pt[1]; if (pt[1] > by1) by1 = pt[1];
  }
  cam = { right: r, up: u, fwd: f,
          target: K.add(K.mul(r, (lo[0] + hi[0]) / 2), K.mul(u, (lo[1] + hi[1]) / 2)),
          off: [0, 0, 0],
          px: Math.min(area.w / (hi[0] - lo[0]), area.h / (hi[1] - lo[1])) * .95 * st.zoom,
          cx: area.x + area.w / 2, cy: area.y + area.h / 2, area: area,
          foot: footBounds(bx0, bx1, by0, by1) };
}

/* The five-link's envelope over the whole travel square, plus the fixed chassis eyes, solved
   once: the camera only depends on the geometry, not on where the two wheels happen to sit. */
var RPTS = null;
function rearPoints() {
  if (RPTS) return RPTS;
  var pts = [], ts = [RANGE[0], 0, RANGE[1]], i, j, k, a;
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
          var t = k / 24 * 6.2832;
          pts.push(K.add(c0, K.add(K.mul(u1, R * Math.cos(t)), K.mul(u2, R * Math.sin(t)))));
        }
      }
    }
  }
  for (k in GR.chassis) pts.push(GR.chassis[k]);
  return (RPTS = pts);
}
function fitRear(w, h) {
  var V = REAR_VIEWS[st.view] || REAR_VIEWS.front;
  var inset = parseInt(css('--inset'), 10) || 88;
  var f = V.f, r = K.unit(K.cross(f, V.up)), u = K.cross(r, f);
  var area = { x: REAR_RAIL + 4, y: inset, w: w - 2 * (REAR_RAIL + 4), h: h - inset - 30 };
  var pts = rearPoints(), lo = [1e9, 1e9], hi = [-1e9, -1e9], i, a2, b2;
  for (i = 0; i < pts.length; i++) {
    a2 = K.dot(pts[i], r); b2 = K.dot(pts[i], u);
    if (a2 < lo[0]) lo[0] = a2; if (a2 > hi[0]) hi[0] = a2;
    if (b2 < lo[1]) lo[1] = b2; if (b2 > hi[1]) hi[1] = b2;
  }
  var f0 = axle.solve(0, 0), fR = MR.wheel.tyre_radius_mm * 1.02, fhw = MR.wheel.section_width_mm / 2 + 30;
  var fx0 = Math.min(f0.wheelL[0], f0.wheelR[0]) - fR, fx1 = Math.max(f0.wheelL[0], f0.wheelR[0]) + fR;
  var fy0 = Math.min(f0.wheelL[1], f0.wheelR[1]) - fhw, fy1 = Math.max(f0.wheelL[1], f0.wheelR[1]) + fhw;
  cam = { right: r, up: u, fwd: f,
          target: K.add(K.mul(r, (lo[0] + hi[0]) / 2), K.mul(u, (lo[1] + hi[1]) / 2)),
          off: [0, 0, 0],
          px: Math.min(area.w / (hi[0] - lo[0]), area.h / (hi[1] - lo[1])) * .95 * st.zoom,
          cx: area.x + area.w / 2, cy: area.y + area.h / 2, area: area,
          foot: footBounds(fx0, fx1, fy0, fy1) };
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
function signed(v, d) {
  var r = Number(Math.abs(v).toFixed(d));
  return (v < 0 && r > 0 ? '−' : '+') + r.toFixed(d);
}
/* Scrub is how far the tyre contact patch moves sideways as the suspension travels, measured from
   where the same mount put it at factory ride height. The left corner lives at -Y, so outward is
   negative Y and the sign is flipped to make outward positive. */
function scrubOf(pose) { return contact(AT_SPEC)[1] - contact(pose)[1]; }
function scrubBaseOf(pose) { return contact(AT_BASE)[1] - contact(pose)[1]; }
function scrubWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '外移' : '内移'; }
function scrubText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }

/* The steering axis is the line through the two ball joints; take where it meets the ground
   plane under the current contact patch. */
function kingpinGround(pose) {
  var c = contact(pose), b = pose.ballLower, k = pose.kingpin;
  if (Math.abs(k[2]) < 1e-6) return [b[0], b[1], c[2]];
  var t = (c[2] - b[2]) / k[2];
  return [b[0] + k[0] * t, b[1] + k[1] * t, c[2]];
}
/* 主销偏距 / scrub radius: lateral distance from the tyre contact centre to where the kingpin
   axis meets the ground. Positive when that point lies inboard of the tyre contact centre. */
function kpOffsetOf(pose) {
  var c = contact(pose), g = kingpinGround(pose);
  return (g[1] - c[1]) * (c[1] <= 0 ? 1 : -1);
}
/* 主销拖距 / mechanical trail: X is +rearward, so positive when the kingpin ground point is
   ahead of (smaller X than) the tyre contact centre. */
function trailOf(pose) { var c = contact(pose), g = kingpinGround(pose); return c[0] - g[0]; }
function kpOffsetWord(v) { return Math.abs(v) < .05 ? '零位' : v > 0 ? '内偏' : '外偏'; }
function trailWord(v) { return Math.abs(v) < .05 ? '零拖距' : v > 0 ? '正拖距' : '负拖距'; }
function metricText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
function pctText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + '%'; }
function pctTick(v) { return (Math.abs(v) < .05 ? '0' : signed(v, 0)) + '%'; }
function dispText(v) { return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + ' mm'; }
/* Intersection of two 2-D segments/lines given as [u, v] endpoints; null when nearly parallel. */
function lineInt2(a, b, c, d) {
  var r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
  var det = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(det) < 1e-12) return null;
  var t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / det;
  return [a[0] + r[0] * t, a[1] + r[1] * t];
}
/* Central difference of the front loop in lower-arm angle; falls back to one side at the travel ends. */
function dThetaPose(pose, solver) {
  var eps = 1e-4;
  var a = solver.solve(pose.theta - eps), b = solver.solve(pose.theta + eps);
  if (!a && !b) return null;
  if (!a) a = pose;
  if (!b) b = pose;
  var dt = b.theta - a.theta;
  return Math.abs(dt) > 1e-12 ? { a: a, b: b, dt: dt } : null;
}
/* Motion ratio: wheel compression / damper compression at the current pose (d wheel / d shock). */
function motionRatioOf(pose, solver) {
  var d = dThetaPose(pose, solver);
  if (!d) return NaN;
  var dz = (d.b.wheelCentre[2] - d.a.wheelCentre[2]) / d.dt;
  var ds = (d.b.shockLength - d.a.shockLength) / d.dt;
  if (Math.abs(ds) < 1e-9) return NaN;
  return -dz / ds;
}
/* Front-view instantaneous centre of the upright from the projected ball-joint velocities, then the
   contact-patch line to the vehicle centreline; returns height above the local ground plane. */
function rollCenterOf(pose, solver) {
  var d = dThetaPose(pose, solver);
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
  var c = contact(pose);
  if (Math.abs(iy - c[1]) < 1e-9) return NaN;
  var t = (0 - c[1]) / (iy - c[1]);
  return t * (iz - c[2]);
}
/* Side-view instant centre from the projected upper/lower arm pivot axes on the chassis. */
function frontSideIC(solver) {
  return lineInt2([solver.uf[0], solver.uf[2]], [solver.ur[0], solver.ur[2]],
                  [solver.lf[0], solver.lf[2]], [solver.lr[0], solver.lr[2]]);
}
function antiDiveOf(pose, solver, refPose) {
  var ic = frontSideIC(solver);
  if (!ic) return NaN;
  var c = contact(pose), c0 = contact(refPose || AT_SPEC);
  var dx = ic[0] - c[0];
  if (Math.abs(dx) < 1e-6) return NaN;
  var tan = (ic[1] - c[2]) / dx;
  var h = CG_HEIGHT_MM + c0[2] - c[2];
  if (Math.abs(h) < 1e-6) return NaN;
  return tan * WB_MM / h * 100;
}
function rearLateralWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '右移' : '左移'; }
function rearLongWord(v) { return Math.abs(v) < .05 ? '原位' : v > 0 ? '后移' : '前移'; }
function textHalf(s, size) {
  var w = 0, j, ch;
  for (j = 0; j < s.length; j++) {
    ch = s.charCodeAt(j);
    w += ch > 255 ? size : size * .58;
  }
  return w * .5;
}
function fitLabel(s, x, a, size) {
  var half = textHalf(s, size || 10);
  return Math.max(a.x + half + 4, Math.min(a.x + a.w - half - 4, x));
}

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
  if (st.susp === 'rear') return drawRear();
  var pose = wb.solve(st.th);
  if (!cam || !pose) return;
  var t0 = performance.now();

  var g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, css('--card2')); g.addColorStop(1, css('--card'));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  sctx.save(); sctx.setTransform(1, 0, 0, 1, 0, 0); sctx.clearRect(0, 0, soft.width, soft.height);
  sctx.restore();
  /* sctx already carries the dpr*LO scale, so the camera stays in CSS units here */
  asm.draw(sctx, cam, wb, pose, 1.1, { hideWheels: st.view === 'iso' });
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(soft, 0, 0, cv.width, cv.height);
  ctx.restore();

  if (st.view === 'iso') isoFloor(pose);
  else if (st.view !== 'top') ground(pose);
  else plan(pose);
  if (st.view === 'front') scrubMark(pose);
  if (st.view === 'front') metricMark(pose, kpOffsetOf(pose), '主销偏距', kpOffsetWord(kpOffsetOf(pose)), true);
  else if (st.view === 'side') metricMark(pose, trailOf(pose), '主销拖距', trailWord(trailOf(pose)), false);
  asm.overlay(ctx, cam, wb, pose, { arm: PAL.arm, tube: PAL.tube, rod: PAL.rod, knu: PAL.knu, frame: PAL.frame });
  protractor(pose);
  wheelTravelMark(pose);
  rail(pose);
  live(pose); charts(pose);
  ms = performance.now() - t0;
}

/* ---------------------------------------------------------------- ground */

var Z_FACTORY = contact(AT_BASE)[2];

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
/* 前视 is the plane scrub lives in: mark the contact patch's sideways displacement from the
   factory-height contact of the same mount, with outward to the right on screen. */
function scrubMark(pose) {
  if (st.view !== 'front') return;
  var a = cam.area, c0 = contact(AT_SPEC), c1 = contact(pose);
  var p0 = proj(c0), p1 = proj(c1), y = p1[1], cur = scrubOf(pose);
  var col = PAL.alt;
  seg([p0[0], y - 24], [p0[0], y + 14], fade(col, .55), 1, [3, 4]);
  seg([p0[0], y - 5], [p0[0], y + 5], fade(col, .85), 1.4);
  seg([p1[0], y - 5], [p1[0], y + 5], fade(col, .85), 1.4);
  if (Math.abs(p1[0] - p0[0]) > .8) seg([p0[0], y], [p1[0], y], col, 2);
  ctx.beginPath(); ctx.arc(p1[0], y, 3.4, 0, 6.2832);
  ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = PAL.card; ctx.lineWidth = 1.4; ctx.stroke();
  var label = 'Scrub ' + scrubText(cur) + '（' + scrubWord(cur) + '）';
  var half = 0, j, ch;
  for (j = 0; j < label.length; j++) {
    ch = label.charCodeAt(j);
    half += (ch > 255 ? 10.5 : 5.8) * .5;
  }
  var lx = Math.max(a.x + half + 4, Math.min(a.x + a.w - half - 4, (p0[0] + p1[0]) / 2));
  txt(label, lx, Math.max(a.y + 14, y - 10), fade(PAL.txt, .95), 10, 'center');
}

/* 主销偏距 (前视) and 主销拖距 (侧视) share one ground-plane dimension marker: the kingpin axis
   extension, its ground point, and the span back to the tyre contact centre. */
function metricMark(pose, value, name, word, below) {
  if (st.view !== 'front' && st.view !== 'side') return;
  var a = cam.area, c = contact(pose), g = kingpinGround(pose);
  var pc = proj(c), pg = proj(g), y = pc[1], col = PAL.accent;
  var pb = proj(pose.ballLower);
  seg(pb, pg, fade(col, .45), 1, [3, 4]);
  seg([pg[0], y - 5], [pg[0], y + 5], fade(col, .85), 1.4);
  seg([pc[0], y - 5], [pc[0], y + 5], fade(col, .85), 1.4);
  if (Math.abs(pg[0] - pc[0]) > .8) seg([pc[0], y], [pg[0], y], col, 2);
  ctx.beginPath(); ctx.arc(pg[0], y, 3.4, 0, 6.2832);
  ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = PAL.card; ctx.lineWidth = 1.4; ctx.stroke();
  var label = name + ' ' + metricText(value) + '（' + word + '）';
  var half = 0, j, ch;
  for (j = 0; j < label.length; j++) {
    ch = label.charCodeAt(j);
    half += (ch > 255 ? 10.5 : 5.8) * .5;
  }
  var lx = Math.max(a.x + half + 4, Math.min(a.x + a.w - half - 4, (pg[0] + pc[0]) / 2));
  var ly = below ? Math.min(H - 4, Math.max(a.y + 14, y + 16))
                 : Math.max(a.y + 14, y - 10);
  txt(label, lx, ly, fade(PAL.txt, .95), 10, 'center');
}

/* Seen from above there is no horizon to draw, so the datum becomes the direction the car is
   pointing: a straight-ahead line through the tyre's own centre plane, which is where ET puts it. */
function plan(pose) {
  var a = cam.area, c = proj(tyreMid(pose)), f = proj(tyreMid(AT_BASE));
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

/* ---------------------------------------------------------------- 三维 floor
 * 三维 looks along a 45° diagonal, so a horizon line would cut straight across the model. A
 * faint grid on the ground plane takes its place, riding with the tyre contact so the wheel
 * always sits on it, with the factory plane dashed underneath once the wheel has moved away.
 * The canvas has no clip path in the container, so segments are trimmed to the stage box by hand. */
function clipSeg(p, q, r) {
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
}
function isoGrid(z, foot, col, w, dash) {
  var b = foot, i, c;
  for (i = b.x0; i <= b.x1; i += b.step) {
    c = clipSeg(proj([i, b.y0, z]), proj([i, b.y1, z]), cam.area);
    if (c) seg(c[0], c[1], col, w, dash);
  }
  for (i = b.y0; i <= b.y1; i += b.step) {
    c = clipSeg(proj([b.x0, i, z]), proj([b.x1, i, z]), cam.area);
    if (c) seg(c[0], c[1], col, w, dash);
  }
}
function isoFloor(pose) {
  var a = cam.area, z = contact(pose)[2], c = proj(contact(pose));
  isoGrid(z, cam.foot, fade(PAL.dim, .22), 1);
  if (Math.abs(z - Z_FACTORY) > 1.5) {
    isoGrid(Z_FACTORY, cam.foot, fade(PAL.accent, .32), 1, [4, 5]);
    txt('虚线为原厂接地面', a.x + 4, a.y + 27, fade(PAL.accent, .75), 9);
  }
  ctx.beginPath(); ctx.arc(c[0], c[1], 3.4, 0, 6.2832);
  ctx.fillStyle = PAL.accent; ctx.fill();
  txt('三维 · 正交 45°', a.x + 4, a.y + 14, fade(PAL.dim, .85), 10);
}

/* ------------------------------------------------------------- rear stage */

function drawRear() {
  var pose = axle.solve(st.tL, st.tR);
  if (!cam) return;
  var t0 = performance.now();

  var g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, css('--card2')); g.addColorStop(1, css('--card'));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  sctx.save(); sctx.setTransform(1, 0, 0, 1, 0, 0); sctx.clearRect(0, 0, soft.width, soft.height);
  sctx.restore();
  rasm.draw(sctx, cam, pose, 1.1, { hideWheels: st.view === 'iso' });
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(soft, 0, 0, cv.width, cv.height);
  ctx.restore();

  if (st.view === 'iso') rearIsoFloor(pose);
  else if (st.view !== 'top') rearGround(pose);
  else rearPlan(pose);
  rasm.overlay(ctx, cam, pose, { arm: PAL.arm, tube: PAL.tube, rod: PAL.rod, knu: PAL.knu, frame: PAL.frame });
  rearProtractor(pose);
  rearTravelMarks(pose);
  rearDispMark(pose);
  rearRails(pose);
  rearLive(pose); rearCharts(pose);
  ms = performance.now() - t0;
}

/* The rear wheel centre is the tyre mid-plane itself (ET 0), so the footprint sits straight below
   the centre once the camber tilt is projected into the wheel plane. */
function rearContact(pose) {
  var R = MR.wheel.tyre_radius_mm, h = K.unit(pose.spinAxis);
  var d = K.sub([0, 0, 1], K.mul(h, h[2])), l = K.len(d);
  if (l < 1e-6) return [K.add(pose.wheelL, [0, 0, -R]), K.add(pose.wheelR, [0, 0, -R])];
  var u = K.unit(d);
  return [K.sub(pose.wheelL, K.mul(u, R)), K.sub(pose.wheelR, K.mul(u, R))];
}
var RREF_POSE = axle.solve(0, 0);
function rearGroundZ(pose) {
  var c = rearContact(pose);
  return (c[0][2] + c[1][2]) / 2;
}
var R_Z_FACTORY = rearGroundZ(RREF_POSE);
/* Rear anti-squat: side-view instant centre from the averaged upper/lower link lines, joined to
   the averaged rear contact patch. Pure heave, matching the displacement curves. */
function rearAntiSquatOf(pose) {
  var ch = axle.chassis, pts = pose.points;
  var u0 = [(ch.ul[0] + ch.ur[0]) / 2, (ch.ul[2] + ch.ur[2]) / 2],
      u1 = [(pts.ul[0] + pts.ur[0]) / 2, (pts.ul[2] + pts.ur[2]) / 2];
  var l0 = [(ch.ll[0] + ch.lr[0]) / 2, (ch.ll[2] + ch.lr[2]) / 2],
      l1 = [(pts.ll[0] + pts.lr[0]) / 2, (pts.ll[2] + pts.lr[2]) / 2];
  var ic = lineInt2(u0, u1, l0, l1);
  if (!ic) return NaN;
  var cl = rearContact(pose);
  var cx = (cl[0][0] + cl[1][0]) / 2, cz = (cl[0][2] + cl[1][2]) / 2;
  var dx = cx - ic[0];
  if (Math.abs(dx) < 1e-6) return NaN;
  var tan = (ic[1] - cz) / dx;
  var h = CG_HEIGHT_MM + R_Z_FACTORY - cz;
  if (Math.abs(h) < 1e-6) return NaN;
  return tan * WB_MM / h * 100;
}
function rearIsoFloor(pose) {
  var a = cam.area, c = rearContact(pose), z = (c[0][2] + c[1][2]) / 2, f = R_Z_FACTORY;
  isoGrid(z, cam.foot, fade(PAL.dim, .22), 1);
  if (Math.abs(z - f) > 1.5) {
    isoGrid(f, cam.foot, fade(PAL.accent, .32), 1, [4, 5]);
    txt('虚线为原厂接地面', a.x + 4, a.y + 27, fade(PAL.accent, .75), 9);
  }
  var pL = proj(c[0]), pR = proj(c[1]);
  ctx.beginPath(); ctx.arc(pL[0], pL[1], 3.4, 0, 6.2832); ctx.fillStyle = PAL.accent; ctx.fill();
  ctx.beginPath(); ctx.arc(pR[0], pR[1], 3.4, 0, 6.2832); ctx.fillStyle = PAL.alt; ctx.fill();
  txt('三维 · 正交 45°', a.x + 4, a.y + 14, fade(PAL.dim, .85), 10);
}
function rearGround(pose) {
  var a = cam.area, c = rearContact(pose), f = rearContact(RREF_POSE);
  var y = Math.max(proj(c[0])[1], proj(c[1])[1]);
  var yr = Math.max(proj(f[0])[1], proj(f[1])[1]);
  var g = ctx.createLinearGradient(0, y, 0, a.y + a.h);
  g.addColorStop(0, fade(PAL.dim, .22)); g.addColorStop(1, fade(PAL.dim, 0));
  ctx.fillStyle = g; ctx.fillRect(a.x, Math.min(y, a.y + a.h), a.w, Math.max(0, a.y + a.h - y));
  seg([a.x, y], [a.x + a.w, y], fade(PAL.dim, .85), 1.4);
  if (Math.abs(yr - y) > 1.5) {
    seg([a.x, yr], [a.x + a.w, yr], fade(PAL.accent, .55), 1, [4, 5]);
    txt('原厂接地面', a.x + a.w, yr - 5, fade(PAL.accent, .8), 10, 'right');
  }
}
function rearPlan(pose) {
  var a = cam.area;
  var m = K.mul(K.add(pose.wheelL, pose.wheelR), .5);
  var rm = K.mul(K.add(RREF_POSE.wheelL, RREF_POSE.wheelR), .5);
  var c = proj(m), f = proj(rm);
  seg([c[0], a.y + 6], [c[0], a.y + a.h], fade(PAL.dim, .3), 1, [5, 5]);
  if (Math.abs(f[0] - c[0]) > 1.5) {
    seg([f[0], a.y + 6], [f[0], a.y + a.h], fade(PAL.accent, .45), 1, [3, 6]);
    txt('原厂轮位', f[0] + 5, a.y + 16, fade(PAL.accent, .75), 9.5);
  }
  txt('↑ 车辆前进方向', a.x + 6, a.y + 15, fade(PAL.dim, .85), 10);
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
  /* factory travel limits: the upper line is the frame bump-stop contact, the 205 mm total
     stroke puts the droop limit at the lower line */
  STOCK.forEach(function (v) {
    if (v < REL_DROP || v > REL_BUMP) return;
    var ly = relY(g, v);
    seg([g.x - 13, ly], [g.x + 13, ly], fade(PAL.bad, .95), 2.4);
  });
  /* the two ends, since the numbers alone do not say why the thumb stops */
  seg([g.x - 7, g.top], [g.x + 7, g.top], fade(PAL.bad, .6), 2);
  seg([g.x - 7, g.bot], [g.x + 7, g.bot], fade(PAL.dim, .55), 2);

  ctx.beginPath(); ctx.arc(g.x, yc, THUMB_R, 0, 6.2832);
  ctx.fillStyle = PAL.accent; ctx.fill();
  ctx.strokeStyle = PAL.card; ctx.lineWidth = 2.6; ctx.stroke();
  ctx.beginPath(); ctx.arc(g.x, yc, 3.6, 0, 6.2832); ctx.fillStyle = PAL.card; ctx.fill();

  txt('轮心行程', g.x + 1, g.top - 11, fade(PAL.dim, .95), 9.5, 'center');
}

/* Wheel-centre travel labels replace the old bottom text block: one number at each hub keeps
   the reading next to the part it belongs to. 侧视 collapses both wheels into one line because
   the two hubs project onto each other. */
function wheelTravelMark(pose) {
  if (!pose || !pose.wheelCentre) return;
  var a = cam.area, p = proj(pose.wheelCentre);
  var label = '轮心行程 ' + fmtMm(pose.travel - FAC, true);
  var lx = fitLabel(label, p[0], a, 10);
  var ly = Math.max(a.y + 14, Math.min(H - 8, p[1] - 12));
  txt(label, lx, ly, fade(PAL.txt, .95), 10, 'center');
}
function rearTravelMarks(pose) {
  var a = cam.area;
  if (st.view === 'side') {
    var p = proj(K.mul(K.add(pose.wheelL, pose.wheelR), .5));
    var label = '轮心行程 左 ' + fmtMm(pose.travelL, true) + ' / 右 ' + fmtMm(pose.travelR, true);
    txt(label, fitLabel(label, p[0], a, 10), Math.max(a.y + 14, Math.min(H - 8, p[1] - 12)),
        fade(PAL.txt, .95), 10, 'center');
    return;
  }
  var items = [
    { c: pose.wheelL, s: '左轮行程 ' + fmtMm(pose.travelL, true) },
    { c: pose.wheelR, s: '右轮行程 ' + fmtMm(pose.travelR, true) }
  ];
  for (var i = 0; i < 2; i++) {
    var q = proj(items[i].c);
    txt(items[i].s, fitLabel(items[i].s, q[0], a, 10),
        Math.max(a.y + 14, Math.min(H - 8, q[1] - 12)), fade(PAL.txt, .9), 10, 'center');
  }
}
/* 后视 dimensions the axle's lateral shift from the factory centre line; 侧视 does the same
   for the longitudinal shift. Screen x already runs right (+Y) in 后视 and rearward (+X) in 侧视. */
function rearDispMark(pose) {
  if (st.view !== 'front' && st.view !== 'side') return;
  var front = st.view === 'front';
  var v = front ? pose.d[1] : pose.d[0];
  var name = front ? '后桥横向位移' : '后桥纵向位移';
  var word = front ? rearLateralWord(v) : rearLongWord(v);
  var a = cam.area, p0 = proj(RREF_POSE.centre), p1 = proj(pose.centre);
  var y = Math.min(H - 26, a.y + a.h + 8);
  seg([p0[0], y - 4], [p0[0], y + 4], fade(PAL.dim, .8), 1.2);
  seg([p1[0], y - 4], [p1[0], y + 4], PAL.accent, 1.5);
  if (Math.abs(p1[0] - p0[0]) > .8) {
    seg([p0[0], y], [p1[0], y], PAL.accent, 2);
    var dir = p1[0] >= p0[0] ? 1 : -1;
    seg([p1[0], y], [p1[0] - dir * 5, y - 3], PAL.accent, 1.5);
    seg([p1[0], y], [p1[0] - dir * 5, y + 3], PAL.accent, 1.5);
  }
  var label = name + ' ' + dispText(v) + '（' + word + '）';
  var lx = fitLabel(label, (p0[0] + p1[0]) / 2, a, 10);
  txt(label, lx, H - 8, fade(PAL.txt, .95), 10, 'center');
}

/* ------------------------------------------------------------------ rear rails
 * Two wheel-height scales, one per side: the left rail hugs the left edge with the accent thumb,
 * the right rail hugs the right edge with the blue secondary thumb. Each maps the full +-200 mm
 * band across the stage height, so a finger still gets the whole card per wheel. The ride-height
 * pills sit on the outer edge beside each rail, the same marks the front rail shows. */
var RPILL_W = 25;
function rearRailGeom(side) {
  var top = 30, bot = Math.max(top + 80, H - 34);
  return { x: side === 'L' ? 40 : W - 40, top: top, bot: bot, side: side,
           pmm: (bot - top) / (RANGE[1] - RANGE[0]) };
}
function rrelY(g, t) { return g.bot - (t - RANGE[0]) * g.pmm; }
function ryToRel(g, y) { return RANGE[0] + (g.bot - y) / g.pmm; }
function clampT(t) { return Math.max(RANGE[0], Math.min(RANGE[1], t)); }
function setRearRail(side, t) {
  t = clampT(t);
  if (side === 'L') st.tL = t; else st.tR = t;
  draw();
}
function setRear(tL, tR) { st.tL = clampT(tL); st.tR = clampT(tR); draw(); }

function rearRail(side, t, title, col) {
  var g = rearRailGeom(side), yc = rrelY(g, t), left = side === 'L', sgn = left ? 1 : -1;
  seg([g.x, g.top], [g.x, g.bot], fade(PAL.dim, .26), 9);
  seg([g.x, rrelY(g, RANGE[1])], [g.x, rrelY(g, RANGE[0])], fade(col, .3), 9);
  for (var mm = Math.ceil(RANGE[0] / 25) * 25; mm <= RANGE[1]; mm += 25) {
    var y = rrelY(g, mm);
    seg([g.x + sgn * 8, y], [g.x + sgn * (mm % 50 ? 13 : 17), y],
        fade(PAL.dim, mm % 50 ? .35 : .6), 1);
    if (mm % 50 === 0) {
      txt(mm === 0 ? '0' : (mm > 0 ? '+' : '−') + Math.abs(mm), g.x + sgn * 21, y + 3,
          fade(PAL.dim, .85), 8.5, left ? 'left' : 'right');
    }
  }
  /* the ride heights, ticked on the outer side where the pills name the same points */
  for (var py = 0; py < PRESETS.length; py++) {
    var yy = rrelY(g, PRESETS[py].rel);
    seg([g.x - sgn * 6, yy], [g.x - sgn * 15, yy], fade(col, .55), 1.6);
  }
  /* factory travel limits: the damper going solid above, the 217 mm total stroke for droop */
  RSTOCK.forEach(function (v) {
    if (v < RANGE[0] || v > RANGE[1]) return;
    var ly = rrelY(g, v);
    seg([g.x - 13, ly], [g.x + 13, ly], fade(PAL.bad, .95), 2.4);
  });
  seg([g.x - 7, g.top], [g.x + 7, g.top], fade(PAL.bad, .6), 2);
  seg([g.x - 7, g.bot], [g.x + 7, g.bot], fade(PAL.dim, .55), 2);
  ctx.beginPath(); ctx.arc(g.x, yc, THUMB_R, 0, 6.2832);
  ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = PAL.card; ctx.lineWidth = 2.6; ctx.stroke();
  ctx.beginPath(); ctx.arc(g.x, yc, 3.6, 0, 6.2832); ctx.fillStyle = PAL.card; ctx.fill();
  txt(title, g.x, g.bot + 24, fade(PAL.dim, .95), 9.5, 'center');
}
function rearRails(pose) {
  rearRail('L', pose.travelL, '左轮行程', PAL.accent);
  rearRail('R', pose.travelR, '右轮行程', PAL.alt);
}
/* Both rails share the same marked ride heights, so the pills stack on the left rail's scale and
   the right column is their mirror image. Each pill lights when its own wheel sits on the mark;
   tapping any of them glides both wheels to that ride height together. */
function rearLiftRows(g) {
  var ys = PRESETS.map(function (p) { return rrelY(g, p.rel); }), step = 21, i;
  for (i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + step);
  var over = ys[ys.length - 1] - g.bot;
  if (over > 0) for (i = 0; i < ys.length; i++) ys[i] = Math.max(g.top, ys[i] - over);
  return ys;
}
var rearLiftBtns = null;
function buildRearLifts() {
  var chip = document.getElementById('lifts'), html = '';
  ['L', 'R'].forEach(function (side) {
    PRESETS.forEach(function (p) {
      html += '<button data-side="' + side + '" data-rel="' + p.rel + '">' + p.label + '</button>';
    });
  });
  chip.innerHTML = html;
  rearLiftBtns = { L: [], R: [] };
  [].forEach.call(chip.querySelectorAll('button'), function (b, i) {
    var side = b.dataset.side, idx = i % PRESETS.length;
    b.onclick = function () { glideRear(PRESETS[idx].rel, PRESETS[idx].rel); };
    rearLiftBtns[side][idx] = b;
  });
}

/* ------------------------------------------------------------- protractor
 * Put the angle the current view is looking at onto the drawing. SAI and caster are degrees-wide
 * and read at true scale; toe is under a degree, so 俯视 draws it at a gain and says so. */
var TOE_GAIN = 12;
function protractor(pose) {
  if (st.view === 'top') return toeWedge(pose);
  if (st.view === 'iso') return;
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
  var label = (front ? '主销内倾 ' : '主销后倾 ') +
    (front ? pose.sai : pose.caster).toFixed(2) + '°';
  var a = cam.area;
  var lx = fitLabel(label, p[0] + Math.cos(mid) * (r + 7), a, 10.5);
  var ly = Math.max(a.y + 14, Math.min(H - 6, p[1] + Math.sin(mid) * (r + 7) + 4));
  txt(label, lx, ly, fade(PAL.txt, .9), 10.5, 'center');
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

/* ------------------------------------------------------------- rear angles
 * 后视 shows each wheel's camber as the tilt of its own wheel-plane vertical against the
 * plumb line, magnified so a fraction of a degree reads; 俯视 shows the rear axle's travel
 * direction against the vehicle's forward direction (后桥推进角), magnified to read a
 * fraction of a degree. No spec for 侧视 yet. */
var CAMBER_GAIN = 5, PROPULSION_GAIN = 10;
function rearProtractor(pose) {
  if (st.view === 'top') return rearPropulsionWedge(pose);
  if (st.view === 'side' || st.view === 'iso') return;
  rearCamberWedge(pose);
}
function rearCamberWedge(pose) {
  var a = cam.area, h = K.unit(pose.spinAxis), z = [0, 0, 1];
  var u = K.unit(K.sub(z, K.mul(h, K.dot(h, z))));
  var D = K.unit(K.add(z, K.mul(K.sub(u, z), CAMBER_GAIN)));
  var r = Math.min(a.h * .26, 78);
  var sides = [
    { c: pose.wheelL, v: pose.camberL, name: '左外倾', col: PAL.accent },
    { c: pose.wheelR, v: pose.camberR, name: '右外倾', col: PAL.alt }
  ];
  for (var i = 0; i < 2; i++) {
    var s = sides[i], p = proj(s.c);
    var q0 = [p[0], p[1] - r];
    var q1 = [p[0] + K.dot(D, cam.right) * r, p[1] - K.dot(D, cam.up) * r];
    seg([p[0], p[1]], q0, fade(PAL.dim, .5), 1, [4, 4]);
    seg([p[0], p[1]], q1, s.col, 1.8);
    var a0 = -Math.PI / 2;
    var a1 = Math.atan2(-K.dot(D, cam.up), K.dot(D, cam.right));
    var lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    ctx.beginPath(); ctx.arc(p[0], p[1], r * .68, lo, hi);
    ctx.strokeStyle = fade(PAL.dim, .5); ctx.lineWidth = 1.1; ctx.stroke();
    var val = signed(s.v, 2) + '°', label = s.name + ' ' + val;
    var half = (s.name.length * 10 + 4 + val.length * 5.4) / 2;
    var cx = Math.max(REAR_RAIL + 6 + half, Math.min(W - REAR_RAIL - 6 - half, p[0]));
    var ly = Math.max(a.y + 14, Math.min(q1[1], q0[1]) - 8);
    txt(label, cx, ly, fade(PAL.txt, .9), 10, 'center');
  }
}
function rearPropulsionWedge(pose) {
  var a = cam.area;
  var m = K.mul(K.add(pose.wheelL, pose.wheelR), .5);
  var p = proj(m);
  /* 推进角 = 后桥行驶方向与车辆前进方向的夹角。后桥行驶方向与车轴垂直，位于地面内；
     俯视里车辆前进方向（-X）朝屏幕上方。 */
  var v = K.unit(K.cross([0, 0, 1], pose.spinAxis));
  var r = Math.min(a.w, a.h) * .34;
  var a0 = -Math.PI / 2;                                 // vehicle forward is screen up
  var a1 = Math.atan2(-K.dot(v, cam.up), K.dot(v, cam.right));
  var wrap = a1 - a0;
  while (wrap > Math.PI) wrap -= 6.2832;
  while (wrap < -Math.PI) wrap += 6.2832;
  var swing = wrap * PROPULSION_GAIN;
  seg(p, [p[0], p[1] - r], fade(PAL.dim, .5), 1, [4, 4]);
  var q = [p[0] + Math.cos(a0 + swing) * r, p[1] + Math.sin(a0 + swing) * r];
  seg(p, q, PAL.accent, 1.8);
  var lo = Math.min(a0, a0 + swing), hi = Math.max(a0, a0 + swing);
  ctx.beginPath(); ctx.arc(p[0], p[1], r * .62, lo, hi);
  ctx.strokeStyle = fade(PAL.dim, .55); ctx.lineWidth = 1.2; ctx.stroke();
  var label = '后桥推进角 ' + signed(pose.thrust, 2) + '°（放大 ' + PROPULSION_GAIN + '×）';
  var half = 0, j, ch;
  for (j = 0; j < label.length; j++) {
    ch = label.charCodeAt(j);
    half += (ch > 255 ? 10.5 : 5.8) * .5;
  }
  var tx = Math.max(a.x + half, Math.min(a.x + a.w - half, p[0]));
  txt(label, tx, Math.max(a.y + 14, p[1] - r - 10), fade(PAL.txt, .9), 10.5, 'center');
}

/* ------------------------------------------------------------------ live */

var liveRows = null;
var liftBtns = null, liveMode = '';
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
  if (liveMode !== 'front') { liveMode = 'front'; liveRows = null; liftBtns = null; }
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

var R_LIVE = [
  { name: '左轮外倾', spec: 'camber_deg', dec: 2, unit: '°', val: function (p) { return p.camberL; } },
  { name: '右轮外倾', spec: 'camber_deg', dec: 2, unit: '°', val: function (p) { return p.camberR; } },
  { name: '左轮前束', spec: 'toe_deg', dec: 2, unit: '°', val: function (p) { return p.toeL; } },
  { name: '右轮前束', spec: 'toe_deg', dec: 2, unit: '°', val: function (p) { return p.toeR; } },
  { name: '后桥推进角', spec: 'thrust_deg', dec: 2, unit: '°', val: function (p) { return p.thrust; } },
  { name: '轮距', dec: 1, unit: 'mm', val: function (p) { return p.track; } }
];
function rearLive(pose) {
  if (liveMode !== 'rear') {
    liveMode = 'rear'; liveRows = null; liftBtns = null;
    var box = document.getElementById('live');
    box.innerHTML = R_LIVE.map(function (d) {
      return '<div class="r"><div class="h"><i>' + d.name + '</i><em></em></div><b></b></div>';
    }).join('');
    liveRows = [].map.call(box.querySelectorAll('.r'), function (r) {
      return { i: r.querySelector('i'), b: r.querySelector('b'), e: r.querySelector('em') };
    });
    buildRearLifts();
  }
  var ys = rearLiftRows(rearRailGeom('L')), li;
  for (li = 0; li < PRESETS.length; li++) {
    var bl = rearLiftBtns.L[li], br = rearLiftBtns.R[li];
    bl.style.top = br.style.top = ys[li].toFixed(1) + 'px';
    bl.style.left = '0px'; bl.style.width = RPILL_W + 'px';
    br.style.left = (W - RPILL_W) + 'px'; br.style.width = RPILL_W + 'px';
    bl.className = Math.abs(PRESETS[li].rel - pose.travelL) < 0.4 ? 'on' : '';
    br.className = 'r' + (Math.abs(PRESETS[li].rel - pose.travelR) < 0.4 ? ' on' : '');
  }
  R_LIVE.forEach(function (d, i) {
    var v = d.val(pose), r = liveRows[i];
    r.b.textContent = v.toFixed(d.dec) + d.unit;
    if (d.spec) {
      var a = R_SPEC[d.spec];
      r.e.textContent = alignDelta(a, v);
      r.e.className = alignOk(a, v) ? 'ok' : 'no';
    } else {
      r.e.textContent = signed(v - REF.track_mm, 1) + 'mm';
      r.e.className = '';
    }
  });
}

/* ------------------------------------------------------------------ charts
 * One chart per angle the current view is about, so 前视 carries 内倾 and 外倾 side by side while
 * 侧视 and 俯视 each take the whole row. Same x axis for all of them: wheel height against the
 * factory pose, so a mark on the rail reads straight across. */

var SER = null, BASER = null;
function adjShifted() {
  if (!ADJ) return false;
  var ucaMoved = st.ucaOn && (Math.abs(st.uf) > 1e-6 || Math.abs(st.ur) > 1e-6);
  return Math.abs(st.sf - FACTORY_SHIFT.front) > 1e-6 ||
         Math.abs(st.sr - FACTORY_SHIFT.rear) > 1e-6 || ucaMoved;
}

function metricValue(key, pose, base) {
  var solver = base ? wbBase : wb;
  if (key === SCRUB_KEY) return base ? scrubBaseOf(pose) : scrubOf(pose);
  if (key === KP_OFFSET_KEY) return kpOffsetOf(pose);
  if (key === TRAIL_KEY) return trailOf(pose);
  if (key === MOTION_KEY) return motionRatioOf(pose, solver);
  if (key === ROLLCENTER_KEY) return rollCenterOf(pose, solver);
  if (key === ANTI_DIVE_KEY) return antiDiveOf(pose, solver, base ? AT_BASE : AT_SPEC);
  return NaN;
}
function extraValue(key, pose, base) { return metricValue(key, pose, base); }
function series() {
  if (SER) return SER;
  var n = 121, t = [], s = {};
  CURVES.forEach(function (c) { s[c[0]] = []; });
  EXTRA_KEYS.forEach(function (k) { s[k] = []; });
  for (var i = 0; i < n; i++) {
    var p = wb.solve(LO_TH + (HI_TH - LO_TH) * i / (n - 1));
    t.push(p.travel - FAC);
    CURVES.forEach(function (c) { s[c[0]].push(p[c[0].slice(0, -4)]); });
    EXTRA_KEYS.forEach(function (k) { s[k].push(extraValue(k, p, false)); });
  }
  return (SER = { t: t, s: s });
}

/* With the eccentrics moved, the factory-mount curve stays on the chart as a faint guide, so the
   gain or loss against the stock arm is read directly. Fewer points than the live curve so the
   accent polyline keeps its place as the main trace. */
function baseSeries() {
  if (!adjShifted()) return null;
  if (BASER) return BASER;
  var S = series(), n = 61, t = [], s = {}, i;
  CURVES.forEach(function (c) { s[c[0]] = []; });
  EXTRA_KEYS.forEach(function (k) { s[k] = []; });
  for (i = 0; i < n; i++) {
    var rel = S.t[Math.round(i * (S.t.length - 1) / (n - 1))];
    var p = wbBase.solveWheelHeight(Z_SPEC + rel);
    t.push(rel);
    CURVES.forEach(function (c) { s[c[0]].push(p ? p[c[0].slice(0, -4)] : null); });
    EXTRA_KEYS.forEach(function (k) { s[k].push(p ? extraValue(k, p, true) : null); });
  }
  return (BASER = { t: t, s: s });
}

var CHARTS = null, RCHARTS = null;
function chartKeys() { return VIEW_CURVES[st.view] || ['sai_deg']; }
function chartTitle(key) { return CURVE_NAME[key] || R_TITLE[key] || key; }
function wireChartHelp(box) {
  [].forEach.call(box.querySelectorAll('.cell'), function (cell) {
    var btn = cell.querySelector('.q'), desc = cell.querySelector('.desc');
    if (!btn || !desc) return;
    btn.onclick = function () {
      var open = desc.className.indexOf('show') < 0;
      desc.className = open ? 'desc show' : 'desc';
      btn.className = open ? 'q on' : 'q';
      if (btn.setAttribute) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
  });
}
function buildCharts() {
  RCHARTS = null;
  var keys = chartKeys(), n = keys.length, box = document.getElementById('plots');
  var grid = n === 3 ? ' tri' : n === 4 ? ' quad' : n === 6 ? ' six' : '';
  box.className = 'plots' + grid;
  box.innerHTML = keys.map(function (k, i) {
    var title = chartTitle(k);
    return '<div class="cell' + (n === 3 ? (i === 2 ? ' full' : ' half') : '') + '">' +
      '<div class="ph"><span>' + title + '</span>' +
      '<button class="q" type="button" aria-label="查看' + title + '说明" aria-expanded="false">?</button></div>' +
      '<canvas></canvas><div class="spec"></div><div class="desc">' +
      curveHelpHTML(k) + '</div></div>';
  }).join('');
  wireChartHelp(box);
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

  var S = series(), key = cell.key, isScrub = key === SCRUB_KEY, isKpOff = key === KP_OFFSET_KEY,
      isTrail = key === TRAIL_KEY, isRatio = key === MOTION_KEY, isRoll = key === ROLLCENTER_KEY,
      isPct = key === ANTI_DIVE_KEY, isGeo = isKpOff || isTrail,
      isMetric = isScrub || isGeo || isRatio || isRoll || isPct;
  var a = SPEC[key], yv = S.s[key];
  var x0 = isRoll ? 56 : isGeo ? 48 : isPct ? 42 : 38, x1 = w - 10, y0 = 12, y1 = h - 22;
  var tx = Math.min(S.t[0], S.t[S.t.length - 1]), tX = Math.max(S.t[0], S.t[S.t.length - 1]);
  var band = isMetric ? null : [a.target_deg - a.tol_deg, a.target_deg + a.tol_deg];
  var ref = isScrub ? 0 : isKpOff ? kpOffsetOf(AT_SPEC) : isTrail ? trailOf(AT_SPEC) :
            isRatio ? motionRatioOf(AT_SPEC, wb) : isRoll ? rollCenterOf(AT_SPEC, wb) :
            isPct ? 0 : a.target_deg;
  var lo = Math.min.apply(null, yv), hi = Math.max.apply(null, yv);
  var base = baseSeries(), bi, bv;
  if (base) {
    for (bi = 0; bi < base.t.length; bi++) {
      bv = base.s[key][bi];
      if (bv === null || bv === undefined || !isFinite(bv)) continue;
      if (bv < lo) lo = bv; if (bv > hi) hi = bv;
    }
  }
  /* Near the mechanical droop stop the front-view instant centre runs away; cap the plot scale
     around the factory roll centre so the useful travel still reads, and clip the trace. */
  if (isRoll) {
    lo = Math.max(lo, ref - RC_SPAN_MM);
    hi = Math.min(hi, ref + RC_SPAN_MM);
  }
  if (isMetric) {
    lo = Math.min(lo, ref); hi = Math.max(hi, ref);
    var span1 = hi - lo, pad1 = Math.max(span1 * .12, isRatio ? .02 : .5);
    lo -= pad1; hi += pad1;
  } else {
    lo = Math.min(lo, band[0]) - Math.max((hi - lo) * .12, .05);
    hi = Math.max(hi, band[1]) + Math.max((hi - lo) * .12, .05);
  }
  var X = function (v) { return x0 + (v - tx) / ((tX - tx) || 1) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - lo) / ((hi - lo) || 1) * (y1 - y0); };

  var sLo = Math.max(tx, STOCK[0]), sHi = Math.min(tX, STOCK[1]);
  if (sHi > sLo) {
    p2.fillStyle = fade(PAL.dim, .12);
    p2.fillRect(X(sLo), y0, X(sHi) - X(sLo), y1 - y0);
  }
  if (!isMetric) {
    p2.fillStyle = fade(PAL.accent, .15);
    p2.fillRect(x0, Y(band[1]), x1 - x0, Y(band[0]) - Y(band[1]));
  }
  p2.setLineDash([4, 4]); p2.strokeStyle = fade(PAL.accent, isMetric ? .7 : .85); p2.lineWidth = 1;
  p2.beginPath(); p2.moveTo(x0, Y(ref)); p2.lineTo(x1, Y(ref)); p2.stroke();
  p2.setLineDash([]);

  p2.font = '9.5px system-ui'; p2.textAlign = 'right'; p2.textBaseline = 'middle';
  [hi, ref, lo].forEach(function (v) {
    p2.fillStyle = v === ref ? PAL.accent : fade(PAL.dim, .9);
    p2.fillText(isScrub ? scrubTick(v) : isGeo || isRoll ? mmTick(v) :
      isRatio ? v.toFixed(2) : isPct ? pctTick(v) : v.toFixed(2) + '°', x0 - 5, Y(v));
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

  p2.save();
  p2.beginPath(); p2.rect(x0, y0, x1 - x0, y1 - y0); p2.clip();
  if (base) {
    p2.beginPath();
    var started = false;
    for (bi = 0; bi < base.t.length; bi++) {
      bv = base.s[key][bi];
      if (bv === null || bv === undefined || !isFinite(bv)) continue;
      if (!started) { p2.moveTo(X(base.t[bi]), Y(bv)); started = true; }
      else p2.lineTo(X(base.t[bi]), Y(bv));
    }
    p2.setLineDash([3, 3]); p2.strokeStyle = fade(PAL.dim, .7); p2.lineWidth = 1.2;
    p2.lineJoin = 'round'; p2.stroke(); p2.setLineDash([]);
  }
  p2.beginPath();
  for (var i = 0; i < yv.length; i++) {
    if (!isFinite(yv[i])) continue;
    i ? p2.lineTo(X(S.t[i]), Y(yv[i])) : p2.moveTo(X(S.t[i]), Y(yv[i]));
  }
  p2.strokeStyle = PAL.accent; p2.lineWidth = 2; p2.lineJoin = 'round'; p2.stroke();
  p2.restore();

  var cur = isMetric ? metricValue(key, pose, false) : pose[key.slice(0, -4)];
  var cx = X(pose.travel - FAC), cy = Y(cur);
  if (isRoll) cy = Math.max(y0, Math.min(y1, cy));
  p2.setLineDash([2, 3]); p2.strokeStyle = fade(PAL.dim, .55);
  p2.beginPath(); p2.moveTo(cx, y0); p2.lineTo(cx, y1); p2.stroke(); p2.setLineDash([]);
  p2.beginPath(); p2.arc(cx, cy, 4, 0, 6.2832);
  p2.fillStyle = PAL.accent; p2.fill();
  p2.strokeStyle = PAL.card; p2.lineWidth = 1.6; p2.stroke();

  if (isScrub) {
    cell.spec.innerHTML = '<span><b>' + scrubText(cur) + '</b> <i>' + scrubWord(cur) + '</i></span>' +
      '<span>零位=原厂高度</span>';
  } else if (isGeo) {
    cell.spec.innerHTML = '<span><b>' + metricText(cur) + '</b> <i>' +
      (isKpOff ? kpOffsetWord(cur) : trailWord(cur)) + '</i></span>' +
      '<span>虚线=原厂高度</span>';
  } else if (isRoll) {
    cell.spec.innerHTML = '<span><b>' + metricText(cur) + '</b> <i>离地高度</i></span>' +
      '<span>虚线=原厂高度</span>';
  } else if (isRatio) {
    cell.spec.innerHTML = '<span><b>' + cur.toFixed(2) + '</b> <i>车轮/减振器</i></span>' +
      '<span>虚线=原厂高度</span>';
  } else if (isPct) {
    cell.spec.innerHTML = '<span><b>' + pctText(cur) + '</b> <i>刹车抗点头</i></span>' +
      '<span>零线=无抗点头</span>';
  } else {
    var d = cur - a.target_deg, inTol = Math.abs(d) <= a.tol_deg + 1e-9;
    cell.spec.innerHTML = '<span><b>' + cur.toFixed(2) + '°</b> <i>标准 ' + specText(a) + '</i></span>' +
      '<span class="' + (inTol ? 'ok' : 'no') + '">偏差 ' +
      (a.as_minutes ? signed(d * 60, 0) + '′' : signed(d, 2) + '°') + '</span>';
  }
}
function scrubTick(v) {
  return (Math.abs(v) < .05 ? '0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(0)) + 'mm';
}
function mmTick(v) {
  return (Math.abs(v) < .05 ? '0.0' : signed(v, 1)) + 'mm';
}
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

/* ------------------------------------------------------------- rear charts
 * Same card, rear series. Camber and propulsion angle plot a roll sweep: the x axis is the
 * wheel-height difference tL - tR with the mean held at the factory pose. Lateral and
 * longitudinal displacement ignore roll and plot pure heave tL = tR = t, so their x axis is the
 * rear axle's overall compression travel. 后视 plots both cambers and the axle's lateral
 * displacement, 侧视 plots its longitudinal displacement, 俯视 plots the rear propulsion angle
 * (后桥推进角). */
var RSER = null;
function rearSeries() {
  if (RSER) return RSER;
  var n = 81, d = [], t = [], lo = RANGE[0], hi = RANGE[1];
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
    s.antiSquat.push(rearAntiSquatOf(q));
  }
  return (RSER = { d: d, t: t, s: s });
}
var R_TITLE = { camber: '左右车轮外倾角', thrust: '后桥推进角',
                lateral: '后桥横向位移', longitudinal: '后桥纵向位移',
                anti_squat_pct: 'Anti-Squat' };
function rearChartKeys() {
  if (st.view === 'top') return ['thrust'];
  if (st.view === 'side') return ['longitudinal', ANTI_SQUAT_KEY];
  if (st.view === 'iso') return ['camber'];
  return ['camber', 'lateral'];
}
function buildRearCharts() {
  CHARTS = null;
  var keys = rearChartKeys(), box = document.getElementById('plots');
  box.innerHTML = keys.map(function (k) {
    var title = R_TITLE[k] || k;
    return '<div class="cell"><div class="ph"><span>' + title + '</span>' +
      '<button class="q" type="button" aria-label="查看' + title + '说明" aria-expanded="false">?</button></div>' +
      '<canvas></canvas><div class="spec"></div><div class="desc">' +
      curveHelpHTML(k) + '</div></div>';
  }).join('');
  wireChartHelp(box);
  RCHARTS = [].map.call(box.querySelectorAll('.cell'), function (cell, i) {
    var cv = cell.querySelector('canvas');
    return { key: keys[i], cv: cv, c2: cv.getContext('2d'), spec: cell.querySelector('.spec'),
             w: 0, h: 0 };
  });
}
function rearCharts(pose) {
  if (!RCHARTS) buildRearCharts();
  RCHARTS.forEach(function (c) { rearChart(c, pose); });
}
function rearChart(cell, pose) {
  var w = cell.cv.clientWidth, h = cell.cv.clientHeight;
  if (!w || !h) return;
  if (w !== cell.w || h !== cell.h) {
    cell.w = w; cell.h = h;
    cell.cv.width = Math.round(w * dpr); cell.cv.height = Math.round(h * dpr);
  }
  var p2 = cell.c2;
  p2.setTransform(dpr, 0, 0, dpr, 0, 0);
  p2.clearRect(0, 0, w, h);

  var S = rearSeries(), key = cell.key, series, cols, i, j;
  var isDisp = key === 'lateral' || key === 'longitudinal';
  var isAs = key === ANTI_SQUAT_KEY, isHeave = isDisp || isAs;
  var x0 = isAs ? 42 : 38, x1 = w - 10, y0 = 12, y1 = h - 22;
  var xs = isHeave ? S.t : S.d;
  var diff = pose.travelL - pose.travelR, mean = (pose.travelL + pose.travelR) / 2;
  var heavePose = isHeave ? axle.solve(mean, mean) : pose;
  if (key === 'camber') {
    series = [S.s.camberL, S.s.camberR]; cols = [PAL.accent, PAL.alt];
  } else if (key === 'lateral') {
    series = [S.s.lateral]; cols = [PAL.accent];
  } else if (key === 'longitudinal') {
    series = [S.s.longitudinal]; cols = [PAL.accent];
  } else if (isAs) {
    series = [S.s.antiSquat]; cols = [PAL.accent];
  } else {
    series = [S.s.thrust]; cols = [PAL.accent];
  }
  var a = isHeave ? null : (key === 'camber' ? R_SPEC.camber_deg : R_SPEC.thrust_deg);
  var lo = 1e9, hi = -1e9;
  for (i = 0; i < series.length; i++) for (j = 0; j < series[i].length; j++) {
    var v = series[i][j];
    if (v < lo) lo = v; if (v > hi) hi = v;
  }
  var ref = isHeave ? 0 : a.target_deg;
  if (isHeave) {
    lo = Math.min(lo, 0); hi = Math.max(hi, 0);
    var padD = Math.max((hi - lo) * .12, .5);
    lo -= padD; hi += padD;
  } else {
    var band = [a.target_deg - a.tol_deg, a.target_deg + a.tol_deg];
    lo = Math.min(lo, band[0]); hi = Math.max(hi, band[1]);
    var pad = Math.max((hi - lo) * .12, .05);
    lo -= pad; hi += pad;
  }
  var X = function (v) { return x0 + (v - xs[0]) / (xs[xs.length - 1] - xs[0]) * (x1 - x0); };
  var Y = function (v) { return y1 - (v - lo) / ((hi - lo) || 1) * (y1 - y0); };

  /* Original travel range: pure-heave charts use the travel axis directly; roll charts sweep
     tL = diff/2, tR = -diff/2, so both wheels stay inside the range up to |diff| = 2 * upper. */
  var stockX = isHeave ? RSTOCK :
    [Math.max(2 * RSTOCK[0], -2 * RSTOCK[1]), Math.min(2 * RSTOCK[1], -2 * RSTOCK[0])];
  var sxLo = Math.max(xs[0], stockX[0]), sxHi = Math.min(xs[xs.length - 1], stockX[1]);
  if (sxHi > sxLo) {
    p2.fillStyle = fade(PAL.dim, .12);
    p2.fillRect(X(sxLo), y0, X(sxHi) - X(sxLo), y1 - y0);
  }
  if (!isHeave) {
    p2.fillStyle = fade(PAL.accent, .15);
    p2.fillRect(x0, Y(band[1]), x1 - x0, Y(band[0]) - Y(band[1]));
  }
  p2.setLineDash([4, 4]); p2.strokeStyle = fade(PAL.accent, .85); p2.lineWidth = 1;
  p2.beginPath(); p2.moveTo(x0, Y(ref)); p2.lineTo(x1, Y(ref)); p2.stroke();
  p2.setLineDash([]);

  p2.font = '9.5px system-ui'; p2.textAlign = 'right'; p2.textBaseline = 'middle';
  [hi, ref, lo].forEach(function (v) {
    p2.fillStyle = v === ref ? PAL.accent : fade(PAL.dim, .9);
    p2.fillText(isDisp ? mmTick(v) : isAs ? pctTick(v) : v.toFixed(2) + '°', x0 - 5, Y(v));
  });
  p2.textBaseline = 'alphabetic';
  [[xs[0], 'left'], [0, 'center'], [xs[xs.length - 1], 'right']].forEach(function (v) {
    p2.textAlign = v[1];
    p2.fillStyle = fade(PAL.dim, .9);
    p2.fillText((v[0] > 0 ? '+' : '') + v[0].toFixed(0) + (v[1] === 'right' ? ' mm' : ''),
                X(v[0]), h - 6);
  });
  p2.textAlign = 'center';
  p2.fillStyle = fade(PAL.dim, .6);
  if (isHeave) {
    p2.fillText('后桥整体压缩行程', X(0), y0 + 6);
  } else {
    p2.fillText('右高', X(-100), y0 + 6);
    p2.fillText('左高', X(100), y0 + 6);
  }
  p2.strokeStyle = fade(PAL.dim, .35); p2.lineWidth = 1;
  p2.beginPath(); p2.moveTo(X(0), y0); p2.lineTo(X(0), y1); p2.stroke();

  for (i = 0; i < series.length; i++) {
    p2.beginPath();
    for (j = 0; j < series[i].length; j++) {
      j ? p2.lineTo(X(xs[j]), Y(series[i][j])) : p2.moveTo(X(xs[j]), Y(series[i][j]));
    }
    p2.strokeStyle = cols[i]; p2.lineWidth = 2; p2.lineJoin = 'round'; p2.stroke();
  }

  var cx = X(isHeave ? mean : diff);
  p2.setLineDash([2, 3]); p2.strokeStyle = fade(PAL.dim, .55);
  p2.beginPath(); p2.moveTo(cx, y0); p2.lineTo(cx, y1); p2.stroke(); p2.setLineDash([]);
  var cur = key === 'camber' ? [pose.camberL, pose.camberR] :
            key === 'lateral' ? [heavePose.d[1]] :
            key === 'longitudinal' ? [heavePose.d[0]] :
            isAs ? [rearAntiSquatOf(heavePose)] : [pose.thrust];
  for (i = 0; i < cur.length; i++) {
    p2.beginPath(); p2.arc(cx, Y(cur[i]), 4, 0, 6.2832);
    p2.fillStyle = cols[i]; p2.fill();
    p2.strokeStyle = PAL.card; p2.lineWidth = 1.6; p2.stroke();
  }

  if (key === 'camber') {
    cell.spec.innerHTML =
      '<span>左 <b>' + pose.camberL.toFixed(2) + '°</b> <span class="' +
        (alignOk(a, pose.camberL) ? 'ok' : 'no') + '">偏差 ' + alignDelta(a, pose.camberL) +
        '</span></span>' +
      '<span>右 <b>' + pose.camberR.toFixed(2) + '°</b> <span class="' +
        (alignOk(a, pose.camberR) ? 'ok' : 'no') + '">偏差 ' + alignDelta(a, pose.camberR) +
        '</span></span>' +
      '<span>标准 <i>' + specText(a) + '</i></span>' +
      '<span>轮高差 <b>' + signed(diff, 1) + ' mm</b></span>';
  } else if (isDisp) {
    var dv = key === 'lateral' ? heavePose.d[1] : heavePose.d[0];
    var dw = key === 'lateral' ? rearLateralWord(dv) : rearLongWord(dv);
    cell.spec.innerHTML = '<span><b>' + dispText(dv) + '</b> <i>（' + dw + '）</i></span>' +
      '<span>' + (key === 'lateral' ? '右移为正' : '后移为正') + ' · 零线=原厂</span>';
  } else if (isAs) {
    cell.spec.innerHTML = '<span><b>' + pctText(cur[0]) + '</b> <i>加速抗下蹲</i></span>' +
      '<span>零线=无抗下蹲</span>';
  } else {
    cell.spec.innerHTML = '<span><b>' + pose.thrust.toFixed(2) + '°</b> <i>标准 ' +
      specText(a) + '</i></span>' +
      '<span class="' + (alignOk(a, pose.thrust) ? 'ok' : 'no') + '">偏差 ' +
      alignDelta(a, pose.thrust) + '</span>';
  }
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
/** Rear presets: both wheels glide to the marked ride height together. */
function glideRear(tL, tR) {
  tL = clampT(tL); tR = clampT(tR);
  cancelAnimationFrame(glideRAF);
  var a0 = st.tL, b0 = st.tR, t0 = performance.now();
  (function step(now) {
    var k = Math.min(1, (now - t0) / 260), e = 1 - Math.pow(1 - k, 3);
    st.tL = a0 + (tL - a0) * e; st.tR = b0 + (tR - b0) * e;
    draw();
    if (k < 1) glideRAF = requestAnimationFrame(step);
  })(t0);
}

/* --------------------------------------------------------- mount adjust
 * The lower-arm pivots slide along the eccentric-bolt slots measured off the scanned bracket
 * (mount_slots.json -> geometry.js lca_adjust). Moving a pivot keeps the wheel where it is and
 * re-solves the link, so the four alignment rows and the charts respond live. */
function clampShift(v, lim) { return Math.max(-lim, Math.min(lim, v)); }

function rebuild() {
  wb = makeWb(st.sf, st.sr, st.ucaOn, st.uf, st.ur);
  AT_SPEC = wb.solveWheelHeight(Z_SPEC) || wb.solve(0);
  W0 = wb.angleWindow();
  EW = [wb.solve(W0[0]).travel - FAC, wb.solve(W0[1]).travel - FAC];
  MECH_DROP = Math.min(EW[0], EW[1]);
  BUMP_STOP = G.bump_stop ? G.bump_stop.rel_mm
    : (wb.solveShockLength(M3D.DAMPER.solid_mm) || AT_SPEC).travel - FAC;
  REL_DROP = MECH_DROP + .1; REL_BUMP = Math.max(BUMP_STOP - .1, STOCK[1]);
  AT_DROP = poseAtRel(REL_DROP); AT_BUMP = poseAtRel(REL_BUMP);
  LO_TH = Math.min(AT_DROP.theta, AT_BUMP.theta);
  HI_TH = Math.max(AT_DROP.theta, AT_BUMP.theta);
  SER = null; BASER = null;
  if (window.__app) {
    window.__app.wb = wb;
    if (window.__app.domain) { window.__app.domain[0] = REL_DROP; window.__app.domain[1] = REL_BUMP; }
    if (window.__app.stroke) { window.__app.stroke[0] = MECH_DROP; window.__app.stroke[1] = BUMP_STOP; }
  }
}

var adjPanel = document.getElementById('adj');
var adjToggleEl = document.getElementById('adjToggle');
var adjOpen = false;
var adjFEl = document.getElementById('adjF'), adjREl = document.getElementById('adjR');
var adjFvEl = document.getElementById('adjFv'), adjRvEl = document.getElementById('adjRv');
var adjFrEl = document.getElementById('adjFr'), adjRrEl = document.getElementById('adjRr');
var adjUcaEl = document.getElementById('adjUca'), adjLcaEl = document.getElementById('adjLca');
var adjUFEl = document.getElementById('adjUF'), adjUREl = document.getElementById('adjUR');
var adjUFRowEl = document.getElementById('adjUFRow'), adjURRowEl = document.getElementById('adjURRow');
var adjUFvEl = document.getElementById('adjUFv'), adjURvEl = document.getElementById('adjURv');
var adjUFrEl = document.getElementById('adjUFr'), adjURrEl = document.getElementById('adjURr');
var adjAlignEl = document.getElementById('adjAlign');
var adjResetEl = document.getElementById('adjReset');
var adjHelpEl = document.getElementById('adjHelp'), adjNoteEl = document.getElementById('adjNote');

function lowerLimitF() { return st.lcaOn ? LCA_RANGE : ADJ.front.half_travel_mm; }
function lowerLimitR() { return st.lcaOn ? LCA_RANGE : ADJ.rear.half_travel_mm; }

function setAdjOpen(open) {
  adjOpen = !!open;
  if (adjPanel) adjPanel.className = adjOpen ? 'open' : '';
  if (adjToggleEl && adjToggleEl.setAttribute) {
    adjToggleEl.setAttribute('aria-expanded', adjOpen ? 'true' : 'false');
  }
  if (!adjOpen && adjNoteEl) {
    adjNoteEl.className = '';
    if (adjHelpEl) {
      adjHelpEl.className = '';
      if (adjHelpEl.setAttribute) adjHelpEl.setAttribute('aria-expanded', 'false');
    }
  }
}

function syncAdj() {
  if (!ADJ) return;
  var limF = lowerLimitF(), limR = lowerLimitR();
  if (adjFEl) {
    adjFEl.min = (-limF).toFixed(2); adjFEl.max = limF.toFixed(2);
    adjFEl.value = st.sf.toFixed(2);
  }
  if (adjREl) {
    adjREl.min = (-limR).toFixed(2); adjREl.max = limR.toFixed(2);
    adjREl.value = st.sr.toFixed(2);
  }
  if (adjFvEl) adjFvEl.textContent = signed(st.sf, 2) + ' mm';
  if (adjRvEl) adjRvEl.textContent = signed(st.sr, 2) + ' mm';
  if (adjFrEl) adjFrEl.textContent = st.lcaOn ? '±' + LCA_RANGE + ' mm' : '±' + limF.toFixed(2) + ' mm';
  if (adjRrEl) adjRrEl.textContent = st.lcaOn ? '±' + LCA_RANGE + ' mm' : '±' + limR.toFixed(2) + ' mm';
  if (adjLcaEl) adjLcaEl.checked = st.lcaOn;
  if (adjUcaEl) adjUcaEl.checked = st.ucaOn;
  if (adjUFEl) { adjUFEl.disabled = !st.ucaOn; adjUFEl.value = st.uf.toFixed(2); }
  if (adjUREl) { adjUREl.disabled = !st.ucaOn; adjUREl.value = st.ur.toFixed(2); }
  if (adjUFRowEl) adjUFRowEl.className = st.ucaOn ? 'ar' : 'ar frozen';
  if (adjURRowEl) adjURRowEl.className = st.ucaOn ? 'ar' : 'ar frozen';
  if (adjUFvEl) adjUFvEl.textContent = signed(st.uf, 2) + ' mm';
  if (adjURvEl) adjURvEl.textContent = signed(st.ur, 2) + ' mm';
}

function applyAdj(sf, sr) {
  if (!ADJ) return;
  cancelAnimationFrame(glideRAF);
  var relNow = curRel();
  if (sf !== null && sf !== undefined && isFinite(sf)) st.sf = clampShift(sf, lowerLimitF());
  if (sr !== null && sr !== undefined && isFinite(sr)) st.sr = clampShift(sr, lowerLimitR());
  rebuild();
  var s = poseAtRel(clampRel(relNow));
  if (s) st.th = s.theta;
  syncAdj();
  if (W && H) { fit(W, H); draw(); }
}

function applyLca(on, sf, sr) {
  if (!ADJ) return;
  cancelAnimationFrame(glideRAF);
  var relNow = curRel();
  if (on !== null && on !== undefined) st.lcaOn = !!on;
  if (sf !== null && sf !== undefined && isFinite(sf)) st.sf = sf;
  if (sr !== null && sr !== undefined && isFinite(sr)) st.sr = sr;
  st.sf = clampShift(st.sf, lowerLimitF());
  st.sr = clampShift(st.sr, lowerLimitR());
  rebuild();
  var s = poseAtRel(clampRel(relNow));
  if (s) st.th = s.theta;
  syncAdj();
  if (W && H) { fit(W, H); draw(); }
}

function applyUca(on, uf, ur) {
  if (!ADJ) return;
  cancelAnimationFrame(glideRAF);
  var relNow = curRel();
  if (on !== null && on !== undefined) st.ucaOn = !!on;
  if (!st.ucaOn) {
    st.uf = 0; st.ur = 0;
  } else {
    if (uf !== null && uf !== undefined && isFinite(uf)) st.uf = clampShift(uf, UCA_RANGE);
    if (ur !== null && ur !== undefined && isFinite(ur)) st.ur = clampShift(ur, UCA_RANGE);
  }
  rebuild();
  var s = poseAtRel(clampRel(relNow));
  if (s) st.th = s.theta;
  syncAdj();
  if (W && H) { fit(W, H); draw(); }
}

function alignNow() {
  if (!ADJ || !window.Wishbone.fitMounts) return null;
  cancelAnimationFrame(glideRAF);
  var relNow = curRel();
  var res = window.Wishbone.fitMounts(G, {
    shift: { front: st.sf, rear: st.sr }, uca: { front: st.uf, rear: st.ur },
    ucaOn: st.ucaOn, lcaOn: st.lcaOn, ucaRange: UCA_RANGE, lcaRange: LCA_RANGE,
    targets: { sai: SPEC.sai_deg.target_deg, caster: SPEC.caster_deg.target_deg,
               camber: SPEC.camber_deg.target_deg },
    z: Z_SPEC + relNow, theta: st.th
  });
  if (!res) return null;
  st.sf = clampShift(res.sf, lowerLimitF());
  st.sr = clampShift(res.sr, lowerLimitR());
  if (st.ucaOn) {
    st.uf = clampShift(res.uf, UCA_RANGE);
    st.ur = clampShift(res.ur, UCA_RANGE);
  } else {
    st.uf = 0; st.ur = 0;
  }
  rebuild();
  var s = poseAtRel(clampRel(relNow));
  if (s) st.th = s.theta;
  syncAdj();
  if (W && H) { fit(W, H); draw(); }
  return res;
}

if (!ADJ) {
  if (adjPanel) adjPanel.style.display = 'none';
} else {
  if (adjToggleEl) {
    adjToggleEl.onclick = function () { setAdjOpen(!adjOpen); };
  }
  if (adjFEl) {
    adjFEl.step = '0.01';
    adjFEl.oninput = adjFEl.onchange = function () { applyAdj(parseFloat(adjFEl.value), null); };
  }
  if (adjREl) {
    adjREl.step = '0.01';
    adjREl.oninput = adjREl.onchange = function () { applyAdj(null, parseFloat(adjREl.value)); };
  }
  if (adjLcaEl) adjLcaEl.onchange = function () {
    applyLca(!!adjLcaEl.checked, null, null);
  };
  if (adjUcaEl) adjUcaEl.onchange = function () { applyUca(!!adjUcaEl.checked, null, null); };
  if (adjUFEl) {
    adjUFEl.min = (-UCA_RANGE).toFixed(2); adjUFEl.max = UCA_RANGE.toFixed(2); adjUFEl.step = '0.01';
    adjUFEl.oninput = adjUFEl.onchange = function () {
      if (!st.ucaOn) { syncAdj(); return; }
      applyUca(null, parseFloat(adjUFEl.value), null);
    };
  }
  if (adjUREl) {
    adjUREl.min = (-UCA_RANGE).toFixed(2); adjUREl.max = UCA_RANGE.toFixed(2); adjUREl.step = '0.01';
    adjUREl.oninput = adjUREl.onchange = function () {
      if (!st.ucaOn) { syncAdj(); return; }
      applyUca(null, null, parseFloat(adjUREl.value));
    };
  }
  if (adjUFrEl) adjUFrEl.textContent = '±' + UCA_RANGE + ' mm';
  if (adjURrEl) adjURrEl.textContent = '±' + UCA_RANGE + ' mm';
  if (adjAlignEl) adjAlignEl.onclick = function () { alignNow(); };
  if (adjResetEl) adjResetEl.onclick = function () {
    applyAdj(FACTORY_SHIFT.front, FACTORY_SHIFT.rear);
    applyUca(null, 0, 0);
  };
  if (adjHelpEl && adjNoteEl) adjHelpEl.onclick = function () {
    var open = adjNoteEl.className !== 'show';
    adjNoteEl.className = open ? 'show' : '';
    adjHelpEl.className = open ? 'on' : '';
    if (adjHelpEl.setAttribute) adjHelpEl.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  if (adjHelpEl && adjNoteEl && document.addEventListener) {
    document.addEventListener('click', function (ev) {
      if (adjNoteEl.className !== 'show') return;
      var t = ev.target;
      if ((adjHelpEl.contains && adjHelpEl.contains(t)) ||
          (adjNoteEl.contains && adjNoteEl.contains(t))) return;
      adjNoteEl.className = ''; adjHelpEl.className = '';
      if (adjHelpEl.setAttribute) adjHelpEl.setAttribute('aria-expanded', 'false');
    });
  }
  syncAdj();
}

/* ---------------------------------------------------------------- inputs */

var drag = null;
function stagePt(e) {
  var r = cv.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function rearDown(e) {
  var p = stagePt(e), mode = 'wheel', side = null;
  if (p.x <= REAR_RAIL) { mode = 'rail'; side = 'L'; }
  else if (p.x >= W - REAR_RAIL) { mode = 'rail'; side = 'R'; }
  drag = { susp: 'rear', mode: mode, side: side, x: p.x, y: p.y, tL: st.tL, tR: st.tR };
  if (mode === 'rail') {
    var g = rearRailGeom(side), cur = side === 'L' ? st.tL : st.tR;
    drag.g = g;
    drag.grab = Math.abs(p.y - rrelY(g, cur)) <= THUMB_R + 8;
    drag.t0 = cur;
    if (!drag.grab) setRearRail(side, ryToRel(g, p.y));
  }
}
cv.addEventListener('pointerdown', function (e) {
  cv.setPointerCapture(e.pointerId);
  cancelAnimationFrame(glideRAF);
  if (st.susp === 'rear') { rearDown(e); return; }
  var p = stagePt(e), g = railGeom();
  drag = { mode: p.x <= RAIL ? 'rail' : 'wheel', x: p.x, y: p.y, rel0: curRel(), g: g };
  if (drag.mode === 'rail') {
    /* Grabbing the thumb itself keeps the offset under the finger; pressing bare track jumps. */
    drag.grab = Math.abs(p.y - relY(g, curRel())) <= THUMB_R + 8;
    if (!drag.grab) setRel(yToRel(g, p.y));
  }
});
cv.addEventListener('pointermove', function (e) {
  if (!drag) return;
  var p = stagePt(e);
  if (drag.susp === 'rear') {
    if (drag.mode === 'rail') {
      setRearRail(drag.side, drag.grab ? drag.t0 + (drag.y - p.y) / drag.g.pmm
                                       : ryToRel(drag.g, p.y));
    } else {
      var d = (drag.y - p.y) / cam.px;
      setRear(drag.tL + d, drag.tR + d);
    }
    return;
  }
  if (drag.mode === 'rail') {
    if (drag.grab) setRel(drag.rel0 + (drag.y - p.y) / drag.g.pmm);
    else setRel(yToRel(drag.g, p.y));
  } else {
    /* Use the rail's full-stage scale: the model projection is ~0.2 px/mm, so following cam.px
       would cover the whole 300 mm travel in a flick. */
    setRel(drag.rel0 + (drag.y - p.y) / drag.g.pmm);
  }
});
['pointerup', 'pointercancel'].forEach(function (t) {
  cv.addEventListener(t, function () { drag = null; });
});
cv.addEventListener('wheel', function (e) {
  e.preventDefault();
  if (e.shiftKey) {
    st.zoom = Math.max(.65, Math.min(2.2, st.zoom * (e.deltaY < 0 ? 1.08 : .92)));
    fit(W, H); draw();
  } else if (st.susp === 'rear') {
    var d = -e.deltaY / 400;
    setRear(st.tL + d, st.tR + d);
  } else {
    setRel(curRel() - e.deltaY / 400);
  }
}, { passive: false });
window.addEventListener('keydown', function (e) {
  var d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  if (st.susp === 'rear') {
    var s = d * (e.shiftKey ? 25 : 5);
    setRear(st.tL + s, st.tR + s);
  } else setRel(curRel() + d * (e.shiftKey ? 25 : 5));
});

function setView(v) {
  if (!VIEWS[v]) return;
  st.view = v;
  [].forEach.call(document.querySelectorAll('#views button'), function (x) {
    x.className = x.dataset.v === v ? 'on' : '';
  });
  if (st.susp === 'rear') buildRearCharts(); else buildCharts();
  fit(W, H); draw();
}
[].forEach.call(document.querySelectorAll('#views button'), function (b) {
  b.onclick = function () { setView(b.dataset.v); };
});
function setSusp(a) {
  if (a !== 'front' && a !== 'rear') return;
  cancelAnimationFrame(glideRAF);
  drag = null;
  st.susp = a;
  [].forEach.call(document.querySelectorAll('#axle button'), function (b) {
    b.className = b.dataset.a === a ? 'on' : '';
  });
  document.getElementById('board').className = a === 'rear' ? 'rear' : '';
  [].forEach.call(document.querySelectorAll('#views button'), function (b) {
    if (b.dataset.v === 'front') b.textContent = a === 'rear' ? '后视' : '前视';
  });
  if (a === 'rear') { CHARTS = null; buildRearCharts(); }
  else { RCHARTS = null; buildCharts(); }
  fit(W, H); draw();
}
[].forEach.call(document.querySelectorAll('#axle button'), function (b) {
  b.onclick = function () { setSusp(b.dataset.a); };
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
  if (qp('susp') === 'rear') {
    st.susp = 'rear';
    document.getElementById('board').className = 'rear';
    [].forEach.call(document.querySelectorAll('#axle button'), function (b) {
      b.className = b.dataset.a === 'rear' ? 'on' : '';
    });
    [].forEach.call(document.querySelectorAll('#views button'), function (b) {
      if (b.dataset.v === 'front') b.textContent = '后视';
    });
  }
  /* ?sf= / ?sr= reopen a saved eccentric position (mm from slot centre, + inboard). */
  if (ADJ) {
    var lcaLink = qp('lca'), sfLink = parseFloat(qp('sf')), srLink = parseFloat(qp('sr'));
    var lcaOnLink = lcaLink === '1' || lcaLink === 'true';
    var ucaLink = qp('uca'), ufLink = parseFloat(qp('uf')), urLink = parseFloat(qp('ur'));
    var ucaOnLink = ucaLink === '1' || ucaLink === 'true';
    if (lcaOnLink || isFinite(sfLink) || isFinite(srLink) ||
        ucaOnLink || isFinite(ufLink) || isFinite(urLink)) {
      setAdjOpen(true);
    }
    if (lcaOnLink || isFinite(sfLink) || isFinite(srLink)) {
      applyLca(lcaOnLink, isFinite(sfLink) ? sfLink : null, isFinite(srLink) ? srLink : null);
    }
    if (ucaOnLink || isFinite(ufLink) || isFinite(urLink)) {
      applyUca(true, isFinite(ufLink) ? ufLink : st.uf, isFinite(urLink) ? urLink : st.ur);
    }
  }
  /* ?lift keeps its old meaning - inches of body lift - so it lands on the droop side. */
  if (st.susp === 'front') {
    var lf = parseFloat(qp('lift'));
    if (isFinite(lf)) {
      var s = poseAtRel(clampRel(-lf * 25.4));
      if (s) st.th = s.theta;
    }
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
  window.__app = { st: st, wb: wb, G: G, asm: asm, rasm: rasm,
    cam: function () { return cam; }, proj: proj,
    tyreMid: tyreMid, contact: contact,
    railGeom: railGeom, relY: relY, yToRel: yToRel, thumbR: THUMB_R, railWidth: RAIL,
    rel: function () { return wb.solve(st.th).travel - FAC; },
    domain: [REL_DROP, REL_BUMP], stroke: [MECH_DROP, BUMP_STOP], presets: PRESETS, stock: STOCK,
    et: ET, views: VIEWS,
    scrub: function () { return scrubOf(wb.solve(st.th)); },
    scrubBase: function () { return scrubBaseOf(wbBase.solveWheelHeight(Z_SPEC + curRel())); },
    scrubSeries: function () { return series().s[SCRUB_KEY]; },
    kingpinGround: kingpinGround,
    kpOffset: function () { return kpOffsetOf(wb.solve(st.th)); },
    trail: function () { return trailOf(wb.solve(st.th)); },
    kpOffsetSeries: function () { return series().s[KP_OFFSET_KEY]; },
    trailSeries: function () { return series().s[TRAIL_KEY]; },
    motionRatio: function () { return motionRatioOf(wb.solve(st.th), wb); },
    rollCenter: function () { return rollCenterOf(wb.solve(st.th), wb); },
    antiDive: function () { return antiDiveOf(wb.solve(st.th), wb, AT_SPEC); },
    metricSeries: function (k) { return series().s[k]; },
    adj: ADJ ? {
      front: ADJ.front, rear: ADJ.rear,
      shifted: adjShifted,
      sf: function () { return st.sf; },
      sr: function () { return st.sr; },
      lcaOn: function () { return st.lcaOn; },
      ucaOn: function () { return st.ucaOn; },
      uf: function () { return st.uf; },
      ur: function () { return st.ur; },
      lcaRange: LCA_RANGE,
      ucaRange: UCA_RANGE,
      set: function (sf, sr) { applyAdj(sf, sr); },
      setLca: function (on, sf, sr) { applyLca(on, sf, sr); },
      setUca: function (on, uf, ur) { applyUca(on, uf, ur); },
      align: function () { return alignNow(); },
      reset: function () { applyAdj(FACTORY_SHIFT.front, FACTORY_SHIFT.rear); applyUca(null, 0, 0); },
      open: function () { return adjOpen; },
      setOpen: function (v) { setAdjOpen(v); },
      base: function () { return baseSeries(); }
    } : null,
    curves: function () {
      var cs = st.susp === 'rear' ? RCHARTS : CHARTS;
      return cs ? cs.map(function (c) { return c.key; }) : [];
    },
    susp: function () { return st.susp; }, setSusp: setSusp,
    rear: { solver: axle, G: GR, MESH: MR, views: REAR_VIEWS, range: RANGE, reference: REF,
            align: R_SPEC, presets: PRESETS, stock: RSTOCK, railWidth: REAR_RAIL,
            railGeom: rearRailGeom, relY: rrelY,
            yToRel: ryToRel, liftRows: rearLiftRows,
            t: function () { return { L: st.tL, R: st.tR }; },
            pose: function () { return axle.solve(st.tL, st.tR); },
            contact: rearContact,
            antiSquat: function () {
              var m = (st.tL + st.tR) / 2;
              return rearAntiSquatOf(axle.solve(m, m));
            },
            antiSquatSeries: function () { return rearSeries().s.antiSquat; },
            curves: function () { return RCHARTS ? RCHARTS.map(function (c) { return c.key; }) : []; } } };
  setInterval(function () {
    if (st.susp === 'rear') {
      console.log('rear faces ' + rasm.faces + ' in ' + rasm.runs + ' fills, ' + ms.toFixed(1) +
        ' ms, tL=' + st.tL.toFixed(1) + ', tR=' + st.tR.toFixed(1));
    } else {
      console.log('faces ' + asm.faces + ' in ' + asm.runs + ' fills, ' + ms.toFixed(1) + ' ms, θ=' +
        (st.th * 180 / Math.PI).toFixed(2) + '°, travel=' + (wb.solve(st.th).travel - FAC).toFixed(1));
    }
  }, 2000);
}
})();
