/* Headless checks for mesh3d.js: decode, pose reproduction, procedural shells, painter.
   Run: node test-mesh.js */
const fs = require('fs');
const p = require('path');
const vm = require('vm');

const dir = __dirname;
const sandbox = { console, Math, JSON, Buffer, Uint8Array, Int16Array, Uint16Array, Int32Array,
  Float32Array, Infinity, NaN, isFinite, setTimeout, Date, Array, Object, Error };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;                      // geometry.js / meshes.js assign to window.*
vm.createContext(sandbox);
const run = (f) => vm.runInContext(fs.readFileSync(p.join(dir, f), 'utf8'), sandbox);
run('kinematics.js');
run('mesh3d.js');
const G = (() => { const s = fs.readFileSync(p.join(dir, 'geometry.js'), 'utf8');
  vm.runInContext(s, sandbox); return sandbox.GEO; })();
const MESH = (() => { const s = fs.readFileSync(p.join(dir, 'meshes.js'), 'utf8');
  vm.runInContext(s, sandbox); return sandbox.MESH; })();

const K = sandbox.kin, M3D = sandbox.M3D;
let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('FAIL  ' + msg); } else console.log('PASS  ' + msg); };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, msg + ' (' + a.toFixed(4) + ' vs ' + b.toFixed(4) + ')');

/* ---- decode ---- */
const parts = {};
for (const k of Object.keys(MESH.parts)) parts[k] = M3D.decode(MESH.parts[k]);
let total = 0;
for (const k of Object.keys(parts)) {
  const s = parts[k];
  total += s.F.length / 3;
  near(s.V.length / 3, MESH.parts[k].nverts, 0, k + ': vertex count');
  near(s.F.length / 3, MESH.parts[k].ntri, 0, k + ': face count');
  let mx = 0;
  for (let i = 0; i < s.N.length; i++) mx = Math.max(mx, Math.abs(s.N[i]));
  ok(mx <= 1.000001 && mx > 0.9, k + ': face normals are unit length');
  const bad = Array.from(s.F).some((v) => v >= s.V.length / 3);
  ok(!bad, k + ': every index is in range');
}
console.log('      ' + total + ' shell triangles loaded');

/* ---- the rigid poses must reproduce the solver's own hard points ---- */
const wb = new sandbox.Wishbone(G);
const apply = (pose, q) => K.add(K.matVec(pose.M, q), pose.T);
let worst = 0, worstWhat = '';
for (const frac of [0, 0.2, 0.35, 0.62, 0.99]) {
  const win = wb.angleWindow();
  const th = win[0] + (win[1] - win[0]) * frac;
  const s = wb.solve(th);
  const P = M3D.poses(wb, s);
  const chk = (name, got, want) => {
    const d = K.len(K.sub(got, want));
    if (d > worst) { worst = d; worstWhat = name + ' at travel ' + s.travel.toFixed(1) + ' mm'; }
  };
  chk('lca carries the lower ball', apply(P.lca, wb.bl0), s.ballLower);
  chk('lca carries the shock eye', apply(P.lca, wb.sl0), s.shockLower);
  chk('uca carries the upper ball', apply(P.uca, wb.bu0), s.ballUpper);
  chk('knuckle carries both balls', apply(P.knuckle, wb.bu0), s.ballUpper);
  chk('knuckle lower socket', apply(P.knuckle, wb.bl0), s.ballLower);
  chk('wheel centre rides the knuckle', apply(P.wheel, wb.w0), s.wheelCentre);
  ok(K.len(K.sub(apply(P.wheel, K.add(wb.w0, [0, 0, 100])), K.add(s.wheelCentre,
    K.matVec(P.wheel.M, [0, 0, 100]))) ) < 1e-9, 'wheel pose is rigid at travel ' + s.travel.toFixed(0));
}
near(worst, 0, 1e-6, 'every shell tracks its hard points (' + worstWhat + ')');

/* the kingpin length must not change under the knuckle rotation */
{
  const s = wb.solve(wb.angleWindow()[1] * 0.7), P = M3D.poses(wb, s);
  near(K.len(K.sub(apply(P.knuckle, wb.bu0), apply(P.knuckle, wb.bl0))), wb.kLen, 1e-6,
    'knuckle rotation conserves the kingpin length');
}

