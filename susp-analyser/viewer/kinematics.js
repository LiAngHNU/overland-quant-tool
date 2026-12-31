/* Spatial kinematics solver for the long/short-arm IRS - JS port of kinematics.py.
 *
 * Mechanism: frame ->[revolute] upper arm ->[ball] knuckle <-[ball] lower arm <-[revolute] frame.
 * The knuckle's twist about the kingpin is the steering DOF and is held at its reference
 * value (zero twist), so the whole assembly has one DOF driven by the lower-arm angle.
 *
 * Solved in closed form, no iteration:
 *   theta_l -> lower ball -> (circle UCA path n sphere) -> upper ball
 *           -> kingpin direction -> zero-twist knuckle rotation -> everything else
 *
 * Coordinates: X +rearward, Y +right, Z +up, millimetres. The LEFT corner lives at -Y.
 */
(function (global) {
  'use strict';

  var sub = function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; };
  var add = function (a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; };
  var mul = function (a, s) { return [a[0] * s, a[1] * s, a[2] * s]; };
  var dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
  var cross = function (a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  };
  var len = function (a) { return Math.sqrt(dot(a, a)); };
  var unit = function (a) { var l = len(a) || 1; return mul(a, 1 / l); };
  var DEG = 180 / Math.PI;

  /* Rodrigues rotation about a unit axis, as a row-major 3x3. */
  function rotMat(k, th) {
    var c = Math.cos(th), s = Math.sin(th);
    var K = [[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]];
    var o = [], i, j;
    for (i = 0; i < 3; i++) {
      o.push([]);
      for (j = 0; j < 3; j++) {
        o[i].push((i === j ? c : 0) + (1 - c) * k[i] * k[j] + s * K[i][j]);
      }
    }
    return o;
  }

  function matVec(M, v) {
    return [M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
            M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
            M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2]];
  }

  /* Minimal (zero-twist) rotation carrying unit a onto unit b. */
  function swing(a, b) {
    a = unit(a); b = unit(b);
    var v = cross(a, b), c = dot(a, b);
    if (c > 1 - 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    if (c < -1 + 1e-12) {
      var t = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      return rotMat(unit(cross(a, t)), Math.PI);
    }
    var K = [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]];
    var o = [], i, j;
    for (i = 0; i < 3; i++) {
      o.push([]);
      for (j = 0; j < 3; j++) {
        var s2 = 0, k2;
        for (k2 = 0; k2 < 3; k2++) s2 += K[i][k2] * K[k2][j];
        o[i].push((i === j ? 1 : 0) + K[i][j] + s2 / (1 + c));
      }
    }
    return o;
  }

  /* Centre / radius / in-plane basis of the circle traced by `point` about `axis`.
   * e1 runs along the radius at the reference pose, so theta = 0 is that pose. */
  function circle(axis, pivot, point) {
    var w = sub(point, pivot);
    var c = add(pivot, mul(axis, dot(w, axis)));
    var r = len(sub(point, c));
    var e1 = unit(sub(point, c));
    return { c: c, r: r, e1: e1, e2: cross(axis, e1) };
  }

  function onCircle(cr, th) {
    return add(cr.c, add(mul(cr.e1, cr.r * Math.cos(th)), mul(cr.e2, cr.r * Math.sin(th))));
  }

  /* hp: {uca_mount:[f,r], lca_mount:[f,r], kingpin:[upper,lower], shock:[upper,lower],
          wheel_centre:[x,y,z], spin_axis:[x,y,z], side:'left'|'right', lca_adjust:{front,rear}}
     shift: optional {front,rear} eccentric-bolt positions in mm from each slot's centre (+inboard).
     uca: optional {front,rear} adjustable upper-arm mount offsets in mm (+inboard, ±UCA_RANGE_MM).
     Each arm is rigid: moving its chassis pivots carries the ball joint and damper eye along on
     the minimal rotation that maps the old pivot line onto the new one. */
  function Wishbone(hp, shift, uca) {
    var left = (hp.side || 'left') === 'left';
    this.out = left ? -1 : 1;

    this.uf = hp.uca_mount[0]; this.ur = hp.uca_mount[1];
    this.lf = hp.lca_mount[0]; this.lr = hp.lca_mount[1];
    this.bu0 = hp.kingpin[0]; this.bl0 = hp.kingpin[1];
    this.su = hp.shock[0]; this.sl0 = hp.shock[1];
    this.w0 = hp.wheel_centre;
    this.h0 = unit(hp.spin_axis || [0, this.out, 0]);
    this.adj = hp.lca_adjust || null;
    this.shift = this.adj && shift ? { front: shift.front, rear: shift.rear } : null;
    this.armMove = null;
    this.ucaMove = null;
    if (this.shift) {
      var lf0 = this.lf, lr0 = this.lr, f = this.adj.front, r = this.adj.rear;
      var df = this.shift.front - f.current_mm, dr = this.shift.rear - r.current_mm;
      this.lf = add(lf0, [0, f.slot_axis_yz[0] * df, f.slot_axis_yz[1] * df]);
      this.lr = add(lr0, [0, r.slot_axis_yz[0] * dr, r.slot_axis_yz[1] * dr]);
      var m0 = mul(add(lf0, lr0), 0.5), m1 = mul(add(this.lf, this.lr), 0.5);
      var Rm = swing(sub(lr0, lf0), sub(this.lr, this.lf));
      var tA = sub(m1, matVec(Rm, m0));
      var carry = function (p) { return add(matVec(Rm, p), tA); };
      this.bl0 = carry(this.bl0);
      this.sl0 = carry(this.sl0);
      this.armMove = { M: Rm, T: tA };
    }
    if (uca) {
      var uf0 = this.uf, ur0 = this.ur, ufv = uca.front || 0, urv = uca.rear || 0;
      if (Math.abs(ufv) > 1e-9 || Math.abs(urv) > 1e-9) {
        var inb = -this.out;                      // + is inboard on either side
        this.uf = add(uf0, [0, inb * ufv, 0]);
        this.ur = add(ur0, [0, inb * urv, 0]);
        var um0 = mul(add(uf0, ur0), 0.5), um1 = mul(add(this.uf, this.ur), 0.5);
        var Ru = swing(sub(ur0, uf0), sub(this.ur, this.uf));
        var tU = sub(um1, matVec(Ru, um0));
        this.bu0 = add(matVec(Ru, this.bu0), tU);
        this.ucaMove = { M: Ru, T: tU };
      }
    }

    this.aU = unit(sub(this.ur, this.uf));
    this.aL = unit(sub(this.lr, this.lf));
    this.kLen = len(sub(this.bu0, this.bl0));

    this.cu = circle(this.aU, this.uf, this.bu0);
    this.cl = circle(this.aL, this.lf, this.bl0);
    this.cs = circle(this.aL, this.lf, this.sl0);

    this.k0 = unit(sub(this.bu0, this.bl0));
    this.wRel = sub(this.w0, this.bl0);
    this.shock0 = len(sub(this.su, this.sl0));

    var c0 = this.cands(this.bl0);
    this.mode = 0;
    if (c0.length === 2 && len(sub(c0[1], this.bu0)) < len(sub(c0[0], this.bu0))) this.mode = 1;
  }

  /* Both upper-ball candidates for a given lower ball; empty when the loop cannot close. */
  Wishbone.prototype.cands = function (bl) {
    var P = sub(this.cu.c, bl);
    var A = dot(P, this.cu.e1), B = dot(P, this.cu.e2);
    var C = (this.kLen * this.kLen - dot(P, P) - this.cu.r * this.cu.r) / (2 * this.cu.r);
    var R0 = Math.sqrt(A * A + B * B);
    if (R0 < 1e-9 || Math.abs(C) > R0) return [];
    var phi = Math.atan2(B, A), d = Math.acos(Math.max(-1, Math.min(1, C / R0)));
    var out = [], s, th, i;
    for (i = 0; i < 2; i++) {
      s = i === 0 ? 1 : -1;
      th = phi + s * d;
      out.push(add(this.cu.c, add(mul(this.cu.e1, this.cu.r * Math.cos(th)),
                                  mul(this.cu.e2, this.cu.r * Math.sin(th)))));
    }
    return out;
  };

  /* Full state at lower-arm angle th (radians, 0 = the scanned pose). null = loop open. */
  Wishbone.prototype.solve = function (th) {
    var bl = onCircle(this.cl, th);
    var cand = this.cands(bl);
    if (!cand.length) return null;
    var bu = cand[this.mode];
    var k = unit(sub(bu, bl));
    var R = swing(this.k0, k);
    var w = add(bl, matVec(R, this.wRel));
    var h = unit(matVec(R, this.h0));
    var sl = onCircle(this.cs, th);
    var so = mul(h, this.out);
    var camber = -Math.asin(Math.max(-1, Math.min(1, so[2]))) * DEG;
    var toe = -Math.asin(Math.max(-1, Math.min(1, so[0]))) * DEG;
    return {
      theta: th,
      thetaDeg: th * DEG,
      ballLower: bl, ballUpper: bu, kingpin: k,
      wheelCentre: w, spinAxis: h, shockLower: sl,
      shockLength: len(sub(this.su, sl)),
      sai: Math.atan2(Math.abs(k[1]), k[2]) * DEG,
      caster: Math.atan2(k[0], k[2]) * DEG,
      camber: camber, toe: toe,
      travel: w[2] - this.w0[2],
      track: this.out < 0 ? -2 * w[1] : 2 * w[1]
    };
  };

  /* Contiguous angle window around the scanned pose where the loop still closes. */
  Wishbone.prototype.reachable = function (lo, hi) {
    lo = lo === undefined ? -0.6 : lo;
    hi = hi === undefined ? 0.6 : hi;
    if (!this.solve(0)) return null;
    var coarse = 2e-3, n = Math.round((hi - lo) / coarse) + 1, ts = [], i;
    for (i = 0; i < n; i++) ts.push(lo + i * coarse);
    var z = 0, best = 1e9;
    for (i = 0; i < n; i++) if (Math.abs(ts[i]) < best) { best = Math.abs(ts[i]); z = i; }
    var a = z;
    while (a > 0 && this.solve(ts[a - 1])) a--;
    var b = z;
    while (b < n - 1 && this.solve(ts[b + 1])) b++;
    var L = a === 0 ? ts[0] : this.edge(ts[a], ts[a - 1]);
    var H = b === n - 1 ? ts[n - 1] : this.edge(ts[b], ts[b + 1]);
    return [L, H];
  };

  Wishbone.prototype.edge = function (good, bad) {
    for (var i = 0; i < 40; i++) {
      var m = 0.5 * (good + bad);
      if (!this.solve(m)) bad = m; else good = m;
    }
    return good;
  };

  /* The angle window is a property of the hard points, so pay for the scan once. */
  Wishbone.prototype.angleWindow = function () {
    if (!this._win) this._win = this.reachable();
    return this._win;
  };

  function bisect(s, f, lo, hi, iters) {
    var a = f(s.solve(lo)), b = f(s.solve(hi));
    if (a === null || b === null || a === undefined || b === undefined) return null;
    if (a * b > 0) return null;
    for (var i = 0; i < (iters || 60); i++) {
      var m = 0.5 * (lo + hi), v = f(s.solve(m));
      if (v === null || v === undefined) break;
      if (a * v <= 0) hi = m; else { lo = m; a = v; }
    }
    return s.solve(0.5 * (lo + hi));
  }

  Wishbone.prototype.solveWheelHeight = function (z) {
    var r = this.angleWindow();
    if (!r) return null;
    return bisect(this, function (s) { return s ? s.wheelCentre[2] - z : null; }, r[0], r[1]);
  };

  Wishbone.prototype.solveShockLength = function (L) {
    var r = this.angleWindow();
    if (!r) return null;
    return bisect(this, function (s) { return s ? s.shockLength - L : null; }, r[0], r[1]);
  };

  /* Closest reachable pose to a dragged wheel-centre point: golden section on the path. */
  Wishbone.prototype.solveWheelPoint = function (target) {
    var r = this.angleWindow();
    if (!r) return null;
    var self = this;
    var cost = function (a) {
      var s = self.solve(a);
      var d = sub(s.wheelCentre, target);
      return d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    };
    var a = r[0], b = r[1], g = (Math.sqrt(5) - 1) / 2;
    var c = b - g * (b - a), d = a + g * (b - a), fc = cost(c), fd = cost(d);
    while (b - a > 1e-7) {
      if (fc < fd) {
        b = d; d = c; fd = fc; c = b - g * (b - a); fc = cost(c);
      } else {
        a = c; c = d; fc = fd; d = a + g * (b - a); fd = cost(d);
      }
    }
    return this.solve(0.5 * (a + b));
  };

  /* Wheel height is fixed while mounts move; Newton on the lower-arm angle is enough because
     theta is already warm and the arm path is smooth. Falls back to the bounded window solve. */
  function fitPoseAtZ(wb, z, th) {
    th = isFinite(th) ? th : 0;
    var i, h = 1e-4;
    for (i = 0; i < 10; i++) {
      var s = wb.solve(th);
      if (!s) break;
      var f = s.wheelCentre[2] - z;
      if (Math.abs(f) < 1e-9) return s;
      var sp = wb.solve(th + h), sm = wb.solve(th - h);
      if (!sp || !sm) break;
      var df = (sp.wheelCentre[2] - sm.wheelCentre[2]) / (2 * h);
      if (!isFinite(df) || Math.abs(df) < 1e-9) break;
      th -= f / df;
      if (!isFinite(th) || Math.abs(th) > 1.6) break;
    }
    return wb.solveWheelHeight(z);
  }

  function solveLinear(A, b, n) {
    var M = [], i, j, k;
    for (i = 0; i < n; i++) {
      M.push(A[i].slice());
      M[i].push(b[i]);
    }
    for (i = 0; i < n; i++) {
      var piv = i;
      for (j = i + 1; j < n; j++) {
        if (Math.abs(M[j][i]) > Math.abs(M[piv][i])) piv = j;
      }
      if (Math.abs(M[piv][i]) < 1e-16) return null;
      var tmp = M[i]; M[i] = M[piv]; M[piv] = tmp;
      for (j = i + 1; j < n; j++) {
        var f = M[j][i] / M[i][i];
        for (k = i; k <= n; k++) M[j][k] -= f * M[i][k];
      }
    }
    var x = new Array(n);
    for (i = n - 1; i >= 0; i--) {
      var s = M[i][n];
      for (j = i + 1; j < n; j++) s -= M[i][j] * x[j];
      x[i] = s / M[i][i];
    }
    return x;
  }

  /* Least-squares mount fit for the one-click alignment button.
   * Variables are the enabled mounts in mm: lower front/rear (bounded by the stock slot, or by
   * ±lcaRange when the adjustable lower arms are selected), plus upper front/rear only when the
   * adjustable upper arms are selected. The wheel stays at opts.z (the static rest stance of the
   * current build) and we minimise the three static alignment errors (SAI, caster, camber)
   * against opts.targets, each error divided by its tolerance band (opts.tolerances, degrees) and
   * squared with the importance weights of opts.weights / Wishbone.ALIGN_WEIGHTS: caster and
   * camber count in full, SAI is a diagnostic angle and yields first once the mounts run out of
   * travel. A tiny pull toward the starting positions breaks ties without moving the angles by a
   * measurable amount. Returns the solved offsets plus the pose at those rounded (0.01 mm) slider
   * positions. */
  Wishbone.fitMounts = function (hp, opts) {
    opts = opts || {};
    var adj = hp && hp.lca_adjust;
    if (!adj) return null;
    var targets = opts.targets || {};
    var tS = targets.sai, tC = targets.caster, tK = targets.camber;
    if (!isFinite(tS) || !isFinite(tC) || !isFinite(tK)) return null;
    var W = Wishbone.ALIGN_WEIGHTS || {};
    var win = opts.weights || {}, tin = opts.tolerances || {};
    var wS = Math.sqrt(isFinite(win.sai) ? win.sai : W.sai);
    var wC = Math.sqrt(isFinite(win.caster) ? win.caster : W.caster);
    var wK = Math.sqrt(isFinite(win.camber) ? win.camber : W.camber);
    if (!isFinite(wS)) wS = 1;
    if (!isFinite(wC)) wC = 1;
    if (!isFinite(wK)) wK = 1;
    var tolS = isFinite(tin.sai) && tin.sai > 0 ? tin.sai : 1;
    var tolC = isFinite(tin.caster) && tin.caster > 0 ? tin.caster : 1;
    var tolK = isFinite(tin.camber) && tin.camber > 0 ? tin.camber : 1;
    var ucaOn = !!opts.ucaOn;
    var lcaOn = !!opts.lcaOn;
    var rangeU = isFinite(opts.ucaRange) ? opts.ucaRange : (Wishbone.UCA_RANGE_MM || 20);
    var rangeL = isFinite(opts.lcaRange) ? opts.lcaRange : (Wishbone.LCA_RANGE_MM || 20);
    var limF = lcaOn ? rangeL : adj.front.half_travel_mm;
    var limR = lcaOn ? rangeL : adj.rear.half_travel_mm;
    var si = opts.shift || {}, ui = opts.uca || {};
    var n = ucaOn ? 4 : 2, i, j, k;
    var lo = [-limF, -limR], hi = [limF, limR];
    var x0 = [isFinite(si.front) ? si.front : adj.front.current_mm,
              isFinite(si.rear) ? si.rear : adj.rear.current_mm];
    if (ucaOn) {
      lo.push(-rangeU, -rangeU);
      hi.push(rangeU, rangeU);
      x0.push(isFinite(ui.front) ? ui.front : 0, isFinite(ui.rear) ? ui.rear : 0);
    }
    for (i = 0; i < n; i++) x0[i] = Math.max(lo[i], Math.min(hi[i], x0[i]));
    var x = x0.slice();
    var z = isFinite(opts.z) ? opts.z : hp.wheel_centre[2] + (hp.factory_travel_mm || 0);
    var REG = isFinite(opts.reg) ? opts.reg : 1e-4;
    var maxIter = isFinite(opts.iterations) ? opts.iterations : 50;

    function poseAt(xx, th) {
      var w = new Wishbone(hp, { front: xx[0], rear: xx[1] },
        ucaOn ? { front: xx[2], rear: xx[3] } : null);
      return fitPoseAtZ(w, z, th);
    }
    /* Weighted, tolerance-normalised residuals: one squared unit is one full tolerance band. */
    function resid(p) {
      return [wS * (p.sai - tS) / tolS, wC * (p.caster - tC) / tolC, wK * (p.camber - tK) / tolK];
    }
    function angleCost(p) {
      if (!p) return Infinity;
      var e = resid(p);
      return e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
    }
    function totalCost(p, xx) {
      var s = 0;
      for (var q = 0; q < n; q++) {
        var d = xx[q] - x0[q];
        s += d * d;
      }
      return angleCost(p) + REG * s;
    }

    var pose = poseAt(x, opts.theta);
    if (!pose) return null;
    var cost = totalCost(pose, x);
    var lambda = 1e-3;
    for (var iter = 0; iter < maxIter; iter++) {
      var e = resid(pose);
      var J = [], okJ = true, hstep = 0.05;
      for (j = 0; j < n; j++) {
        var xp = x.slice(), xm = x.slice();
        xp[j] = Math.min(hi[j], xp[j] + hstep);
        xm[j] = Math.max(lo[j], xm[j] - hstep);
        var step = xp[j] - xm[j];
        if (step < 1e-6) { J.push([0, 0, 0]); continue; }
        var pp = poseAt(xp, pose.theta), pm = poseAt(xm, pose.theta);
        if (!pp || !pm) { okJ = false; break; }
        J.push([wS * (pp.sai - pm.sai) / step / tolS, wC * (pp.caster - pm.caster) / step / tolC,
                wK * (pp.camber - pm.camber) / step / tolK]);
      }
      if (!okJ) break;
      var A = [], b = [];
      for (i = 0; i < n; i++) {
        A.push([]);
        for (j = 0; j < n; j++) {
          var q = 0;
          for (k = 0; k < 3; k++) q += J[i][k] * J[j][k];
          A[i].push(q + (i === j ? lambda + REG : 0));
        }
        var g = REG * (x[i] - x0[i]);
        for (k = 0; k < 3; k++) g += J[i][k] * e[k];
        b.push(-g);
      }
      var dx = solveLinear(A, b, n);
      if (!dx) { lambda *= 10; if (lambda > 1e8) break; continue; }
      var accepted = false;
      for (var a = 1; a > 1e-4; a *= 0.5) {
        var xn = [];
        for (i = 0; i < n; i++) {
          xn.push(Math.max(lo[i], Math.min(hi[i], x[i] + a * dx[i])));
        }
        var moved = 0;
        for (i = 0; i < n; i++) moved = Math.max(moved, Math.abs(xn[i] - x[i]));
        if (moved < 1e-8) continue;
        var pn = poseAt(xn, pose.theta);
        if (!pn) continue;
        var cn = totalCost(pn, xn);
        if (cn < cost - 1e-15) {
          x = xn; pose = pn; cost = cn; accepted = true;
          lambda = Math.max(1e-8, lambda * 0.25);
          break;
        }
      }
      if (!accepted) {
        lambda *= 10;
        if (lambda > 1e8) break;
      } else if (angleCost(pose) < 1e-10) {
        break;
      }
    }
    var xr = [];
    for (i = 0; i < n; i++) {
      var v = Math.round(x[i] * 100) / 100;
      xr.push(Math.max(lo[i], Math.min(hi[i], v)));
    }
    var pr = poseAt(xr, pose.theta);
    if (pr && totalCost(pr, xr) <= totalCost(pose, x) + 1e-6) { x = xr; pose = pr; }
    return {
      sf: x[0], sr: x[1], uf: ucaOn ? x[2] : 0, ur: ucaOn ? x[3] : 0,
      pose: pose, iterations: iter,
      error: Math.sqrt(angleCost(pose))
    };
  };

  Wishbone.UCA_RANGE_MM = 20;
  Wishbone.LCA_RANGE_MM = 20;
  Wishbone.ALIGN_WEIGHTS = { sai: 0.25, caster: 1, camber: 1 };
  global.Wishbone = Wishbone;
  global.kin = { unit: unit, sub: sub, add: add, mul: mul, cross: cross, dot: dot,
                 len: len, swing: swing, rotMat: rotMat, matVec: matVec, DEG: DEG };
})(typeof window === 'undefined' ? globalThis : window);
