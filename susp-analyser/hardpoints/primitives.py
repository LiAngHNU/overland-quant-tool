"""Least-squares cylinder / sphere fits against a scan mesh.

A bore's surface points satisfy |dist(p, axis) - r| = 0, so the axis and radius
come straight out of a Gauss-Newton solve once the bore faces are selected.
Selection uses the cylinder signature: the face normal is perpendicular to the
axis and the face centre sits at ~r from it.
"""
import numpy as np
from scipy.optimize import least_squares


def _unit(d):
    d = np.asarray(d, float)
    return d / np.linalg.norm(d)


def radial_dist(P, a, d):
    q = P - a
    return np.linalg.norm(q - np.outer(q @ d, d), axis=1)


def select_cyl(P, N, a, d, r, r_tol=3.0, n_dot_max=0.35, box=None, box_pad=None):
    """Faces that look like they lie on the cylinder (a, d, r)."""
    d = _unit(d)
    q = P - a
    along = q @ d
    perp = np.linalg.norm(q - np.outer(along, d), axis=1)
    m = (np.abs(perp - r) < r_tol) & (np.abs(N @ d) < n_dot_max)
    m &= np.abs(along) < 1e9
    if box is not None:
        m &= np.all(np.abs(P - np.asarray(box)) < np.asarray(box_pad), axis=1)
    return m, along


def fit_cylinder(P, N, a0, d0, r0, iters=6, r_tol=3.0, n_dot_max=0.35,
                 box=None, box_pad=None, along_max=None):
    """Refine axis/radius. Returns dict with a, d, r, rms, n, t0, t1."""
    a = np.asarray(a0, float)
    d = _unit(d0)
    r = float(r0)
    m = None
    for it in range(iters):
        m, along = select_cyl(P, N, a, d, r, r_tol, n_dot_max, box, box_pad)
        if along_max is not None:
            m &= np.abs(along - np.median(along[m])) < along_max
        if m.sum() < 30:
            return None
        Q = P[m]
        along = (Q - a) @ d

        def res(p):
            aa, dd, rr = p[:3], _unit(p[3:6]), p[6]
            q = Q - aa
            perp = np.linalg.norm(q - np.outer(q @ dd, dd), axis=1)
            return perp - rr

        p0 = np.concatenate([a, d, [r]])
        sol = least_squares(res, p0, method='lm', xtol=1e-12, ftol=1e-12)
        a, d, r = sol.x[:3], _unit(sol.x[3:6]), float(sol.x[6])
        # keep a on the cloud so the parameterisation stays unique
        t = (P[m] - a) @ d
        a = a + np.median(t) * d
        r_tol = max(1.0, r_tol * 0.7)
        n_dot_max = min(0.9, n_dot_max * 1.3)
    m, along = select_cyl(P, N, a, d, r, max(1.0, r_tol), n_dot_max, box, box_pad)
    if along_max is not None:
        m &= np.abs(along - np.median(along[m])) < along_max
    Q = P[m]
    rms = float(np.sqrt(np.mean((radial_dist(Q, a, d) - r) ** 2)))
    t = (Q - a) @ d
    return dict(a=a, d=d, r=r, rms=rms, n=int(m.sum()),
                extent=(float(t.min()), float(t.max())),
                centre=a + 0.5 * (t.min() + t.max()) * d,
                mask=m)


def fit_sphere(P, c0, r0, iters=5, tol=2.5, box=None, box_pad=None):
    c = np.asarray(c0, float)
    r = float(r0)
    for _ in range(iters):
        dd = np.linalg.norm(P - c, axis=1)
        m = np.abs(dd - r) < tol
        if box is not None:
            m &= np.all(np.abs(P - np.asarray(box)) < np.asarray(box_pad), axis=1)
        if m.sum() < 30:
            return None
        Q = P[m]

        def res(p):
            return np.linalg.norm(Q - p[:3], axis=1) - p[3]

        sol = least_squares(res, np.concatenate([c, [r]]), method='lm',
                            xtol=1e-12, ftol=1e-12)
        c, r = sol.x[:3], float(sol.x[3])
        tol = max(0.8, tol * 0.7)
    dd = np.linalg.norm(P - c, axis=1)
    m = np.abs(dd - r) < tol
    if box is not None:
        inb = np.all(np.abs(P - np.asarray(box)) < np.asarray(box_pad), axis=1)
        m &= inb
    rms = float(np.sqrt(np.mean((np.linalg.norm(P[m] - c, axis=1) - r) ** 2)))
    return dict(c=c, r=r, rms=rms, n=int(m.sum()), mask=m)


def cyl_surface(ft, n=64, m=24, pad=1.0):
    """Sample the fitted cylinder wall for overlay plotting."""
    a, d, r = ft['a'], ft['d'], ft['r']
    t0, t1 = ft['extent']
    t0 -= pad; t1 += pad
    u, v = np.meshgrid(np.linspace(t0, t1, m), np.linspace(0, 2 * np.pi, n))
    e1 = _unit(np.cross(d, [1, 0, 0]) if abs(d[0]) < 0.9 else np.cross(d, [0, 1, 0]))
    e2 = np.cross(d, e1)
    pts = (a[None, :] + u.ravel()[:, None] * d[None, :] +
           r * (np.cos(v.ravel())[:, None] * e1 + np.sin(v.ravel())[:, None] * e2))
    return pts