/* ---- procedural tyre ---- */
const tyre = M3D.tyreShell(G, MESH.wheel);
{
  const V = tyre.tyre.V, R = MESH.wheel.tyre_radius_mm, ax = K.unit(G.spin_axis);
  let rmax = 0, rmin = 1e9, aLo = 1e9, aHi = -1e9;
  for (let i = 0; i < V.length; i += 3) {
    const w = K.sub([V[i], V[i + 1], V[i + 2]], G.wheel_centre);
    const a = K.dot(w, ax), r = K.len(K.sub(w, K.mul(ax, a)));
    rmax = Math.max(rmax, r); rmin = Math.min(rmin, r);
    aLo = Math.min(aLo, a); aHi = Math.max(aHi, a);
  }
  near(rmax, R, R * 0.02, 'tyre crown matches the measured outer radius');
  near(aHi - aLo, MESH.wheel.section_width_mm, 6, 'tyre section width matches the scan');
  ok(rmin > 150, 'tyre is a ring with the hub visible through it (inner r ' + rmin.toFixed(0) + ' mm)');
  ok(tyre.tyre.F.length % 3 === 0, 'tyre indices are triplets');
  ok(tyre.spokes.N.length === tyre.spokes.F.length, 'spokes shade too, not just the tyre');
  console.log('      tyre ' + tyre.tyre.F.length / 3 + ' tri, spokes ' + tyre.spokes.F.length / 3 + ' tri');
}

/* ---- procedural damper: a tube with spring seats, not a line ---- */
{
  const out = {};
  const s = wb.solve(0);
  const axis = K.sub(s.shockLower, G.shock[0]);       // chassis eye down to the arm eye
  const L = s.shockLength;
  M3D.damperShell(out, G.shock[0], axis, L, 20);
  const nF = out.F.length / 3;
  let rmax = 0, span = [1e9, -1e9];
  const u = K.unit(axis);
  for (let i = 0; i < out.V.length; i += 3) {
    const w = K.sub([out.V[i], out.V[i + 1], out.V[i + 2]], G.shock[0]);
    const t = K.dot(w, u);
    rmax = Math.max(rmax, K.len(K.sub(w, K.mul(u, t))));
    span[0] = Math.min(span[0], t); span[1] = Math.max(span[1], t);
  }
  near(span[1], L, 0.5, 'damper runs exactly eye-to-eye at the scanned length');
  ok(rmax > 15 && rmax < 80, 'damper has a real tube radius (' + rmax.toFixed(1) + ' mm), not a line');

  /* the body is anchored on the lower eye: extending only ever pulls rod out of the guide */
  M3D.damperShell(out, G.shock[0], axis, L + 90, 20);
  const sec = M3D.damperSection(L + 90);
  let bodyEnd = 0, pans = 0, mono = true;
  for (const q of sec) {
    /* the tube wall, not the pans: r in [bodyR, collarR] */
    if (q[1] >= M3D.DAMPER.bodyR - 1 && q[1] <= M3D.DAMPER.collarR + 1) {
      bodyEnd = Math.max(bodyEnd, q[0]);
    }
    if (q[1] >= M3D.DAMPER.seatUpR - 1) pans++;
  }
  for (let i = 1; i < sec.length; i++) if (sec[i][0] < sec[i - 1][0]) mono = false;
  near(bodyEnd, M3D.DAMPER.bodyT, 1, 'growing the damper keeps the body on the lower mount');
  ok(sec.length === M3D.damperSection(L).length, 'topology is fixed, so only the rows move');
  ok(mono, 'the section runs monotonically up from the lower eye');
  ok(pans === 4, 'both spring seats stand off the tube (' + pans + ' pan rows)');
  /* the shortest length the app will ask for: still monotonic, still only rod retracts */
  const short = M3D.damperSection(495);
  let mono2 = true;
  for (let i = 1; i < short.length; i++) if (short[i][0] < short[i - 1][0]) mono2 = false;
  ok(mono2 && short.length === sec.length, 'the tube still closes at the bump-stop length');
  /* the rear live axle can pull its dampers well below 423.9 mm: the profile scales instead of folding */
  const rearL = 310;
  const fit = M3D.damperSection(rearL);
  let mono3 = true, maxR = 0;
  for (let i = 1; i < fit.length; i++) if (fit[i][0] < fit[i - 1][0]) mono3 = false;
  for (const q of fit) maxR = Math.max(maxR, q[1]);
  ok(mono3 && fit.length === sec.length && fit[0][0] === 0 &&
     Math.abs(fit[fit.length - 1][0] - rearL) < 1e-9,
    'a ' + rearL + ' mm rear damper still runs monotonically eye-to-eye');
  near(M3D.damperMouth(rearL), M3D.DAMPER.bodyT * rearL / M3D.DAMPER.solid_mm, 1e-9,
    'and its guide collar scales with the fitted body');
  near(M3D.damperMouth(520), M3D.DAMPER.bodyT, 1e-9, 'while a normal damper keeps the scanned collar');
  ok(maxR > 40 && maxR <= M3D.DAMPER.seatLowR + 1, 'spring seats keep their radii when fitted');
  console.log('      damper ' + nF + ' tri, ' + sec.length + ' section rows, ' + pans + ' seat rows');
}

