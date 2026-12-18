"""Sweep seed radii at the LCA's outboard joint to get a clean housing/stud pair."""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data
from primitives import fit_cylinder

np.set_printoptions(suppress=True)
C, N = face_data('lca')


def sweep(ctr, half, r_lo, r_hi, step, along_max, tag):
    print('--- %s box=%s half=%s' % (tag, ctr, half))
    seen = []
    for r0 in np.arange(r_lo, r_hi + 1e-9, step):
        ft = fit_cylinder(C, N, np.asarray(ctr, float), (0, 0, 1), float(r0),
                          r_tol=1.6, n_dot_max=0.30, box=np.asarray(ctr, float),
                          box_pad=np.asarray(half, float), along_max=along_max)
        if ft is None or ft['n'] < 150:
            continue
        if any(np.linalg.norm(ft['a'][:2] - s[0][:2]) < 4 and abs(ft['r'] - s[1]) < 3 for s in seen):
            continue
        seen.append((ft['a'], ft['r']))
        d = ft['d']
        t = (C[ft['mask']] - ft['a']) @ d
        print('   seed r=%4.1f -> c=%s d=%s r=%6.2f n=%5d rms=%.2f L=%5.1f SAI=%5.2f cas=%5.2f' % (
            r0, np.round(ft['centre'], 1), np.round(d, 3), ft['r'], ft['n'], ft['rms'],
            t.max() - t.min(), np.degrees(np.arctan2(abs(d[1]), abs(d[2]))),
            np.degrees(np.arctan2(d[0], abs(d[2])))))


if __name__ == '__main__':
    sweep((-12, -726, -75), (36, 30, 22), 20, 40, 1.0, 26, 'LCA housing drum')
    sweep((-18, -735, -135), (24, 24, 28), 6, 20, 0.8, 40, 'LCA stud')
    sweep((-16, -733, -108), (28, 26, 18), 14, 34, 1.0, 20, 'LCA boot/base')
