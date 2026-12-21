"""Locate a bore by fitting a circle to its Y-Z ring, then refine in 3D.

Looking along the bore axis the wall projects to an annulus, so the ring gives a
reliable (perp1, perp2) centre before the 3D fit refines the axis itself.
"""
import numpy as np
from primitives import fit_cylinder, _unit


def face_data(key):
    from mesh import load, normals
    V, F = load(key)
    N, ln, ok = normals(key)
    C = V[F].astype(np.float64).mean(1)
    return C[ok], N[ok]


def circle_fit_ls(P):
    """2D circle fit: algebraic seed, then Gauss-Newton on the radial residual."""
    from scipy.optimize import least_squares
    x, y = P[:, 0], P[:, 1]
    A = np.stack([2 * x, 2 * y, np.ones(len(x))], 1)
    s, *_ = np.linalg.lstsq(A, x ** 2 + y ** 2, rcond=None)
    cx, cy = s[0], s[1]
    r = float(np.sqrt(max(s[2] + cx ** 2 + cy ** 2, 1e-9)))
    sol = least_squares(lambda p: np.hypot(x - p[0], y - p[1]) - p[2],
                        [cx, cy, r], method='lm', xtol=1e-12, ftol=1e-12)
    return sol.x[0], sol.x[1], float(sol.x[2])


def ring_bore(C, N, axis, ctr, half, r_lo=6, r_hi=45, n_dot_max=0.30,
              ransac_iters=200, seed=0, inlier_tol=1.5):
    """axis: 0/1/2 index of the approximate bore axis. Returns dict."""
    e = np.zeros(3); e[axis] = 1.0
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    inbox = np.all(np.abs(C - ctr) <= half, axis=1)
    wall = inbox & (np.abs(N @ e) < n_dot_max)
    P = C[wall]
    perp = [i for i in range(3) if i != axis]
    Q = P[:, perp]
    if len(Q) < 3:
        return None
    rng = np.random.RandomState(seed)
    best = None
    n_tri = min(ransac_iters, max(1, len(Q) // 3))
    idx = np.array([rng.choice(len(Q), 3, replace=False) for _ in range(n_tri)])
    for tri in idx:
        cx, cy, r = circle_fit_ls(Q[tri])
        if not (r_lo < r < r_hi):
            continue
        d = np.abs(np.hypot(Q[:, 0] - cx, Q[:, 1] - cy) - r)
        cnt = int((d < inlier_tol).sum())
        if best is None or cnt > best[0]:
            best = (cnt, cx, cy, r, d < inlier_tol)
    if best is None:
        return None
    cnt, cx, cy, r, inl = best
    # refit on all inliers
    cx, cy, r = circle_fit_ls(Q[inl])
    c3 = np.array(ctr, float)
    c3[perp[0]] = cx
    c3[perp[1]] = cy
    along = P[inl][:, axis] - c3[axis]
    return dict(centre=c3, r=r, n=int(inl.sum()), axis=e,
                extent=(float(np.percentile(along, 2)), float(np.percentile(along, 98))),
                pts=P[inl], all_pts=P, wall_mask=wall)