/* ---- painter: a real frame with the stub context ---- */
{
  let fills = 0, styles = 0, lastStyle = null, tris = 0, wrong = 0, badPath = 0;
  let vert = 0; const xs = [];
  const ctx = {
    set fillStyle(v) { if (v !== lastStyle) styles++; lastStyle = v; },
    get fillStyle() { return lastStyle; },
    beginPath() { vert = 0; },
    moveTo(x, y) { vert = 0; xs[0] = x; xs[1] = y; vert = 2; },
    lineTo(x, y) { xs[vert] = x; xs[vert + 1] = y; vert += 2; },
    closePath() {
      if (vert !== 6) { badPath++; return; }
      tris++;
      if ((xs[2] - xs[0]) * (xs[5] - xs[1]) - (xs[3] - xs[1]) * (xs[4] - xs[0]) < 0) wrong++;
    },
    fill() { fills++; }
  };
  const grey = M3D.shadeStyle([152, 160, 174], 0.3, 0.34, 0.62, K.unit([0.4, 0.5, 0.77]), 0.6);
  const view = { right: [1, 0, 0], up: [0, 0, 1], fwd: [0, -1, 0], target: [0, -700, 0],
    off: [0, 0, 0], px: 0.42, cx: 190, cy: 330 };
  const pt = new M3D.Painter(40000);
  const s = wb.solve(0), P = M3D.poses(wb, s);
  pt.begin();
  const counts = {
    knuckle: pt.add(parts.knuckle, P.knuckle, view, grey, 1.4),
    lca: pt.add(parts.lca, P.lca, view, grey, 1.4),
    uca: pt.add(parts.uca, P.uca, view, grey, 1.4),
    tyre: pt.add(tyre.tyre, P.wheel, view, grey, 1.4),
    spokes: pt.add(tyre.spokes, P.wheel, view, grey, 1.4)
  };
  const drawn = pt.flush(ctx);
  ok(drawn === Object.values(counts).reduce((a, b) => a + b, 0), 'painter drew what it queued');
  ok(badPath === 0 && tris === drawn, 'each face is one 3-point subpath (' + tris + ')');
  ok(wrong === 0, 'stored triangles all wind the same way, so a merged fill unions');
  ok(fills * 4 < drawn, 'same-colour runs merged: ' + fills + ' fills for ' + drawn + ' faces');
  ok(styles <= fills, 'fillStyle set at most once per fill (' + styles + ')');

  /* back to front: the counting sort leaves out[] monotonic in key, near -> far */
  const key = pt.val, order = pt.out;
  let inv = 0;
  for (let i = 1; i < drawn; i++) if (key[order[i]] < key[order[i - 1]]) inv++;
  ok(inv === 0, 'depth sort is monotonic (' + inv + ' inversions)');
  ok(pt.n === 0, 'flush consumed the queue');
  console.log('      front view ' + drawn + ' faces merged into ' + fills + ' fills, ' +
    JSON.stringify(counts));
}

/* ---- assembly: the whole grey model across the stroke the app will drive ---- */
/* Compression is the damper's own solid length; droop is the wishbone loop closing, which
   happens just before the tube could extend to the length M3D.STROKE publishes. */
