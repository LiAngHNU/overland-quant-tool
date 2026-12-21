"""Measure the chassis/axle bracket bores at the rear-susp mount points and cross-check them
against the eye centres measured on the links / panhard / shock."""
import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, ring_bore  # noqa: E402
from primitives import fit_cylinder  # noqa: E402
import importlib.util  # noqa: E402

np.set_printoptions(suppress=True, precision=2)
spec = importlib.util.spec_from_file_location('ch5', os.path.join(HERE, '05_chassis.py'))
ch5 = importlib.util.module_from_spec(spec); spec.loader.exec_module(ch5)
Cc, Nc = ch5.chassis_crop()
Cc = Cc.astype(np.float64); Nc = Nc.astype(np.float64)

_cache = {}


def src(key):
    if key not in _cache:
        _cache[key] = (Cc, Nc) if key == 'chassis' else face_data(key)
    return _cache[key]


def probe(key, ctr, half, axes, title, r_lo=5, r_hi=45):
    C, N = src(key)
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    inbox = np.all(np.abs(C - ctr) <= half, axis=1)
    n_in = int(inbox.sum())
    print('\n-- %s [%s] n_box=%d' % (title, key, n_in))
    if n_in < 30:
        return
    for ax in axes:
        r = ring_bore(C, N, ax, ctr, half, r_lo=r_lo, r_hi=r_hi, n_dot_max=0.30,
                      ransac_iters=500, inlier_tol=1.0)
        if r is None:
            print('   axis %s: none' % 'XYZ'[ax]); continue
        P = r['all_pts']
        perp = [i for i in range(3) if i != ax]
        d = np.hypot(P[:, perp[0]] - r['centre'][perp[0]], P[:, perp[1]] - r['centre'][perp[1]])
        hist, edges = np.histogram(d, bins=np.arange(r_lo, r_hi + 1, 1.0))
        peaks = [(int(edges[i]), int(hist[i] + hist[i + 1]))
                 for i in range(0, len(hist) - 1, 2) if hist[i] + hist[i + 1] > 150]
        e = np.zeros(3); e[ax] = 1
        mid = r['centre'].copy()
        mid[ax] += 0.5 * (r['extent'][0] + r['extent'][1])
        print('   axis %s: proj_ctr=%s r=%.2f n=%d ext=%s mid=%s' % (
            'XYZ'[ax], np.round(r['centre'], 2), r['r'], r['n'],
            np.round(r['extent'], 1), np.round(mid, 2)))
        if peaks:
            print('      dense radii:', ', '.join('%d(%d)' % p for p in peaks))


if __name__ == '__main__':
    probe('chassis', (2520, 566, 285), (60, 55, 55), [0, 1, 2], 'chassis @ shock_top')
    probe('chassis', (2909, 554, 40), (35, 40, 40), [0, 1], 'chassis @ panhard_r')
    probe('chassis', (2507, -338, 138), (45, 55, 55), [1], 'chassis @ ul_front_L')
    probe('chassis', (2508, 332, 138), (45, 55, 55), [1], 'chassis @ ul_front_R')
    probe('chassis', (2125, -561, -57), (55, 55, 45), [1], 'chassis @ ll_front_L')
    probe('chassis', (2126, 557, -57), (55, 55, 45), [1], 'chassis @ ll_front_R')

    probe('axle', (2905, -485, 34), (35, 40, 40), [0, 1], 'axle @ panhard_l')
    probe('axle', (2688, 644, -162), (35, 38, 38), [0, 1], 'axle @ shock_bot')
    probe('axle', (2799, -240, 156), (40, 50, 45), [1], 'axle @ ul_rear_L')
    probe('axle', (2793, 236, 155), (40, 50, 45), [1], 'axle @ ul_rear_R')
    probe('axle', (2794, -560, -91), (40, 50, 45), [1], 'axle @ ll_rear_L')
    probe('axle', (2795, 556, -89), (40, 50, 45), [1], 'axle @ ll_rear_R')
