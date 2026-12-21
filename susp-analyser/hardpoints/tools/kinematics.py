"""Spatial kinematics solver for the long/short-arm (double wishbone) IRS.

Mechanism: frame -> [revolute] upper arm -> [ball] knuckle <- [ball] lower arm <- [revolute] frame.
Gruebler gives 2 DOF; the extra one is the knuckle twisting about the kingpin (steering),
which is held at its reference value because the steering system is ignored here.

The chain is solved semi-analytically, no iteration:
  theta_l -> lower ball centre -> (circle/sphere intersection) -> upper ball centre
          -> kingpin direction -> zero-twist knuckle rotation -> everything else.
"""
import numpy as np


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def rot_matrix(axis, theta):
    """Rodrigues rotation matrix about a unit axis."""
    k = unit(axis)
    c, s = np.cos(theta), np.sin(theta)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) * c + (1 - c) * np.outer(k, k) + s * K


def swing(a, b):
    """Minimal (zero-twist) rotation carrying unit a onto unit b."""
    a, b = unit(a), unit(b)
    v = np.cross(a, b)
    c = float(np.dot(a, b))
    if c > 1 - 1e-12:
        return np.eye(3)
    if c < -1 + 1e-12:
        t = np.array([1.0, 0, 0]) if abs(a[0]) < 0.9 else np.array([0, 1.0, 0])
        return rot_matrix(np.cross(a, t), np.pi)
    s = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + s + s @ s / (1 + c)


