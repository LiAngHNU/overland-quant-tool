"""Probe the rear wheel spin axis (left-side wheel STL) and the shock lower eye."""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load  # noqa: E402
from bore import face_data  # noqa: E402
from primitives import fit_cylinder, _unit  # noqa: E402

np.set_printoptions(suppress=True, precision=3)


def spin_axis():
    """Wheel spin axis from circle centres fitted independently in Y bands.

    The rear wheel STL sits on the LEFT (-Y), so no mirroring is needed.
    """
    V, F = load('wheel')
    tri = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    ln = np.linalg.norm(tri, axis=1)
    ok = ln > 1e-9
    Nw = tri[ok] / ln[ok][:, None]
    Cw = V[F].astype(float).mean(1)[ok]
    e = np.array([0, 1, 0.0])
    x0, z0 = 2750.0, -7.0
    pts = []
    for y0 in range(-935, -680, 25):
        m = (Cw[:, 1] > y0) & (Cw[:, 1] <= y0 + 25) & (np.abs(Nw @ e) < 0.30)
        if m.sum() < 400:
            continue
        P = Cw[m]
        rho = np.hypot(P[:, 0] - x0, P[:, 2] - z0)
        band = rho > 330
        if band.sum() < 120:
            continue
        Q = P[band]
        A = np.stack([2 * Q[:, 0], 2 * (Q[:, 2] - z0), np.ones(len(Q))], 1)
        s, *_ = np.linalg.lstsq(A, Q[:, 0] ** 2 + (Q[:, 2] - z0) ** 2, rcond=None)
        r = np.sqrt(max(s[2] + s[0] ** 2 + s[1] ** 2, 0))
        pts.append([s[0], y0 + 12.5, s[1] + z0, r])
    pts = np.array(pts)
    Y = pts[:, 1]
    cx = np.polyfit(Y, pts[:, 0], 1)
    cz = np.polyfit(Y, pts[:, 2], 1)
    d = _unit(np.array([cx[0], 1.0, cz[0]]))
    y_ref = -805.0
    c = np.array([np.polyval(cx, y_ref), y_ref, np.polyval(cz, y_ref)])
    return c, d, pts


if __name__ == '__main__':
    c, d, bands = spin_axis()
    print('wheel spin axis: c=%s d=%s' % (np.round(c, 2), np.round(d, 5)))
    print('  tyre band circle centres (%d bands):' % len(bands))
    for cx_, y_, cz_, r_ in bands:
        print('    Y=%7.1f  X=%7.2f  Z=%7.2f  R=%6.1f' % (y_, cx_, cz_, r_))
    print('  camber %.2f deg  toe %.2f deg' % (
        -np.degrees(np.arcsin(-d[2] if False else d[2])),
        -np.degrees(np.arcsin(d[0]))))

    # shock lower eye: intersect the eye-bore axis with the damper body axis
    C, N = face_data('shock')
    eye = fit_cylinder(C, N, np.array([2688.2, 643.9, -162.3]), np.array([1.0, 0, 0]), 13.4,
                       r_tol=1.8, n_dot_max=0.42, box=np.array([2688.2, 643.9, -162.3]),
                       box_pad=np.array([45.0, 45.0, 45.0]), along_max=30.0)
    print('\nshock lower eye bore: ctr=%s d=%s r=%.2f rms=%.3f n=%d ext=%s'
          % (np.round(eye['centre'], 3), np.round(eye['d'], 5), eye['r'], eye['rms'],
             eye['n'], np.round(eye['extent'], 1)))
    body = fit_cylinder(C, N, np.array([2627.93, 617.77, -10.41]), np.array([-0.363, -0.165, 0.917]),
                        27.12, r_tol=1.8, n_dot_max=0.42,
                        box=np.array([2627.93, 617.77, -10.41]), box_pad=np.array([55.0, 55.0, 150.0]))
    print('damper body: a=%s d=%s r=%.2f rms=%.3f n=%d'
          % (np.round(body['a'], 3), np.round(body['d'], 5), body['r'], body['rms'], body['n']))
    # closest points between the two lines
    a1, d1 = body['a'], body['d']
    a2, d2 = eye['centre'], eye['d']
    w0 = a1 - a2
    b, dd, e12 = np.dot(d1, d2), np.dot(d1, w0), np.dot(d2, w0)
    den = 1 - b * b
    t1 = (b * dd - e12) / den
    t2 = (dd - b * e12) / den
    p1, p2 = a1 + t1 * d1, a2 + t2 * d2
    mid = 0.5 * (p1 + p2)
    print('line intersection: body pt=%s eye pt=%s gap=%.2f mid=%s'
          % (np.round(p1, 3), np.round(p2, 3), np.linalg.norm(p1 - p2), np.round(mid, 3)))
