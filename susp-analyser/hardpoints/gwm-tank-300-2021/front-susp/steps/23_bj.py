"""Enumerate + 3D-refine every cylinder down each axis in a box.

Used to separate a ball joint's housing axis from its stud axis: both pass through
the ball centre, so their intersection is the hard point.
"""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, circle_fit_ls
from primitives import fit_cylinder, _unit

np.set_printoptions(suppress=True)


def cyls(key, label, ctr, half, axes=(0, 1, 2), r_lo=5, r_hi=60, n_dot_max=0.40,
         tol=1.3, iters=7, min_n=150, seed=1, keep=None):
    C, N = face_data(key)
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    inbox = np.all(np.abs(C - ctr) <= half, axis=1)
    print('=== %s / %s  box faces=%d' % (key, label, inbox.sum()))
    out = []
    for axis in axes:
        e = np.zeros(3); e[axis] = 1.0
        wall = inbox & (np.abs(N @ e) < n_dot_max)
        perp = [i for i in range(3) if i != axis]
        Q = C[wall][:, perp]; A = C[wall][:, axis]
        live = np.ones(len(Q), bool)
        rng = np.random.RandomState(seed)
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
            live[sub] = False
            ft = fit_cylinder(C, N, c3, e, r, r_tol=2.5, n_dot_max=0.55, along_max=1.6 * (A[sub].max() - A[sub].min()) + 15)
            if ft is None:
                continue
            dU = ft['d']
            sai = np.degrees(np.arctan2(abs(dU[1]), abs(dU[2])))
            cas = np.degrees(np.arctan2(dU[0], abs(dU[2])))
            t = (C[ft['mask']] - ft['a']) @ dU
            print('  ax%d r=%6.2f n=%5d | 3D c=%s d=%s r=%6.2f n=%5d rms=%.2f L=%5.1f SAI=%5.1f cas=%5.1f' % (
                axis, r, len(sub), np.round(ft['centre'], 1), np.round(dU, 3), ft['r'], ft['n'],
                ft['rms'], t.max() - t.min(), sai, cas))
            out.append(dict(key=key, label=label, seed_axis=axis, ring_r=r, ring_n=len(sub), **ft))
    return out


def intersect(f1, f2):
    """Closest-approach point between two cylinder axes."""
    p1, d1 = f1['a'], f1['d']
    p2, d2 = f2['a'], f2['d']
    n = np.cross(d1, d2)
    nn = np.linalg.norm(n)
    if nn < 1e-6:
        return None
    n /= nn
    t1 = np.dot(p2 - p1, np.cross(d2, n)) / np.dot(d1, np.cross(d2, n))
    return 0.5 * ((p1 + t1 * d1) + (p2 + np.dot(p1 + t1 * d1 - p2, d2) * d2))


if __name__ == '__main__':
    cyls('lca', 'outer BJ', (-10, -735, -105), (60, 55, 65))
    print()
    cyls('uca', 'outer BJ', (25, -620, 385), (55, 50, 55))
