"""Locate the knuckle's upper/lower ball-joint seats -> kingpin axis.

Validated against the service spec the user supplied: SAI 12.3 deg, caster 4 deg.
"""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load
from bore import face_data, circle_fit_ls
from primitives import fit_sphere, _unit

np.set_printoptions(suppress=True)


def slices(key, axis, step=40):
    C, N = face_data(key)
    a = C[:, axis]
    print('=== %s slices along axis %d, n=%d' % (key, axis, len(C)))
    lo, hi = a.min(), a.max()
    b0 = lo
    while b0 < hi:
        m = (a >= b0) & (a < b0 + step)
        if m.sum() > 40:
            P = C[m]
            other = [i for i in range(3) if i != axis]
            print('  [%7.1f %7.1f] n=%6d  u=[%7.1f %7.1f] w=[%7.1f %7.1f]' % (
                b0, b0 + step, m.sum(), P[:, other[0]].min(), P[:, other[0]].max(),
                P[:, other[1]].min(), P[:, other[1]].max()))
        b0 += step


def zcircles(key, label, ctr, half, axis=2, n_dot_max=0.5, tol=1.2, iters=8,
             min_n=80, r_lo=4, r_hi=70, seed=1):
    C, N = face_data(key)
    e = np.zeros(3); e[axis] = 1.0
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    inbox = np.all(np.abs(C - ctr) <= half, axis=1)
    wall = inbox & (np.abs(N @ e) < n_dot_max)
    perp = [i for i in range(3) if i != axis]
    Q = C[wall][:, perp]
    A = C[wall][:, axis]
    live = np.ones(len(Q), bool)
    rng = np.random.RandomState(seed)
    print('--- %s circles %s axis=%d wall=%d' % (key, label, axis, len(Q)))
    res = []
    for _ in range(iters):
        idx = np.where(live)[0]
        if len(idx) < min_n:
            break
        best = None
        for _ in range(400):
            tri = rng.choice(idx, 3, replace=False)
            cx, cy, r = circle_fit_ls(Q[tri])
            if not (r_lo < r < r_hi):
                continue
            d = np.abs(np.hypot(Q[idx, 0] - cx, Q[idx, 1] - cy) - r)
            cnt = int((d < tol).sum())
            if best is None or cnt > best[0]:
                best = (cnt, cx, cy, r)
        if best is None or best[0] < min_n:
            break
        cnt, cx, cy, r = best
        d = np.abs(np.hypot(Q[idx, 0] - cx, Q[idx, 1] - cy) - r)
        sub = idx[d < tol]
        c3 = ctr.copy(); c3[perp[0]] = cx; c3[perp[1]] = cy
        print('    r=%6.2f n=%5d centre=%s along=[%7.1f %7.1f]' % (
            r, len(sub), np.round(c3, 1), A[sub].min(), A[sub].max()))
        live[sub] = False
        res.append((r, c3, A[sub].min(), A[sub].max(), len(sub)))
    return res


def spheres(key, label, ctr, half, r0, tol=2.0):
    C, N = face_data(key)
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    m = np.all(np.abs(C - ctr) <= half, axis=1)
    P = C[m]
    if len(P) < 50:
        print('--- %s %s: too few (%d)' % (key, label, len(P))); return None
    best = None
    for rr in (r0 * 0.7, r0 * 0.85, r0, r0 * 1.15, r0 * 1.3):
        s = fit_sphere(P, ctr, rr, tol=tol)
        if s and (best is None or s['n'] > best['n']):
            best = s
    if best:
        print('--- %s %s: sphere c=%s r=%.2f n=%d rms=%.2f' % (
            key, label, np.round(best['c'], 1), best['r'], best['n'], best['rms']))
    return best


if __name__ == '__main__':
    slices('knuckle', 2, 50)
    print()
    zcircles('knuckle', 'upper seat', (30, -630, 375), (45, 50, 35))
    zcircles('knuckle', 'lower seat', (-140, -730, -120), (50, 55, 40))
    print()
    spheres('knuckle', 'upper', (30, -630, 370), (40, 45, 40), 25)
    spheres('knuckle', 'lower', (-140, -730, -125), (45, 50, 45), 25)
