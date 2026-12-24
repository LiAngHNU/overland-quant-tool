/* Software 3D for the suspension viewer: no WebGL, no three.js, one canvas 2D context.
 *
 * A phone redraws the whole assembly every time a slider moves, so the renderer is the
 * classic painter's algorithm: rotate -> project -> drop the faces that cover less than a
 * pixel -> depth sort -> fill translucent. Back-to-front order is what lets the shells stack
 * into frosted glass without a depth buffer.
 *
 * Two things keep the frame time down. Sub-pixel culling is the level-of-detail switch: the
 * shells come off the scan on an 11-13 mm grid, so most triangles only matter close up. And
 * the sort is a counting sort keyed on (depth slab, shell, shade step) - linear in the face
 * count, and it groups same-colour triangles, so ctx.fillStyle is assigned a few hundred
 * times per frame instead of once per triangle.
 *
 * Coordinates match geometry.js: X +rearward, Y +right, Z +up, millimetres, left corner.
 * Load after kinematics.js; revolve() and poses() borrow its vector helpers.
 */
(function (global) {
  'use strict';

  var TAU = 6.283185307179586;
  var SHADE_STEPS = 8;          // shade buckets per shell, the last axis of the sort key
  var DEPTH_SLABS = 300;        // coarser than a pixel at any sane framing
  var MAX_SHELLS = 6;
  var KEYS = DEPTH_SLABS * MAX_SHELLS * SHADE_STEPS;
  var ID3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

  /* ---------------------------------------------------------------- decode */

  function bytesOf(b64) {
    if (typeof global.atob === 'function') {
      var bin = global.atob(b64), out = new Uint8Array(bin.length), i;
      for (i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }

  /** Mirror a shell across the car's centre plane, swapping winding so faces still wind alike. */
  function mirrorY(sh) {
    var V = new Float32Array(sh.V.length), F = new Uint16Array(sh.F.length), i;
    for (i = 0; i < V.length; i += 3) {
      V[i] = sh.V[i]; V[i + 1] = -sh.V[i + 1]; V[i + 2] = sh.V[i + 2];
    }
    for (i = 0; i < F.length; i += 3) {
      F[i] = sh.F[i]; F[i + 1] = sh.F[i + 2]; F[i + 2] = sh.F[i + 1];
    }
    return { V: V, F: F, N: faceNormals(V, F) };
  }

  /** meshes.js payload: int16 vertices against an origin, then uint16 triplets. */
  function decode(p) {
    var b = bytesOf(p.blob), nv = p.nverts, nt = p.ntri;
    var q = new Int16Array(b.buffer, b.byteOffset, nv * 3);
    var F = new Uint16Array(b.buffer, b.byteOffset + nv * 6, nt * 3);
    var V = new Float32Array(nv * 3), o = p.offset, s = p.scale, i;
    for (i = 0; i < nv * 3; i += 3) {
      V[i] = o[0] + s[0] * q[i];
      V[i + 1] = o[1] + s[1] * q[i + 1];
      V[i + 2] = o[2] + s[2] * q[i + 2];
    }
    return { V: V, F: F, N: faceNormals(V, F) };
  }

  /** Flat shading: one unit normal per face, so the castings read as facets. */
  function faceNormals(V, F) {
    var n = F.length / 3, out = new Float32Array(n * 3), i;
    for (i = 0; i < n; i++) {
      var a = F[i * 3] * 3, b = F[i * 3 + 1] * 3, c = F[i * 3 + 2] * 3;
      var ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
      var vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      out[i * 3] = nx / l; out[i * 3 + 1] = ny / l; out[i * 3 + 2] = nz / l;
    }
    return out;
  }

  /* --------------------------------------------------- bodies of revolution */

  /** Spin a closed (axial, radius) section about `axis` through `origin`, into out.V. */
  function revolve(out, origin, axis, section, segs) {
    var K = global.kin;
    var u = K.unit(axis);
    var t = Math.abs(u[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    var e1 = K.unit(K.cross(u, t)), e2 = K.cross(u, e1);
    var rows = section.length, i, j;
    for (i = 0; i < rows; i++) {
      var a = section[i][0], r = section[i][1];
      for (j = 0; j < segs; j++) {
        var th = j / segs * TAU, c = Math.cos(th), s = Math.sin(th), o = (i * segs + j) * 3;
        out.V[o] = origin[0] + u[0] * a + (e1[0] * c + e2[0] * s) * r;
        out.V[o + 1] = origin[1] + u[1] * a + (e1[1] * c + e2[1] * s) * r;
        out.V[o + 2] = origin[2] + u[2] * a + (e1[2] * c + e2[2] * s) * r;
      }
    }
    return out;
  }

  /** Quad grid over the rows, wrapping in both directions so a closed section seals. */
  function ringIndices(rows, segs) {
    var F = new Uint16Array(rows * segs * 6), k = 0, i, j;
    for (i = 0; i < rows; i++) {
      for (j = 0; j < segs; j++) {
        var i2 = (i + 1) % rows, j2 = (j + 1) % segs;
        var a = i * segs + j, b = i * segs + j2, c = i2 * segs + j2, d = i2 * segs + j;
        F[k++] = a; F[k++] = b; F[k++] = c;
        F[k++] = a; F[k++] = c; F[k++] = d;
      }
    }
    return F;
  }

  /* ------------------------------------------------------------------ tyre */

  /**
   * ET = +36 on the factory wheel. The scan's wheel_centre is the hub mounting plane, and a
   * positive offset puts the rim - so the rubber and the footprint under it - inboard of that
   * plane along the spin axis. Every wheel shell is built from here rather than from the hub.
   */
  var ET_INBOARD_MM = 36;
  function tyrePlane(GEO, w) {
    var K = global.kin;
    var et = (w && w.et_mm !== undefined) ? w.et_mm : ET_INBOARD_MM;
    return K.add(GEO.wheel_centre, K.mul(K.unit(GEO.spin_axis), et));
  }

  /**
   * The scan wheel is 730k triangles of a body of revolution whose meridian is two nested
   * rings, so the shell is re-lathed from the measured envelope instead - crown radius,
   * bead-to-bead width, tread width, rim flange radius (hardpoints/50_meshes.py). The centre
   * stays open and five spokes bridge it, so the knuckle shows through as it does on a real
   * alloy, which matters because the front view is the default.
   */
  function tyreShell(GEO, w) {
    var K = global.kin, R = w.tyre_radius_mm, half = w.section_width_mm / 2, rr = w.rim_radius_mm;
    var crown = R * 0.99, sec = [], i, n = 8;

    function bulge(a) {
      var u = Math.min(1, Math.abs(a) / half);
      return rr + (crown - rr) * Math.sqrt(Math.max(0, 1 - Math.pow(u, 2.6)));
    }
    for (i = 0; i <= n; i++) { var a = -half + (i / n) * 2 * half; sec.push([a, bulge(a)]); }
    for (i = 0; i <= 6; i++) {                    // inner wall, back outboard to close the ring
      var v = i / 6, a3 = half - v * 2 * half;
      sec.push([a3, rr * (0.9 + 0.02 * Math.cos(v * TAU))]);
    }
    sec.shift();

    var segs = 40, rows = sec.length;
    var sh = { V: new Float32Array(rows * segs * 3), F: ringIndices(rows, segs) };
    revolve(sh, tyrePlane(GEO, w), GEO.spin_axis, sec, segs);
    sh.N = faceNormals(sh.V, sh.F);
    return { tyre: sh, spokes: spokeShell(GEO, w, rr * 0.92, w.hub_radius_mm),
             section: sec, rim: rr, radius: R, half: half };
  }

  /** Five tapered spokes plus the hub ring, given thickness along the spin axis. */
  function spokeShell(GEO, w, rOut, rIn) {
    var K = global.kin, wc = tyrePlane(GEO, w), h = K.unit(GEO.spin_axis);
    var t = Math.abs(h[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    var e1 = K.unit(K.cross(h, t)), e2 = K.cross(h, e1);
    var thick = 30, P = [], I = [], s, k;
    for (s = 0; s < 5; s++) {
      var ang = s / 5 * TAU, na = ang + Math.PI / 2;
      var dir = [Math.cos(ang) * e1[0] + Math.sin(ang) * e2[0],
                 Math.cos(ang) * e1[1] + Math.sin(ang) * e2[1],
                 Math.cos(ang) * e1[2] + Math.sin(ang) * e2[2]];
      var per = [Math.cos(na) * e1[0] + Math.sin(na) * e2[0],
                 Math.cos(na) * e1[1] + Math.sin(na) * e2[1],
                 Math.cos(na) * e1[2] + Math.sin(na) * e2[2]];
      var base = P.length / 3;
      var corners = [[rIn, -rIn * 0.42], [rIn, rIn * 0.42], [rOut, rOut * 0.20], [rOut, -rOut * 0.20]];
      for (k = 0; k < 4; k++) {
        var c = corners[k], z = thick / 2;
        P.push(wc[0] + dir[0] * c[0] + per[0] * c[1] + h[0] * z,
               wc[1] + dir[1] * c[0] + per[1] * c[1] + h[1] * z,
               wc[2] + dir[2] * c[0] + per[2] * c[1] + h[2] * z);
      }
      for (k = 0; k < 4; k++) {
        var c2 = corners[k];
        P.push(wc[0] + dir[0] * c2[0] + per[0] * c2[1] - h[0] * thick / 2,
               wc[1] + dir[1] * c2[0] + per[1] * c2[1] - h[1] * thick / 2,
               wc[2] + dir[2] * c2[0] + per[2] * c2[1] - h[2] * thick / 2);
      }
      for (k = 0; k < 4; k++) {
        var a = base + k, b = base + (k + 1) % 4, c3 = base + 4 + (k + 1) % 4, d = base + 4 + k;
        I.push(a, b, c3, a, c3, d);
      }
      I.push(base, base + 1, base + 2, base, base + 2, base + 3);
      I.push(base + 4, base + 6, base + 5, base + 4, base + 7, base + 6);
    }
    var F = new Uint16Array(I);
    return { V: new Float32Array(P), F: F, N: faceNormals(P, F) };
  }

  /* ---------------------------------------------------------------- damper */

  /**
   * Telescoping tube, sized by sweeping 悬架_减振器.stl for its radius against distance along
   * the eye axis. Read from the LOWER eye, at the scanned 513.34 mm eye-to-eye:
   *
   *   0-33    lower eye and boss,            Ø~21 stud
   *   93-399  outer body,                    Ø~48          (guide lip at 399)
   *   233-273 spring-seat collar on the body, Ø~54
   *   399-470 exposed rod,                   Ø~16
   *   470-486 stem into the upper eye,       Ø~12
   *   486-513 upper eye,                     Ø~11 bore
   *
   * The body is anchored on the lower mount, so compressing buries more rod in the guide and
   * lifts the guide lip toward the upper mount stack (悬架_减振器_支柱底座壳体.stl + 上安装座
   * + 上垫片, with 下垫片, the 限位块 elastomer and its sleeve clamped under them). Measured
   * along the rod axis, the body lip first meets the lower spring washer after 81.44 mm of
   * compression (L = 431.90 mm), then the elastomer crushes another 7.98 mm until the
   * lower-washer boss lands on the upper sleeve flange - metal-to-metal at 89.42 mm of rod
   * travel, i.e. 513.34 - 89.42 = 423.92 mm eye-to-eye. The Ø16->Ø12 rod step is not a stop.
   * On the wheel this solid point sits at +179 mm above the scan pose, beyond the 205 mm total
   * stroke; the binding compression limit is the frame-mounted lower-arm bump stop, which the
   * arm meets at +55.24 mm of wheel travel (+101.99 mm from factory height). The damper's own
   * stop is therefore a backup, and its rail limit is the arm stop. Going the other way,
   * nothing in the damper stops the rod pulling out - droop is limited by the wishbone loop,
   * which binds at 601.6 mm.
   *
   * Two annular pans stand off the tube: the coil spring's seats. The spring itself is
   * deliberately absent - a helix that changes pitch *and* radius while staying occlusion
   * correct costs more triangles than the entire scanned assembly to show nothing the readouts
   * do not already give. The row count is fixed, so between frames only vertices move.
   */
  var DAMPER = { bossR: 26, bossT: 32, neckR: 12, neckT: 93, bodyR: 25, bodyT: 399,
    collarR: 29, rodR: 8, eyeR: 15, seatLow: 253, seatUp: 70, shoulder: 43.2,
    seatLowR: 62, seatUpR: 54, seatT: 8, solid_mm: 423.92, scanned_mm: 513.34 };

  /** L is eye-to-eye; solid_mm is the shortest length the front damper physically reaches.
      The live axle's dampers can go shorter than that, so below it the whole profile scales
      axially to fit instead of folding its rows past each other. */
  function damperSection(L) {
    var D = DAMPER, h = D.seatT / 2, t1 = D.seatLow;
    var fit = L < D.solid_mm, Lf = fit ? D.solid_mm : L;
    var t2 = Math.max(D.bodyT + h + 3, Lf - D.seatUp);
    var t3 = Math.max(Lf - D.shoulder, t2 + h + 1);   // rows have to run outward, even at full bump
    var sec = [
      [0, 0], [0, D.bossR], [D.bossT, D.bossR], [D.bossT + 14, D.neckR],
      [D.neckT - 10, D.neckR], [D.neckT, D.bodyR],
      [t1 - h, D.bodyR], [t1 - h, D.seatLowR], [t1 + h, D.seatLowR], [t1 + h, D.bodyR],
      [D.bodyT - 30, D.bodyR], [D.bodyT - 30, D.collarR], [D.bodyT, D.collarR],
      [D.bodyT, D.rodR],
      [t2 - h, D.rodR], [t2 - h, D.seatUpR], [t2 + h, D.seatUpR], [t2 + h, D.rodR],
      [t3, D.rodR], [t3, D.eyeR], [Lf, D.eyeR], [Lf, 0]
    ];
    if (fit) {
      var k = L / Lf;
      for (var i = 0; i < sec.length; i++) sec[i] = [sec[i][0] * k, sec[i][1]];
    }
    return sec;
  }

  /** Axial distance from the lower eye to the guide collar, which scales with a fitted profile. */
  function damperMouth(L) {
    return DAMPER.bodyT * Math.min(1, L / DAMPER.solid_mm);
  }

  /** Fixed topology, so only the vertex rows move as L changes. */
  function damperShell(out, lower, axis, L, segs) {
    var sec = damperSection(L);
    if (!out.V || out.rows !== sec.length || out.segs !== segs) {
      out.V = new Float32Array(sec.length * segs * 3);
      out.F = ringIndices(sec.length, segs);
      out.rows = sec.length; out.segs = segs;
    }
    revolve(out, lower, axis, sec, segs);
    out.N = faceNormals(out.V, out.F);
    return out;
  }

  /* ---------------------------------------------------------------- poses */

  /** Rigid motion of each scanned shell from the solved pose, mesh space -> world. */
  function poses(wb, pose) {
    var K = global.kin;
    function about(axis, pivot, th) {
      var M = K.rotMat(axis, th);
      return { M: M, T: K.sub(pivot, K.matVec(M, pivot)) };
    }
    var d = K.sub(pose.ballUpper, wb.cu.c);
    var thU = Math.atan2(K.dot(d, wb.cu.e2), K.dot(d, wb.cu.e1));
    var R = K.swing(wb.k0, pose.kingpin);
    var swing = { M: R, T: K.sub(pose.ballLower, K.matVec(R, wb.bl0)) };
    /* The scanned lower arm is modelled at its factory pivot position; when the eccentrics
       have moved those pivots the arm shell first follows the rigid arm shift, then swings
       about the shifted pivot line. */
    var lca = about(wb.aL, wb.lf, pose.theta);
    if (wb.armMove) {
      var Rm = wb.armMove.M, Mt = lca.M;
      var MM = [], i, j, kk, s;
      for (i = 0; i < 3; i++) {
        MM.push([]);
        for (j = 0; j < 3; j++) {
          s = 0;
          for (kk = 0; kk < 3; kk++) s += Mt[i][kk] * Rm[kk][j];
          MM[i].push(s);
        }
      }
      lca = { M: MM, T: K.add(K.matVec(Mt, wb.armMove.T), lca.T) };
    }
    var uca = about(wb.aU, wb.uf, thU);
    if (wb.ucaMove) {
      var Ru = wb.ucaMove.M, Mu = uca.M;
      var UM = [], i2, j2, k2, s2;
      for (i2 = 0; i2 < 3; i2++) {
        UM.push([]);
        for (j2 = 0; j2 < 3; j2++) {
          s2 = 0;
          for (k2 = 0; k2 < 3; k2++) s2 += Mu[i2][k2] * Ru[k2][j2];
          UM[i2].push(s2);
        }
      }
      uca = { M: UM, T: K.add(K.matVec(Mu, wb.ucaMove.T), uca.T) };
    }
    return {
      lca: lca,
      uca: uca,
      knuckle: swing,
      wheel: swing,
      thetaUca: thU
    };
  }

  /* ---------------------------------------------------------------- painter */

  function Painter(cap) {
    this.cap = cap || 30000;
    this.buf = new Float32Array(this.cap * 8);   // x0 y0 x1 y1 x2 y2 depth (key lives in .val)
    this.val = new Int32Array(this.cap);         // sort key, filled during add
    this.out = new Int32Array(this.cap);
    this.hist = new Int32Array(KEYS + 1);
    this.cur = new Int32Array(KEYS);
    this.su = new Float32Array(0);
    this.n = 0; this.lo = Infinity; this.hi = -Infinity;
    this.styles = [];
  }

  /** Register a shade style and get its slot in the sort key. */
  Painter.prototype.style = function (st) {
    var i = this.styles.indexOf(st);
    if (i >= 0) return i;
    if (this.styles.length >= MAX_SHELLS) throw new Error('M3D: more than ' + MAX_SHELLS + ' shade styles');
    this.styles.push(st);
    return this.styles.length - 1;
  };

  Painter.prototype.begin = function () {
    this.n = 0; this.lo = Infinity; this.hi = -Infinity; this.styles.length = 0;
  };

  /**
   * Push one shell into the depth list.
   * view = {right, up, fwd, target, off, px, cx, cy} - camera basis plus the ground anchor.
   * pose = {M, T} mesh space -> world; identity for shells built already in world space.
   * Returns the number of faces actually queued.
   */
  Painter.prototype.add = function (sh, pose, view, style, minPx) {
    var K = sh.V, F = sh.F, N = sh.N, M = pose.M, T = pose.T;
    var nV = K.length / 3, nF = F.length / 3, i;
    if (this.su.length < nV) {
      this.su = new Float32Array(nV); this.sv = new Float32Array(nV); this.sd = new Float32Array(nV);
    }
    var su = this.su, sv = this.sv, sd = this.sd;
    var rw = view.right, up = view.up, fw = view.fwd, tg = view.target, of = view.off, px = view.px;
    var m00 = M[0][0], m01 = M[0][1], m02 = M[0][2];
    var m10 = M[1][0], m11 = M[1][1], m12 = M[1][2];
    var m20 = M[2][0], m21 = M[2][1], m22 = M[2][2];
    var a0x = rw[0] * m00 + rw[1] * m10 + rw[2] * m20, a0y = rw[0] * m01 + rw[1] * m11 + rw[2] * m21,
      a0z = rw[0] * m02 + rw[1] * m12 + rw[2] * m22;
    var b0x = up[0] * m00 + up[1] * m10 + up[2] * m20, b0y = up[0] * m01 + up[1] * m11 + up[2] * m21,
      b0z = up[0] * m02 + up[1] * m12 + up[2] * m22;
    var c0x = fw[0] * m00 + fw[1] * m10 + fw[2] * m20, c0y = fw[0] * m01 + fw[1] * m11 + fw[2] * m21,
      c0z = fw[0] * m02 + fw[1] * m12 + fw[2] * m22;
    var dx = T[0] + of[0] - tg[0], dy = T[1] + of[1] - tg[1], dz = T[2] + of[2] - tg[2];
    var tx = rw[0] * dx + rw[1] * dy + rw[2] * dz;
    var ty = up[0] * dx + up[1] * dy + up[2] * dz;
    var tz = fw[0] * dx + fw[1] * dy + fw[2] * dz;
    var cx = view.cx, cy = view.cy;

    for (i = 0; i < nV; i++) {
      var o = i * 3, x = K[o], y = K[o + 1], z = K[o + 2];
      su[i] = cx + px * (a0x * x + a0y * y + a0z * z + tx);
      sv[i] = cy - px * (b0x * x + b0y * y + b0z * z + ty);
      sd[i] = c0x * x + c0y * y + c0z * z + tz;
    }

    var L = style.light, amb = style.amb, dif = style.dif, back = style.back;
    var slot = this.style(style), buf = this.buf, val = this.val, n = this.n, cap = this.cap;
    var thr = minPx === undefined ? 1.4 : minPx, before = n, dLo = this.lo, dHi = this.hi;
    for (i = 0; i < nF; i++) {
      var p = F[i * 3], q = F[i * 3 + 1], r = F[i * 3 + 2];
      var x0 = su[p], y0 = sv[p], x1 = su[q], y1 = sv[q], x2 = su[r], y2 = sv[r];
      var area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (area > -thr && area < thr) continue;
      var no = i * 3, nx = N[no], ny = N[no + 1], nz = N[no + 2];
      var nl = (m00 * nx + m01 * ny + m02 * nz) * L[0] +
        (m10 * nx + m11 * ny + m12 * nz) * L[1] +
        (m20 * nx + m21 * ny + m22 * nz) * L[2];
      var shade = amb + dif * (nl > 0 ? nl : -nl);
      var flipped = area < 0;
      if (flipped) shade *= back;
      if (shade < 0.02) shade = 0.02; else if (shade > 0.98) shade = 0.98;
      var d = sd[p] + sd[q] + sd[r];
      if (d < dLo) dLo = d;
      if (d > dHi) dHi = d;
      if (n >= cap) continue;
      var k = n * 8;
      /* Every stored triangle winds the same way: flush() merges runs of one colour into a
       * single path, and a mixed-winding union would cancel where two facets overlap. */
      buf[k] = x0; buf[k + 1] = y0;
      buf[k + 2] = flipped ? x2 : x1; buf[k + 3] = flipped ? y2 : y1;
      buf[k + 4] = flipped ? x1 : x2; buf[k + 5] = flipped ? y1 : y2;
      buf[k + 6] = d;
      val[n] = slot * SHADE_STEPS + ((shade * (SHADE_STEPS - 1) + 0.5) | 0);
      n++;
    }
    this.n = n; this.lo = dLo; this.hi = dHi;
    return n - before;
  };

  /**
   * Sort back to front and fill. Returns the face count drawn.
   *
   * The sort key groups same-slab, same-shell, same-shade faces next to each other, so the
   * paint loop merges each run into one path: one fillStyle, one fill for a strip of adjacent
   * facets. That is where the frame budget comes back - fill() is the call the browser charges
   * for, and a shell's shading runs 10-20 faces long.
   */
  Painter.prototype.flush = function (ctx) {
    var n = this.n, buf = this.buf, val = this.val, hist = this.hist, out = this.out, i;
    if (!n) return 0;
    var lo = this.lo, span = (this.hi - lo) || 1;
    var stride = MAX_SHELLS * SHADE_STEPS, cur = this.cur;
    for (i = 0; i <= KEYS; i++) hist[i] = 0;
    for (i = 0; i < n; i++) {
      var s = ((buf[i * 8 + 6] - lo) / span * DEPTH_SLABS) | 0;
      if (s < 0) s = 0; else if (s >= DEPTH_SLABS) s = DEPTH_SLABS - 1;
      var k = s * stride + val[i];
      val[i] = k; hist[k + 1]++;
    }
    for (i = 1; i <= KEYS; i++) hist[i] += hist[i - 1];
    for (i = 0; i < KEYS; i++) cur[i] = hist[i];
    for (i = 0; i < n; i++) out[cur[val[i]]++] = i;      // out runs near -> far
    var stl = this.styles, key = -1, runs = 0;
    for (i = n - 1; i >= 0; i--) {                        // paint far -> near
      var o2 = out[i], f = o2 * 8, kk = val[o2];
      if (kk !== key) {
        if (key >= 0) { ctx.fill(); runs++; }
        key = kk;
        var v = kk % stride;                              // slot * SHADE_STEPS + shade step
        ctx.fillStyle = stl[(v / SHADE_STEPS) | 0].bucket(v % SHADE_STEPS);
        ctx.beginPath();
      }
      ctx.moveTo(buf[f], buf[f + 1]);
      ctx.lineTo(buf[f + 2], buf[f + 3]);
      ctx.lineTo(buf[f + 4], buf[f + 5]);
      ctx.closePath();
    }
    if (key >= 0) { ctx.fill(); runs++; }
    this.n = 0;
    this.runs = runs;
    return n;
  };

  /* ------------------------------------------------------------------ style */

  /**
   * rgba() strings are built once per shade step - the inner loop must not build strings.
   * `back` dims triangles seen from behind, which gives an open casting a sense of thickness
   * that a depth buffer would otherwise supply.
   */
  function shadeStyle(rgb, alpha, amb, dif, light, back) {
    var buckets = [], i;
    for (i = 0; i < SHADE_STEPS; i++) {
      var s = i / (SHADE_STEPS - 1);
      buckets.push('rgba(' + Math.round(rgb[0] * (0.45 + 0.65 * s)) + ',' +
        Math.round(rgb[1] * (0.45 + 0.65 * s)) + ',' +
        Math.round(rgb[2] * (0.45 + 0.65 * s)) + ',' + alpha + ')');
    }
    return { rgb: rgb, alpha: alpha, amb: amb, dif: dif, light: light, back: back,
      buckets: buckets, bucket: function (i) { return buckets[i]; } };
  }

  /* -------------------------------------------------------------- assembly */

  var WORLD = { M: ID3, T: [0, 0, 0] };

  /**
   * Eye-to-eye limits the drawn tube can honestly reach. 423.92 is the measured solid length
   * (body lip on the upper bump-stop sleeve); 602 is just under where the wishbone loop closes
   * (601.6 mm). The rail itself stops earlier on both sides (frame bump stop and loop bind), so
   * this only clamps poses forced past them.
   */
  var STROKE = { min: DAMPER.solid_mm, max: 602 };

  function project(view, p) {
    var K = global.kin;
    var d = K.sub(p, view.target);
    return [view.cx + view.px * K.dot(d, view.right),
            view.cy - view.px * K.dot(d, view.up)];
  }

  /**
   * The whole grey model: three scanned shells plus the procedural tyre, spokes and damper.
   * Decode once, then hand draw() a camera and a solved pose. Colours live on the assembly so
   * a theme swap is one call, not a rebuild.
   */
  function Assembly(GEO, MESH, opt) {
    opt = opt || {};
    var k;
    this.GEO = GEO;
    this.parts = {};
    for (k in MESH.parts) this.parts[k] = decode(MESH.parts[k]);
    this.tyre = tyreShell(GEO, MESH.wheel);
    this.damper = {};
    this.segs = opt.segs || 22;
    this.painter = new Painter(opt.cap || 40000);
    this.faces = 0;
  }

  /** metal / rubber / tube: shadeStyle() results. Any of them may be omitted. */
  Assembly.prototype.theme = function (metal, rubber, tube) {
    this.metal = metal; this.rubber = rubber; this.tube = tube;
    return this;
  };

  /**
   * The hard-point line drawing over the grey model: arms blue, damper yellow, kingpin and
   * knuckle red, each as a translucent face plus its outline, so the mechanism reads even where
   * the shells overlap. Chassis-side points get an anchor symbol instead of a frame - the
   * chassis itself is not modelled, these are where the arms bolt to it.
   *
   * Call after draw(), which leaves the shell poses on the assembly.
   */
  Assembly.prototype.overlay = function (ctx, view, wb, pose, col, P) {
    var K = global.kin, o = view.off, self = this;
    P = P || this.poses || poses(wb, pose);
    function W(p) { return project(view, [p[0] + o[0], p[1] + o[1], p[2] + o[2]]); }
    function tri(a, b, c, style) {
      var p = W(a), q = W(b), r = W(c);
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.lineTo(r[0], r[1]);
      ctx.closePath();
      ctx.fillStyle = style.fill; ctx.fill();
      ctx.strokeStyle = style.line; ctx.lineWidth = style.w || 2; ctx.stroke();
    }
    function line(a, b, style, dash) {
      var p = W(a), q = W(b);
      ctx.save();
      if (dash) ctx.setLineDash(dash);
      ctx.strokeStyle = style.line; ctx.lineWidth = style.w || 2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      ctx.restore();
    }
    function eye(pt, r, style) {
      var p = W(pt);
      ctx.beginPath(); ctx.arc(p[0], p[1], r * view.px, 0, TAU);
      ctx.fillStyle = style.fill; ctx.fill();
      ctx.strokeStyle = style.line; ctx.lineWidth = 1.6; ctx.stroke();
    }
    function anchor(pt, style) {                 // the frame-side mounts: symbol, not structure
      var p = W(pt);
      ctx.strokeStyle = style.line; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p[0], p[1], 5.5, 0, TAU); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p[0] - 8, p[1] + 8); ctx.lineTo(p[0] + 8, p[1] + 8);
      for (var i = -6; i <= 6; i += 4) {
        ctx.moveTo(p[0] + i, p[1] + 8); ctx.lineTo(p[0] + i - 4, p[1] + 14);
      }
      ctx.stroke();
    }

    /** A cylinder's silhouette: its two ends pushed apart across the screen by the radius.
        Returns the projected ends and the unit normal so the caller can add a cap. */
    function bar(from, to, rMM, style) {
      var a = W(from), b = W(to);
      var dx = b[0] - a[0], dy = b[1] - a[1], l = Math.sqrt(dx * dx + dy * dy) || 1;
      var px = -dy / l, py = dx / l, r = rMM * view.px;
      ctx.beginPath();
      ctx.moveTo(a[0] + px * r, a[1] + py * r); ctx.lineTo(b[0] + px * r, b[1] + py * r);
      ctx.lineTo(b[0] - px * r, b[1] - py * r); ctx.lineTo(a[0] - px * r, a[1] - py * r);
      ctx.closePath();
      ctx.fillStyle = style.fill; ctx.fill();
      ctx.strokeStyle = style.line; ctx.lineWidth = style.w || 2; ctx.stroke();
      return { a: a, b: b, nx: px, ny: py };
    }

    /* arms: the mount pair and the ball they carry */
    tri(wb.uf, wb.ur, pose.ballUpper, col.arm);
    tri(wb.lf, wb.lr, pose.ballLower, col.arm);
    /* Damper, as the two pieces it is: the body is bolted to the lower arm and never changes
       length, the rod runs up into the chassis mount and is what slides. So the body is drawn to
       the guide mouth at DAMPER.bodyT from the lower eye and the rod only from there on - which
       makes the exposed rod grow and shrink with the travel instead of redrawing one yellow line. */
    var axis = K.unit(K.sub(wb.su, pose.shockLower));
    var L = pose.shockLength || K.len(K.sub(wb.su, pose.shockLower));
    var mouth = K.add(pose.shockLower, K.mul(axis, Math.min(damperMouth(L), L)));
    var body = bar(pose.shockLower, mouth, DAMPER.bodyR, col.tube);
    bar(mouth, wb.su, DAMPER.rodR, col.rod || col.tube);
    /* the guide mouth, wide enough to read as the collar the rod comes out through */
    var cap = DAMPER.collarR * view.px;
    ctx.beginPath();
    ctx.moveTo(body.b[0] + body.nx * cap, body.b[1] + body.ny * cap);
    ctx.lineTo(body.b[0] - body.nx * cap, body.b[1] - body.ny * cap);
    ctx.strokeStyle = col.tube.line; ctx.lineWidth = 2.6; ctx.stroke();
    eye(wb.su, 17, col.tube); eye(pose.shockLower, 17, col.tube);
    /* kingpin and the knuckle it carries */
    tri(pose.ballUpper, pose.ballLower, pose.wheelCentre, col.knu);
    line(K.add(pose.ballUpper, K.mul(pose.kingpin, 150)),
      K.sub(pose.ballLower, K.mul(pose.kingpin, 300)), col.knu, [9, 5]);
    eye(pose.ballUpper, 12, col.knu); eye(pose.ballLower, 12, col.knu);
    line(pose.wheelCentre, K.add(pose.wheelCentre, K.mul(pose.spinAxis, 210)), col.knu, [3, 5]);
    [wb.uf, wb.ur, wb.lf, wb.lr, wb.su].forEach(function (p) { anchor(p, col.frame); });
    return P;
  };

  /** Queue every shell for one pose and paint it. opt.hideWheels omits the tyre and spokes.
      Returns the face count filled. */
  Assembly.prototype.draw = function (ctx, view, wb, pose, minPx, opt) {
    var K = global.kin;
    var P = poses(wb, pose);
    var axis = K.sub(wb.su, pose.shockLower);
    var tube = damperShell(this.damper, pose.shockLower, axis, pose.shockLength, this.segs);
    var pt = this.painter, thr = minPx === undefined ? 1.4 : minPx;
    var hideWheels = opt && opt.hideWheels;
    pt.begin();
    var f = 0;
    f += pt.add(this.parts.knuckle, P.knuckle, view, this.metal, thr);
    f += pt.add(this.parts.lca, P.lca, view, this.metal, thr);
    f += pt.add(this.parts.uca, P.uca, view, this.metal, thr);
    if (this.parts.bumpstop) f += pt.add(this.parts.bumpstop, WORLD, view, this.metal, thr);
    if (!hideWheels) {
      f += pt.add(this.tyre.tyre, P.wheel, view, this.rubber, thr);
      f += pt.add(this.tyre.spokes, P.wheel, view, this.metal, thr);
    }
    f += pt.add(tube, WORLD, view, this.tube, thr);
    pt.flush(ctx);
    this.faces = f; this.runs = pt.runs; this.poses = P;
    return f;
  };

  /* ---------------------------------------------------------- rear assembly */

  /**
   * Five-link live axle: the axle housing, four links, the panhard rod and the two tyres are
   * scanned shells (the tyres re-lathed from the measured envelope), the dampers are
   * telescoping tubes. Everything bolted to the axle follows the axle's rigid pose; each link
   * and the panhard rod swings about its chassis eye; the chassis eyes stay put.
   */
  function RearAssembly(GEO, MESH, opt) {
    opt = opt || {};
    var k;
    this.GEO = GEO;
    this.parts = {};
    for (k in MESH.parts) this.parts[k] = decode(MESH.parts[k]);
    this.wheels = {
      L: tyreShell({ wheel_centre: GEO.wheel_L, spin_axis: GEO.spin_axis }, MESH.wheel),
      R: tyreShell({ wheel_centre: GEO.wheel_R, spin_axis: GEO.spin_axis }, MESH.wheel)
    };
    this.bumpR = this.parts.bumpstop ? mirrorY(this.parts.bumpstop) : null;
    this.damperL = {}; this.damperR = {};
    this.segs = opt.segs || 22;
    this.painter = new Painter(opt.cap || 50000);
    this.c0 = [(GEO.wheel_L[0] + GEO.wheel_R[0]) / 2,
               (GEO.wheel_L[1] + GEO.wheel_R[1]) / 2,
               (GEO.wheel_L[2] + GEO.wheel_R[2]) / 2];
    this.faces = 0;
  }

  RearAssembly.prototype.theme = function (metal, rubber, tube) {
    this.metal = metal; this.rubber = rubber; this.tube = tube;
    return this;
  };

  /** Axle pose: reference point c0 carried to the solved centre, rotation R about it. */
  RearAssembly.prototype.axlePose = function (pose) {
    var K = global.kin;
    return { M: pose.R, T: K.sub(pose.centre, K.matVec(pose.R, this.c0)) };
  };

  /** Rigid swing of a link or the panhard rod about its frame-side eye. */
  RearAssembly.prototype.linkPose = function (k, pose) {
    var K = global.kin, fix = this.GEO.chassis[k];
    var M = K.swing(K.sub(this.GEO.axle[k], fix), K.sub(pose.points[k], fix));
    return { M: M, T: K.sub(fix, K.matVec(M, fix)) };
  };

  RearAssembly.prototype.draw = function (ctx, view, pose, minPx, opt) {
    var K = global.kin, pt = this.painter, thr = minPx === undefined ? 1.4 : minPx;
    var A = this.axlePose(pose), f = 0, lo, hi;
    var hideWheels = opt && opt.hideWheels;
    pt.begin();
    f += pt.add(this.parts.axle, A, view, this.metal, thr);
    f += pt.add(this.parts.link_ul, this.linkPose('ul', pose), view, this.metal, thr);
    f += pt.add(this.parts.link_ll, this.linkPose('ll', pose), view, this.metal, thr);
    f += pt.add(this.parts.link_ur, this.linkPose('ur', pose), view, this.metal, thr);
    f += pt.add(this.parts.link_lr, this.linkPose('lr', pose), view, this.metal, thr);
    f += pt.add(this.parts.panhard, this.linkPose('panhard', pose), view, this.metal, thr);
    if (this.parts.bumpstop) {
      f += pt.add(this.parts.bumpstop, WORLD, view, this.metal, thr);
      f += pt.add(this.bumpR, WORLD, view, this.metal, thr);
    }
    if (!hideWheels) {
      f += pt.add(this.wheels.L.tyre, A, view, this.rubber, thr);
      f += pt.add(this.wheels.L.spokes, A, view, this.metal, thr);
      f += pt.add(this.wheels.R.tyre, A, view, this.rubber, thr);
      f += pt.add(this.wheels.R.spokes, A, view, this.metal, thr);
    }
    lo = pose.points.shock_L; hi = this.GEO.chassis.shock_L;
    damperShell(this.damperL, lo, K.sub(hi, lo), pose.shockL, this.segs);
    f += pt.add(this.damperL, WORLD, view, this.tube, thr);
    lo = pose.points.shock_R; hi = this.GEO.chassis.shock_R;
    damperShell(this.damperR, lo, K.sub(hi, lo), pose.shockR, this.segs);
    f += pt.add(this.damperR, WORLD, view, this.tube, thr);
    pt.flush(ctx);
    this.faces = f; this.runs = pt.runs; this.pose = pose;
    return f;
  };

  /**
   * Hard-point overlay for the live axle: links and panhard blue, the axle line and hubs red,
   * the two dampers yellow with their sliding rods, chassis-side eyes as anchor symbols.
   */
  RearAssembly.prototype.overlay = function (ctx, view, pose, col) {
    var K = global.kin, GR = this.GEO, o = view.off || [0, 0, 0];
    function W(p) { return project(view, [p[0] + o[0], p[1] + o[1], p[2] + o[2]]); }
    function line(a, b, style, dash) {
      var p = W(a), q = W(b);
      ctx.save();
      if (dash) ctx.setLineDash(dash);
      ctx.strokeStyle = style.line; ctx.lineWidth = style.w || 2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      ctx.restore();
    }
    function eye(pt, r, style) {
      var p = W(pt);
      ctx.beginPath(); ctx.arc(p[0], p[1], r * view.px, 0, TAU);
      ctx.fillStyle = style.fill; ctx.fill();
      ctx.strokeStyle = style.line; ctx.lineWidth = 1.6; ctx.stroke();
    }
    function anchor(pt, style) {
      var p = W(pt);
      ctx.strokeStyle = style.line; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p[0], p[1], 5.5, 0, TAU); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p[0] - 8, p[1] + 8); ctx.lineTo(p[0] + 8, p[1] + 8);
      for (var i = -6; i <= 6; i += 4) {
        ctx.moveTo(p[0] + i, p[1] + 8); ctx.lineTo(p[0] + i - 4, p[1] + 14);
      }
      ctx.stroke();
    }
    function bar(from, to, rMM, style) {
      var a = W(from), b = W(to);
      var dx = b[0] - a[0], dy = b[1] - a[1], l = Math.sqrt(dx * dx + dy * dy) || 1;
      var px = -dy / l, py = dx / l, r = rMM * view.px;
      ctx.beginPath();
      ctx.moveTo(a[0] + px * r, a[1] + py * r); ctx.lineTo(b[0] + px * r, b[1] + py * r);
      ctx.lineTo(b[0] - px * r, b[1] - py * r); ctx.lineTo(a[0] - px * r, a[1] - py * r);
      ctx.closePath();
      ctx.fillStyle = style.fill; ctx.fill();
      ctx.strokeStyle = style.line; ctx.lineWidth = style.w || 2; ctx.stroke();
      return { a: a, b: b, nx: px, ny: py };
    }
    var keys = ['ul', 'll', 'ur', 'lr'], i;
    for (i = 0; i < keys.length; i++) {
      bar(GR.chassis[keys[i]], pose.points[keys[i]], 16, col.arm);
      eye(pose.points[keys[i]], 11, col.arm);
    }
    bar(GR.chassis.panhard, pose.points.panhard, 13, col.arm);
    eye(pose.points.panhard, 11, col.arm);
    var sides = [['shock_L', 'shockL'], ['shock_R', 'shockR']];
    for (i = 0; i < 2; i++) {
      var lo = pose.points[sides[i][0]], up = GR.chassis[sides[i][0]];
      var axis = K.unit(K.sub(up, lo));
      var L = pose[sides[i][1]] || K.len(K.sub(up, lo));
      var mouth = K.add(lo, K.mul(axis, Math.min(damperMouth(L), L)));
      var body = bar(lo, mouth, DAMPER.bodyR, col.tube);
      bar(mouth, up, DAMPER.rodR, col.rod || col.tube);
      var cap = DAMPER.collarR * view.px;
      ctx.beginPath();
      ctx.moveTo(body.b[0] + body.nx * cap, body.b[1] + body.ny * cap);
      ctx.lineTo(body.b[0] - body.nx * cap, body.b[1] - body.ny * cap);
      ctx.strokeStyle = col.tube.line; ctx.lineWidth = 2.6; ctx.stroke();
      eye(up, 17, col.tube); eye(lo, 17, col.tube);
    }
    /* the axle tube spans the car between the two hub centres */
    bar(pose.wheelL, pose.wheelR, 26, col.knu);
    eye(pose.wheelL, 12, col.knu); eye(pose.wheelR, 12, col.knu);
    var anchors = ['ul', 'll', 'ur', 'lr', 'panhard', 'shock_L', 'shock_R'];
    for (i = 0; i < anchors.length; i++) anchor(GR.chassis[anchors[i]], col.frame);
  };

  global.M3D = {
    decode: decode, faceNormals: faceNormals, revolve: revolve, ringIndices: ringIndices,
    tyreShell: tyreShell, spokeShell: spokeShell,
    damperShell: damperShell, damperSection: damperSection, damperMouth: damperMouth,
    poses: poses, project: project, Assembly: Assembly, RearAssembly: RearAssembly,
    Painter: Painter, shadeStyle: shadeStyle, ID3: ID3, WORLD: WORLD,
    DAMPER: DAMPER, STROKE: STROKE, ET_INBOARD_MM: ET_INBOARD_MM,
    SHADE_STEPS: SHADE_STEPS, DEPTH_SLABS: DEPTH_SLABS
  };
})(typeof window === 'undefined' ? globalThis : window);
