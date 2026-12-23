/* Spatial kinematics solver for the five-link live (solid) rear axle - JS port of
 * kinematics_rear.py.
 *
 * Mechanism: one rigid axle housing located to the frame by four trailing links and a
 * cross-car Panhard rod. All five are distance constraints, so the unconstrained mechanism
 * has 6 - 5 = 1 DOF. Driving the two wheel heights independently (heave + roll) therefore
 * over-constrains the ideal linkage by one; the solver returns the pose that minimises the
 * five link-length errors with the two wheel-height constraints enforced exactly (the
 * residuals model bushing compliance and stay tiny for realistic travel).
 *
 * Pose variables: translation d of the reference point c0 (midpoint of the two wheel
 * centres) plus a rotation vector w = (rx, ry, rz) about the vehicle axes, R = exp([w]x).
 * An axle-fixed reference point q becomes  c0 + d + R q.
 *
 * Coordinates: X +rearward, Y +right, Z +up, millimetres. Reference pose = the scan.
 * The left wheel lives at -Y, the right at +Y; the scan carries one damper on +Y and the
 * left mount is its mirror about Y=0.
 *
 * Sign conventions (match the front Wishbone solver):
 *   camberL = +deg(asin(s_z)), camberR = -deg(asin(s_z))   where s = R s0 is the +Y wheel
 *       spin axis carried by the axle (positive = top of the wheel outboard);
 *   toeL = +deg(asin(s_x)), toeR = -deg(asin(s_x))         (+ = toe-in);
 *   thrust = deg(atan2(s_x, s_y))                          (+ = rear axle travel direction
 *       points right of vehicle forward, i.e. 后桥推进角; the axle travel direction in the
 *       ground plane is cross(+Z, s) = [-s_y, s_x, 0], so its signed angle from -X is
 *       atan2(travel_y, -travel_x) = atan2(s_x, s_y)).
 */
