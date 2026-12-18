"""Decide an eyelet's bore axis from the two flat side-plates of the eye.

An eyelet is a pair of parallel tabs with a round hole; the hole axis is exactly
the tab-face normal, which needs no circle fit to find.
"""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data  # noqa: E402
from primitives import _unit  # noqa: E402


def canon(n):
    """Map a normal to an antipodal-invariant representative."""
    out = n.copy()
    i = np.argmax(np.abs(out))
    if out[i] < 0:
        out = -out
    return out


def normal_clusters(C, N, ctr, half, tol=0.12):
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    sel = np.all(np.abs(C - ctr) <= half, axis=1)
    P, M = C[sel], canon_dir(N[sel])
    used = np.zeros(len(M), bool)
    out = []
    for i in np.argsort(-np.abs(M).max(1)):
        if used[i]:
            continue
        grp = (~used) & (M @ M[i] > 1 - tol)
        d = canon(M[grp].mean(0))
        q = P[grp] - ctr
        off = q @ d
        used |= grp
        out.append(dict(d=d, n=int(grp.sum()),
                        off_med=float(np.median(off) + 0),
                        off_lo=float(off.min()), off_hi=float(off.max()),
                        idx=np.where(grp)[0]))
    return sel, out


def canon_dir(N):
    s = N.copy()
    i = np.argmax(np.abs(s), axis=1)
    flip = np.array([s[k, i[k]] < 0 for k in range(len(s))])
    s[flip] *= -1
    return s


def report(key, label, ctr, half, top=8):
    C, N = face_data(key)
    sel, cl = normal_clusters(C, N, ctr, half)
    print('--- %s / %s : %d faces in box, %d total' % (key, label, sel.sum(), len(C)))
    for c in sorted(cl, key=lambda c: -c['n'])[:top]:
        print('   n=%5d  dir=%s  offset along d: med=%7.1f span=[%7.1f %7.1f]' % (
            c['n'], np.round(c['d'], 3), c['off_med'] + np.asarray(ctr, float) @ c['d'],
            c['off_lo'] + np.asarray(ctr, float) @ c['d'],
            c['off_hi'] + np.asarray(ctr, float) @ c['d']))
    return cl


if __name__ == '__main__':
    report('shock', 'bottom eyelet', (-45, -545, -25), (45, 50, 45))
    report('shock', 'top eyelet', (-36, -494, 470), (40, 45, 40))
    report('lca', 'LCA shock pad', (-45, -545, -20), (50, 55, 45))