class Wishbone:
    """One corner of a double-wishbone front suspension, in the vehicle datum frame.

    Coordinates: X +rearward, Y +right, Z +up (so the LEFT corner lives at -Y).
    All inputs are mm in the same frame.

    Parameters
    ----------
    uca_mount : ((3,), (3,))  upper arm front/rear frame pivot centres
    lca_mount : ((3,), (3,))  lower arm front/rear frame pivot centres
    kingpin   : ((3,), (3,))  knuckle upper/lower ball joint centres (closed position)
    shock     : ((3,), (3,))  damper upper (frame) / lower (lower arm) pin centres
    wheel_centre : (3,)       wheel/hub centre
    spin_axis    : (3,)       wheel spin axis. Optional. The real knuckle's hub bore is
        not square to the kingpin bore (they meet at 90 - SAI), so the axis cannot be
        reconstructed from the kingpin and the wheel centre alone.
    side : 'left' or 'right'  sets the outboard sign for camber/toe
    """

    def __init__(self, uca_mount, lca_mount, kingpin, shock, wheel_centre,
                 spin_axis=None, side='left', adjust=None, shift=None):
        self.uf, self.ur = np.asarray(uca_mount[0], float), np.asarray(uca_mount[1], float)
        self.lf, self.lr = np.asarray(lca_mount[0], float), np.asarray(lca_mount[1], float)
        self.bu0, self.bl0 = np.asarray(kingpin[0], float), np.asarray(kingpin[1], float)
        self.su, self.sl0 = np.asarray(shock[0], float), np.asarray(shock[1], float)
        self.w0 = np.asarray(wheel_centre, float)
        self.out = -1.0 if side == 'left' else 1.0
        s = np.array([0.0, self.out, 0.0]) if spin_axis is None else np.asarray(spin_axis, float)
        self.h0 = unit(s)
        # Eccentric bolts slide the two lower pivots along their slots in the chassis bracket;
        # the arm is rigid, so its ball joint and damper eye ride along on the minimal rotation.
        self.adjust = adjust
        self.shift = dict(shift) if (adjust is not None and shift is not None) else None
        self.arm_move = None
        if self.shift is not None:
            lf0, lr0 = self.lf.copy(), self.lr.copy()
            f, r = adjust['front'], adjust['rear']
            df = float(shift['front']) - float(f['current_mm'])
            dr = float(shift['rear']) - float(r['current_mm'])
            uf, ur = np.array(f['slot_axis_yz'], float), np.array(r['slot_axis_yz'], float)
            self.lf = lf0 + np.array([0.0, uf[0] * df, uf[1] * df])
            self.lr = lr0 + np.array([0.0, ur[0] * dr, ur[1] * dr])
            m0, m1 = 0.5 * (lf0 + lr0), 0.5 * (self.lf + self.lr)
            Rm = swing(lr0 - lf0, self.lr - self.lf)
            tA = m1 - Rm @ m0
            self.bl0 = Rm @ self.bl0 + tA
            self.sl0 = Rm @ self.sl0 + tA
            self.arm_move = (Rm, tA)

        self.a_u = unit(self.ur - self.uf)
        self.a_l = unit(self.lr - self.lf)
        self.k_len = float(np.linalg.norm(self.bu0 - self.bl0))

        # the two ball joints trace circles in planes normal to the arm pivot axes
        self.c_u, self.r_u, self.u1, self.u2 = self._circle(self.a_u, self.uf, self.bu0)
        self.c_l, self.r_l, self.v1, self.v2 = self._circle(self.a_l, self.lf, self.bl0)
        self.c_s, self.rs_l, self.p1, self.p2 = self._circle(self.a_l, self.lf, self.sl0)

        self.k0 = unit(self.bu0 - self.bl0)
        self.w_rel = self.w0 - self.bl0
        self.h_rel = self.h0.copy()
        self.shock0 = float(np.linalg.norm(self.su - self.sl0))
        self.mode = int(np.argmin([float(np.linalg.norm(q - self.bu0))
                                   for q in self._cands(self.lower_ball(0.0))]))

    @staticmethod
    def _circle(axis, pivot, point):
        """Centre/radius/basis of the circle traced by `point` about `axis`.

        e1 runs along the radius at the reference pose, so theta = 0 is that pose and
        a positive theta is a right-handed rotation about `axis`.
        """
        w = point - pivot
        c = pivot + float(np.dot(w, axis)) * axis
        r = float(np.linalg.norm(point - c))
        e1 = unit(point - c)
        e2 = np.cross(axis, e1)
        return c, r, e1, e2

    # ---- forward: one angle in, full state out

    def lower_ball(self, th_l):
        return self.c_l + self.r_l * (np.cos(th_l) * self.v1 + np.sin(th_l) * self.v2)

    def lower_shock(self, th_l):
        return self.c_s + self.rs_l * (np.cos(th_l) * self.p1 + np.sin(th_l) * self.p2)

    def _cands(self, bl):
        """Both upper-ball candidates for a given lower ball (empty if the loop cannot close)."""
        P = self.c_u - bl
        A, B = float(np.dot(P, self.u1)), float(np.dot(P, self.u2))
        C = (self.k_len ** 2 - float(np.dot(P, P)) - self.r_u ** 2) / (2 * self.r_u)
        R0 = float(np.hypot(A, B))
        if R0 < 1e-9 or abs(C) > R0:
            return []
        phi = np.arctan2(B, A)
        d = np.arccos(np.clip(C / R0, -1, 1))
        return [self.c_u + self.r_u * (np.cos(phi + s * d) * self.u1 + np.sin(phi + s * d) * self.u2)
                for s in (1.0, -1.0)]

    def upper_ball(self, bl, branch=None):
        """Where the upper ball can sit given the lower ball: circle UCA path n sphere(bl, kingpin).

        Two assembly modes exist; branch=None keeps the mode the vehicle was scanned in.
        """
        cand = self._cands(bl)
        if not cand:
            return None, False
        return cand[self.mode if branch is None else branch], True

    def solve(self, th_l, branch=None):
        """Full suspension state at lower-arm angle th_l (radians, 0 = the scanned pose)."""
        bl = self.lower_ball(th_l)
        bu, ok = self.upper_ball(bl, branch)
        if not ok:
            return None
        k = unit(bu - bl)
        R = swing(self.k0, k)
        w = bl + R @ self.w_rel
        h = unit(R @ self.h_rel)
        sl = self.lower_shock(th_l)
        return self._pack(th_l, bl, bu, k, w, h, sl)

    def _pack(self, th_l, bl, bu, k, w, h, sl):
        so = h * self.out                      # spin axis pointing outboard
        camber = -np.degrees(np.arcsin(np.clip(so[2], -1, 1)))
        toe = -np.degrees(np.arcsin(np.clip(so[0], -1, 1)))   # + = toe-in on either side
        return dict(
            theta_l_deg=float(np.degrees(th_l)),
            ball_lower=bl, ball_upper=bu, kingpin=k,
            wheel_centre=w, spin_axis=h, shock_lower=sl,
            shock_length=float(np.linalg.norm(self.su - sl)),
            sai_deg=float(np.degrees(np.arctan2(abs(k[1]), k[2]))),
            caster_deg=float(np.degrees(np.arctan2(k[0], k[2]))),
            camber_deg=float(camber), toe_deg=float(toe),
            travel_mm=float(w[2] - self.w0[2]),
            track_mm=float(-2 * w[1]) if self.out < 0 else float(2 * w[1]),
            kingpin_length=float(np.linalg.norm(bu - bl)),
        )

    def reachable(self, th_lo=-0.6, th_hi=0.6, coarse=2e-3):
        """Contiguous lower-arm angle window around the scanned pose where the loop closes."""
        if self.solve(0.0) is None:
            return None
        ts = np.arange(th_lo, th_hi + coarse, coarse)
        i = int(np.argmin(np.abs(ts)))
        a = i
        while a > 0 and self.solve(ts[a - 1]) is not None:
            a -= 1
        b = i
        while b < len(ts) - 1 and self.solve(ts[b + 1]) is not None:
            b += 1
        lo = ts[0] if a == 0 else self._edge(ts[a], ts[a - 1])
        hi = ts[-1] if b == len(ts) - 1 else self._edge(ts[b], ts[b + 1])
        return lo, hi

    def _edge(self, good, bad, iters=40):
        """Bisect between a feasible and an infeasible angle, keep the feasible side."""
        for _ in range(iters):
            m = 0.5 * (good + bad)
            if self.solve(m) is None:
                bad = m
            else:
                good = m
        return good

    def travel_limits(self, **kw):
        lo, hi = self.reachable(**kw)
        a, b = self.solve(lo), self.solve(hi)
        return dict(bump_deg=np.degrees(hi), droop_deg=np.degrees(lo),
                    bump_mm=a['travel_mm'], droop_mm=b['travel_mm'])

    # ---- inverse: what the UI actually asks for

    def solve_wheel_height(self, z, **kw):
        return self._bisect(lambda s: s['wheel_centre'][2] - z, **kw)

    def solve_wheel_point(self, target, tol=1e-7):
        """Closest reachable pose to a dragged wheel-centre point (1D search on the path)."""
        t = np.asarray(target, float)
        lo, hi = self.reachable()
        cost = lambda a: float(np.sum((self.solve(a)['wheel_centre'] - t) ** 2))
        a, b = lo, hi
        g = (np.sqrt(5) - 1) / 2
        c, d = b - g * (b - a), a + g * (b - a)
        fc, fd = cost(c), cost(d)
        while b - a > tol:
            if fc < fd:
                b, d, fd = d, c, fc
                c = b - g * (b - a)
                fc = cost(c)
            else:
                a, c, fc = c, d, fd
                d = a + g * (b - a)
                fd = cost(d)
        return self.solve(0.5 * (a + b))

    def solve_shock_length(self, L, **kw):
        return self._bisect(lambda s: s['shock_length'] - L, **kw)

    def _bisect(self, f, lo=None, hi=None, iters=60):
        """lo/hi are radians; default to the full window where the loop closes."""
        if lo is None or hi is None:
            lo, hi = self.reachable()
        a, b = f(self.solve(lo)), f(self.solve(hi))
        if a is None or b is None or a * b > 0:
            return None
        for _ in range(iters):
            m = 0.5 * (lo + hi)
            v = f(self.solve(m))
            if v is None:
                break
            if a * v <= 0:
                hi = m
            else:
                lo, a = m, v
        return self.solve(0.5 * (lo + hi))


def from_hardpoints(hp, side='left', spin_axis=None, adjust=None, shift=None):
    """Build a Wishbone straight from output/hardpoints.json."""
    P = {r['id']: np.array(r['xyz'], float) for r in hp['points'] if r['xyz']}
    return Wishbone((P['uca_front_chassis'], P['uca_rear_chassis']),
                    (P['lca_front_chassis'], P['lca_rear_chassis']),
                    (P['bj_upper'], P['bj_lower']),
                    (P['shock_upper_chassis'], P['shock_lower_lca']),
                    P['wheel_centre'], spin_axis=spin_axis, side=side,
                    adjust=adjust, shift=shift)