const DROOP = (() => {
  const w = wb.angleWindow();
  const a = wb.solve(w[0]), b = wb.solve(w[1]);
  return a.shockLength > b.shockLength ? a : b;
})();
const STROKE = [wb.solveShockLength(M3D.DAMPER.solid_mm), DROOP];
{
  ok(STROKE[0] && STROKE[1], 'the solver reaches both ends of the drawn stroke');
  ok(DROOP.shockLength < M3D.STROKE.max,
    'droop is set by the arms, not the tube: the loop closes at ' +
    DROOP.shockLength.toFixed(1) + ' mm against a ' + M3D.STROKE.max + ' mm stroke');
  console.log('      stroke ' + M3D.STROKE.min + '-' + DROOP.shockLength.toFixed(1) +
    ' mm eye-to-eye = travel ' + STROKE[0].travel.toFixed(1) + ' down to ' + STROKE[1].travel.toFixed(1));
  const metal = M3D.shadeStyle([152, 160, 174], 0.3, 0.34, 0.62, K.unit([0.4, 0.5, 0.77]), 0.6);
  const rubber = M3D.shadeStyle([104, 112, 124], 0.32, 0.3, 0.58, K.unit([0.4, 0.5, 0.77]), 0.55);
  const asm = new M3D.Assembly(G, MESH).theme(metal, rubber, metal);
  const view = { right: [1, 0, 0], up: [0, 0, 1], fwd: [0, -1, 0], target: [0, -700, 0],
    off: [0, 0, 0], px: 0.42, cx: 190, cy: 330 };
  const ctx = { fillStyle: '', beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {} };
  const asmPose = (f) => wb.solve(STROKE[0].theta + (STROKE[1].theta - STROKE[0].theta) * f);
  let drawn = 0;
  for (const frac of [0, 0.3, 0.55, 0.9, 1]) {
    const pose = asmPose(frac);
    drawn = asm.draw(ctx, view, wb, pose, 1.4);
    ok(drawn > 1000, 'assembly drew ' + drawn + ' faces at travel ' + pose.travel.toFixed(0));
    ok(asm.runs * 4 < drawn, 'three shade styles still merge into ' + asm.runs + ' runs');
    ok(pose.shockLength <= M3D.STROKE.max + 1 && pose.shockLength >= M3D.STROKE.min - 1,
      'stroke pose stays inside the drawn tube (' + pose.shockLength.toFixed(1) + ' mm)');
    const pr = M3D.project(view, pose.wheelCentre);
    near(Math.abs(pr[0] - (view.cx + view.px * (pose.wheelCentre[0] - view.target[0]))), 0, 1e-6,
      'project uses the page camera basis (x)');
    near(Math.abs(pr[1] - (view.cy - view.px * (pose.wheelCentre[2] - view.target[2]))), 0, 1e-6,
      'project uses the page camera basis (y)');
  }
  console.log('      assembly ' + drawn + ' faces / ' + asm.runs + ' fills per frame');
}