(function (global) {
  'use strict';

  var DEG = 180 / Math.PI;
  var LINK_KEYS = ['ul', 'll', 'ur', 'lr'];

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function len(a) { return Math.sqrt(dot(a, a)); }
  function unit(a) { var l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function matVec(M, v) {
    return [M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
            M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
            M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2]];
  }
  function clamp1(v) { return Math.max(-1, Math.min(1, v)); }

  /** Keep the rotation vector on its principal branch (|w| <= pi). exp() is 2*pi-periodic, so
      the pose is unchanged, but a warm start that wandered a full turn would be ill-conditioned. */
  function wrapRot(x) {
    var w0 = x[3], w1 = x[4], w2 = x[5];
    var th = Math.sqrt(w0 * w0 + w1 * w1 + w2 * w2);
    if (th > Math.PI) {
      var s = (th - 2 * Math.PI * Math.ceil((th - Math.PI) / (2 * Math.PI))) / th;
      x[3] = w0 * s; x[4] = w1 * s; x[5] = w2 * s;
    }
    return x;
  }

  /** J_l(w)^T v, the transpose of the left Jacobian of SO(3) applied to v.  d(R q)/dw = -[R q]x J_l(w),
      so a gradient g_u on u = R q turns into J_l(w)^T g_u on the rotation vector w. */
  function rotJacT(w, v) {
    var th = Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
    if (th < 1e-6) {
      var wx = cross(w, v), wx2 = cross(w, wx);
      return [v[0] - 0.5 * wx[0] + wx2[0] / 6,
              v[1] - 0.5 * wx[1] + wx2[1] / 6,
              v[2] - 0.5 * wx[2] + wx2[2] / 6];
    }
    var A = (1 - Math.cos(th)) / (th * th);
    var B = (th - Math.sin(th)) / (th * th * th);
    var wx_ = cross(w, v), wx2_ = cross(w, wx_);
    return [v[0] - A * wx_[0] + B * wx2_[0],
            v[1] - A * wx_[1] + B * wx2_[1],
            v[2] - A * wx_[2] + B * wx2_[2]];
  }

  /** Rodrigues rotation matrix for rotation vector w. */
  function rotvec(w) {
    var th = Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
    var R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], i, j;
    var a;
    if (th < 1e-9) {
      /* small-angle series: I + [w]x + 0.5 [w]x^2 */
      var K = [[0, -w[2], w[1]], [w[2], 0, -w[0]], [-w[1], w[0], 0]];
      for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) {
        a = 0;
        for (var t = 0; t < 3; t++) a += K[i][t] * K[t][j];
        R[i][j] += K[i][j] + 0.5 * a;
      }
      return R;
    }
    var k = [w[0] / th, w[1] / th, w[2] / th];
    var Kk = [[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]];
    var c = Math.cos(th), s = Math.sin(th);
    for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) {
      R[i][j] = (i === j ? c : 0) + (1 - c) * k[i] * k[j] + s * Kk[i][j];
    }
    return R;
  }

  /** Solve a 6x6 linear system by Gaussian elimination with partial pivoting; null = singular. */
  function solve6(A, b) {
    var M = [], i, j, k;
    for (i = 0; i < 6; i++) M.push([A[i][0], A[i][1], A[i][2], A[i][3], A[i][4], A[i][5], b[i]]);
    for (k = 0; k < 6; k++) {
      var piv = k, best = Math.abs(M[k][k]);
      for (i = k + 1; i < 6; i++) {
        if (Math.abs(M[i][k]) > best) { best = Math.abs(M[i][k]); piv = i; }
      }
      if (best < 1e-14) return null;
      if (piv !== k) { var tmp = M[k]; M[k] = M[piv]; M[piv] = tmp; }
      var d = M[k][k];
      for (j = k; j <= 6; j++) M[k][j] /= d;
      for (i = 0; i < 6; i++) {
        if (i === k) continue;
        var f = M[i][k];
        if (f === 0) continue;
        for (j = k; j <= 6; j++) M[i][j] -= f * M[k][j];
      }
    }
    var x = [];
    for (i = 0; i < 6; i++) x.push(M[i][6]);
    return x;
  }

  /**
   * G: geometry_rear.js payload. Physical positions in the vehicle frame, mm:
   *   chassis {ul,ll,ur,lr,panhard,shock_L,shock_R}  frame-fixed eyes
   *   axle    {ul,ll,ur,lr,panhard,shock_L,shock_R}  axle-fixed eyes at the scan pose
   *   wheel_L, wheel_R, spin_axis (points +Y at the scan pose)
   */
  function SolidAxle(G) {
    var k;
    this.chassis = {};
    this.axle0 = {};
    for (k in G.chassis) this.chassis[k] = G.chassis[k].slice();
    for (k in G.axle) this.axle0[k] = G.axle[k].slice();
    this.W_L = G.wheel_L.slice();
    this.W_R = G.wheel_R.slice();
    this.s0 = unit(G.spin_axis);
    this.c0 = [0.5 * (this.W_L[0] + this.W_R[0]),
               0.5 * (this.W_L[1] + this.W_R[1]),
               0.5 * (this.W_L[2] + this.W_R[2])];

    this.q = {};
    for (k in this.axle0) this.q[k] = sub(this.axle0[k], this.c0);
    this.q_L = sub(this.W_L, this.c0);
    this.q_R = sub(this.W_R, this.c0);

    this.links = [];
    this.linkNames = [];
    var i;
    for (i = 0; i < LINK_KEYS.length; i++) {
      var key = LINK_KEYS[i];
      this.links.push({ q: this.q[key], fix: this.chassis[key],
                        L: len(sub(this.axle0[key], this.chassis[key])) });
      this.linkNames.push('link_' + key);
    }
    this.links.push({ q: this.q.panhard, fix: this.chassis.panhard,
                      L: len(sub(this.axle0.panhard, this.chassis.panhard)) });
    this.linkNames.push('panhard');

    this.shock0L = len(sub(this.axle0.shock_L, this.chassis.shock_L));
    this.shock0R = len(sub(this.axle0.shock_R, this.chassis.shock_R));
    this.w_h = 100;
    this._x = [0, 0, 0, 0, 0, 0];
  }

  SolidAxle.prototype.pose = function (x) {
    var R = rotvec([x[3], x[4], x[5]]);
    return { c: [this.c0[0] + x[0], this.c0[1] + x[1], this.c0[2] + x[2]], R: R };
  };

  SolidAxle.prototype.point = function (x, q) {
    var p = this.pose(x);
    return add(p.c, matVec(p.R, q));
  };

  SolidAxle.prototype.residuals = function (x, tL, tR) {
    var p = this.pose(x), c = p.c, R = p.R, out = [], i;
    for (i = 0; i < this.links.length; i++) {
      var l = this.links[i];
      out.push(len(sub(add(c, matVec(R, l.q)), l.fix)) - l.L);
    }
    out.push(this.w_h * (add(c, matVec(R, this.q_L))[2] - (this.W_L[2] + tL)));
    out.push(this.w_h * (add(c, matVec(R, this.q_R))[2] - (this.W_R[2] + tR)));
    return out;
  };

  /** Analytic Jacobian of residuals(); rows are links then the two height rows. */
  SolidAxle.prototype.jacobian = function (x, tL, tR) {
    var p = this.pose(x), c = p.c, R = p.R, w = [x[3], x[4], x[5]];
    var J = [], i, k;
    for (i = 0; i < this.links.length; i++) {
      var l = this.links[i];
      var u = matVec(R, l.q), v = sub(add(c, u), l.fix);
      var e = mul(v, 1 / Math.max(len(v), 1e-12));
      var ce = rotJacT(w, cross(u, e));
      J.push([e[0], e[1], e[2], ce[0], ce[1], ce[2]]);
    }
    var ez = [0, 0, 1];
    var pairs = [[this.q_L, this.W_L[2] + tL], [this.q_R, this.W_R[2] + tR]];
    for (k = 0; k < 2; k++) {
      var u2 = matVec(R, pairs[k][0]), cu = rotJacT(w, cross(u2, ez)), wh = this.w_h;
      J.push([0, 0, wh, wh * cu[0], wh * cu[1], wh * cu[2]]);
    }
    return J;
  };

  /** Pose with the left / right wheel centres raised by tL / tR (mm, + = up). */
  SolidAxle.prototype.solve = function (travelL, travelR, x0) {
    var tL = Number(travelL), tR = Number(travelR);
    var x = wrapRot(x0 ? x0.slice(0, 6) : this._x.slice());
    var m = this.links.length + 2, i, j, k, it;
    var r = this.residuals(x, tL, tR), cost = 0;
    for (i = 0; i < m; i++) cost += 0.5 * r[i] * r[i];
    var lam = 1e-3;
    for (it = 0; it < 100; it++) {
      var J = this.jacobian(x, tL, tR);
      var g = [0, 0, 0, 0, 0, 0], H = [], d = [0, 0, 0, 0, 0, 0];
      for (i = 0; i < 6; i++) H.push([0, 0, 0, 0, 0, 0]);
      for (i = 0; i < m; i++) {
        for (j = 0; j < 6; j++) {
          g[j] += J[i][j] * r[i];
          for (k = 0; k < 6; k++) H[j][k] += J[i][j] * J[i][k];
        }
      }
      for (j = 0; j < 6; j++) d[j] = Math.sqrt(Math.max(H[j][j], 1e-30));
      var A = [], b = [], y;
      for (j = 0; j < 6; j++) {
        A.push([]);
        for (k = 0; k < 6; k++) A[j].push(H[j][k] / (d[j] * d[k]) + (j === k ? lam : 0));
        b.push(g[j] / d[j]);
      }
      y = solve6(A, b);
      if (!y) { lam *= 10; continue; }
      var dx = [], xn = [], n2 = 0, nx = 0;
      for (j = 0; j < 6; j++) {
        dx.push(-y[j] / d[j]);
        xn.push(x[j] + dx[j]);
        n2 += dx[j] * dx[j];
        nx += xn[j] * xn[j];
      }
      var rn = this.residuals(xn, tL, tR), cn = 0;
      for (i = 0; i < m; i++) cn += 0.5 * rn[i] * rn[i];
      if (cn < cost) {
        x = wrapRot(xn); r = rn; cost = cn;
        lam = Math.max(lam * 0.3, 1e-12);
        if (Math.sqrt(n2) < 1e-10 * (1 + Math.sqrt(nx))) break;
      } else {
        lam *= 5;
        if (lam > 1e12) break;
      }
    }
    this._x = x.slice();
    return this._pack(x, tL, tR);
  };

  SolidAxle.prototype._pack = function (x, tL, tR) {
    var p = this.pose(x), c = p.c, R = p.R, self = this;
    var pt = function (k) { return add(c, matVec(R, self.q[k])); };
    var s = matVec(R, this.s0);
    var wL = add(c, matVec(R, this.q_L)), wR = add(c, matVec(R, this.q_R));
    var res = this.residuals(x, tL, tR);
    var linkErr = res.slice(0, res.length - 2);
    var residuals = {}, worst = 0, i;
    for (i = 0; i < this.linkNames.length; i++) {
      residuals[this.linkNames[i]] = linkErr[i];
      worst = Math.max(worst, Math.abs(linkErr[i]));
    }
    var points = {};
    for (var k in this.q) points[k] = pt(k);
    var sZ = Math.asin(clamp1(s[2])), sX = Math.asin(clamp1(s[0]));
    var travel = cross([0, 0, 1], s);
    return {
      travelL: tL, travelR: tR,
      d: [c[0] - this.c0[0], c[1] - this.c0[1], c[2] - this.c0[2]],
      rot: [x[3], x[4], x[5]], R: R,
      roll: x[3] * DEG, pitch: x[4] * DEG, yaw: x[5] * DEG,
      centre: c.slice(),
      wheelL: wL, wheelR: wR, spinAxis: s,
      camberL: sZ * DEG, camberR: -sZ * DEG,
      toeL: sX * DEG, toeR: -sX * DEG,
      /* 后桥推进角: rear travel direction against vehicle forward (-X), + = right of forward. */
      thrust: Math.atan2(travel[1], -travel[0]) * DEG,
      shockL: len(sub(points.shock_L, this.chassis.shock_L)),
      shockR: len(sub(points.shock_R, this.chassis.shock_R)),
      linkResiduals: residuals, linkError: worst,
      heightError: Math.max(Math.abs(res[res.length - 2]), Math.abs(res[res.length - 1])) / this.w_h,
      track: wR[1] - wL[1],
      points: points
    };
  };

  /** Both wheels at the same travel (pure heave). */
  SolidAxle.prototype.solveCommon = function (travel) { return this.solve(travel, travel); };
  /** Mean travel with the left wheel `diff` mm higher than the right. */
  SolidAxle.prototype.solveRoll = function (meanTravel, diff) {
    return this.solve(meanTravel + 0.5 * diff, meanTravel - 0.5 * diff);
  };

  SolidAxle.rotvec = rotvec;
  SolidAxle.solve6 = solve6;
  global.SolidAxle = SolidAxle;
})(typeof window === 'undefined' ? globalThis : window);
