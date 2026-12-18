"""Fit the knuckle's two kingpin sockets as 3D cylinders.

The upper and lower ball-joint bores are the kingpin; their axes give SAI/caster,
which the service spec (12.3 / 4.0 deg) can check.
"""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, ring_bore
from primitives import fit_cylinder, _unit

np.set_printoptions(suppress=True)
C, N = face_data('knuckle')


def socket(label, ctr, half, seed_axes=(2, 0, 1), r_lo=8, r_hi=48):
    print('=== knuckle %s  box ctr=%s half=%s' % (label, ctr, half))
    best = None
    for ax in seed_axes:
        rb = ring_bore(C, N, ax, ctr, half, r_lo=r_lo, r_hi=r_hi, n_dot_max=0.45)
        if rb is None:
            print('   seed axis %d: no ring' % ax); continue
        ft = fit_cylinder(C, N, rb['centre'], rb['axis'], rb['r'], r_tol=3.5,
                          n_dot_max=0.45, along_max=45)
        if ft is None:
            print('   seed axis %d: ring r=%.1f n=%d, 3D failed' % (ax, rb['r'], rb['n'])); continue
        dev = np.degrees(np.arccos(np.clip(abs(np.dot(ft['d'], rb['axis'])), 0, 1)))
        print('   seed axis %d: ring r=%5.2f n=%5d -> 3D c=%s d=%s r=%5.2f rms=%5.3f n=%5d ext=%s dev=%.1f' % (
            ax, rb['r'], rb['n'], np.round(ft['centre'], 1), np.round(ft['d'], 3),
            ft['r'], ft['rms'], ft['n'], np.round(ft['extent'], 1), dev))
        if best is None or ft['n'] > best['n']:
            best = ft
    return best


if __name__ == '__main__':
    U = socket('upper', (34, -619, 372), (40, 45, 30))
    L = socket('lower', (-15, -735, -125), (45, 45, 35))
    if U and L:
        # kingpin axis: common perpendicular / best line through both axes
        d = _unit(U['centre'] - L['centre'])
        dz = abs(d[2])
        print('\nline L->U: %s  len=%.1f' % (np.round(d, 4), np.linalg.norm(U['centre'] - L['centre'])))
        print('SAI    = %.2f deg (target 12.3)' % np.degrees(np.arctan2(abs(d[1]), dz)))
        print('caster = %.2f deg (target 4.0)' % np.degrees(np.arctan2(d[0], dz)))
        for nm, f in (('U', U), ('L', L)):
            print('  %s axis SAI=%.2f caster=%.2f' % (nm, np.degrees(np.arctan2(abs(f['d'][1]), abs(f['d'][2]))),
                                                      np.degrees(np.arctan2(f['d'][0], abs(f['d'][2])))))
