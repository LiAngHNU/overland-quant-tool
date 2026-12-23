"""Spatial kinematics solver for a five-link live (solid) rear axle.

Mechanism: one rigid axle housing located to the frame by four trailing/leading links
and a cross-car Panhard rod. All five are distance constraints, so the unconstrained
mechanism has 6 - 5 = 1 DOF. Driving the two wheel heights independently (heave + roll)
therefore over-constrains the ideal linkage by one; the solver returns the pose that
minimises the five link-length errors with the two wheel-height constraints enforced
exactly (the residuals model bushing compliance and stay tiny for realistic travel).

Pose variables: translation d of the reference point c0 (midpoint of the two wheel
centres) plus a rotation vector w = (rx, ry, rz) about the vehicle axes, R = exp([w]x).
An axle-fixed reference point q becomes  c0 + d + R q.

Coordinates: X +rearward, Y +right, Z +up, millimetres. Reference pose = the scan.

Sign conventions (match the front Wishbone solver):
  camber_L = +deg(asin(s_z)), camber_R = -deg(asin(s_z))   where s = R s0 is the +Y
      wheel spin axis carried by the axle (positive = top of the wheel outboard).
  toe_L = +deg(asin(s_x)), toe_R = -deg(asin(s_x))         (+ = toe-in).
  thrust_deg = deg(atan2(s_x, s_y))                        (+ = rear axle travel direction
      points right of vehicle forward, i.e. 后桥推进角). The ground-plane travel direction is
      cross(+Z, s) = (-s_y, s_x, 0), so its signed angle from -X is atan2(s_x, s_y).
"""
import numpy as np

LINK_IDS = ('ul', 'll', 'ur', 'lr')
# hardpoints.json stores these right-side parts mirrored to the left (-Y)
_MIRRORED = {'link_ur_front_chassis', 'link_ur_rear_axle',
             'link_lr_front_chassis', 'link_lr_rear_axle',
             'shock_upper_chassis', 'shock_lower_axle'}


def _unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def rotvec(w):
    """Rodrigues rotation matrix for rotation vector w."""
    w = np.asarray(w, float)
    th = float(np.linalg.norm(w))
    K = np.array([[0.0, -w[2], w[1]], [w[2], 0.0, -w[0]], [-w[1], w[0], 0.0]])
    if th < 1e-9:
        return np.eye(3) + K + 0.5 * (K @ K)
    k = w / th
    K = np.array([[0.0, -k[2], k[1]], [k[2], 0.0, -k[0]], [-k[1], k[0], 0.0]])
    return np.eye(3) * np.cos(th) + (1 - np.cos(th)) * np.outer(k, k) + np.sin(th) * K


def _wrap_rot(x):
    """Keep x[3:] on the principal branch (|w| <= pi): exp() is 2*pi-periodic, so the pose is
    unchanged but a warm start that wandered a full turn stays well conditioned."""
    th = float(np.linalg.norm(x[3:]))
    if th > np.pi:
        k = np.ceil((th - np.pi) / (2.0 * np.pi))
        x[3:] = x[3:] * ((th - 2.0 * np.pi * k) / th)
    return x


def _rot_jac_t(w, v):
    """J_l(w)^T v, transpose of the SO(3) left Jacobian times v. Since
    d(R q)/dw = -[R q]x J_l(w), a gradient g_u on u = R q maps to J_l(w)^T g_u on w."""
    th = float(np.linalg.norm(w))
    if th < 1e-6:
        wx = np.cross(w, v)
        return v - 0.5 * wx + np.cross(w, wx) / 6.0
    A = (1.0 - np.cos(th)) / (th * th)
    B = (th - np.sin(th)) / (th * th * th)
    wx = np.cross(w, v)
    return v - A * wx + B * np.cross(w, wx)