/* ---- overlay: the hard-point lines on top of the grey model ---- */
{
  const metal = M3D.shadeStyle([152, 160, 174], 0.3, 0.34, 0.62, K.unit([0.4, 0.5, 0.77]), 0.6);
  const asm = new M3D.Assembly(G, MESH).theme(metal, metal, metal);
  const view = { right: [1, 0, 0], up: [0, 0, 1], fwd: [0, -1, 0], target: [0, -700, 0],
    off: [12, 0, -30], px: 0.42, cx: 190, cy: 330 };
  const pts = [];
  let stroke = null;
  const col = {
    arm: { line: 'rgba(59,130,246,.9)', fill: 'rgba(59,130,246,.14)', w: 2 },
    tube: { line: 'rgba(234,179,8,.95)', fill: 'rgba(234,179,8,.16)', w: 2 },
    knu: { line: 'rgba(239,68,68,.95)', fill: 'rgba(239,68,68,.15)', w: 2 },
    frame: { line: 'rgba(148,163,184,.7)' }
  };
  const ctx = {
    set fillStyle(v) { if (stroke) stroke.fill = v; },
    set strokeStyle(v) { if (stroke) stroke.stroke = v; },
    set lineWidth(v) { if (stroke) stroke.width = v; },
    set lineCap(v) {}, setLineDash(d) { if (stroke) stroke.dash = d; },
    save() {}, restore() {},
    beginPath() { stroke = { pts: [] }; pts.push(stroke); },
    moveTo(x, y) { stroke && stroke.pts.push([x, y]); },
    lineTo(x, y) { stroke && stroke.pts.push([x, y]); },
    closePath() {}, arc(x, y) { stroke && (stroke.arc = 1, stroke.pts.push([x, y])); },
    fill() { stroke && (stroke.filled = 1); },
    stroke() { stroke && (stroke.stroked = 1); }
  };
  const pose = wb.solve(0.1);
  asm.draw(ctx, view, wb, pose, 60);            // culled to nothing; only the overlay is under test
  const n0 = pts.length;
  asm.overlay(ctx, view, wb, pose, col);
  const paths = pts.slice(n0);
  ok(paths.length > 12, 'overlay issued ' + paths.length + ' paths');
  /* every painted hard point must land where project() says it does, ground offset included */
  const want = {
    'UCA front mount': wb.uf, 'UCA rear mount': wb.ur, 'LCA front mount': wb.lf,
    'LCA rear mount': wb.lr, 'damper upper eye': wb.su, 'damper lower eye': pose.shockLower,
    'upper ball': pose.ballUpper, 'lower ball': pose.ballLower, 'wheel centre': pose.wheelCentre
  };
  const off = view.off, tg = view.target;
  const scr = (q) => [view.cx + view.px * (q[0] + off[0] - tg[0]),
                      view.cy - view.px * (q[2] + off[2] - tg[2])];   // right = +X, up = +Z
  const seen = (q) => {
    const s = scr(q);
    return paths.some((pa) => pa.pts.some((v) => Math.abs(v[0] - s[0]) < 1e-6 && Math.abs(v[1] - s[1]) < 1e-6));
  };
  for (const k of Object.keys(want)) ok(seen(want[k]), 'overlay draws ' + k + ' at its projected spot');
  const fills = paths.filter((p) => p.filled && p.stroked && p.pts.length === 3);
  ok(fills.length >= 3, 'three closed 3-point faces: both arms and the knuckle');
  const hues = paths.filter((p) => p.filled).map((p) => (p.fill || '').slice(5, 18));
  ok(hues.some((h) => h.indexOf('59,130,246') === 0) && hues.some((h) => h.indexOf('234,179,8') === 0) &&
    hues.some((h) => h.indexOf('239,68,68') === 0), 'arms blue, damper yellow, knuckle red');
  /* 4 joint bosses (2 balls, 2 damper eyes) + 5 chassis anchors drawn as symbols */
  ok(paths.filter((p) => p.arc).length === 9, 'bosses and anchors all render as circles');
  ok(paths.filter((p) => p.dash).length >= 2, 'kingpin and wheel axis are dashed construction lines');
  /* the damper is drawn as the two pieces it is: a wide body fixed to the lower arm, a slim rod
     above it, and only the rod's exposed length moves */
  const bars = paths.filter((q) => q.filled && q.stroked && q.pts.length === 4);
  const pt = (b, i) => b.pts[i];
  const wid = (b) => Math.hypot(pt(b, 0)[0] - pt(b, 3)[0], pt(b, 0)[1] - pt(b, 3)[1]);
  const run = (b) => Math.hypot(pt(b, 0)[0] - pt(b, 1)[0], pt(b, 0)[1] - pt(b, 1)[1]);
  ok(bars.length === 2 && wid(bars[0]) > wid(bars[1]) * 2,
    'two silhouettes, body ' + wid(bars[0]).toFixed(1) + ' px across against a rod of ' +
    wid(bars[1]).toFixed(1) + ' px');
  ok(run(bars[0]) > run(bars[1]), 'and the body is the long member (' + run(bars[0]).toFixed(0) +
    ' px against ' + run(bars[1]).toFixed(0) + ')');
  const n1 = pts.length;
  asm.overlay(ctx, view, wb, DROOP, col);
  const rod2 = pts.slice(n1).filter((q) => q.filled && q.stroked && q.pts.length === 4)[1];
  ok(run(rod2) > run(bars[1]) + 5, 'drooping the wheel pulls ' + (run(rod2) - run(bars[1])).toFixed(0) +
    ' px more rod out of the guide');
  const n2 = pts.length;
  asm.overlay(ctx, view, wb, STROKE[0], col);
  const rod3 = pts.slice(n2).filter((q) => q.filled && q.stroked && q.pts.length === 4)[1];
  ok(run(rod3) < run(bars[1]) - 5, 'and compressing to the bump stop buries it again (' +
    run(rod3).toFixed(0) + ' px left)');
}

/* ---- timing, since this whole design lives or dies on it ---- */
{
  const metal = M3D.shadeStyle([152, 160, 174], 0.3, 0.34, 0.62, K.unit([0.4, 0.5, 0.77]), 0.6);
  const asm = new M3D.Assembly(G, MESH).theme(metal,
    M3D.shadeStyle([104, 112, 124], 0.32, 0.3, 0.58, K.unit([0.4, 0.5, 0.77]), 0.55), metal);
  const view = { right: [1, 0, 0], up: [0, 0, 1], fwd: [0, -1, 0], target: [0, -700, 0],
    off: [0, 0, 0], px: 0.42, cx: 190, cy: 330 };
  const ctx = { fillStyle: '', beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {} };
  const th0 = STROKE[0].theta, dth = STROKE[1].theta - th0;
  let faces = 0;
  const t0 = Date.now();
  const ITER = 60;
  for (let i = 0; i < ITER; i++) faces = asm.draw(ctx, view, wb, wb.solve(th0 + dth * (i % 40) / 40), 1.4);
  const ms = (Date.now() - t0) / ITER;
  console.log('      ' + faces + ' faces per frame, ' + ms.toFixed(2) +
    ' ms/frame on node (canvas stub - the browser pays for the real rasterisation)');
  ok(ms < 12, 'the CPU half of a frame leaves the browser room to rasterise');
}

console.log(fails ? '\n' + fails + ' FAILED' : '\nall mesh checks passed');
process.exit(fails ? 1 : 0);
