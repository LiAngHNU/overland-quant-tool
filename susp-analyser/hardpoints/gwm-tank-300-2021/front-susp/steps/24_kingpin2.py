"""Ball-joint centres from stud axis x housing axis.

Both axes pass through the ball's centre, so their intersection is the hard point
and the line between the two centres is the kingpin.
"""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data
from primitives import fit_cylinder, _unit

np.set_printoptions(suppress=True)
_cache = {}


def fd(key):
    if key not in _cache:
        _cache[key] = face_data(key)
    return _cache[key]


def fit(key, ctr, half, d0, r0, r_tol=2.0, n_dot_max=0.40, along_max=None, tag=''):
    C, N = fd(key)
    ft = fit_cylinder(C, N, np.asarray(ctr, float), np.asarray(d0, float), r0,
                      r_tol=r_tol, n_dot_max=n_dot_max, box=np.asarray(ctr, float),
                      box_pad=np.asarray(half, float), along_max=along_max)
    if ft is None:
        print('   %-8s %s: fail' % (key, tag)); return None
    d = ft['d']
    print('   %-8s %-9s c=%s d=%s r=%6.2f n=%5d rms=%.2f SAI=%5.2f cas=%5.2f' % (
        key, tag, np.round(ft['centre'], 1), np.round(d, 3), ft['r'], ft['n'], ft['rms'],
        np.degrees(np.arctan2(abs(d[1]), abs(d[2]))), np.degrees(np.arctan2(d[0], abs(d[2])))))
    return ft


def intersect(f1, f2):
    """Midpoint of the shortest segment between the two axes."""
    p1, d1, p2, d2 = f1['a'], f1['d'], f2['a'], f2['d']
    w = p1 - p2
    b = np.dot(d1, d2)
    A = np.array([[1.0, -b], [b, -1.0]])
    rhs = np.array([np.dot(d1, w), np.dot(d2, w)])
    try:
        t1, t2 = np.linalg.solve(A, -rhs)
    except np.linalg.LinAlgError:
        return None
    q1, q2 = p1 + t1 * d1, p2 + t2 * d2
    return 0.5 * (q1 + q2), float(np.linalg.norm(q1 - q2))


def report(tag, U, L):
    r = intersect(U, L)
    if r is None:
        print('  %s: parallel' % tag); return None
    c, gap = r
    print('  %s -> c=%s  axis gap=%.1f mm' % (tag, np.round(c, 1), gap))
    return c


if __name__ == '__main__':
    # ---- LCA outboard ball joint: housing disc ~Z -100..-45, stud below to -163
    Lu = fit('lca', (-12, -725, -75), (40, 35, 28), (0, 0, 1), 30, along_max=30, tag='housing')
    Ls = fit('lca', (-18, -735, -130), (28, 28, 32), (0, 0, -1), 13, along_max=45, tag='stud')
    # ---- UCA outboard ball joint
    Uu = fit('uca', (34, -616, 402), (35, 30, 26), (0, 0, 1), 26, along_max=30, tag='housing')
    Us = fit('uca', (30, -623, 360), (22, 22, 28), (0, 0, -1), 7, along_max=40, tag='stud')
    print()
    L = None
    if Lu and Ls:
        L = report('LCA BJ (housing x stud)', Lu, Ls)
    U = None
    if Uu and Us:
        U = report('UCA BJ (housing x stud)', Uu, Us)
    print()
    for nm, a, b in (('housing x housing', Uu, Lu), ('stud x stud', Us, Ls)):
        if a and b:
            report(nm, a, b)
    if U is not None and L is not None:
        d = _unit(U - L)
        print('\nkingpin L->U %s len=%.1f  SAI=%.2f (12.3)  caster=%.2f (4.0)' % (
            np.round(d, 4), np.linalg.norm(U - L),
            np.degrees(np.arctan2(abs(d[1]), abs(d[2]))),
            np.degrees(np.arctan2(d[0], abs(d[2])))))