class SolidAxle:
    """Five-link live axle between the scan's reference pose and any (travel_L, travel_R).

    Parameters (all in the vehicle datum frame, physical positions, mm)
    ----------
    chassis : dict of frame-fixed eye centres: 'ul','ll','ur','lr' front link eyes,
        'panhard' right chassis end, 'shock_L','shock_R' damper top mounts.
    axle : dict of axle-fixed eye centres at the reference pose: 'ul','ll','ur','lr'
        rear link eyes, 'panhard' left axle end, 'shock_L','shock_R' damper bottoms.
    wheel_L, wheel_R : wheel centres at the reference pose.
    spin_axis : wheel spin axis at the reference pose, pointing +Y.
    """

    def __init__(self, chassis, axle, wheel_L, wheel_R, spin_axis):
        self.chassis = {k: np.asarray(v, float) for k, v in chassis.items()}
        self.axle0 = {k: np.asarray(v, float) for k, v in axle.items()}
        self.W_L = np.asarray(wheel_L, float)
        self.W_R = np.asarray(wheel_R, float)
        self.s0 = _unit(spin_axis)
        self.c0 = 0.5 * (self.W_L + self.W_R)

        # axle-fixed offsets from the reference centre
        self.q = {k: v - self.c0 for k, v in self.axle0.items()}
        self.q_L = self.W_L - self.c0
        self.q_R = self.W_R - self.c0

        # link-length constraints: (axle-fixed offset, frame point, reference length)
        self.links = []
        self.link_names = []
        for k in LINK_IDS:
            fix = self.chassis[k]
            L = float(np.linalg.norm(self.axle0[k] - fix))
            self.links.append((self.q[k], fix, L))
            self.link_names.append('link_' + k)
        fix = self.chassis['panhard']
        L = float(np.linalg.norm(self.axle0['panhard'] - fix))
        self.links.append((self.q['panhard'], fix, L))
        self.link_names.append('panhard')
        self.L = np.array([l[2] for l in self.links])

        self.shock0_L = float(np.linalg.norm(self.axle0['shock_L'] - self.chassis['shock_L']))
        self.shock0_R = float(np.linalg.norm(self.axle0['shock_R'] - self.chassis['shock_R']))
        self.w_h = 100.0                 # weight on the hard wheel-height constraints
        self._x = np.zeros(6)            # warm start

    @classmethod
    def from_hardpoints(cls, hp):
        P = {r['id']: np.array(r['xyz'], float) for r in hp['points'] if r['xyz']}
        A = {r['id']: np.array(r['axis'], float) for r in hp['points'] if r['axis']}

        def phys(pid):
            p = P[pid].copy()
            if pid in _MIRRORED:
                p[1] = -p[1]
            return p

        # the scan carries one damper on +Y; the left one is its mirror about Y=0
        su, sl = phys('shock_upper_chassis'), phys('shock_lower_axle')
        mirror_y = lambda p: np.array([p[0], -p[1], p[2]])
        chassis = dict(
            ul=phys('link_ul_front_chassis'), ll=phys('link_ll_front_chassis'),
            ur=phys('link_ur_front_chassis'), lr=phys('link_lr_front_chassis'),
            panhard=phys('panhard_right_chassis'),
            shock_L=mirror_y(su), shock_R=su)
        axle = dict(
            ul=phys('link_ul_rear_axle'), ll=phys('link_ll_rear_axle'),
            ur=phys('link_ur_rear_axle'), lr=phys('link_lr_rear_axle'),
            panhard=phys('panhard_left_axle'),
            shock_L=mirror_y(sl), shock_R=sl)
        wL = P['wheel_centre'].copy()
        wR = np.array([wL[0], -wL[1], wL[2]])
        return cls(chassis, axle, wL, wR, A['wheel_centre'])

    # ---- core residual / solve

    def _pose(self, x):
        d = x[:3]
        R = rotvec(x[3:])
        return self.c0 + d, R

    def point(self, x, q):
        c, R = self._pose(x)
        return c + R @ np.asarray(q, float)

    def residuals(self, x, travel_L, travel_R):
        c, R = self._pose(x)
        out = np.empty(len(self.links) + 2)
        for i, (q, fix, L) in enumerate(self.links):
            out[i] = np.linalg.norm(c + R @ q - fix) - L
        out[-2] = self.w_h * ((c + R @ self.q_L)[2] - (self.W_L[2] + travel_L))
        out[-1] = self.w_h * ((c + R @ self.q_R)[2] - (self.W_R[2] + travel_R))
        return out

    def jacobian(self, x, travel_L, travel_R):
        """Exact analytic Jacobian of `residuals` (including the SO(3) left Jacobian)."""
        c, R = self._pose(x)
        w = x[3:]
        m = len(self.links) + 2
        J = np.zeros((m, 6))
        for i, (q, fix, L) in enumerate(self.links):
            u = R @ q
            v = c + u - fix
            e = v / max(np.linalg.norm(v), 1e-12)
            J[i, :3] = e
            J[i, 3:] = _rot_jac_t(w, np.cross(u, e))
        ez = np.array([0.0, 0.0, 1.0])
        for row, (q, target) in enumerate(((self.q_L, self.W_L[2] + travel_L),
                                           (self.q_R, self.W_R[2] + travel_R))):
            u = R @ q
            J[-2 + row, :3] = self.w_h * ez
            J[-2 + row, 3:] = self.w_h * _rot_jac_t(w, np.cross(u, ez))
        return J

    def solve(self, travel_L, travel_R, x0=None):
        """Pose with both wheel centres raised by travel_L / travel_R (mm, + = up).

        Damped Gauss-Newton (Levenberg-Marquardt) on the 6 pose variables. The 7x6
        system is over-determined, so this is a least-squares fit; the wheel heights
        are weighted hard and hold to well below a micron.
        """
        tL, tR = float(travel_L), float(travel_R)
        x = _wrap_rot(self._x.copy() if x0 is None else np.asarray(x0, float).copy())
        r = self.residuals(x, tL, tR)
        cost = 0.5 * float(r @ r)
        lam = 1e-3
        for _ in range(100):
            J = self.jacobian(x, tL, tR)
            g = J.T @ r
            H = J.T @ J
            d = np.sqrt(np.maximum(np.diag(H), 1e-30))
            A = H / np.outer(d, d) + lam * np.eye(6)
            try:
                dx = -np.linalg.solve(A, g / d) / d
            except np.linalg.LinAlgError:
                lam *= 10.0
                continue
            xn = x + dx
            rn = self.residuals(xn, tL, tR)
            cn = 0.5 * float(rn @ rn)
            if cn < cost:
                x, r, cost = _wrap_rot(xn), rn, cn
                lam = max(lam * 0.3, 1e-12)
                if np.linalg.norm(dx) < 1e-10 * (1.0 + np.linalg.norm(x)):
                    break
            else:
                lam *= 5.0
                if lam > 1e12:
                    break
        self._x = x.copy()
        return self._pack(x, tL, tR)

    def _pack(self, x, tL, tR):
        c, R = self._pose(x)
        p = lambda k: c + R @ self.q[k]
        s = R @ self.s0
        travel = np.cross([0.0, 0.0, 1.0], s)
        wL, wR = c + R @ self.q_L, c + R @ self.q_R
        res = self.residuals(x, tL, tR)
        link_err = res[:-2]
        shup_L = self.chassis['shock_L']
        shup_R = self.chassis['shock_R']
        return dict(
            travel_L_mm=tL, travel_R_mm=tR,
            d_mm=c - self.c0, rotation_rad=x[3:],
            roll_deg=float(np.degrees(x[3])), pitch_deg=float(np.degrees(x[4])),
            yaw_deg=float(np.degrees(x[5])),
            axle_centre=c,
            wheel_L=wL, wheel_R=wR,
            spin_axis=s,
            camber_L_deg=float(np.degrees(np.arcsin(np.clip(s[2], -1, 1)))),
            camber_R_deg=float(-np.degrees(np.arcsin(np.clip(s[2], -1, 1)))),
            toe_L_deg=float(np.degrees(np.arcsin(np.clip(s[0], -1, 1)))),
            toe_R_deg=float(-np.degrees(np.arcsin(np.clip(s[0], -1, 1)))),
            thrust_deg=float(np.degrees(np.arctan2(travel[1], -travel[0]))),
            shock_L_mm=float(np.linalg.norm(p('shock_L') - shup_L)),
            shock_R_mm=float(np.linalg.norm(p('shock_R') - shup_R)),
            link_residuals_mm={n: float(v) for n, v in zip(self.link_names, link_err)},
            link_error_mm=float(np.max(np.abs(link_err))),
            height_error_mm=float(max(abs(res[-2]), abs(res[-1])) / self.w_h),
            track_mm=float(wR[1] - wL[1]),
            points={k: p(k) for k in self.q},
        )

    # ---- convenience wrappers

    def solve_common(self, travel):
        """Both wheels at the same travel (pure heave)."""
        return self.solve(travel, travel)

    def solve_roll(self, mean_travel, diff):
        """Mean travel with the left wheel `diff` mm higher than the right."""
        return self.solve(mean_travel + 0.5 * diff, mean_travel - 0.5 * diff)


def from_hardpoints(hp):
    return SolidAxle.from_hardpoints(hp)
